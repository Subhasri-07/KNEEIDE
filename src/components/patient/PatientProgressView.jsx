import React, { useMemo } from 'react';
import { History } from 'lucide-react';
import { getPlainSessionStatus } from '../../core/config/presets.js';
import { createTranslator } from '../../core/i18n/translations.js';
import SessionReportCard from '../common/SessionReportCard.jsx';

export default function PatientProgressView({
  activePatient,
  patientSessions = [],
  selectedSessionDetail = null,
  language = 'en',
  onSelectSession,
  onClearSelectedSession,
}) {
  const t = useMemo(() => createTranslator(language), [language]);

  const aggregate = useMemo(() => {
    const total = patientSessions.length;
    const completed = patientSessions.filter((s) => s.completionStatus === 'completed').length;
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const weekSessions = patientSessions.filter((s) => new Date(s.startedAt).getTime() >= weekAgo);
    const thisWeek = weekSessions.length;
    const completedThisWeek = weekSessions.filter((s) => s.completionStatus === 'completed').length;
    return { total, completed, thisWeek, completedThisWeek };
  }, [patientSessions]);

  const viewingOwnDetail =
    selectedSessionDetail &&
    activePatient &&
    (selectedSessionDetail.patientDbId === activePatient.id ||
      (!selectedSessionDetail.patientDbId &&
        selectedSessionDetail.patientId === activePatient.patientCode));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {!viewingOwnDetail && (
        <section className="grid-kpi" aria-label="My Progress Summary">
          <div className="kpi-card">
            <div className="kpi-label">{t('totalWorkouts')}</div>
            <div className="kpi-value">{aggregate.total}</div>
            <div className="kpi-meta">{t('workoutsThisWeek', { n: aggregate.thisWeek })}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{t('sessionsCompletedCard')}</div>
            <div className="kpi-value">{aggregate.completed}</div>
            <div className="kpi-meta">
              {t('completedThisWeek', { done: aggregate.completedThisWeek, total: aggregate.thisWeek })}
            </div>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <History size={15} aria-hidden="true" />
            {viewingOwnDetail
              ? t('workoutReportTitle')
              : t('myWorkoutsCount', { n: patientSessions.length })}
          </h2>
          {viewingOwnDetail && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onClearSelectedSession?.()}
            >
              {t('allWorkoutsBtn')}
            </button>
          )}
        </div>

        {viewingOwnDetail ? (
          <SessionReportCard detail={selectedSessionDetail} patientMode t={t} />
        ) : patientSessions.length === 0 ? (
          <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', padding: '10px 0' }}>
            {t('noWorkoutsYet', { name: activePatient?.name || 'you' })}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Reps Done</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {patientSessions.map((s) => {
                  const status = getPlainSessionStatus(s);
                  return (
                    <tr key={s.id}>
                      <td>
                        <strong>{new Date(s.startedAt).toLocaleDateString()}</strong>
                        <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                          {new Date(s.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </td>
                      <td>
                        {s.completedReps}/{s.totalRepsPrescribed}
                        {typeof s.painRating === 'number' && (
                          <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                            Comfort: {s.painRating}/10
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${status.badgeClass}`}>{t(status.labelKey)}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onSelectSession?.(s.id)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
