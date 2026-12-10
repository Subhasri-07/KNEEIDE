function csvCell(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

function escapeHtml(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Format a session detail summary + time-series readings as spreadsheet-ready CSV.
 */
export function formatSessionCsv(detail) {
  if (!detail) return '';
  const lines = [
    ['Patient Name', 'Patient ID', 'Started At', 'Status', 'Target Min (kPa)', 'Target Max (kPa)', 'Hold (s)', 'Reps Done', 'Reps Prescribed', 'Avg Pressure (kPa)', 'Max Pressure (kPa)', 'Time In Target (%)', 'Duration (s)', 'Pain Rating (0-10)', 'Sensor Source']
      .map(csvCell)
      .join(','),
    [
      detail.patientName,
      detail.patientId,
      detail.startedAt || detail.startedAtIso || '',
      detail.completionStatus,
      detail.prescribedMinPressure,
      detail.prescribedMaxPressure,
      detail.prescribedHoldDurationSec,
      detail.completedReps,
      detail.totalRepsPrescribed,
      detail.avgPressure ?? '',
      detail.maxPressure ?? '',
      detail.timeInTargetPct,
      detail.actualDurationSec,
      detail.painRating ?? '',
      detail.sensorSource || (detail.isSimulated ? 'simulated' : 'hardware'),
    ]
      .map(csvCell)
      .join(','),
    '',
    ['Offset (s)', 'Pressure (kPa)', 'Connected', 'Valid', 'Feedback State', 'Rep #', 'Phase']
      .map(csvCell)
      .join(','),
  ];

  for (const r of detail.readings || []) {
    lines.push(
      [
        r.offsetSec,
        r.valid && typeof r.pressureKpa === 'number' ? r.pressureKpa : '',
        r.connected ? 'yes' : 'no',
        r.valid ? 'yes' : 'no',
        r.feedbackState,
        r.repNumber,
        r.phase,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

function buildInlineSvgCurve(detail) {
  const pts = (detail.readings || []).filter(
    (r) => r.valid && typeof r.pressureKpa === 'number'
  );
  if (pts.length === 0) return '<p style="color:#64748b">No valid sensor samples recorded.</p>';

  const width = 640;
  const height = 200;
  const pad = 28;
  const minP = Number(detail.prescribedMinPressure || 16);
  const maxP = Number(detail.prescribedMaxPressure || 32);
  const maxY = Math.max(40, maxP + 6, ...pts.map((p) => p.pressureKpa + 2));
  const maxT = Math.max(1, pts[pts.length - 1].offsetSec || 1);

  const mapX = (sec) => pad + (sec / maxT) * (width - pad * 2);
  const mapY = (kpa) => height - pad - (kpa / maxY) * (height - pad * 2);

  const polyPts = pts.map((p) => `${mapX(p.offsetSec).toFixed(1)},${mapY(p.pressureKpa).toFixed(1)}`).join(' ');
  const yTop = mapY(maxP).toFixed(1);
  const yBot = mapY(minP).toFixed(1);
  const bandH = Math.max(2, Number(yBot) - Number(yTop)).toFixed(1);

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:680px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc">
      <rect x="${pad}" y="${yTop}" width="${width - pad * 2}" height="${bandH}" fill="rgba(22,163,74,0.16)" />
      <line x1="${pad}" y1="${yTop}" x2="${width - pad}" y2="${yTop}" stroke="#d97706" stroke-dasharray="5 4" stroke-width="1.5" />
      <line x1="${pad}" y1="${yBot}" x2="${width - pad}" y2="${yBot}" stroke="#dc2626" stroke-dasharray="5 4" stroke-width="1.5" />
      <polyline fill="none" stroke="#0284c7" stroke-width="2.5" points="${polyPts}" />
      <text x="${pad + 4}" y="${Number(yTop) - 4}" font-size="11" fill="#b45309">Max ${escapeHtml(maxP)} kPa</text>
      <text x="${pad + 4}" y="${Number(yBot) + 12}" font-size="11" fill="#b91c1c">Min ${escapeHtml(minP)} kPa</text>
      <text x="${pad}" y="${height - 8}" font-size="11" fill="#475569">0s</text>
      <text x="${width - pad - 28}" y="${height - 8}" font-size="11" fill="#475569">${escapeHtml(maxT.toFixed(0))}s</text>
    </svg>
  `;
}

/**
 * Format a clean standalone HTML clinical summary report ready to print or share with a physiotherapist.
 */
export function formatClinicalHtmlReport(detail) {
  if (!detail) return '';
  const started = new Date(detail.startedAt || detail.startedAtIso || Date.now()).toLocaleString();
  const isSim = detail.isSimulated || detail.sensorSource === 'simulated';
  const statusLabel = detail.completionStatus === 'completed' ? 'Completed' : 'Partial / Ended Early';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>KneeRehab Clinical Summary — ${escapeHtml(detail.patientName || detail.patientId)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 28px auto; max-width: 720px; line-height: 1.45; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: #475569; font-size: 13px; margin-bottom: 18px; }
  .notice { background: #fffbeb; border: 1px solid #f59e0b; padding: 10px 12px; border-radius: 6px; font-size: 13px; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 18px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc; }
  .kpi-lbl { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700; }
  .kpi-val { font-size: 18px; font-weight: 800; margin-top: 2px; }
  @media print { body { margin: 12px; } }
</style>
</head>
<body>
  <h1>KneeRehab Home — Session Report</h1>
  <div class="sub">
    <strong>${escapeHtml(detail.patientName)}</strong> (${escapeHtml(detail.patientId)}) • ${escapeHtml(started)} • Status: <strong>${escapeHtml(statusLabel)}</strong>
  </div>
  ${isSim ? '<div class="notice"><strong>Simulated Sensor Notice:</strong> This session was recorded in Stage 1 Demo/Simulated mode and does not represent calibrated hardware pad telemetry.</div>' : ''}
  <div class="grid">
    <div class="kpi"><div class="kpi-lbl">Target Zone</div><div class="kpi-val">${escapeHtml(detail.prescribedMinPressure)}–${escapeHtml(detail.prescribedMaxPressure)} kPa</div></div>
    <div class="kpi"><div class="kpi-lbl">Completed Reps</div><div class="kpi-val">${escapeHtml(detail.completedReps)} / ${escapeHtml(detail.totalRepsPrescribed)}</div></div>
    <div class="kpi"><div class="kpi-lbl">Time In Target</div><div class="kpi-val">${escapeHtml(detail.timeInTargetPct)}%</div></div>
    <div class="kpi"><div class="kpi-lbl">Avg Pressure</div><div class="kpi-val">${typeof detail.avgPressure === 'number' ? `${escapeHtml(detail.avgPressure)} kPa` : '—'}</div></div>
    <div class="kpi"><div class="kpi-lbl">Peak / Min</div><div class="kpi-val">${typeof detail.maxPressure === 'number' ? `${escapeHtml(detail.maxPressure)} / ${escapeHtml(detail.minPressure)} kPa` : '—'}</div></div>
    <div class="kpi"><div class="kpi-lbl">Active Duration</div><div class="kpi-val">${escapeHtml(detail.actualDurationSec)}s</div></div>
  </div>
  <h2 style="font-size:15px;margin:0 0 8px">Pressure Curve</h2>
  ${buildInlineSvgCurve(detail)}
</body>
</html>`;
}
