import React, { useEffect, useRef, useState } from 'react';
import { Award, X } from 'lucide-react';
import SessionReportCard from '../common/SessionReportCard.jsx';

export default function SessionSummaryModal({
  summary,
  t,
  onClose,
  onViewHistory,
  onSetPainRating,
  historyButtonLabel = 'View History',
}) {
  const dialogRef = useRef(null);
  const [selectedPain, setSelectedPain] = useState(summary?.painRating ?? null);
  const [painSkipped, setPainSkipped] = useState(false);

  useEffect(() => {
    setSelectedPain(summary?.painRating ?? null);
    setPainSkipped(false);
  }, [summary?.id, summary?.painRating]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (summary) {
      if (dialog.open) dialog.close();
      dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [summary]);

  const patientMode = Boolean(t);
  const displayName =
    summary?.patientId && summary?.patientName && summary.patientId !== summary.patientName
      ? `${summary.patientName} (${summary.patientId})`
      : summary?.patientName || summary?.patientId || 'Session';

  const handleSelectPain = async (score) => {
    setSelectedPain(score);
    setPainSkipped(false);
    if (summary?.id && onSetPainRating) {
      await onSetPainRating(summary.id, score);
    }
  };

  const detailForCard = summary ? { ...summary, painRating: selectedPain } : null;

  return (
    <dialog
      ref={dialogRef}
      className="rehab-dialog"
      aria-labelledby="summary-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {summary && (
        <>
          <div className="dialog-header">
            <h1 id="summary-dialog-title" className="card-title">
              <Award size={17} color="#0284c7" aria-hidden="true" />
              Workout Summary — {displayName}
            </h1>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Close session summary"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="dialog-body">
            {patientMode && summary?.id && onSetPainRating && !painSkipped && (
              <div className="pain-rating-card" role="group" aria-label={t('painPromptTitle')}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: 'var(--font-sm)', fontWeight: 800, color: '#0f172a' }}>
                      {t('painPromptTitle')}
                    </div>
                    <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                      {typeof selectedPain === 'number'
                        ? t('painSavedMsg', { rating: selectedPain })
                        : t('painPromptHint')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ minHeight: '32px', padding: '0 8px' }}
                    onClick={() => setPainSkipped(true)}
                  >
                    {t('skipBtn')}
                  </button>
                </div>
                <div className="pain-rating-grid">
                  {Array.from({ length: 11 }, (_, score) => (
                    <button
                      key={score}
                      type="button"
                      className={`pain-score-btn ${selectedPain === score ? 'selected' : ''}`}
                      aria-pressed={selectedPain === score}
                      onClick={() => handleSelectPain(score)}
                    >
                      {score}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <SessionReportCard detail={detailForCard} patientMode={patientMode} t={t} />
          </div>

          <div className="dialog-footer">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onClose();
                onViewHistory();
              }}
            >
              {historyButtonLabel}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
