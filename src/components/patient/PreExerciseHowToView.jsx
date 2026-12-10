import React from 'react';
import { ChevronLeft, Play, RotateCcw } from 'lucide-react';
import { useTelemetry } from '../../context/TelemetryContext.jsx';

function SeatedKneePressIllustration() {
  return (
    <svg
      viewBox="0 0 210 160"
      width="100%"
      height="100%"
      style={{ maxHeight: '148px', display: 'block' }}
      aria-label="Illustration showing seated leg pressing down onto a cushion under the knee"
      role="img"
    >
      {/* Floor line */}
      <line x1="12" y1="142" x2="198" y2="142" stroke="#324D78" strokeWidth="3" strokeLinecap="round" />

      {/* Chair / Bench */}
      <rect x="24" y="96" width="54" height="10" rx="4" fill="#475569" />
      <rect x="28" y="106" width="8" height="36" rx="3" fill="#334155" />
      <rect x="64" y="106" width="8" height="36" rx="3" fill="#334155" />
      <rect x="24" y="48" width="10" height="52" rx="4" fill="#475569" />

      {/* Seated person torso + head */}
      <circle cx="48" cy="30" r="13" fill="#E2E8F0" />
      <path
        d="M44 45 L46 92 L95 92"
        stroke="#E2E8F0"
        strokeWidth="15"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />

      {/* Air cushion tucked under the knee */}
      <rect
        x="110"
        y="122"
        width="54"
        height="18"
        rx="9"
        fill="#1E3A5F"
        stroke="#38BDF8"
        strokeWidth="2.5"
      />
      <line x1="120" y1="131" x2="154" y2="131" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />

      {/* Extended straight leg pressing down onto cushion */}
      <path
        d="M95 92 L138 112 L182 115"
        stroke="#F8FAFC"
        strokeWidth="14"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Foot */}
      <path d="M182 115 L186 98" stroke="#F8FAFC" strokeWidth="10" strokeLinecap="round" />

      {/* Knee joint highlight */}
      <circle cx="137" cy="111" r="7" fill="#22C55E" opacity="0.28" />
      <circle cx="137" cy="111" r="4" fill="#22C55E" />

      {/* Bright green downward arrow showing press direction */}
      <line x1="137" y1="54" x2="137" y2="88" stroke="#22C55E" strokeWidth="5" strokeLinecap="round" />
      <path
        d="M126 78 L137 92 L148 78"
        stroke="#22C55E"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

export default function PreExerciseHowToView({
  exerciseTitle,
  exerciseConfig,
  t,
  onBackToMenu,
  onStartExercise,
}) {
  const { sensorPacket, tareOffsetKpa, store } = useTelemetry(exerciseConfig);

  const pressureAvailable =
    sensorPacket?.connected &&
    sensorPacket?.valid &&
    typeof sensorPacket?.pressureKpa === 'number';

  return (
    <div className="workout-stage-shell">
      <div className="workout-stage-header">
        <button
          type="button"
          className="navy-menu-btn"
          onClick={onBackToMenu}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          {t('backMenuBtn')}
        </button>
        <h2 className="workout-stage-title">{exerciseTitle}</h2>
        <div style={{ width: '76px', flexShrink: 0 }} aria-hidden="true" />
      </div>

      <div className="howto-grid">
        <div className="howto-illus-box">
          <SeatedKneePressIllustration />
        </div>

        <div className="howto-steps-col">
          <div className="howto-step-item">{t('howToStep1')}</div>
          <div className="howto-step-item">{t('howToStep2')}</div>
          <div className="howto-step-item">{t('howToStep3')}</div>

          <div className="howto-actions">
            {tareOffsetKpa > 0 ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ flex: 1 }}
                onClick={() => store.clearTare()}
              >
                <RotateCcw size={14} aria-hidden="true" />
                {t('clearTareBtn')}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ flex: 1 }}
                disabled={!pressureAvailable}
                onClick={() => store.tareCurrentPressure()}
              >
                {t('zeroCushionBtn')}
              </button>
            )}

            <button
              type="button"
              className="btn btn-success btn-sm"
              style={{ flex: 1.25 }}
              onClick={onStartExercise}
            >
              <Play size={16} aria-hidden="true" />
              {t('startBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
