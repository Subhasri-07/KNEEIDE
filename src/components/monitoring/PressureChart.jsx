import React, { useEffect, useRef } from 'react';
import {
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Title,
  Tooltip,
  CategoryScale,
} from 'chart.js';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Title,
  Tooltip,
  Legend,
  Filler
);

const targetZonePlugin = {
  id: 'targetZoneBand',
  beforeDatasetsDraw(chart, _args, pluginOptions) {
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales?.y) return;

    const minP = Number(pluginOptions?.minPressure);
    const maxP = Number(pluginOptions?.maxPressure);
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return;

    const yTop = scales.y.getPixelForValue(maxP);
    const yBottom = scales.y.getPixelForValue(minP);

    ctx.save();
    ctx.beginPath();
    ctx.rect(
      chartArea.left,
      chartArea.top,
      chartArea.right - chartArea.left,
      chartArea.bottom - chartArea.top
    );
    ctx.clip();

    // Target green zone band
    ctx.fillStyle = 'rgba(22, 163, 74, 0.14)';
    ctx.fillRect(
      chartArea.left,
      Math.min(yTop, yBottom),
      chartArea.right - chartArea.left,
      Math.abs(yBottom - yTop)
    );

    // Explicit dashed threshold guide lines (renders reliably even for 0 or 1 reading)
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;

    ctx.strokeStyle = '#d97706';
    ctx.beginPath();
    ctx.moveTo(chartArea.left, yTop);
    ctx.lineTo(chartArea.right, yTop);
    ctx.stroke();

    ctx.strokeStyle = '#dc2626';
    ctx.beginPath();
    ctx.moveTo(chartArea.left, yBottom);
    ctx.lineTo(chartArea.right, yBottom);
    ctx.stroke();

    ctx.restore();
  },
};

Chart.register(targetZonePlugin);

function downsamplePoints(points, maxPoints = 240) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points || [];
  const step = Math.ceil(points.length / maxPoints);
  const sampled = [];
  for (let i = 0; i < points.length; i += step) {
    sampled.push(points[i]);
  }
  if (sampled[sampled.length - 1] !== points[points.length - 1]) {
    sampled.push(points[points.length - 1]);
  }
  return sampled;
}

export default function PressureChart({
  dataPoints = [],
  minPressure,
  maxPressure,
  title = 'Live Pneumatic Cushion Pressure (kPa)',
  ariaLabel = 'Pneumatic pressure chart',
  animate = false,
}) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const safeMin = Number.isFinite(Number(minPressure)) ? Number(minPressure) : 20;
  const safeMax = Number.isFinite(Number(maxPressure)) ? Number(maxPressure) : 40;
  const thresholdsRef = useRef({ minPressure: safeMin, maxPressure: safeMax });
  thresholdsRef.current = { minPressure: safeMin, maxPressure: safeMax };

  const statusColorForValue = (y) => {
    const { minPressure: minT, maxPressure: maxT } = thresholdsRef.current;
    if (y === null || y === undefined || Number.isNaN(y)) return '#64748b';
    if (y < minT) return '#dc2626';
    if (y > maxT) return '#d97706';
    return '#16a34a';
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Pressure (kPa)',
            data: [],
            borderColor: '#0284c7',
            backgroundColor: 'rgba(2, 132, 199, 0.12)',
            borderWidth: 2.5,
            tension: 0.25,
            pointRadius: 2,
            pointBackgroundColor: (ctx) => statusColorForValue(ctx.parsed?.y),
            pointBorderColor: (ctx) => statusColorForValue(ctx.parsed?.y),
            spanGaps: false,
            segment: {
              borderColor: (ctx) => statusColorForValue(ctx.p1?.parsed?.y),
            },
          },
          {
            label: `Max (${safeMax})`,
            data: [],
            borderColor: '#d97706',
            borderWidth: 1.5,
            borderDash: [5, 4],
            pointRadius: 0,
            fill: false,
          },
          {
            label: `Min (${safeMin})`,
            data: [],
            borderColor: '#dc2626',
            borderWidth: 1.5,
            borderDash: [5, 4],
            pointRadius: 0,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animate ? { duration: 200 } : false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              padding: 6,
              font: { size: 10 },
            },
          },
          title: {
            display: Boolean(title),
            text: title,
            font: { size: 11, weight: '700' },
            color: '#0f172a',
            padding: { top: 2, bottom: 4 },
          },
          targetZoneBand: { minPressure: safeMin, maxPressure: safeMax },
        },
        scales: {
          x: {
            ticks: { maxTicksLimit: 6, font: { size: 9 } },
            grid: { color: 'rgba(148, 163, 184, 0.2)' },
          },
          y: {
            min: 0,
            suggestedMax: Math.max(50, Math.ceil((safeMax + 10) / 10) * 10),
            ticks: { font: { size: 9 } },
            grid: { color: 'rgba(148, 163, 184, 0.25)' },
          },
        },
      },
    });

    chartRef.current = chart;
    return () => {
      chart.destroy();
      chartRef.current = null;
    };
  }, [animate, title]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const pts = downsamplePoints(dataPoints, 240);
    const labels = pts.map((pt) => pt.label);
    const values = pts.map((pt) =>
      pt.pressureKpa === null || pt.pressureKpa === undefined ? null : pt.pressureKpa
    );
    const maxLine = labels.map(() => safeMax);
    const minLine = labels.map(() => safeMin);

    chart.data.labels = labels;
    chart.data.datasets[0].data = values;
    chart.data.datasets[1].label = `Max (${safeMax})`;
    chart.data.datasets[1].data = maxLine;
    chart.data.datasets[2].label = `Min (${safeMin})`;
    chart.data.datasets[2].data = minLine;

    chart.options.plugins.targetZoneBand = { minPressure: safeMin, maxPressure: safeMax };
    chart.options.scales.y.suggestedMax = Math.max(
      50,
      Math.ceil((safeMax + 10) / 10) * 10
    );

    chart.update('none');
  }, [dataPoints, safeMin, safeMax]);

  return (
    <div className="chart-container">
      <canvas ref={canvasRef} aria-label={ariaLabel} />
    </div>
  );
}
