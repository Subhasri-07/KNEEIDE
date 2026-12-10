import React, { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { audioCoach } from '../core/audio/audioCoach.js';
import { createTranslator } from '../core/i18n/translations.js';
import { FEEDBACK_STATES, evaluatePressureFeedback } from '../core/monitoring/feedbackLogic.js';
import { SESSION_PHASES } from '../core/monitoring/repetitionCounter.js';
import { applyTareOffset } from '../core/sensor/sensorInterface.js';
import {
  SIMULATION_MODES,
  SimulatedSensorService,
} from '../core/sensor/simulatedSensorService.js';
import { SessionManager } from '../core/session/sessionManager.js';
import { databaseClient } from '../services/databaseClient.js';

const MAX_LIVE_CHART_POINTS = 60;

class TelemetryStore {
  constructor() {
    this.sensor = new SimulatedSensorService({
      mode: SIMULATION_MODES.MANUAL,
      initialPressureKpa: 0,
      intervalMs: 120,
      noiseAmplitudeKpa: 0.2,
    });
    this.sessionManager = new SessionManager();
    this.tareOffsetKpa = 0;
    this.recordChartPoints = false;
    this.lastFeedbackState = FEEDBACK_STATES.DISCONNECTED;
    this.lastPhase = SESSION_PHASES.IDLE;
    this.lastPortalPushMs = 0;
    this.lastPortalPhase = SESSION_PHASES.IDLE;
    this.prefs = {
      audioCuesEnabled: true,
      voiceCoachEnabled: true,
      language: 'en',
      sensorSource: 'simulated',
      wifiSharingActive: false,
      onSessionFinished: null,
    };
    this.listeners = new Set();
    this.phaseListeners = new Set();
    this.phaseState = {
      phase: SESSION_PHASES.IDLE,
      isInProgress: false,
      activeConfig: null,
    };
    this.state = {
      rawPacket: this.sensor.getLatestPacket(),
      sensorPacket: this.sensor.getLatestPacket(),
      simStatus: this.sensor.getStatus(),
      sessionSnapshot: this.sessionManager.getSnapshot(),
      liveChartPoints: [],
      tareOffsetKpa: 0,
    };
  }

  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribePhase = (listener) => {
    this.phaseListeners.add(listener);
    return () => this.phaseListeners.delete(listener);
  };

  getSnapshot = () => this.state;

  getPhaseSnapshot = () => this.phaseState;

  emit() {
    const snap = this.state.sessionSnapshot;
    const nextPhase = snap?.phase || SESSION_PHASES.IDLE;
    const nextInProgress =
      nextPhase === SESSION_PHASES.ACTIVE_REP ||
      nextPhase === SESSION_PHASES.RESTING ||
      nextPhase === SESSION_PHASES.PAUSED;

    if (
      nextPhase !== this.phaseState.phase ||
      nextInProgress !== this.phaseState.isInProgress ||
      snap?.config !== this.phaseState.activeConfig
    ) {
      this.phaseState = {
        phase: nextPhase,
        isInProgress: nextInProgress,
        activeConfig: snap?.config || null,
      };
      for (const cb of this.phaseListeners) cb();
    }

    for (const cb of this.listeners) cb();
  }

  setPreferences(nextPrefs) {
    this.prefs = { ...this.prefs, ...nextPrefs };
  }

  setRecordChartPoints(enabled) {
    this.recordChartPoints = Boolean(enabled);
  }

  setCycleConfig(cfg) {
    const snap = this.sessionManager.getSnapshot();
    const targetCfg = snap?.config || cfg;
    if (targetCfg) {
      this.sensor.setCycleConfig(targetCfg);
    }
  }

  tareCurrentPressure() {
    const raw = this.state.rawPacket;
    if (!raw?.connected || !raw?.valid || typeof raw.pressureKpa !== 'number') {
      return 0;
    }
    const clampedOffset = Math.max(0, Math.min(15, Number(raw.pressureKpa.toFixed(1))));
    this.tareOffsetKpa = clampedOffset;
    this.processIncomingPacket(raw, { audioCuesEnabled: false, voiceCoachEnabled: false, language: 'en' });
    return clampedOffset;
  }

  clearTare() {
    this.tareOffsetKpa = 0;
    this.processIncomingPacket(this.state.rawPacket, { audioCuesEnabled: false, voiceCoachEnabled: false, language: 'en' });
  }

  resetContext() {
    this.sessionManager.reset();
    this.sensor.setMode(SIMULATION_MODES.MANUAL);
    this.sensor.setTargetPressure(0);
    this.tareOffsetKpa = 0;
    this.lastFeedbackState = FEEDBACK_STATES.DISCONNECTED;
    this.lastPhase = SESSION_PHASES.IDLE;
    const raw = this.sensor.getLatestPacket();
    const calibrated = applyTareOffset(raw, 0);
    if (this.prefs.wifiSharingActive) {
      databaseClient.pushPortalTelemetry({
        active: false,
        status: 'IDLE',
        timestampMs: Date.now(),
      });
    }
    this.state = {
      rawPacket: raw,
      sensorPacket: calibrated,
      simStatus: this.sensor.getStatus(),
      sessionSnapshot: this.sessionManager.getSnapshot(),
      liveChartPoints: [],
      tareOffsetKpa: 0,
    };
    audioCoach.cancelSpeech();
    this.emit();
  }

  refreshSnapshotOnly() {
    this.state = {
      ...this.state,
      simStatus: this.sensor.getStatus(),
      sessionSnapshot: this.sessionManager.getSnapshot(),
      tareOffsetKpa: this.tareOffsetKpa,
    };
    this.emit();
  }

  skipRest() {
    this.sessionManager.skipRest(Date.now());
    this.lastPhase = SESSION_PHASES.ACTIVE_REP;
    this.refreshSnapshotOnly();
  }

  clearLiveChart() {
    this.state = { ...this.state, liveChartPoints: [] };
    this.emit();
  }

  processIncomingPacket(rawPacket, { audioCuesEnabled, voiceCoachEnabled, language, onSessionFinished }) {
    const calibrated = applyTareOffset(rawPacket, this.tareOffsetKpa);
    const result = this.sessionManager.processSensorPacket(calibrated, calibrated.timestampMs);
    const snap = result.snapshot;
    const phase = snap.phase;
    const fbState = result.feedback.state;
    const t = createTranslator(language);

    if (phase === SESSION_PHASES.ACTIVE_REP) {
      if (this.lastFeedbackState !== fbState) {
        if (fbState === FEEDBACK_STATES.TARGET) {
          if (audioCuesEnabled) audioCoach.playZoneEntered();
          audioCoach.speak('hold', t('voiceHold'), { enabled: voiceCoachEnabled, lang: language });
        } else if (fbState === FEEDBACK_STATES.LOW && this.lastFeedbackState === FEEDBACK_STATES.TARGET) {
          if (audioCuesEnabled) audioCoach.playDropWarning();
          audioCoach.speak('low', t('voicePress'), { enabled: voiceCoachEnabled, lang: language });
        } else if (fbState === FEEDBACK_STATES.HIGH) {
          if (audioCuesEnabled) audioCoach.playOverpressureWarning();
          audioCoach.speak('high', t('voiceEase'), { enabled: voiceCoachEnabled, lang: language });
        }
      } else if (this.lastPhase === SESSION_PHASES.IDLE && fbState === FEEDBACK_STATES.LOW) {
        audioCoach.speak('startPress', t('voicePress'), { enabled: voiceCoachEnabled, lang: language });
      }
    }

    if (result.justEndedRest) {
      if (audioCuesEnabled) audioCoach.playRestEnded();
      audioCoach.speak('nextRep', t('voiceNextRep'), { enabled: voiceCoachEnabled, lang: language, force: true });
    }

    if (result.justCompletedRep && !result.sessionFinished) {
      if (audioCuesEnabled) audioCoach.playRepComplete();
      audioCoach.speak('rest', t('voiceRest'), { enabled: voiceCoachEnabled, lang: language, force: true });
    }

    if (result.sessionFinished && result.summary) {
      if (audioCuesEnabled) audioCoach.playSessionComplete();
      audioCoach.speak('done', t('voiceDone'), { enabled: voiceCoachEnabled, lang: language, force: true });
      onSessionFinished?.(result.summary);
    }

    this.lastFeedbackState = fbState;
    this.lastPhase = phase;

    let nextChartPoints = this.state.liveChartPoints;
    if (this.recordChartPoints) {
      const timeLabel = new Date(calibrated.timestampMs).toLocaleTimeString([], {
        minute: '2-digit',
        second: '2-digit',
      });
      const next = [
        ...nextChartPoints,
        {
          label: timeLabel,
          pressureKpa: calibrated.connected && calibrated.valid ? calibrated.pressureKpa : null,
        },
      ];
      nextChartPoints =
        next.length > MAX_LIVE_CHART_POINTS ? next.slice(next.length - MAX_LIVE_CHART_POINTS) : next;
    }

    this.state = {
      rawPacket,
      sensorPacket: calibrated,
      simStatus: this.sensor.getStatus(),
      sessionSnapshot: snap,
      liveChartPoints: nextChartPoints,
      tareOffsetKpa: this.tareOffsetKpa,
    };

    // Push throttled live telemetry (~5 Hz while active, or immediately on phase changes) when Wi-Fi sharing is enabled
    if (this.prefs.wifiSharingActive) {
      const isRunningNow =
        phase === SESSION_PHASES.ACTIVE_REP ||
        phase === SESSION_PHASES.RESTING ||
        phase === SESSION_PHASES.PAUSED;
      const nowSysMs = Date.now();
      const phaseChanged = phase !== this.lastPortalPhase || fbState !== this.lastFeedbackState;
      const intervalElapsed = nowSysMs - this.lastPortalPushMs >= (isRunningNow ? 180 : 3000);
      if (phaseChanged || intervalElapsed) {
        this.lastPortalPushMs = nowSysMs;
        this.lastPortalPhase = phase;
        databaseClient.pushPortalTelemetry({
          active: isRunningNow,
          status: phase,
          patientDbId: snap.config?.patientDbId ?? null,
          patientName: snap.config?.patientName ?? '',
          patientId: snap.config?.patientId ?? '',
          pressureKpa: calibrated.valid ? calibrated.pressureKpa : null,
          connected: Boolean(calibrated.connected),
          valid: Boolean(calibrated.valid),
          batteryPct: calibrated.batteryPct ?? null,
          feedbackColor: result.feedback.color,
          feedbackLabel: result.feedback.shortLabel,
          instruction: result.feedback.instruction,
          minPressure: snap.config?.minPressure ?? null,
          maxPressure: snap.config?.maxPressure ?? null,
          holdRemainingSec: snap.hold?.remainingSec ?? 0,
          holdDurationSec: snap.config?.holdDurationSec ?? 0,
          restRemainingSec: snap.rep?.restRemainingSec ?? 0,
          currentRep: snap.rep?.currentRep ?? 0,
          completedReps: snap.rep?.completedReps ?? 0,
          totalReps: snap.rep?.totalReps ?? 0,
          sessionRemainingSec: snap.sessionRemainingSec ?? 0,
          source: calibrated.source,
          timestampMs: calibrated.timestampMs,
        });
      }
    }

    this.emit();
  }
}

const TelemetryContext = createContext(null);

export function TelemetryProvider({ children }) {
  const storeRef = useRef(null);
  if (!storeRef.current) {
    storeRef.current = new TelemetryStore();
  }
  const store = storeRef.current;

  useEffect(() => {
    const unsubSim = store.sensor.subscribe((packet) => {
      if (store.prefs.sensorSource !== 'hardware') {
        store.processIncomingPacket(packet, store.prefs);
      }
    });
    const unsubHw = databaseClient.subscribeHardwarePackets((packet) => {
      if (store.prefs.sensorSource === 'hardware') {
        store.processIncomingPacket(packet, store.prefs);
      }
    });
    store.sensor.start();

    return () => {
      unsubSim();
      unsubHw();
      store.sensor.stop();
      audioCoach.dispose();
    };
  }, [store]);

  const value = useMemo(() => store, [store]);
  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>;
}

export function useTelemetryStore() {
  const store = useContext(TelemetryContext);
  if (!store) throw new Error('useTelemetryStore must be used inside TelemetryProvider');
  return store;
}

/** Subscribes only to phase changes (IDLE/ACTIVE_REP/RESTING/PAUSED), never 120ms ticks. */
export function useSessionPhase() {
  const store = useTelemetryStore();
  return useSyncExternalStore(store.subscribePhase, store.getPhaseSnapshot);
}

/** Subscribes to live 120ms pressure/timer stream for monitoring views only. */
export function useTelemetry(exerciseConfig) {
  const store = useTelemetryStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { sessionSnapshot, sensorPacket } = snapshot;
  const phase = sessionSnapshot?.phase || SESSION_PHASES.IDLE;
  const isInProgress =
    phase === SESSION_PHASES.ACTIVE_REP ||
    phase === SESSION_PHASES.RESTING ||
    phase === SESSION_PHASES.PAUSED;

  const activeThresholds =
    isInProgress && sessionSnapshot?.config ? sessionSnapshot.config : exerciseConfig;
  const feedback = evaluatePressureFeedback(sensorPacket, activeThresholds);

  return {
    ...snapshot,
    feedback,
    store,
  };
}
