import { validateExerciseConfig } from '../config/exerciseValidation.js';
import { evaluatePressureFeedback } from '../monitoring/feedbackLogic.js';
import { HoldTimer } from '../monitoring/holdTimer.js';
import { RepetitionCounter, SESSION_PHASES } from '../monitoring/repetitionCounter.js';
import { generateSessionSummary } from '../reports/reportGenerator.js';

/**
 * Coordinates an active rehabilitation session across feedback, hold timer,
 * repetition counter, session duration limit, and pressure reading history.
 */
export class SessionManager {
  constructor() {
    this.config = null;
    this.holdTimer = new HoldTimer();
    this.repCounter = new RepetitionCounter();
    this.startedAtMs = null;
    this.startedAtIso = null;
    this.activeElapsedMs = 0;
    this.lastActiveTickMs = null;
    this.readings = [];
    this.lastSampleRecordedMs = 0;
    this.sampleRecordIntervalMs = 200; // Persist/record 5Hz for compact DB storage
    this.latestFeedback = evaluatePressureFeedback(null, {});
    this.summary = null;
  }

  start(rawConfig, nowMs = Date.now()) {
    const validation = validateExerciseConfig(rawConfig);
    if (!validation.isValid) {
      throw new Error(Object.values(validation.errors)[0] || 'Invalid exercise configuration');
    }

    this.config = validation.normalized;
    this.holdTimer = new HoldTimer({ targetHoldSec: this.config.holdDurationSec });
    this.repCounter = new RepetitionCounter({
      totalReps: this.config.repetitions,
      restDurationSec: this.config.restDurationSec,
    });
    this.repCounter.start();

    this.startedAtMs = nowMs;
    this.startedAtIso = new Date(nowMs).toISOString();
    this.activeElapsedMs = 0;
    this.lastActiveTickMs = nowMs;
    this.readings = [];
    this.lastSampleRecordedMs = 0;
    this.latestFeedback = evaluatePressureFeedback(null, this.config);
    this.summary = null;

    return this.getSnapshot(nowMs);
  }

  pause(nowMs = Date.now()) {
    if (!this.isSessionRunning()) {
      return this.getSnapshot(nowMs);
    }
    this.accumulateActiveTime(nowMs);
    this.lastActiveTickMs = null;
    this.holdTimer.pause();
    this.repCounter.pause();
    return this.getSnapshot(nowMs);
  }

  resume(nowMs = Date.now()) {
    if (this.repCounter.phase !== SESSION_PHASES.PAUSED) {
      return this.getSnapshot(nowMs);
    }
    this.lastActiveTickMs = nowMs;
    this.repCounter.resume(nowMs);
    return this.getSnapshot(nowMs);
  }

  skipRest(nowMs = Date.now()) {
    if (this.repCounter.phase !== SESSION_PHASES.RESTING) {
      return this.getSnapshot(nowMs);
    }
    this.repCounter.skipRest();
    this.holdTimer.reset({ clearCompletionLock: true });
    this.lastActiveTickMs = nowMs;
    return this.getSnapshot(nowMs);
  }

  end(nowMs = Date.now(), statusOverride = null) {
    if (!this.config || this.repCounter.phase === SESSION_PHASES.IDLE || this.summary !== null) {
      return null;
    }

    this.accumulateActiveTime(nowMs);
    this.lastActiveTickMs = null;
    this.holdTimer.pause();

    if (
      this.repCounter.phase !== SESSION_PHASES.COMPLETED &&
      this.repCounter.phase !== SESSION_PHASES.ENDED_EARLY
    ) {
      this.repCounter.endEarly();
    }

    const repSnap = this.repCounter.getSnapshot();
    const holdSnap = this.holdTimer.getSnapshot(false);
    const completionStatus =
      statusOverride ||
      (repSnap.completedReps >= repSnap.totalReps ? 'completed' : 'ended_early');

    this.summary = generateSessionSummary({
      patientDbId: this.config.patientDbId ?? null,
      patientId: this.config.patientId,
      patientName: this.config.patientName,
      config: this.config,
      repSnapshot: repSnap,
      holdSnapshot: holdSnap,
      readings: this.readings,
      startedAtIso: this.startedAtIso,
      endedAtIso: new Date(nowMs).toISOString(),
      actualDurationSec: this.activeElapsedMs / 1000,
      completionStatus,
      sensorSource: this.readings[this.readings.length - 1]?.source || 'simulated',
    });

    return this.summary;
  }

  reset() {
    this.config = null;
    this.holdTimer.reset({ clearCompletionLock: true, resetBest: true });
    this.repCounter.reset();
    this.startedAtMs = null;
    this.startedAtIso = null;
    this.activeElapsedMs = 0;
    this.lastActiveTickMs = null;
    this.readings = [];
    this.lastSampleRecordedMs = 0;
    this.latestFeedback = evaluatePressureFeedback(null, {});
    this.summary = null;
  }

  isSessionRunning() {
    return (
      this.repCounter.phase === SESSION_PHASES.ACTIVE_REP ||
      this.repCounter.phase === SESSION_PHASES.RESTING
    );
  }

  accumulateActiveTime(nowMs) {
    if (this.lastActiveTickMs !== null && this.isSessionRunning()) {
      this.activeElapsedMs += Math.max(0, nowMs - this.lastActiveTickMs);
      this.lastActiveTickMs = nowMs;
    }
  }

  recordReading(packet, feedback, nowMs) {
    const repSnap = this.repCounter.getSnapshot();
    this.lastSampleRecordedMs = nowMs;
    this.readings.push({
      timestampMs: nowMs,
      offsetSec: Number((this.activeElapsedMs / 1000).toFixed(2)),
      pressureKpa: feedback.pressureKpa,
      connected: Boolean(packet?.connected),
      valid: Boolean(packet?.valid),
      source: packet?.source || 'simulated',
      feedbackState: feedback.state,
      repNumber: repSnap.currentRep,
      phase: repSnap.phase,
    });
  }

  processSensorPacket(packet, fallbackNowMs = Date.now()) {
    const nowMs = packet?.timestampMs ?? fallbackNowMs;
    const activeThresholds = this.config || { minPressure: 16, maxPressure: 32 };
    const feedback = evaluatePressureFeedback(packet, activeThresholds);
    this.latestFeedback = feedback;

    if (!this.config || !this.isSessionRunning()) {
      return {
        snapshot: this.getSnapshot(nowMs),
        feedback,
        justCompletedRep: false,
        justEndedRest: false,
        sessionFinished: false,
        summary: this.summary,
      };
    }

    // Safety & UX fix: never burn session countdown clock while sensor pad is disconnected
    if (!feedback.isConnected) {
      this.lastActiveTickMs = null;
      this.holdTimer.update({
        isAcceptable: false,
        isConnected: false,
        isActive: true,
        timestampMs: nowMs,
      });
      if (
        this.readings.length === 0 ||
        nowMs - this.lastSampleRecordedMs >= this.sampleRecordIntervalMs
      ) {
        this.recordReading(packet, feedback, nowMs);
      }
      return {
        snapshot: this.getSnapshot(nowMs),
        feedback,
        justCompletedRep: false,
        justEndedRest: false,
        sessionFinished: false,
        summary: null,
      };
    }

    if (this.lastActiveTickMs === null) {
      this.lastActiveTickMs = nowMs;
    }
    this.accumulateActiveTime(nowMs);

    // Check overall session duration cap
    const maxSessionMs = this.config.sessionDurationSec * 1000;
    if (this.activeElapsedMs >= maxSessionMs) {
      this.recordReading(packet, feedback, nowMs);
      const summary = this.end(nowMs);
      return {
        snapshot: this.getSnapshot(nowMs),
        feedback,
        justCompletedRep: false,
        justEndedRest: false,
        sessionFinished: true,
        summary,
      };
    }

    let justCompletedRep = false;
    let justEndedRest = false;
    let sessionFinished = false;

    if (this.repCounter.phase === SESSION_PHASES.RESTING) {
      const { restEnded } = this.repCounter.updateRest(nowMs);
      if (restEnded) {
        justEndedRest = true;
        this.holdTimer.reset({ clearCompletionLock: true });
      }
    } else if (this.repCounter.phase === SESSION_PHASES.ACTIVE_REP) {
      const holdSnapshot = this.holdTimer.update({
        isAcceptable: feedback.isAcceptable,
        isConnected: feedback.isConnected,
        isActive: true,
        timestampMs: nowMs,
      });

      if (holdSnapshot.justCompleted) {
        justCompletedRep = true;
        const repSnapshot = this.repCounter.recordCompletedHold(nowMs);
        if (repSnapshot.phase === SESSION_PHASES.COMPLETED) {
          sessionFinished = true;
        }
      }
    }

    // Record reading for history/charting
    if (
      this.readings.length === 0 ||
      nowMs - this.lastSampleRecordedMs >= this.sampleRecordIntervalMs ||
      justCompletedRep ||
      justEndedRest ||
      sessionFinished
    ) {
      this.recordReading(packet, feedback, nowMs);
    }

    let summary = null;
    if (sessionFinished) {
      summary = this.end(nowMs, 'completed');
    }

    return {
      snapshot: this.getSnapshot(nowMs),
      feedback,
      justCompletedRep,
      justEndedRest,
      sessionFinished,
      summary,
    };
  }

  getSnapshot(nowMs = Date.now()) {
    const rep = this.repCounter.getSnapshot();
    const hold = this.holdTimer.getSnapshot(false);
    const totalSessionSec = this.config?.sessionDurationSec ?? 0;
    const elapsedSec = Math.floor(this.activeElapsedMs / 1000);
    const sessionRemainingSec = Math.max(0, totalSessionSec - elapsedSec);

    return {
      config: this.config,
      phase: rep.phase,
      rep,
      hold,
      feedback: this.latestFeedback,
      activeElapsedMs: this.activeElapsedMs,
      elapsedSec,
      sessionRemainingSec,
      readingsCount: this.readings.length,
      timestampMs: nowMs,
    };
  }
}
