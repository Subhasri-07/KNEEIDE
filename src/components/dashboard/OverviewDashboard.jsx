import React, { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Sliders,
  Users,
} from 'lucide-react';
import { useTelemetry } from '../../context/TelemetryContext.jsx';
import { formatKneeLabel } from '../../core/config/presets.js';
import { SESSION_PHASES } from '../../core/monitoring/repetitionCounter.js';

export default function OverviewDashboard({
  activePatient,
  exerciseConfig,
  sessions,
  patientsCount,
  onNavigate,
  onQuickStartSession,
}) {
  const { sensorPacket, sessionSnapshot } = useTelemetry(exerciseConfig);
  const sessionPhase = sessionSnapshot?.phase || SESSION_PHASES.IDLE;

  const recentSessions = useMemo(
    () =>
      [...sessions]
        .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
        .slice(0, 5),
    [sessions]
  );

  const completedCount = sessions.filter((s) => s.completionStatus === 'completed').length;

  const isSessionActive =
    sessionPhase === SESSION_PHASES.ACTIVE_REP ||
    sessionPhase === SESSION_PHASES.RESTING ||
    sessionPhase === SESSION_PHASES.PAUSED;

  const hasTargetOwner = Boolean(activePatient || exerciseConfig.patientId || exerciseConfig.patientName);
  const canStart = Boolean(hasTargetOwner && onQuickStartSession);
  const displayName = activePatient?.name || exerciseConfig.patientName || exerciseConfig.patientId || 'Unassigned';
  const displaySub = activePatient
    ? `${activePatient.patientCode} • ${formatKneeLabel(activePatient.affectedKnee)}`
    : exerciseConfig.patientId
      ? `Manual ID: ${exerciseConfig.patientId}`
      : 'Select a household profile';

  const isSim = sensorPacket?.source !== 'hardware';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <div className="alert-banner" role="note">
        <AlertTriangle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>
          {isSim ? (
            <>
              <strong>Simulated Sensor Active:</strong> Stage 1 readings are simulated (`0–40 kPa` model) and not clinically validated.
            </>
          ) : (
            <>
              <strong>Hardware Sensor Active:</strong> Receiving live ESP32-C3 packets (`0–40 kPa`).
            </>
          )}
        </span>
      </div>

      <section className="grid-kpi" aria-label="System Key Metrics">
        <div className="kpi-card">
          <div className="kpi-label">Selected Profile</div>
          <div className="kpi-value" style={{ fontSize: 'var(--font-md)' }}>
            {displayName}
          </div>
          <div className="kpi-meta">{displaySub}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Target Band</div>
          <div className="kpi-value">
            {exerciseConfig.minPressure}–{exerciseConfig.maxPressure} kPa
          </div>
          <div className="kpi-meta">
            {exerciseConfig.holdDurationSec}s hold × {exerciseConfig.repetitions} reps
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Live Cushion</div>
          <div className="kpi-value">
            {sensorPacket?.connected &&
            sensorPacket?.valid &&
            typeof sensorPacket?.pressureKpa === 'number'
              ? `${sensorPacket.pressureKpa.toFixed(1)} kPa`
              : 'Offline'}
          </div>
          <div className="kpi-meta">
            {isSim ? 'Simulator' : 'BLE / Serial Hardware'}
            {typeof sensorPacket?.batteryPct === 'number' && ` • Bat ${sensorPacket.batteryPct}%`}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Workouts / Profiles</div>
          <div className="kpi-value">{sessions.length}</div>
          <div className="kpi-meta">
            {completedCount} completed • {patientsCount} profiles
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Activity size={15} aria-hidden="true" />
            Quick Setup Actions
          </h2>
        </div>

        <div className="btn-row">
          {isSessionActive ? (
            <button
              type="button"
              className="btn btn-success btn-sm"
              onClick={() => onNavigate('monitoring')}
            >
              <Activity size={14} aria-hidden="true" />
              Active Session
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!canStart}
              onClick={() => canStart && onQuickStartSession()}
              title={!hasTargetOwner ? 'Select a household profile first' : 'Start exercise session'}
            >
              <Activity size={14} aria-hidden="true" />
              {canStart ? 'Start Session' : 'Select Profile First'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('monitoring')}
          >
            Live Monitor
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('config')}
          >
            <Sliders size={14} aria-hidden="true" />
            Config
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('patients')}
          >
            <Users size={14} aria-hidden="true" />
            Profiles
          </button>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <CalendarClock size={15} aria-hidden="true" />
            Recent Household Sessions
          </h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('history')}
          >
            All <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>

        {recentSessions.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--font-xs)' }}>
            No sessions recorded yet.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Reps</th>
                  <th>Avg kPa</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentSessions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.patientName}</strong>
                      <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                        {new Date(s.startedAt).toLocaleString()}
                      </div>
                    </td>
                    <td>
                      {s.completedReps}/{s.totalRepsPrescribed}
                    </td>
                    <td>{typeof s.avgPressure === 'number' ? `${s.avgPressure} kPa` : '—'}</td>
                    <td>
                      <span
                        className={`badge ${
                          s.completionStatus === 'completed' ? 'badge-active' : 'badge-paused'
                        }`}
                      >
                        <CheckCircle2 size={11} aria-hidden="true" />
                        {s.completionStatus === 'completed' ? 'Done' : 'Partial'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
