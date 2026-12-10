import React, { useMemo, useState } from 'react';
import {
  BluetoothSearching,
  Check,
  CheckCircle2,
  Play,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useTelemetry } from '../../context/TelemetryContext.jsx';
import { formatKneeLabel } from '../../core/config/presets.js';
import { connectPreferredHardwarePad } from '../../services/blePadClient.js';

function KneePressIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path
        d="M7 11 L15 21 L29 21"
        stroke="#22C55E"
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="15" cy="21" r="3.2" fill="#86EFAC" />
      <rect x="11" y="26.5" width="12" height="4.5" rx="2.25" fill="#38BDF8" />
    </svg>
  );
}

export function buildPrescribedExercises(activePatient, exerciseConfig, t) {
  const reps = Number(exerciseConfig?.repetitions || 5);
  const rawKnee = activePatient?.affectedKnee || 'Right Knee';
  const volumeText = t('repsSetsLine', { reps, sets: 1 });

  if (rawKnee === 'Both Knees' || rawKnee === 'Bilateral') {
    return [
      {
        id: 'knee-press-right',
        title: t('exerciseKneePressSide', { side: t('kneeRight') }),
        volumeText,
      },
      {
        id: 'knee-press-left',
        title: t('exerciseKneePressSide', { side: t('kneeLeft') }),
        volumeText,
      },
    ];
  }

  return [
    {
      id: 'knee-press-primary',
      title: t('exerciseKneePress'),
      volumeText,
    },
  ];
}

export default function PatientHomeView({
  activePatient,
  exerciseConfig,
  patientSessions = [],
  t,
  onSelectExercise,
  onApplyPendingPlan,
  onDismissPendingPlan,
}) {
  const { sensorPacket } = useTelemetry(exerciseConfig);
  const [connectingPad, setConnectingPad] = useState(false);
  const [padConnectErr, setPadConnectErr] = useState('');

  async function handleConnectPadClick() {
    if (connectingPad) return;
    setConnectingPad(true);
    setPadConnectErr('');
    try {
      const res = await connectPreferredHardwarePad({ baudRate: 115200 });
      if (!res?.ok) {
        setPadConnectErr(res?.message || 'Pad not found.');
      }
    } catch (err) {
      setPadConnectErr(err?.message || 'Failed to connect pad.');
    } finally {
      setConnectingPad(false);
    }
  }

  const todayCompletedCount = useMemo(() => {
    const todayStr = new Date().toLocaleDateString('en-CA');
    return patientSessions.filter(
      (s) =>
        s.completionStatus === 'completed' &&
        s.startedAt &&
        new Date(s.startedAt).toLocaleDateString('en-CA') === todayStr
    ).length;
  }, [patientSessions]);

  const exercises = useMemo(
    () => buildPrescribedExercises(activePatient, exerciseConfig, t),
    [activePatient, exerciseConfig, t]
  );

  const sensorReady =
    sensorPacket?.connected &&
    sensorPacket?.valid &&
    typeof sensorPacket?.pressureKpa === 'number';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div className="today-header-row">
        <div>
          <h1 className="today-title">{t('todaysExercises')}</h1>
          <div style={{ fontSize: 'var(--font-xs)', color: '#cbd5e1', fontWeight: 600 }}>
            {t('hiMember', { name: activePatient?.name || 'Guest' })} •{' '}
            {formatKneeLabel(activePatient?.affectedKnee, t)}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 }}>
          <span
            className="badge"
            style={{
              background: sensorReady ? 'rgba(34, 197, 94, 0.18)' : 'rgba(249, 115, 22, 0.18)',
              color: sensorReady ? '#86efac' : '#fed7aa',
              border: `1px solid ${sensorReady ? '#22c55e' : '#f97316'}`,
            }}
          >
            {sensorReady ? <Wifi size={12} aria-hidden="true" /> : <WifiOff size={12} aria-hidden="true" />}
            {sensorReady ? t('padReady') : t('sensorOffline')}
          </span>
          {!sensorReady && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: '34px', padding: '0 8px' }}
              disabled={connectingPad}
              onClick={handleConnectPadClick}
            >
              <BluetoothSearching size={12} aria-hidden="true" />
              {connectingPad ? 'Connecting...' : 'Connect Pad'}
            </button>
          )}
        </div>
      </div>

      {padConnectErr && (
        <div className="alert-banner" role="alert">
          <span>{padConnectErr}</span>
        </div>
      )}

      {activePatient?.pendingConfig && (
        <section
          className="card"
          aria-label="New routine from physiotherapist"
          style={{ borderColor: '#22c55e' }}
        >
          <div style={{ fontSize: 'var(--font-xs)', fontWeight: 700, color: '#e2e8f0' }}>
            New Routine from {activePatient.pendingConfig.updatedBy || 'Physiotherapist'}:{' '}
            <strong>
              {activePatient.pendingConfig.repetitions} reps • Hold {activePatient.pendingConfig.holdDurationSec}s
            </strong>
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-success btn-sm"
              onClick={() => onApplyPendingPlan?.(activePatient.id)}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              Apply New Routine
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onDismissPendingPlan?.(activePatient.id)}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      <div className="today-ex-list">
        {exercises.map((ex, idx) => {
          const isDoneToday = todayCompletedCount > idx;
          return (
            <article key={ex.id} className="today-ex-card">
              <div className="today-ex-icon-box">
                <KneePressIcon />
              </div>
              <div className="today-ex-info">
                <div className="today-ex-name">{ex.title}</div>
                <div className="today-ex-vol">{ex.volumeText}</div>
              </div>
              {isDoneToday ? (
                <button
                  type="button"
                  className="today-ex-done-badge"
                  onClick={() => onSelectExercise(ex)}
                  aria-label={`${ex.title} completed — tap to do again`}
                >
                  <Check size={14} aria-hidden="true" />
                  {t('doneBadge')}
                </button>
              ) : (
                <button
                  type="button"
                  className="today-ex-start-btn"
                  onClick={() => onSelectExercise(ex)}
                >
                  <Play size={15} aria-hidden="true" />
                  {t('startBtn')}
                </button>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
