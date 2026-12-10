import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  CheckCircle2,
  ChevronLeft,
  Home,
  Play,
  SkipForward,
  WifiOff,
} from 'lucide-react';
import { FEEDBACK_STATES } from '../../core/monitoring/feedbackLogic.js';
import { HOLD_TIMER_STATUS } from '../../core/monitoring/holdTimer.js';
import { SESSION_PHASES } from '../../core/monitoring/repetitionCounter.js';
import { useTelemetry } from '../../context/TelemetryContext.jsx';

const TARGET_LINE_PCT = 62;

function computeTubeFillPct(pressureKpa, minPressure, maxPressure) {
  if (typeof pressureKpa !== 'number' || !Number.isFinite(pressureKpa) || pressureKpa <= 0) {
    return 0;
  }
  const minP = Math.max(1, Number(minPressure) || 12);
  const maxP = Math.max(minP + 2, Number(maxPressure) || 25);
  if (pressureKpa <= minP) {
    return Math.min(TARGET_LINE_PCT, Math.max(0, (pressureKpa / minP) * TARGET_LINE_PCT));
  }
  const aboveRatio = (pressureKpa - minP) / Math.max(4, maxP - minP);
  return Math.min(100, TARGET_LINE_PCT + aboveRatio * (100 - TARGET_LINE_PCT));
}

function CircularProgressRing({ valuePct, centerValue, centerLabel, ariaLabel }) {
  const clamped = Math.max(0, Math.min(100, Number(valuePct) || 0));
  return (
    <div className="progress-ring-wrapper">
      <progress
        value={clamped}
        max={100}
        aria-label={ariaLabel}
        aria-valuetext={`${centerValue} ${centerLabel}`}
        className="progress-ring"
        style={{ '--ring-value': clamped }}
      />
      <div className="progress-ring-inner" aria-hidden="true">
        <div className="progress-ring-num">{centerValue}</div>
        <div className="progress-ring-lbl">{centerLabel}</div>
      </div>
    </div>
  );
}

export default function PatientLiveWorkoutView({
  exerciseTitle,
  exerciseConfig,
  celebrationSummary = null,
  t,
  onPauseSession,
  onResumeSession,
  onExitToMenu,
  onNextExercise,
  onBackToMenu,
}) {
  const { sensorPacket, sessionSnapshot, feedback, store } = useTelemetry(exerciseConfig);

  const [repDoneFlash, setRepDoneFlash] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const prevCompletedRef = useRef(0);
  const prevRepIndexRef = useRef(1);
  const reachedTargetInRepRef = useRef(false);
  const flashTimerRef = useRef(null);
  const leaveDialogRef = useRef(null);

  const phase = sessionSnapshot?.phase || SESSION_PHASES.IDLE;
  const activeCfg = sessionSnapshot?.config || exerciseConfig;
  const rep = sessionSnapshot?.rep || {
    currentRep: 1,
    totalReps: activeCfg.repetitions,
    completedReps: 0,
    remainingReps: activeCfg.repetitions,
    restRemainingSec: 0,
    restDurationSec: activeCfg.restDurationSec,
  };
  const hold = sessionSnapshot?.hold || {
    status: HOLD_TIMER_STATUS.IDLE,
    remainingSec: activeCfg.holdDurationSec,
    progressPct: 0,
    elapsedMs: 0,
  };

  const pressureAvailable =
    sensorPacket?.connected &&
    sensorPacket?.valid &&
    typeof sensorPacket?.pressureKpa === 'number';
  const pressureKpa = pressureAvailable ? sensorPacket.pressureKpa : 0;
  const idleThreshold = Math.max(1.5, Number(activeCfg.minPressure || 12) * 0.2);

  // Sync native <dialog> for Exit confirmation
  useEffect(() => {
    const dlg = leaveDialogRef.current;
    if (!dlg) return;
    if (showLeaveModal) {
      if (dlg.open) dlg.close();
      dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [showLeaveModal]);

  // Clear timers on unmount
  useEffect(() => () => clearTimeout(flashTimerRef.current), []);

  // Detect rep completion to display State 5 ("Well done! Now relax your leg") smoothly before Rest timer
  useEffect(() => {
    if (phase === SESSION_PHASES.IDLE) {
      prevCompletedRef.current = 0;
      reachedTargetInRepRef.current = false;
      setRepDoneFlash(false);
      return;
    }
    if (rep.completedReps > prevCompletedRef.current && rep.completedReps < rep.totalReps) {
      prevCompletedRef.current = rep.completedReps;
      reachedTargetInRepRef.current = false;
      setRepDoneFlash(true);
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setRepDoneFlash(false), 1800);
    }
  }, [phase, rep.completedReps, rep.totalReps]);

  // Track dropped-below-target-early within current rep
  if (prevRepIndexRef.current !== rep.currentRep) {
    prevRepIndexRef.current = rep.currentRep;
    reachedTargetInRepRef.current = false;
  }
  if (phase === SESSION_PHASES.ACTIVE_REP) {
    if (feedback.isAcceptable || hold.elapsedMs > 0) {
      reachedTargetInRepRef.current = true;
    } else if (pressureAvailable && pressureKpa < idleThreshold) {
      reachedTargetInRepRef.current = false;
    }
  }

  function handleMenuButtonClick() {
    if (celebrationSummary) {
      onBackToMenu?.();
      return;
    }
    if (
      phase === SESSION_PHASES.ACTIVE_REP ||
      phase === SESSION_PHASES.RESTING ||
      phase === SESSION_PHASES.PAUSED
    ) {
      onPauseSession?.();
      setShowLeaveModal(true);
      return;
    }
    onBackToMenu?.();
  }

  function handleKeepGoing() {
    setShowLeaveModal(false);
    if (phase === SESSION_PHASES.PAUSED) {
      onResumeSession?.();
    }
  }

  async function handleConfirmMainMenu() {
    setShowLeaveModal(false);
    await onExitToMenu?.();
  }

  // Celebration Summary Screen
  if (celebrationSummary) {
    const bestHoldSec = Number(
      celebrationSummary.bestHoldSec ??
        (celebrationSummary.completedReps > 0
          ? celebrationSummary.prescribedHoldDurationSec
          : 0)
    );
    return (
      <div className="workout-stage-shell">
        <div className="workout-stage-header">
          <button type="button" className="navy-menu-btn" onClick={onBackToMenu}>
            <ChevronLeft size={16} aria-hidden="true" />
            {t('backMenuBtn')}
          </button>
          <h2 className="workout-stage-title">{exerciseTitle}</h2>
          <div style={{ width: '76px', flexShrink: 0 }} aria-hidden="true" />
        </div>

        <section className="celebrate-card" aria-label={t('celebrateTitle')}>
          <div className="coach-state-icon green">
            <Award size={28} aria-hidden="true" />
          </div>
          <h1 className="coach-title">{t('celebrateTitle')}</h1>

          <div className="celebrate-stats-grid">
            <div className="celebrate-stat-box">
              <div className="celebrate-stat-val">{celebrationSummary.completedReps}</div>
              <div className="celebrate-stat-lbl">{t('statRepsLbl')}</div>
            </div>
            <div className="celebrate-stat-box">
              <div className="celebrate-stat-val">1</div>
              <div className="celebrate-stat-lbl">{t('statSetsLbl')}</div>
            </div>
            <div className="celebrate-stat-box">
              <div className="celebrate-stat-val">{bestHoldSec}s</div>
              <div className="celebrate-stat-lbl">{t('statBestHoldLbl')}</div>
            </div>
          </div>

          <div className="saved-physio-pill">
            <CheckCircle2 size={14} aria-hidden="true" />
            {t('savedForPhysioBadge')}
          </div>

          <div className="btn-row" style={{ width: '100%', maxWidth: '380px', marginTop: '2px' }}>
            <button
              type="button"
              className="btn btn-success btn-sm"
              style={{ flex: 1 }}
              onClick={onNextExercise}
            >
              <Play size={15} aria-hidden="true" />
              {t('nextExerciseBtn')}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ flex: 1 }}
              onClick={onBackToMenu}
            >
              <Home size={15} aria-hidden="true" />
              {t('mainMenuBtn')}
            </button>
          </div>
        </section>
      </div>
    );
  }

  const displayRepNum = Math.min(
    rep.totalReps,
    Math.max(1, rep.currentRep || rep.completedReps + 1)
  );
  const currentDotIdx = rep.completedReps >= rep.totalReps ? -1 : rep.completedReps;

  const isRestingScreen = phase === SESSION_PHASES.RESTING && !repDoneFlash;

  // Determine 5 Active States (plus Rest / Offline)
  let fillPct = computeTubeFillPct(pressureKpa, activeCfg.minPressure, activeCfg.maxPressure);
  let fillColor = '#F97316';
  let coachTone = '';
  let stateMode = 'idle';

  if (repDoneFlash) {
    stateMode = 'rep_done';
    fillPct = 100;
    fillColor = '#22C55E';
    coachTone = 'tone-green';
  } else if (!pressureAvailable) {
    stateMode = 'offline';
    fillPct = 0;
    fillColor = '#64748B';
    coachTone = '';
  } else if (feedback.isAcceptable || hold.status === HOLD_TIMER_STATUS.HOLDING) {
    stateMode = 'holding';
    fillColor = '#22C55E';
    coachTone = 'tone-green';
  } else if (feedback.state === FEEDBACK_STATES.HIGH) {
    stateMode = 'too_hard';
    fillColor = '#F97316';
    coachTone = 'tone-coral';
  } else if (reachedTargetInRepRef.current) {
    stateMode = 'dropped';
    fillColor = '#F97316';
    coachTone = 'tone-coral';
  } else if (pressureKpa >= idleThreshold) {
    stateMode = 'rising';
    fillColor = '#F97316';
    coachTone = 'tone-coral';
  } else {
    stateMode = 'idle';
    fillColor = '#F97316';
    coachTone = '';
  }

  const totalRestSec = Math.max(1, Number(rep.restDurationSec || activeCfg.restDurationSec || 1));
  const restPct = Math.round((Math.max(0, rep.restRemainingSec) / totalRestSec) * 100);
  const leaveSubtitle =
    rep.completedReps === 1
      ? t('leaveSubtitleOne')
      : t('leaveSubtitleMany', { n: rep.completedReps });

  return (
    <div className="workout-stage-shell">
      {/* Top header: <- Menu (left) + Rep X of Y & circular dots (right) */}
      <div className="workout-stage-header">
        <button type="button" className="navy-menu-btn" onClick={handleMenuButtonClick}>
          <ChevronLeft size={16} aria-hidden="true" />
          {t('backMenuBtn')}
        </button>

        <div className="rep-header-right">
          <div className="rep-counter-text">
            {t('repXofY', { x: displayRepNum, y: rep.totalReps })}
          </div>
          <div className="rep-dots-row" aria-label={`Repetition progress: ${rep.completedReps} of ${rep.totalReps} completed`}>
            {Array.from({ length: rep.totalReps }, (_, idx) => {
              const cls =
                idx < rep.completedReps
                  ? 'done'
                  : idx === currentDotIdx
                    ? 'current'
                    : '';
              return <span key={idx} className={`rep-dot ${cls}`} />;
            })}
          </div>
        </div>
      </div>

      {/* Rest Screen between reps */}
      {isRestingScreen ? (
        <section className="rest-card" aria-live="polite">
          <CircularProgressRing
            valuePct={restPct}
            centerValue={rep.restRemainingSec}
            centerLabel={t('secondsUnit')}
            ariaLabel="Rest countdown"
          />
          <h2 className="coach-title">{t('restBreatheTitle')}</h2>
          <p className="coach-subtitle">{t('restNextSoonSub')}</p>
          <button
            type="button"
            className="btn btn-success btn-sm"
            style={{ minWidth: '150px', marginTop: '2px' }}
            onClick={() => store.skipRest()}
          >
            <SkipForward size={15} aria-hidden="true" />
            {t('startNowBtn')}
          </button>
        </section>
      ) : (
        /* Split Panel: Vertical Target Tube Gauge (Left) + 5 Smooth Coaching States (Right) */
        <div className="active-ex-grid">
          <div className="vtube-panel">
            <div
              className="vtube-track"
              role="progressbar"
              aria-label="Knee press effort gauge"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(fillPct)}
            >
              <div
                className="vtube-fill"
                style={{ height: `${fillPct}%`, backgroundColor: fillColor }}
              />
              <div
                className="vtube-target-line"
                style={{ bottom: `${TARGET_LINE_PCT}%` }}
                aria-hidden="true"
              />
              <span
                className="vtube-target-tag"
                style={{ bottom: `${TARGET_LINE_PCT}%` }}
                aria-hidden="true"
              >
                {t('targetLineLbl')}
              </span>
            </div>
          </div>

          <div className={`active-coach-card ${coachTone}`} aria-live="polite">
            {stateMode === 'holding' && (
              <>
                <CircularProgressRing
                  valuePct={hold.progressPct}
                  centerValue={hold.remainingSec}
                  centerLabel={t('secondsUnit')}
                  ariaLabel="Hold countdown"
                />
                <h2 className="coach-title">{t('stateHoldSub')}</h2>
              </>
            )}

            {stateMode === 'rep_done' && (
              <>
                <div className="coach-state-icon green">
                  <Check size={28} strokeWidth={3} aria-hidden="true" />
                </div>
                <h2 className="coach-title">{t('stateRepDoneTitle')}</h2>
                <p className="coach-subtitle">{t('stateRepDoneSub')}</p>
              </>
            )}

            {stateMode === 'rising' && (
              <>
                <div className="coach-state-icon coral">
                  <ArrowUp size={26} aria-hidden="true" />
                </div>
                <h2 className="coach-title">{t('stateRisingTitle')}</h2>
                <p className="coach-subtitle">{t('stateRisingSub')}</p>
              </>
            )}

            {stateMode === 'dropped' && (
              <>
                <div className="coach-state-icon coral">
                  <AlertCircle size={26} aria-hidden="true" />
                </div>
                <h2 className="coach-title">{t('stateDroppedTitle')}</h2>
                <p className="coach-subtitle">{t('stateDroppedSub')}</p>
              </>
            )}

            {stateMode === 'too_hard' && (
              <>
                <div className="coach-state-icon coral">
                  <ArrowDown size={26} aria-hidden="true" />
                </div>
                <h2 className="coach-title">{t('stateTooHardTitle')}</h2>
                <p className="coach-subtitle">{t('stateTooHardSub')}</p>
              </>
            )}

            {stateMode === 'idle' && (
              <>
                <div className="coach-state-icon idle">
                  <ArrowDown size={26} aria-hidden="true" />
                </div>
                <h2 className="coach-title">{t('stateReadyTitle')}</h2>
                <p className="coach-subtitle">{t('stateReadySub')}</p>
              </>
            )}

            {stateMode === 'offline' && (
              <>
                <div className="coach-state-icon idle">
                  <WifiOff size={24} aria-hidden="true" />
                </div>
                <h2 className="coach-title">{t('fbOfflineTitle')}</h2>
                <p className="coach-subtitle">{t('fbOfflineDesc')}</p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Mid-workout Exit Confirmation Dialog */}
      <dialog
        ref={leaveDialogRef}
        className="rehab-dialog patient-dialog"
        style={{ width: 'min(360px, 92vw)' }}
        aria-labelledby="leave-ex-title"
        onCancel={(e) => {
          e.preventDefault();
          handleKeepGoing();
        }}
      >
        <div className="dialog-header">
          <h2 id="leave-ex-title" className="card-title">{t('leaveTitle')}</h2>
        </div>
        <div className="dialog-body">
          <p style={{ fontSize: 'var(--font-sm)', color: '#cbd5e1', fontWeight: 600 }}>
            {leaveSubtitle}
          </p>
        </div>
        <div className="dialog-footer">
          <button
            type="button"
            className="btn btn-success btn-sm"
            autoFocus
            onClick={handleKeepGoing}
          >
            {t('keepGoingBtn')}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleConfirmMainMenu}
          >
            {t('mainMenuBtn')}
          </button>
        </div>
      </dialog>
    </div>
  );
}
