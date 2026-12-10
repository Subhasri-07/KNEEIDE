import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileText, Search } from 'lucide-react';
import SessionReportCard from '../common/SessionReportCard.jsx';

export default function SessionHistory({
  sessions,
  selectedSessionDetail,
  onSelectSession,
  onClearSessionDetail,
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return [...sessions]
      .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
      .filter((s) => {
        const matchesStatus =
          statusFilter === 'all' || s.completionStatus === statusFilter;
        const matchesQuery =
          !q ||
          String(s.patientName || '').toLowerCase().includes(q) ||
          String(s.patientId || '').toLowerCase().includes(q);
        return matchesStatus && matchesQuery;
      });
  }, [sessions, searchTerm, statusFilter]);

  const showDetail =
    selectedSessionDetail &&
    filteredSessions.some((s) => s.id === selectedSessionDetail.id);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <FileText size={15} aria-hidden="true" />
            All Sessions ({filteredSessions.length})
          </h2>
          {(searchTerm || statusFilter !== 'all') && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setSearchTerm('');
                setStatusFilter('all');
              }}
            >
              Clear Filters
            </button>
          )}
        </div>

        <search className="form-grid">
          <div className="field">
            <label htmlFor="history-search" className="visually-hidden">
              Filter by Member Name or ID
            </label>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search
                size={14}
                aria-hidden="true"
                style={{ position: 'absolute', left: '8px', color: '#475569' }}
              />
              <input
                id="history-search"
                type="search"
                value={searchQueryPlaceholder(searchTerm)}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search member..."
                style={{ paddingLeft: '26px' }}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="history-status" className="visually-hidden">
              Completion Status
            </label>
            <select
              id="history-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Status</option>
              <option value="completed">Completed</option>
              <option value="ended_early">Partial</option>
            </select>
          </div>
        </search>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Reps</th>
                <th>Avg / Max</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No matching sessions found.
                  </td>
                </tr>
              ) : (
                filteredSessions.map((s) => {
                  const isSelected = selectedSessionDetail?.id === s.id;
                  return (
                    <tr
                      key={s.id}
                      style={isSelected ? { backgroundColor: '#f0f9ff' } : undefined}
                    >
                      <td>
                        <strong>{s.patientName}</strong>
                        <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                          {new Date(s.startedAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          • {s.patientId}
                        </div>
                      </td>
                      <td>
                        {s.completedReps}/{s.totalRepsPrescribed}
                      </td>
                      <td>
                        {typeof s.avgPressure === 'number' ? `${s.avgPressure} kPa` : '—'} /{' '}
                        {typeof s.maxPressure === 'number' ? `${s.maxPressure} kPa` : '—'}
                      </td>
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
                      <td>
                        <button
                          type="button"
                          className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => onSelectSession(s.id)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {showDetail && (
        <section className="card" aria-labelledby="session-report-detail-heading">
          <SessionReportCard
            detail={selectedSessionDetail}
            title={`Session Summary Report #${selectedSessionDetail.id} — ${selectedSessionDetail.patientName}`}
            onClose={onClearSessionDetail}
          />
        </section>
      )}
    </div>
  );
}

function searchQueryPlaceholder(v) {
  return v;
}
