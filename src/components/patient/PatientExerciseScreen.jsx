import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  HelpCircle,
  History,
  Home,
  MessageSquareText,
  Power,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useSessionPhase } from '../../context/TelemetryContext.jsx';
import { formatKneeLabel } from '../../core/config/presets.js';
import { createTranslator } from '../../core/i18n/translations.js';
import PatientHomeView, { buildPrescribedExercises } from './PatientHomeView.jsx';
import PreExerciseHowToView from './PreExerciseHowToView.jsx';
import PatientLiveWorkoutView from './PatientLiveWorkoutView.jsx';
import PatientPlanView from './PatientPlanView.jsx';
import PatientProgressView from './PatientProgressView.jsx';

export default function PatientExerciseScreen({
  activePatient,
  exerciseConfig,
  audioCuesEnabled,
  voiceCoachEnabled,
  touchLargeMode = false,
  hasDoctorPin = false,
  language = 'en',
  patientSessions = [],
  selectedSessionDetail = null,
  celebrationSummary = null,
  activeTab = 'home',
  onChangeTab,
  onSelectSession,
  onClearSelectedSession,
  onClearCelebration,
  onSavePlan,
  onSaveProfile,
  onVerifyDoctorPin,
  onResetPinWithRecovery,
  onBack,
  onStartSession,
  onPauseSession,
  onResumeSession,
  onExitWorkoutToMenu,
  onToggleAudio,
  onToggleVoiceCoach,
  onToggleLargeText,
  onOpenGuide,
  onQuitApp,
  onApplyPendingPlan,
  onDismissPendingPlan,
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const { isInProgress } = useSessionPhase();

  const exercises = useMemo(
    () => buildPrescribedExercises(activePatient, exerciseConfig, t),
    [activePatient, exerciseConfig, t]
  );

  const [selectedExerciseIdx, setSelectedExerciseIdx] = useState(0);
  const [workoutStage, setWorkoutStage] = useState('howto'); // 'howto' | 'active'

  useEffect(() => {
    setSelectedExerciseIdx(0);
    setWorkoutStage('howto');
  }, [activePatient?.id]);

  // If returning to Home tab while idle, reset workout stage to How-To for next entry
  useEffect(() => {
    if (activeTab === 'home' && !isInProgress && !celebrationSummary) {
      setWorkoutStage('howto');
    }
  }, [activeTab, isInProgress, celebrationSummary]);

  const currentExercise = exercises[selectedExerciseIdx % exercises.length] || {
    id: 'knee-press-primary',
    title: t('exerciseKneePress'),
  };

  const PATIENT_TABS = useMemo(
    () => [
      { id: 'home',     label: t('tabHome'),     icon: Home },
      { id: 'exercise', label: t('tabExercise'), icon: Activity },
      { id: 'plan',     label: t('tabPlan'),     icon: Sliders },
      { id: 'progress', label: t('tabProgress'), icon: History },
    ],
    [t]
  );

  const inWorkoutFlow = activeTab === 'exercise' || isInProgress || Boolean(celebrationSummary);

  function handleSelectExerciseFromHome(ex) {
    const idx = exercises.findIndex((item) => item.id === ex.id);
    setSelectedExerciseIdx(idx >= 0 ? idx : 0);
    onClearCelebration?.();
    setWorkoutStage('howto');
    onChangeTab?.('exercise');
  }

  function handleBackToMenuFromWorkout() {
    onClearCelebration?.();
    setWorkoutStage('howto');
    onChangeTab?.('home');
  }

  async function handleConfirmExitMidWorkout() {
    onClearCelebration?.();
    setWorkoutStage('howto');
    await onExitWorkoutToMenu?.();
    onChangeTab?.('home');
  }

  function handleNextExerciseFromCelebration() {
    onClearCelebration?.();
    setSelectedExerciseIdx((prev) => (prev + 1) % exercises.length);
    setWorkoutStage('howto');
    onChangeTab?.('exercise');
  }

  return (
    <div className="patient-screen patient-navy-root">
      {/* Top bar shown on Home / My Routine / Progress; hidden inside immersive Workout How-To / Active / Rest / Celebration */}
      {!inWorkoutFlow && (
        <div className="patient-topbar">
          <button
            type="button"
            className="pt-back-btn"
            onClick={onBack}
            aria-label="Switch profile"
          >
            <ChevronLeft size={16} />
            {t('profilesBtn')}
          </button>

          <span className="pt-name">
            {activePatient?.name || 'Member'} • {formatKneeLabel(activePatient?.affectedKnee, t)}
          </span>

          <div className="pt-topbar-right">
            {onToggleLargeText && (
              <button
                type="button"
                className={`header-icon-btn stacked ${touchLargeMode ? 'active' : ''}`}
                onClick={onToggleLargeText}
                aria-pressed={touchLargeMode}
                title="Toggle Extra-Large Text"
                aria-label="Toggle extra-large text"
              >
                <span style={{ fontSize: '12px', fontWeight: 800 }}>Aa</span>
                <span>{t('textSizeLbl')}</span>
              </button>
            )}
            {onOpenGuide && (
              <button
                type="button"
                className="header-icon-btn stacked"
                onClick={onOpenGuide}
                title="How to use cushion pad"
                aria-label="Open pad usage guide"
              >
                <HelpCircle size={14} aria-hidden="true" />
                <span>{t('helpGuideBtn')}</span>
              </button>
            )}
            <button
              type="button"
              className={`pt-audio-btn ${voiceCoachEnabled ? 'active' : ''}`}
              onClick={onToggleVoiceCoach}
              title={voiceCoachEnabled ? 'Turn off Voice Coach' : 'Turn on Voice Coach'}
              aria-label={voiceCoachEnabled ? t('voiceOn') : t('voiceOff')}
              aria-pressed={voiceCoachEnabled}
            >
              <MessageSquareText size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="pt-audio-btn"
              onClick={onToggleAudio}
              aria-label={audioCuesEnabled ? 'Mute sounds' : 'Unmute sounds'}
            >
              {audioCuesEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            {onQuitApp && (
              <button
                type="button"
                className="header-icon-btn stacked"
                onClick={onQuitApp}
                title="Close application"
                aria-label="Exit application"
              >
                <Power size={14} aria-hidden="true" />
                <span>{t('powerLbl')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable workspace content */}
      <main className="patient-scroll-area">
        {activeTab === 'home' && !isInProgress && !celebrationSummary && (
          <PatientHomeView
            activePatient={activePatient}
            exerciseConfig={exerciseConfig}
            patientSessions={patientSessions}
            t={t}
            onSelectExercise={handleSelectExerciseFromHome}
            onApplyPendingPlan={onApplyPendingPlan}
            onDismissPendingPlan={onDismissPendingPlan}
          />
        )}

        {inWorkoutFlow && (
          celebrationSummary || isInProgress || workoutStage === 'active' ? (
            <PatientLiveWorkoutView
              exerciseTitle={currentExercise.title}
              exerciseConfig={exerciseConfig}
              celebrationSummary={celebrationSummary}
              t={t}
              onPauseSession={onPauseSession}
              onResumeSession={onResumeSession}
              onExitToMenu={handleConfirmExitMidWorkout}
              onNextExercise={handleNextExerciseFromCelebration}
              onBackToMenu={handleBackToMenuFromWorkout}
            />
          ) : (
            <PreExerciseHowToView
              exerciseTitle={currentExercise.title}
              exerciseConfig={exerciseConfig}
              t={t}
              onBackToMenu={handleBackToMenuFromWorkout}
              onStartExercise={() => {
                onClearCelebration?.();
                setWorkoutStage('active');
                onStartSession(exerciseConfig);
              }}
            />
          )
        )}

        {activeTab === 'plan' && !isInProgress && !celebrationSummary && (
          <PatientPlanView
            activePatient={activePatient}
            exerciseConfig={exerciseConfig}
            language={language}
            hasDoctorPin={hasDoctorPin}
            onVerifyDoctorPin={onVerifyDoctorPin}
            onResetPinWithRecovery={onResetPinWithRecovery}
            onSavePlan={onSavePlan}
            onSaveProfile={onSaveProfile}
          />
        )}

        {activeTab === 'progress' && !isInProgress && !celebrationSummary && (
          <PatientProgressView
            activePatient={activePatient}
            patientSessions={patientSessions}
            selectedSessionDetail={selectedSessionDetail}
            language={language}
            onSelectSession={onSelectSession}
            onClearSelectedSession={onClearSelectedSession}
          />
        )}
      </main>

      {/* Bottom tab bar when browsing Home / My Routine / Progress */}
      {!inWorkoutFlow && (
        <nav className="bottom-tab-bar" aria-label="Home user navigation">
          {PATIENT_TABS.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                className={`tab-btn ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  onClearSelectedSession?.();
                  if (id === 'exercise') {
                    onClearCelebration?.();
                    setWorkoutStage('howto');
                  }
                  onChangeTab?.(id);
                }}
              >
                <Icon size={17} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
