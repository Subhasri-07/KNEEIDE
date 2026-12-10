import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HelpCircle, Power } from 'lucide-react';
import {
  TelemetryProvider,
  useSessionPhase,
  useTelemetryStore,
} from './context/TelemetryContext.jsx';
import {
  DEFAULT_EXERCISE_CONFIG,
  validateExerciseConfig,
} from './core/config/exerciseValidation.js';
import { SUPPORTED_LANGUAGES, createTranslator } from './core/i18n/translations.js';
import { SESSION_PHASES } from './core/monitoring/repetitionCounter.js';
import { databaseClient } from './services/databaseClient.js';
import { connectBlePad, isBlePadConnected } from './services/blePadClient.js';

import OnboardingTourModal    from './components/common/OnboardingTourModal.jsx';
import PatientWifiModal       from './components/common/PatientWifiModal.jsx';
import BottomTabBar           from './components/layout/BottomTabBar.jsx';
import WelcomeScreen          from './components/profile/WelcomeScreen.jsx';
import ProfileSelectionScreen from './components/profile/ProfileSelectionScreen.jsx';
import AddProfileWizard       from './components/profile/AddProfileWizard.jsx';
import DoctorPinModal         from './components/profile/DoctorPinModal.jsx';
import PatientExerciseScreen  from './components/patient/PatientExerciseScreen.jsx';
import SessionSummaryModal    from './components/monitoring/SessionSummaryModal.jsx';

// Lazy-load Physio Setup screens to keep initial kiosk boot bundle compact
const OverviewDashboard     = lazy(() => import('./components/dashboard/OverviewDashboard.jsx'));
const PatientManagement     = lazy(() => import('./components/patients/PatientManagement.jsx'));
const ExerciseConfiguration = lazy(() => import('./components/config/ExerciseConfiguration.jsx'));
const LiveMonitoring        = lazy(() => import('./components/monitoring/LiveMonitoring.jsx'));
const SessionHistory        = lazy(() => import('./components/history/SessionHistory.jsx'));
const SettingsView          = lazy(() => import('./components/settings/SettingsView.jsx'));

const MODES = {
  WELCOME:        'welcome',
  PROFILE_SELECT: 'profile_select',
  ADD_PROFILE:    'add_profile',
  DOCTOR_PIN:     'doctor_pin',
  PATIENT:        'patient',
  DOCTOR:         'doctor',
};

const PHASE_LABELS = {
  [SESSION_PHASES.IDLE]:        'Not Started',
  [SESSION_PHASES.ACTIVE_REP]:  'Active',
  [SESSION_PHASES.RESTING]:     'Resting',
  [SESSION_PHASES.PAUSED]:      'Paused',
  [SESSION_PHASES.COMPLETED]:   'Completed',
  [SESSION_PHASES.ENDED_EARLY]: 'Partial',
};

function configForPatient(patient) {
  if (!patient) {
    return {
      ...DEFAULT_EXERCISE_CONFIG,
      patientDbId: null,
      patientId: '',
      patientName: '',
    };
  }
  return {
    ...DEFAULT_EXERCISE_CONFIG,
    ...patient.defaultConfig,
    patientDbId: patient.id,
    patientId: patient.patientCode,
    patientName: patient.name,
  };
}

function AppShell() {
  const store = useTelemetryStore();
  const { phase: sessionPhase } = useSessionPhase();

  const [appMode, setAppMode]               = useState(MODES.WELCOME);
  const [doctorSection, setDoctorSection]   = useState('dashboard');
  const [patientTab, setPatientTab]         = useState('home');

  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [bootError, setBootError]             = useState('');
  const [appError, setAppError]               = useState('');

  const [patients, setPatients]               = useState([]);
  const [nextPatientCode, setNextPatientCode] = useState('PT-004');
  const [activePatient, setActivePatient]     = useState(null);
  const [lastProfileId, setLastProfileId]     = useState(null);
  const [exerciseConfig, setExerciseConfig]   = useState(() => configForPatient(null));

  const [sessions, setSessions]                           = useState([]);
  const [selectedSessionDetail, setSelectedSessionDetail] = useState(null);
  const [patientSessionDetail, setPatientSessionDetail]   = useState(null);
  const [patientCelebrationSummary, setPatientCelebrationSummary] = useState(null);
  const [completedSummaryModal, setCompletedSummaryModal] = useState(null);
  const [appInfo, setAppInfo]                             = useState(null);
  const [hardwareStatus, setHardwareStatus]               = useState(null);
  const [portalStatus, setPortalStatus]                   = useState(null);
  const [hasDoctorPin, setHasDoctorPin]                   = useState(false);
  const [confirmDoctorExit, setConfirmDoctorExit]         = useState(false);
  const [showGuideModal, setShowGuideModal]               = useState(false);
  const [showWifiModal, setShowWifiModal]                 = useState(false);
  const [showQuitModal, setShowQuitModal]                 = useState(false);
  const quitDialogRef = useRef(null);

  const [settings, setSettings] = useState({
    sensorSource:      'simulated',
    serialBaudRate:    115200,
    touchLargeMode:    false,
    highContrastMode:  false,
    audioCuesEnabled:  true,
    voiceCoachEnabled: true,
    showSimControls:   true,
    language:          'en',
  });

  const settingsRef       = useRef(settings);
  settingsRef.current     = settings;
  const exerciseConfigRef = useRef(exerciseConfig);
  exerciseConfigRef.current = exerciseConfig;
  const appModeRef        = useRef(appMode);
  appModeRef.current      = appMode;

  const detailReqSeqRef        = useRef(0);
  const patientDetailReqSeqRef = useRef(0);
  const activeContextEpochRef  = useRef(0);
  const doctorExitTimerRef     = useRef(null);
  const notifiedRemindersRef   = useRef(new Set());

  const t = useMemo(() => createTranslator(settings.language), [settings.language]);

  const reloadAllFromDb = useCallback(async () => {
    const [loadedPatients, loadedSessions, savedSettings, pinPresent, nextCode, lastId] =
      await Promise.all([
        databaseClient.listPatients(),
        databaseClient.listSessions(),
        databaseClient.getSettings(),
        databaseClient.hasDoctorPin(),
        databaseClient.getNextPatientCode(),
        databaseClient.getActiveProfile(),
      ]);

    setPatients(loadedPatients);
    setNextPatientCode(nextCode || 'PT-004');
    setLastProfileId(lastId ?? null);
    setSessions([...loadedSessions].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)));
    setHasDoctorPin(Boolean(pinPresent));
    if (savedSettings && Object.keys(savedSettings).length > 0) {
      setSettings((prev) => ({ ...prev, ...savedSettings }));
    }
    return { loadedPatients, loadedSessions };
  }, []);

  const refreshNextPatientCode = useCallback(async () => {
    try {
      const code = await databaseClient.getNextPatientCode();
      if (code) setNextPatientCode(code);
    } catch {
      // Keep fallback code
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const [info, hw, portal] = await Promise.all([
          databaseClient.getAppInfo(),
          databaseClient.getHardwareStatus(),
          databaseClient.getPortalStatus(),
        ]);
        if (!mounted) return;
        setAppInfo(info);
        setHardwareStatus(hw);
        setPortalStatus(portal);

        if (info?.dbBootError) {
          setBootError(info.dbBootError);
          return;
        }

        const { loadedPatients, loadedSessions } = await reloadAllFromDb();
        if (!mounted) return;

        if (hw?.connected && !hw?.simulatedFallback) {
          store.setPreferences({ sensorSource: 'hardware' });
          setSettings((prev) => ({ ...prev, sensorSource: 'hardware' }));
        }

        if (loadedPatients.length === 1) {
          const p = loadedPatients[0];
          setActivePatient(p);
          setExerciseConfig(configForPatient(p));
        }

        if (loadedSessions.length > 0) {
          const sorted = [...loadedSessions].sort(
            (a, b) => new Date(b.startedAt) - new Date(a.startedAt)
          );
          const reqId = detailReqSeqRef.current;
          const detail = await databaseClient.getSession(sorted[0].id);
          if (mounted && reqId === detailReqSeqRef.current) setSelectedSessionDetail(detail);
        }
      } catch (err) {
        console.error('Bootstrap failed:', err);
        if (mounted) {
          setBootError(err?.message || 'Failed to load local profiles and workout records.');
        }
      } finally {
        if (mounted) setIsBootstrapping(false);
      }
    }
    bootstrap();
    const unsubPortalStatus = databaseClient.subscribePortalStatus((st) => {
      if (mounted && st) setPortalStatus(st);
    });
    const unsubPlanQueued = databaseClient.subscribePortalPlanQueued((updatedPatient) => {
      if (!mounted || !updatedPatient) return;
      setPatients((prev) => prev.map((p) => (p.id === updatedPatient.id ? updatedPatient : p)));
      setActivePatient((prev) => (prev && prev.id === updatedPatient.id ? updatedPatient : prev));
    });
    const unsubHwSwitch = databaseClient.subscribeHardwarePackets((packet) => {
      if (!mounted || !packet?.valid || packet?.source !== 'hardware') return;
      if (settingsRef.current.sensorSource !== 'hardware') {
        store.setPreferences({ sensorSource: 'hardware' });
        setSettings((prev) => ({ ...prev, sensorSource: 'hardware' }));
        databaseClient.saveSettings({ ...settingsRef.current, sensorSource: 'hardware' }).catch(() => {});
        databaseClient.getHardwareStatus().then((st) => {
          if (mounted && st) setHardwareStatus(st);
        }).catch(() => {});
      }
    });
    window.__kneeAutoConnectBle = async () => {
      try {
        const st = await databaseClient.getHardwareStatus();
        if (st?.connected && !st?.simulatedFallback) {
          return { ok: true, alreadyConnected: true };
        }
        if (isBlePadConnected()) return { ok: true, alreadyConnected: true };
        const res = await connectBlePad({ timeoutMs: 6500 });
        if (res?.ok && mounted) {
          const nextSt = await databaseClient.getHardwareStatus();
          if (mounted && nextSt) setHardwareStatus(nextSt);
        }
        return res;
      } catch (err) {
        return { ok: false, reason: err?.message || 'BLE auto-connect failed.' };
      }
    };
    return () => {
      mounted = false;
      delete window.__kneeAutoConnectBle;
      unsubPortalStatus();
      unsubPlanQueued();
      unsubHwSwitch();
      clearTimeout(doctorExitTimerRef.current);
    };
  }, [reloadAllFromDb, store]);

  // Background daily reminder check (every 60s when not actively exercising)
  useEffect(() => {
    function checkReminders() {
      if (patients.length === 0) return;
      const now = new Date();
      const todayKey = now.toLocaleDateString('en-CA');
      const nowMins = now.getHours() * 60 + now.getMinutes();

      for (const p of patients) {
        if (!p.reminderTime || !/^\d{2}:\d{2}$/.test(p.reminderTime)) continue;
        const notifId = `${todayKey}:${p.id}:${p.reminderTime}`;
        if (notifiedRemindersRef.current.has(notifId)) continue;

        const [hh, mm] = p.reminderTime.split(':').map(Number);
        const targetMins = hh * 60 + mm;
        if (nowMins < targetMins || nowMins > targetMins + 15) continue;

        const todayDone = sessions.filter(
          (s) =>
            (s.patientDbId === p.id || (!s.patientDbId && s.patientId === p.patientCode)) &&
            new Date(s.startedAt).toLocaleDateString('en-CA') === todayKey
        ).length;
        if (todayDone >= Number(p.dailyGoal || 1)) continue;

        notifiedRemindersRef.current.add(notifId);
        databaseClient.showNotification({
          title: `KneeRehab Reminder — ${p.name}`,
          body: `Scheduled time (${p.reminderTime}) for your daily knee workout.`,
        }).catch(() => {});
      }
    }
    const timer = setInterval(checkReminders, 60000);
    return () => clearInterval(timer);
  }, [patients, sessions]);

  useEffect(() => {
    store.setCycleConfig(exerciseConfig);
  }, [store, exerciseConfig]);

  const persistCompletedSession = useCallback(async (summary, { openModal = true } = {}) => {
    if (!summary) return null;
    const epochAtStart = activeContextEpochRef.current;
    try {
      const saved = await databaseClient.saveSession(summary);
      const { readings: _discardReadings, ...savedListSummary } = saved;
      setSessions((prev) => [savedListSummary, ...prev]);

      if (saved.patientDbId) {
        setPatients((prev) =>
          prev.map((p) =>
            p.id === saved.patientDbId
              ? { ...p, sessionsCount: (p.sessionsCount || 0) + 1, lastSessionAt: saved.startedAt }
              : p
          )
        );
        setActivePatient((prev) =>
          prev && prev.id === saved.patientDbId
            ? { ...prev, sessionsCount: (prev.sessionsCount || 0) + 1, lastSessionAt: saved.startedAt }
            : prev
        );
      }

      if (appModeRef.current === MODES.DOCTOR) {
        setSelectedSessionDetail(saved);
      }
      if (openModal && epochAtStart === activeContextEpochRef.current) {
        if (appModeRef.current === MODES.PATIENT) {
          setPatientCelebrationSummary(saved);
        } else {
          setCompletedSummaryModal(saved);
        }
      }
      return saved;
    } catch (err) {
      console.error('Failed to save session:', err);
      setAppError('Session completed, but could not be saved to local storage.');
      if (openModal && epochAtStart === activeContextEpochRef.current) {
        if (appModeRef.current === MODES.PATIENT) {
          setPatientCelebrationSummary(summary);
        } else {
          setCompletedSummaryModal(summary);
        }
      }
      return null;
    }
  }, []);

  const handleSessionFinishedFromTelemetry = useCallback(
    (summary) => {
      persistCompletedSession(summary, { openModal: true });
    },
    [persistCompletedSession]
  );

  useEffect(() => {
    store.setPreferences({
      audioCuesEnabled: settings.audioCuesEnabled !== false,
      voiceCoachEnabled: settings.voiceCoachEnabled !== false,
      language: settings.language || 'en',
      sensorSource: settings.sensorSource || 'simulated',
      wifiSharingActive: Boolean(portalStatus?.running),
      onSessionFinished: handleSessionFinishedFromTelemetry,
    });
  }, [
    store,
    settings.audioCuesEnabled,
    settings.voiceCoachEnabled,
    settings.language,
    settings.sensorSource,
    portalStatus?.running,
    handleSessionFinishedFromTelemetry,
  ]);

  // Sync TelemetryProvider preferences by exposing setters cleanly via store parent props
  const resetActiveSessionContext = useCallback(() => {
    activeContextEpochRef.current += 1;
    patientDetailReqSeqRef.current += 1;
    clearTimeout(doctorExitTimerRef.current);
    store.resetContext();
    setCompletedSummaryModal(null);
    setPatientCelebrationSummary(null);
    setPatientSessionDetail(null);
    setConfirmDoctorExit(false);
    setAppError('');
  }, [store]);

  function handleSelectPatient(patient) {
    resetActiveSessionContext();
    setActivePatient(patient);
    setExerciseConfig(configForPatient(patient));
  }

  function handleClearActivePatient() {
    resetActiveSessionContext();
    setActivePatient(null);
    setExerciseConfig(configForPatient(null));
  }

  async function handleSavePatient(patientData) {
    const saved = await databaseClient.savePatient(patientData);
    const [updatedList, updatedSessions] = await Promise.all([
      databaseClient.listPatients(),
      databaseClient.listSessions(),
    ]);
    setPatients(updatedList);
    setSessions([...updatedSessions].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)));
    await refreshNextPatientCode();

    if (activePatient && activePatient.id === saved.id) {
      setActivePatient(saved);
      setExerciseConfig(configForPatient(saved));
    }
    return saved;
  }

  async function handleDeletePatient(patientId) {
    await databaseClient.deletePatient(patientId);
    const [updatedList, updatedSessions] = await Promise.all([
      databaseClient.listPatients(),
      databaseClient.listSessions(),
    ]);
    setPatients(updatedList);
    setSessions([...updatedSessions].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)));
    await refreshNextPatientCode();

    if (selectedSessionDetail?.patientDbId === patientId) {
      setSelectedSessionDetail(null);
    }

    if (activePatient?.id === patientId) {
      resetActiveSessionContext();
      if (updatedList.length > 0 && appModeRef.current === MODES.DOCTOR) {
        const nextP = updatedList[0];
        setActivePatient(nextP);
        setExerciseConfig(configForPatient(nextP));
      } else {
        setActivePatient(null);
        setExerciseConfig(configForPatient(null));
        if (appModeRef.current === MODES.PATIENT) {
          setAppMode(MODES.PROFILE_SELECT);
        }
      }
    }
  }

  async function handleSavePatientPreset(config) {
    if (!activePatient) return;
    const updatedPatient = await databaseClient.savePatientConfig(activePatient.id, config);
    const updatedList = await databaseClient.listPatients();
    setPatients(updatedList);
    if (updatedPatient) {
      setActivePatient(updatedPatient);
      setExerciseConfig(configForPatient(updatedPatient));
    }
  }

  function handleStartSession(configOverride = null) {
    const candidate = configOverride || exerciseConfigRef.current;
    const withDbId = {
      ...candidate,
      patientDbId:
        candidate.patientDbId !== undefined ? candidate.patientDbId : activePatient?.id ?? null,
    };
    const validation = validateExerciseConfig(withDbId);
    if (!validation.isValid) {
      if (appModeRef.current === MODES.DOCTOR) {
        setDoctorSection('config');
      } else {
        setAppError(Object.values(validation.errors)[0] || 'Invalid exercise parameters.');
      }
      return;
    }
    setAppError('');
    setCompletedSummaryModal(null);
    setPatientCelebrationSummary(null);
    setExerciseConfig(validation.normalized);
    store.clearLiveChart();
    store.sessionManager.start(validation.normalized, Date.now());
    store.setCycleConfig(validation.normalized);
    store.refreshSnapshotOnly();
    if (appModeRef.current === MODES.DOCTOR) setDoctorSection('monitoring');
  }

  function handlePauseSession() {
    store.sessionManager.pause(Date.now());
    store.refreshSnapshotOnly();
  }

  function handleResumeSession() {
    store.sessionManager.resume(Date.now());
    store.refreshSnapshotOnly();
  }

  async function handleEndSession({ openModal = true } = {}) {
    const summary = store.sessionManager.end(Date.now(), 'ended_early');
    store.refreshSnapshotOnly();
    if (summary) {
      await persistCompletedSession(summary, { openModal });
    }
  }

  function handleResetConfig() {
    resetActiveSessionContext();
    setExerciseConfig({
      ...DEFAULT_EXERCISE_CONFIG,
      patientDbId: activePatient?.id ?? null,
      patientId: activePatient?.patientCode || '',
      patientName: activePatient?.name || '',
    });
  }

  async function handleSelectHistorySession(sessionId) {
    const reqId = ++detailReqSeqRef.current;
    try {
      const detail = await databaseClient.getSession(sessionId);
      if (reqId === detailReqSeqRef.current) {
        setSelectedSessionDetail(detail);
      }
    } catch (err) {
      setAppError(err?.message || 'Failed to load workout details.');
    }
  }

  async function handleSelectPatientSession(sessionId) {
    const reqId = ++patientDetailReqSeqRef.current;
    try {
      const detail = await databaseClient.getSession(sessionId);
      if (reqId === patientDetailReqSeqRef.current) {
        setPatientSessionDetail(detail);
      }
    } catch (err) {
      setAppError(err?.message || 'Failed to load your workout chart.');
    }
  }

  async function handleUpdateSettings(patch) {
    try {
      const next = { ...settingsRef.current, ...patch };
      const saved = await databaseClient.saveSettings(next);
      setSettings((prev) => ({ ...prev, ...next, ...saved }));
    } catch (err) {
      setAppError(err?.message || 'Could not save device setting.');
    }
  }

  async function handleSetDoctorPin(pin) {
    const pinPresent = await databaseClient.setDoctorPin(pin);
    setHasDoctorPin(Boolean(pinPresent));
  }

  async function handleConfigureHardware(cfg) {
    const status = await databaseClient.configureHardware(cfg);
    if (status) setHardwareStatus(status);
  }

  async function handleConnectHardware(cfg) {
    const res = await databaseClient.connectHardware(cfg);
    if (res?.status) setHardwareStatus(res.status);
    return res;
  }

  async function handleDisconnectHardware() {
    const status = await databaseClient.disconnectHardware();
    if (status) setHardwareStatus(status);
    return status;
  }

  async function handleRefreshHardwareStatus() {
    const status = await databaseClient.getHardwareStatus();
    if (status) setHardwareStatus(status);
    return status;
  }

  async function handleRestoreBackup() {
    const res = await databaseClient.restoreBackup();
    if (res?.restored) {
      resetActiveSessionContext();
      setActivePatient(null);
      setExerciseConfig(configForPatient(null));
      await reloadAllFromDb();
    }
    return res;
  }

  async function handleToggleWifiSharing(enable) {
    const nextStatus = enable
      ? await databaseClient.startPortal()
      : await databaseClient.stopPortal();
    setPortalStatus(nextStatus);
    await handleUpdateSettings({ wifiSharingEnabled: Boolean(enable) });
    return nextStatus;
  }

  async function handleTogglePatientShare(patientId, enabled) {
    const updated = await databaseClient.setPatientShareRemote(patientId, enabled);
    if (updated) {
      setPatients((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setActivePatient((prev) => (prev && prev.id === updated.id ? updated : prev));
    }
  }

  async function handleCreatePairCode(payload) {
    const res = await databaseClient.createPortalPairCode(payload);
    if (res?.status) setPortalStatus(res.status);
    return res;
  }

  async function handleClearPairCode() {
    const st = await databaseClient.clearPortalPairCode();
    if (st) setPortalStatus(st);
  }

  async function handleRevokeToken(tokenId) {
    const st = await databaseClient.revokePortalToken(tokenId);
    if (st) setPortalStatus(st);
  }

  async function handleRevokeAllTokens() {
    const st = await databaseClient.revokeAllPortalTokens();
    if (st) setPortalStatus(st);
  }

  async function handleApplyPendingPlan(patientId) {
    const updated = await databaseClient.applyPendingPatientConfig(patientId);
    if (updated) {
      setPatients((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (activePatient?.id === updated.id) {
        setActivePatient(updated);
        setExerciseConfig(configForPatient(updated));
      }
    }
  }

  async function handleDismissPendingPlan(patientId) {
    const updated = await databaseClient.dismissPendingPatientConfig(patientId);
    if (updated) {
      setPatients((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (activePatient?.id === updated.id) {
        setActivePatient(updated);
      }
    }
  }

  async function handleAddProfileSave(patientData) {
    const saved = await handleSavePatient(patientData);
    resetActiveSessionContext();
    setActivePatient(saved);
    setLastProfileId(saved.id);
    setExerciseConfig(configForPatient(saved));
    setPatientTab('home');
    setAppMode(MODES.PATIENT);
    databaseClient.setActiveProfile(saved.id).catch(() => {});
  }

  function handleProfileCardSelect(patient) {
    resetActiveSessionContext();
    setActivePatient(patient);
    setLastProfileId(patient.id);
    setExerciseConfig(configForPatient(patient));
    setPatientTab('home');
    setAppMode(MODES.PATIENT);
    databaseClient.setActiveProfile(patient.id).catch(() => {});
  }

  function handleClinicianAccess() {
    if (isBootstrapping) return;
    if (hasDoctorPin) {
      setAppMode(MODES.DOCTOR_PIN);
    } else {
      setDoctorSection('dashboard');
      setAppMode(MODES.DOCTOR);
    }
  }

  async function handleExitDoctorMode() {
    const curPhase = store.sessionManager.getSnapshot().phase;
    const activeNow =
      curPhase === SESSION_PHASES.ACTIVE_REP ||
      curPhase === SESSION_PHASES.RESTING ||
      curPhase === SESSION_PHASES.PAUSED;

    if (activeNow && !confirmDoctorExit) {
      setConfirmDoctorExit(true);
      clearTimeout(doctorExitTimerRef.current);
      doctorExitTimerRef.current = setTimeout(() => setConfirmDoctorExit(false), 5000);
      return;
    }

    clearTimeout(doctorExitTimerRef.current);
    if (activeNow) {
      await handleEndSession({ openModal: false });
    }
    resetActiveSessionContext();
    setAppMode(MODES.PROFILE_SELECT);
  }

  useEffect(() => {
    const dlg = quitDialogRef.current;
    if (!dlg) return;
    if (showQuitModal) {
      if (dlg.open) dlg.close();
      dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [showQuitModal]);

  async function handleSetPainRating(sessionId, painRating) {
    if (!sessionId) return;
    const updated = await databaseClient.setSessionPainRating(sessionId, painRating);
    if (!updated) return;
    setSessions((prev) =>
      prev.map((s) => (s.id === updated.id ? { ...s, painRating: updated.painRating } : s))
    );
    setCompletedSummaryModal((prev) =>
      prev && prev.id === updated.id ? { ...prev, painRating: updated.painRating } : prev
    );
    setPatientSessionDetail((prev) =>
      prev && prev.id === updated.id ? { ...prev, painRating: updated.painRating } : prev
    );
    setSelectedSessionDetail((prev) =>
      prev && prev.id === updated.id ? { ...prev, painRating: updated.painRating } : prev
    );
  }

  function handleCycleLanguage() {
    const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
    const curIdx = codes.indexOf(settings.language || 'en');
    const nextCode = codes[(curIdx + 1) % codes.length];
    handleUpdateSettings({ language: nextCode });
  }

  const patientSessions = useMemo(() => {
    if (!activePatient) return [];
    return sessions.filter(
      (s) =>
        s.patientDbId === activePatient.id ||
        (s.patientDbId == null && s.patientId === activePatient.patientCode)
    );
  }, [sessions, activePatient]);

  const shellClasses = [
    settings.touchLargeMode ? 'touch-large' : '',
    settings.highContrastMode ? 'high-contrast' : '',
    appInfo?.devWindow ? 'dev-window-mode' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const isSessionRunning =
    sessionPhase === SESSION_PHASES.ACTIVE_REP || sessionPhase === SESSION_PHASES.RESTING;
  const isSessionPaused = sessionPhase === SESSION_PHASES.PAUSED;

  let screenContent = null;

  if (appMode === MODES.WELCOME) {
    screenContent = (
      <div className={shellClasses} style={{ height: '100%' }}>
        <WelcomeScreen
          language={settings.language}
          onBegin={() => setAppMode(MODES.PROFILE_SELECT)}
        />
      </div>
    );
  } else if (appMode === MODES.PROFILE_SELECT || appMode === MODES.DOCTOR_PIN) {
    screenContent = (
      <div className={shellClasses} style={{ height: '100%' }}>
        <ProfileSelectionScreen
          patients={patients}
          sessions={sessions}
          hasPin={hasDoctorPin}
          lastProfileId={lastProfileId}
          language={settings.language}
          touchLargeMode={Boolean(settings.touchLargeMode)}
          wifiPortalRunning={Boolean(portalStatus?.running)}
          isBootstrapping={isBootstrapping}
          bootError={bootError}
          onSelectPatient={handleProfileCardSelect}
          onAddProfile={() => !isBootstrapping && setAppMode(MODES.ADD_PROFILE)}
          onClinicianAccess={handleClinicianAccess}
          onCycleLanguage={handleCycleLanguage}
          onToggleLargeText={() =>
            handleUpdateSettings({ touchLargeMode: !settings.touchLargeMode })
          }
          onOpenWifi={() => setShowWifiModal(true)}
          onOpenGuide={() => setShowGuideModal(true)}
          onQuitApp={() => setShowQuitModal(true)}
        />
        {appMode === MODES.DOCTOR_PIN && (
          <DoctorPinModal
            hasPin={hasDoctorPin}
            onVerifyPin={(pin) => databaseClient.verifyDoctorPin(pin)}
            onResetPinWithRecovery={async (code) => {
              const res = await databaseClient.resetPinWithRecovery(code);
              if (res?.ok) setHasDoctorPin(false);
              return res;
            }}
            onSuccess={() => {
              setDoctorSection('dashboard');
              setAppMode(MODES.DOCTOR);
            }}
            onCancel={() => setAppMode(MODES.PROFILE_SELECT)}
          />
        )}
      </div>
    );
  } else if (appMode === MODES.ADD_PROFILE) {
    screenContent = (
      <div className={shellClasses} style={{ height: '100%' }}>
        <AddProfileWizard
          nextPatientCode={nextPatientCode}
          existingCount={patients.length}
          language={settings.language}
          touchLargeMode={Boolean(settings.touchLargeMode)}
          onToggleLargeText={() =>
            handleUpdateSettings({ touchLargeMode: !settings.touchLargeMode })
          }
          onOpenGuide={() => setShowGuideModal(true)}
          onQuitApp={() => setShowQuitModal(true)}
          onSave={handleAddProfileSave}
          onCancel={() => setAppMode(MODES.PROFILE_SELECT)}
        />
      </div>
    );
  } else if (appMode === MODES.PATIENT) {
    screenContent = (
      <div className={shellClasses} style={{ height: '100%' }}>
        {appError && (
          <div className="error-banner" role="alert">
            <span>{appError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAppError('')}>
              Dismiss
            </button>
          </div>
        )}
        <PatientExerciseScreen
          activePatient={activePatient}
          exerciseConfig={exerciseConfig}
          audioCuesEnabled={settings.audioCuesEnabled !== false}
          voiceCoachEnabled={settings.voiceCoachEnabled !== false}
          touchLargeMode={Boolean(settings.touchLargeMode)}
          hasDoctorPin={hasDoctorPin}
          language={settings.language}
          patientSessions={patientSessions}
          selectedSessionDetail={patientSessionDetail}
          celebrationSummary={patientCelebrationSummary}
          activeTab={patientTab}
          onChangeTab={(tab) => {
            setPatientTab(tab);
            setPatientSessionDetail(null);
          }}
          onSelectSession={handleSelectPatientSession}
          onClearSelectedSession={() => {
            patientDetailReqSeqRef.current += 1;
            setPatientSessionDetail(null);
          }}
          onClearCelebration={() => setPatientCelebrationSummary(null)}
          onSavePlan={handleSavePatientPreset}
          onSaveProfile={handleSavePatient}
          onVerifyDoctorPin={(pin) => databaseClient.verifyDoctorPin(pin)}
          onResetPinWithRecovery={async (code) => {
            const res = await databaseClient.resetPinWithRecovery(code);
            if (res?.ok) setHasDoctorPin(false);
            return res;
          }}
          onBack={async () => {
            const curPhase = store.sessionManager.getSnapshot().phase;
            if (
              curPhase === SESSION_PHASES.ACTIVE_REP ||
              curPhase === SESSION_PHASES.RESTING ||
              curPhase === SESSION_PHASES.PAUSED
            ) {
              await handleEndSession({ openModal: false });
            }
            resetActiveSessionContext();
            setAppMode(MODES.PROFILE_SELECT);
          }}
          onStartSession={handleStartSession}
          onPauseSession={handlePauseSession}
          onResumeSession={handleResumeSession}
          onExitWorkoutToMenu={() => handleEndSession({ openModal: false })}
          onToggleAudio={() =>
            handleUpdateSettings({ audioCuesEnabled: !(settings.audioCuesEnabled !== false) })
          }
          onToggleVoiceCoach={() =>
            handleUpdateSettings({ voiceCoachEnabled: !(settings.voiceCoachEnabled !== false) })
          }
          onToggleLargeText={() =>
            handleUpdateSettings({ touchLargeMode: !settings.touchLargeMode })
          }
          onOpenGuide={() => setShowGuideModal(true)}
          onQuitApp={() => setShowQuitModal(true)}
          onApplyPendingPlan={handleApplyPendingPlan}
          onDismissPendingPlan={handleDismissPendingPlan}
        />
      </div>
    );
  } else {
    screenContent = (
      <div className={`app-shell ${shellClasses}`}>
        <header className="doctor-topbar">
          <span className="doctor-topbar-title">
            Physio Setup — {activePatient ? activePatient.name : exerciseConfig.patientId || 'No profile'}
          </span>
          <div className="doctor-topbar-badges">
            <span className={`badge ${settings.sensorSource === 'hardware' ? 'badge-hw' : 'badge-sim'}`}>
              {settings.sensorSource === 'hardware' ? 'HW' : 'SIM'}
            </span>
            <span
              className={`badge ${
                isSessionRunning ? 'badge-active' : isSessionPaused ? 'badge-paused' : 'badge-idle'
              }`}
            >
              {PHASE_LABELS[sessionPhase] || sessionPhase}
            </span>
            <button
              type="button"
              className={`header-icon-btn stacked ${settings.touchLargeMode ? 'active' : ''}`}
              onClick={() => handleUpdateSettings({ touchLargeMode: !settings.touchLargeMode })}
              aria-pressed={Boolean(settings.touchLargeMode)}
              title="Toggle Text Size"
              aria-label="Toggle extra-large text"
            >
              <span style={{ fontSize: '12px', fontWeight: 800 }}>Aa</span>
              <span>{t('textSizeLbl')}</span>
            </button>
            <button
              type="button"
              className="header-icon-btn stacked"
              onClick={() => setShowGuideModal(true)}
              title="How to use cushion pad"
              aria-label="Open pad usage guide"
            >
              <HelpCircle size={14} aria-hidden="true" />
              <span>{t('helpGuideBtn')}</span>
            </button>
            <button
              type="button"
              className="header-icon-btn stacked"
              onClick={() => setShowQuitModal(true)}
              title="Close application"
              aria-label="Exit application"
            >
              <Power size={14} aria-hidden="true" />
              <span>{t('powerLbl')}</span>
            </button>
            <button
              type="button"
              className="exit-btn"
              style={confirmDoctorExit ? { background: 'var(--red)', borderColor: 'var(--red)' } : undefined}
              onClick={handleExitDoctorMode}
              aria-label="Exit to profile selection"
            >
              {confirmDoctorExit ? 'End & Exit?' : '← Profiles'}
            </button>
          </div>
        </header>

        <main className="content-area">
          {appError && (
            <div className="error-banner" role="alert">
              <span>{appError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAppError('')}>
                Dismiss
              </button>
            </div>
          )}

          <Suspense
            fallback={
              <div style={{ padding: '16px', textAlign: 'center', fontSize: 'var(--font-sm)', color: 'var(--text-muted)' }}>
                Loading view...
              </div>
            }
          >
            {doctorSection === 'dashboard' && (
              <OverviewDashboard
                activePatient={activePatient}
                exerciseConfig={exerciseConfig}
                sessions={sessions}
                patientsCount={patients.length}
                onNavigate={setDoctorSection}
                onQuickStartSession={
                  activePatient || exerciseConfig.patientId ? () => handleStartSession(exerciseConfig) : null
                }
              />
            )}
            {doctorSection === 'patients' && (
              <PatientManagement
                patients={patients}
                activePatientId={activePatient?.id}
                sessionPhase={sessionPhase}
                nextPatientCode={nextPatientCode}
                onSelectPatient={handleSelectPatient}
                onSavePatient={handleSavePatient}
                onDeletePatient={handleDeletePatient}
              />
            )}
            {doctorSection === 'config' && (
              <ExerciseConfiguration
                patients={patients}
                activePatient={activePatient}
                exerciseConfig={exerciseConfig}
                sessionPhase={sessionPhase}
                onSelectPatient={handleSelectPatient}
                onClearActivePatient={handleClearActivePatient}
                onUpdateConfig={setExerciseConfig}
                onSavePatientPreset={handleSavePatientPreset}
                onStartSession={handleStartSession}
                onPauseSession={handlePauseSession}
                onResumeSession={handleResumeSession}
                onEndSession={() => handleEndSession({ openModal: true })}
                onResetConfig={handleResetConfig}
              />
            )}
            {doctorSection === 'monitoring' && (
              <LiveMonitoring
                exerciseConfig={exerciseConfig}
                showSimControls={settings.showSimControls !== false}
                onToggleSimControls={() =>
                  handleUpdateSettings({ showSimControls: settings.showSimControls === false })
                }
                onStartSession={handleStartSession}
                onPauseSession={handlePauseSession}
                onResumeSession={handleResumeSession}
                onEndSession={() => handleEndSession({ openModal: true })}
                onGoToConfig={() => setDoctorSection('config')}
              />
            )}
            {doctorSection === 'history' && (
              <SessionHistory
                sessions={sessions}
                selectedSessionDetail={selectedSessionDetail}
                onSelectSession={handleSelectHistorySession}
                onClearSessionDetail={() => {
                  detailReqSeqRef.current += 1;
                  setSelectedSessionDetail(null);
                }}
              />
            )}
            {doctorSection === 'settings' && (
              <SettingsView
                settings={settings}
                appInfo={appInfo}
                hardwareStatus={hardwareStatus}
                hasDoctorPin={hasDoctorPin}
                portalStatus={portalStatus}
                patients={patients}
                onUpdateSettings={handleUpdateSettings}
                onSetDoctorPin={handleSetDoctorPin}
                onGetRecoveryCode={() => databaseClient.getRecoveryCode()}
                onConfigureHardware={handleConfigureHardware}
                onConnectHardware={handleConnectHardware}
                onDisconnectHardware={handleDisconnectHardware}
                onRefreshHardwareStatus={handleRefreshHardwareStatus}
                onExportBackup={() => databaseClient.exportBackup()}
                onRestoreBackup={handleRestoreBackup}
                onToggleWifiSharing={handleToggleWifiSharing}
                onTogglePatientShare={handleTogglePatientShare}
                onCreatePairCode={handleCreatePairCode}
                onClearPairCode={handleClearPairCode}
                onRevokeToken={handleRevokeToken}
                onRevokeAllTokens={handleRevokeAllTokens}
                onSetWindowSize={async (mode) => {
                  const res = await databaseClient.setWindowSize(mode);
                  if (res) {
                    setAppInfo((prev) => (prev ? { ...prev, devWindow: Boolean(res.desktop) } : prev));
                  }
                }}
              />
            )}
          </Suspense>
        </main>

        <BottomTabBar activeSection={doctorSection} onNavigate={setDoctorSection} />

        <SessionSummaryModal
          summary={completedSummaryModal}
          historyButtonLabel="View in Session History"
          onClose={() => setCompletedSummaryModal(null)}
          onViewHistory={() => {
            setCompletedSummaryModal(null);
            setDoctorSection('history');
          }}
        />
      </div>
    );
  }

  return (
    <>
      {screenContent}
      <OnboardingTourModal open={showGuideModal} onClose={() => setShowGuideModal(false)} />
      <PatientWifiModal
        open={showWifiModal}
        activePatient={activePatient}
        patients={patients}
        portalStatus={portalStatus}
        onClose={() => setShowWifiModal(false)}
        onToggleSharing={handleToggleWifiSharing}
        onTogglePatientShare={handleTogglePatientShare}
        onCreatePairCode={handleCreatePairCode}
      />
      <dialog
        ref={quitDialogRef}
        className={`rehab-dialog ${shellClasses}`}
        aria-labelledby="quit-dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          setShowQuitModal(false);
        }}
      >
        <div className="dialog-header">
          <h1 id="quit-dialog-title" className="card-title">
            <Power size={16} color="#b91c1c" aria-hidden="true" />
            {t('quitConfirmTitle')}
          </h1>
        </div>
        <div className="dialog-body" style={{ fontSize: 'var(--font-sm)', color: 'var(--text-secondary)' }}>
          {t('quitConfirmBody')}
        </div>
        <div className="dialog-footer">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            autoFocus
            onClick={() => setShowQuitModal(false)}
          >
            {t('cancelBtn')}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => {
              setShowQuitModal(false);
              databaseClient.quitApp();
            }}
          >
            <Power size={14} aria-hidden="true" />
            {t('quitConfirmBtn')}
          </button>
        </div>
      </dialog>
    </>
  );
}

export default function App() {
  return (
    <TelemetryProvider>
      <AppShell />
    </TelemetryProvider>
  );
}
