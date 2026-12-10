import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, FileText, X } from 'lucide-react';
import { getPlainSessionStatus } from '../../core/config/presets.js';
import { formatClinicalHtmlReport, formatSessionCsv } from '../../core/reports/exportFormatters.js';
import { databaseClient } from '../../services/databaseClient.js';
import PressureChart from '../monitoring/PressureChart.jsx';

export default function SessionReportCard({
  detail,
  title,
  patientMode = false,
  t,
  onClose,
}) {
  const [exportMsg, setExportMsg] = useState('');
  const [exportErr, setExportErr] = useState('');

  const chartPoints = useMemo(
    () =>
      (detail?.readings || []).map((r) => ({
        label: `${r.offsetSec}s`,
        pressureKpa: r.valid ? r.pressureKpa : null,
      })),
    [detail]
  );

  if (!detail) return null;

  const safeId = String(detail.patientId || 'member').replace(/[^a-zA-Z0-9_-]/g, '_');
  const sessionTag = detail.id ?? 'summary';

  async function saveViaDialog(ext, content, filters) {
    setExportMsg('');
    setExportErr('');
    const defaultName = `rehab-${safeId}-${sessionTag}.${ext}`;
    try {
      const res = await databaseClient.saveExportFile({
        defaultName,
        content,
        filters,
      });
      if (res?.saved) {
        setExportMsg(`Saved ${defaultName}`);
      } else if (!res?.canceled) {
        // Fallback when launched in standalone Vite browser without Electron dialog
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = defaultName;
        a.click();
        setExportMsg(`Downloaded ${defaultName}`);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) {
      setExportErr(err?.message || 'Could not export report.');
    }
  }

  const startedText = new Date(detail.startedAt || detail.startedAtIso || Date.now()).toLocaleString();
  const isCompleted = detail.completionStatus === 'completed';
  const plainStatus = getPlainSessionStatus(detail);
  const plainSummary = patientMode && t
    ? isCompleted
      ? t('greatJobMsg', {
          done: detail.completedReps,
          total: detail.totalRepsPrescribed,
        })
      : t('partialJobMsg', {
          done: detail.completedReps,
          total: detail.totalRepsPrescribed,
        })
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
        <div style={{ minWidth: 0 }}>
          {title && <div className="card-title">{title}</div>}
          <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>
            {patientMode
              ? startedText
              : `${startedText} • ${detail.prescribedMinPressure}–${detail.prescribedMaxPressure} kPa • ${detail.isSimulated ? 'Simulated' : 'Hardware'}`}
          </div>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              saveViaDialog('html', formatClinicalHtmlReport(detail), [
                { name: 'Printable Report (HTML)', extensions: ['html'] },
              ])
            }
          >
            <FileText size={13} aria-hidden="true" />
            {t ? t('saveReportHtml') : 'Report'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              saveViaDialog('csv', formatSessionCsv(detail), [
                { name: 'CSV Spreadsheet', extensions: ['csv'] },
              ])
            }
          >
            <FileSpreadsheet size={13} aria-hidden="true" />
            CSV
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              saveViaDialog('json', JSON.stringify(detail, null, 2), [
                { name: 'JSON Telemetry', extensions: ['json'] },
              ])
            }
          >
            <Download size={13} aria-hidden="true" />
            JSON
          </button>
          {onClose && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              aria-label="Close session report"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {plainSummary && (
        <div className="status-banner" role="status">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>{plainSummary}</span>
        </div>
      )}

      {exportErr && (
        <div className="error-banner" role="alert">
          <span>{exportErr}</span>
        </div>
      )}
      {exportMsg && (
        <div className="status-banner" role="status">
          <CheckCircle2 size={14} aria-hidden="true" />
          <span>{exportMsg}</span>
        </div>
      )}

      {patientMode ? (
        <div className="grid-kpi grid-kpi-3">
          <div className="kpi-card">
            <div className="kpi-label">Reps Done</div>
            <div className="kpi-value">
              {detail.completedReps}/{detail.totalRepsPrescribed}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Status</div>
            <div className="kpi-value" style={{ fontSize: 'var(--font-sm)' }}>
              {t ? t(plainStatus.labelKey) : plainStatus.key}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Duration</div>
            <div className="kpi-value">{detail.actualDurationSec}s</div>
          </div>
          {typeof detail.painRating === 'number' && (
            <div className="kpi-card">
              <div className="kpi-label">Comfort / Pain</div>
              <div className="kpi-value">{detail.painRating}/10</div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid-kpi grid-kpi-3">
          <div className="kpi-card">
            <div className="kpi-label">Reps</div>
            <div className="kpi-value">
              {detail.completedReps}/{detail.totalRepsPrescribed}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Holds Done</div>
            <div className="kpi-value">{detail.successfulHolds}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Avg Pressure</div>
            <div className="kpi-value">
              {typeof detail.avgPressure === 'number' ? `${detail.avgPressure} kPa` : '—'}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Max / Min kPa</div>
            <div className="kpi-value" style={{ fontSize: 'var(--font-sm)' }}>
              {typeof detail.maxPressure === 'number'
                ? `${detail.maxPressure} / ${detail.minPressure}`
                : '—'}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Duration</div>
            <div className="kpi-value">{detail.actualDurationSec}s</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">In Target</div>
            <div className="kpi-value">{detail.timeInTargetPct}%</div>
          </div>
          {typeof detail.painRating === 'number' && (
            <div className="kpi-card">
              <div className="kpi-label">Pain Rating</div>
              <div className="kpi-value">{detail.painRating}/10</div>
            </div>
          )}
        </div>
      )}

      {!patientMode && (
        chartPoints.length > 0 ? (
          <PressureChart
            dataPoints={chartPoints}
            minPressure={detail.prescribedMinPressure}
            maxPressure={detail.prescribedMaxPressure}
            title="Recorded Pressure Curve (kPa)"
            ariaLabel="Recorded workout pressure curve"
          />
        ) : (
          <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)', textAlign: 'center', padding: '10px' }}>
            Session ended before any sensor readings were recorded.
          </div>
        )
      )}
    </div>
  );
}
