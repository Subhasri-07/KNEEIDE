import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BatteryCharging,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Pause,
  Play,
  Square,
  Timer,
  WifiOff,
} from 'lucide-react';
import { useTelemetry } from '../../context/TelemetryContext.jsx';
import { HARDWARE_SENSOR_LIMITS } from '../../core/config/presets.js';
import { FEEDBACK_COLORS } from '../../core/monitoring/feedbackLogic.js';
import { SESSION_PHASES } from '../../core/monitoring/repetitionCounter.js';
import PressureChart from './PressureChart.jsx';
import SimulatorControls from './SimulatorControls.jsx';

function StatusIcon({ iconKey }) {
  if (iconKey === 'check') return <CheckCircle2 size={20} aria-hidden="true" style={{ flexShrink: 0 }} />;
  if (iconKey === 'up') return <ArrowUp size={20} aria-hidden="true" style={{ flexShrink: 0 }} />;
  if (iconKey === 'down') return <ArrowDown size={20} aria-hidden="true" style={{ flexShrink: 0 }} />;
  return <WifiOff size={20} aria-hidden="true" style={{ flexShrink: 0 }} />;
}

export default function LiveMonitoring({
  exerciseConfig,
  showSimControls = true,
  onToggleSimControls,
  onStartSession,
  onPauseSession,
  onResumeSession,
  onEndSession,
  onGoToConfig,
}) {
  const {
    sensorPacket,
    simStatus,
    sessionSnapshot,
    liveChartPoints,
    tareOffsetKpa,
    feedback,
    store,
  } = useTelemetry(exerciseConfig);

  const [confirmEnd, setConfirmEnd] = useState(false);
  const [startError, setStartError] = useState('');

  useEffect(() => {
    store.setRecordChartPoints(true);
    return () => store.setRecordChartPoints(false);
  }, [store]);

  const phase = sessionSnapshot?.phase || SESSION_PHASES.IDLE;
  const isRunning = phase === SESSION_PHASES.ACTIVE_REP || phase === SESSION_PHASES.RESTING;
  const isPaused = phase === SESSION_PHASES.PAUSED;
  const isInProgress = isRunning || isPaused;
  const isResting = phase === SESSION_PHASES.RESTING;
  const isPausedDuringRest = Boolean(isPaused && sessionSnapshot?.rep?.wasResting);

  const activeCfg = isInProgress && sessionSnapshot?.config ? sessionSnapshot.config : exerciseConfig;

  const rep = sessionSnapshot?.rep || {
    currentRep: 0,
    totalReps: activeCfg.repetitions,
    completedReps: 0,
    remainingReps: activeCfg.repetitions,
    restRemainingSec: 0,
    restDurationSec: activeCfg.restDurationSec,
  };
  const hold = sessionSnapshot?.hold || {
    remainingSec: activeCfg.holdDurationSec,
    targetHoldSec: activeCfg.holdDurationSec,
    progressPct: 0,
  };

  useEffect(() => {
    if (!isInProgress) setConfirmEnd(false);
  }, [isInProgress]);

  useEffect(() => {
    if (!confirmEnd) return undefined;
    const t = setTimeout(() => setConfirmEnd(false), 5000);
    return () => clearTimeout(t);
  }, [confirmEnd]);

  const pressureAvailable =
    sensorPacket?.connected &&
    sensorPacket?.valid &&
    typeof sensorPacket?.pressureKpa === 'number';

  const maxGaugeScale = HARDWARE_SENSOR_LIMITS.MAX_KPA;
  const minZonePct = Math.min(100, (activeCfg.minPressure / maxGaugeScale) * 100);
  const maxZonePct = Math.min(100, (activeCfg.maxPressure / maxGaugeScale) * 100);
  const currentFillPct = pressureAvailable
    ? Math.min(100, (sensorPacket.pressureKpa / maxGaugeScale) * 100)
    : 0;

  const gaugeColorMap = {
    [FEEDBACK_COLORS.GREEN]: '#15803d',
    [FEEDBACK_COLORS.RED]: '#b91c1c',
    [FEEDBACK_COLORS.YELLOW]: '#b45309',
    [FEEDBACK_COLORS.GREY]: '#475569',
  };

  function handleEndClick() {
    if (!confirmEnd) {
      setConfirmEnd(true);
      return;
    }
    setConfirmEnd(false);
    onEndSession();
  }

  function handleStartClick() {
    if (!activeCfg.patientId && !activeCfg.patientName) {
      setStartError('Select a household profile or configure a member ID in Config first.');
      return;
    }
    setStartError('');
    setConfirmEnd(false);
    onStartSession(activeCfg);
  }

  const circleVal = !pressureAvailable && isInProgress
    ? '---'
    : isResting || isPausedDuringRest
      ? rep.restRemainingSec
      : isInProgress
        ? hold.remainingSec
        : activeCfg.holdDurationSec;
  const circleLbl = !pressureAvailable && isInProgress
    ? 'No Pad'
    : isResting
      ? 'Rest'
      : isPausedDuringRest
        ? 'Rest Paused'
        : isPaused
          ? 'Paused'
          : 'Hold';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {startError && (
        <div className="error-banner" role="alert">
          <span>{startError}</span>
          {onGoToConfig && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onGoToConfig}>
              Open Config
            </button>
          )}
        </div>
      )}

      {/* Color-blind safe + WCAG AA Feedback Banner */}
      <section
        className={`feedback-banner color-${feedback.color}`}
        aria-label="Live Patient Pressure Feedback"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }} aria-live="polite">
          <StatusIcon iconKey={feedback.iconKey} />
          <div style={{ minWidth: 0 }}>
            <div className="feedback-state-tag">
              {isResting
                ? 'REST PERIOD'
                : isPausedDuringRest
                  ? 'REST PAUSED'
                  : isPaused
                    ? 'PAUSED'
                    : feedback.shortLabel}
            </div>
            <div className="feedback-instruction">
              {isResting
                ? `Rest & Relax — Next Rep in ${rep.restRemainingSec}s`
                : isPausedDuringRest
                  ? `Rest Paused (${rep.restRemainingSec}s remaining)`
                  : isPaused
                    ? 'Session Paused'
                    : feedback.instruction}
            </div>
            <div style={{ fontSize: 'var(--font-xs)', fontWeight: 600 }}>
              {activeCfg.patientName || activeCfg.patientId || 'No Member'} • Target:{' '}
              {activeCfg.minPressure}–{activeCfg.maxPressure} kPa
              {tareOffsetKpa > 0 && ` • Zero -${tareOffsetKpa}`}
              {typeof sensorPacket?.batteryPct === 'number' && ` • Bat ${sensorPacket.batteryPct}%`}
            </div>
          </div>
        </div>

        <div className="pressure-readout-box">
          <div className="pressure-number">
            {pressureAvailable ? sensorPacket.pressureKpa.toFixed(1) : '---'}
            <span className="pressure-unit">{pressureAvailable ? 'kPa' : ''}</span>
          </div>
        </div>
      </section>

      {/* Hold Timer + Rep Counter + Session Controls */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Timer size={15} aria-hidden="true" />
            {isResting || isPausedDuringRest ? 'Rest Timer' : 'Hold Timer'} &amp; Reps
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {typeof sensorPacket?.batteryPct === 'number' && (
              <span className="badge badge-idle">
                <BatteryCharging size={11} aria-hidden="true" /> {sensorPacket.batteryPct}%
              </span>
            )}
            <span style={{ fontSize: 'var(--font-xs)', fontWeight: 700, color: 'var(--text-secondary)' }}>
              <Clock size={12} aria-hidden="true" style={{ verticalAlign: 'text-bottom' }} />{' '}
              {isInProgress
                ? `${sessionSnapshot?.sessionRemainingSec ?? activeCfg.sessionDurationSec}s left`
                : `${activeCfg.sessionDurationSec}s limit`}
            </span>
          </div>
        </div>

        <div className="hold-countdown-card">
          <div
            className={`hold-timer-circle ${
              isResting || isPausedDuringRest
                ? 'resting'
                : isRunning && feedback.isAcceptable
                  ? 'holding'
                  : ''
            }`}
          >
            <div>
              <div className="hold-timer-value">{circleVal}</div>
              <div className="hold-timer-label">{circleLbl}</div>
            </div>
          </div>

          <div className="rep-stats-grid" style={{ flex: 1 }}>
            <div className="rep-stat-tile">
              <div className="kpi-label">Current Rep</div>
              <div className="rep-stat-num">
                {isInProgress ? rep.currentRep : 0} / {rep.totalReps}
              </div>
            </div>
            <div className="rep-stat-tile">
              <div className="kpi-label">Completed</div>
              <div className="rep-stat-num" style={{ color: 'var(--green)' }}>
                {isInProgress ? rep.completedReps : 0}
              </div>
            </div>
            <div className="rep-stat-tile">
              <div className="kpi-label">Remaining</div>
              <div className="rep-stat-num">{isInProgress ? rep.remainingReps : rep.totalReps}</div>
            </div>
            <div className="rep-stat-tile">
              <div className="kpi-label">Hold / Rest</div>
              <div className="rep-stat-num">
                {activeCfg.holdDurationSec}s / {activeCfg.restDurationSec}s
              </div>
            </div>
          </div>
        </div>

        <div
          className="pressure-gauge-track"
          role="progressbar"
          aria-label="Pressure gauge bar"
          aria-valuemin={0}
          aria-valuemax={maxGaugeScale}
          aria-valuenow={pressureAvailable ? Math.round(sensorPacket.pressureKpa) : 0}
        >
          <div
            className="pressure-gauge-fill"
            style={{
              width: `${currentFillPct}%`,
              backgroundColor: gaugeColorMap[feedback.color] || '#475569',
            }}
          />
          <div
            className="pressure-gauge-zone"
            style={{
              left: `${minZonePct}%`,
              width: `${Math.max(3, maxZonePct - minZonePct)}%`,
            }}
          />
        </div>
        <div className="gauge-scale-labels" aria-hidden="true">
          <span>0</span>
          <span style={{ color: 'var(--green)' }}>
            Target: {activeCfg.minPressure}–{activeCfg.maxPressure} kPa
          </span>
          <span>{maxGaugeScale} kPa</span>
        </div>

        <div className="btn-row">
          {!isInProgress && (
            <button
              type="button"
              className="btn btn-success btn-sm"
              style={{ flex: 1 }}
              onClick={handleStartClick}
            >
              <Play size={14} aria-hidden="true" /> Start Session
            </button>
          )}
          {isRunning && (
            <button
              type="button"
              className="btn btn-warning btn-sm"
              style={{ flex: 1 }}
              onClick={() => {
                setConfirmEnd(false);
                onPauseSession();
              }}
            >
              <Pause size={14} aria-hidden="true" /> Pause
            </button>
          )}
          {isPaused && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ flex: 1 }}
              onClick={() => {
                setConfirmEnd(false);
                onResumeSession();
              }}
            >
              <Play size={14} aria-hidden="true" /> Resume
            </button>
          )}
          {isInProgress && (
            <>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                style={{ flex: 1 }}
                onClick={handleEndClick}
              >
                <Square size={14} aria-hidden="true" />
                {confirmEnd ? 'Confirm End?' : 'End Session'}
              </button>
              {confirmEnd && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmEnd(false)}
                >
                  Cancel
                </button>
              )}
            </>
          )}
          {!isInProgress && pressureAvailable && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => (tareOffsetKpa > 0 ? store.clearTare() : store.tareCurrentPressure())}
            >
              {tareOffsetKpa > 0 ? `Zero (-${tareOffsetKpa})` : 'Zero Pad'}
            </button>
          )}
          {onToggleSimControls && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onToggleSimControls}
              title={showSimControls ? 'Hide simulator tools' : 'Show simulator tools'}
            >
              {showSimControls ? <EyeOff size={14} /> : <Eye size={14} />}
              {showSimControls ? 'Hide Sim' : 'Show Sim'}
            </button>
          )}
        </div>
      </section>

      {!pressureAvailable && (
        <div className="alert-banner" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            {isInProgress
              ? 'Sensor disconnected. Session & hold timers paused (hold resets after 2.5s drop).'
              : 'Sensor disconnected. Reconnect pad or simulator before starting.'}
          </span>
        </div>
      )}

      {/* Real-time Chart.js Pressure Graph */}
      <section className="card">
        <PressureChart
          dataPoints={liveChartPoints}
          minPressure={activeCfg.minPressure}
          maxPressure={activeCfg.maxPressure}
          title="Real-Time Pressure vs. Target Zone"
          ariaLabel="Live monitoring pressure chart"
        />
      </section>

      {showSimControls && (
        <SimulatorControls
          simStatus={simStatus}
          currentPressureKpa={sensorPacket?.pressureKpa ?? null}
          minPressure={activeCfg.minPressure}
          maxPressure={activeCfg.maxPressure}
          onSetPressure={(p) => store.sensor.setTargetPressure(p)}
          onSetMode={(m) => store.sensor.setMode(m)}
          onSetConnected={(c) => store.sensor.setConnected(c)}
          onSetForceInvalid={(v) => store.sensor.setForceInvalid(v)}
          onSetInstantResponse={(v) => store.sensor.setInstantResponse(v)}
        />
      )}
    </div>
  );
}
