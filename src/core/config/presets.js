export const HARDWARE_SENSOR_LIMITS = Object.freeze({
  SENSOR_MODEL: 'Sencoch GZP6847A040KPP',
  MIN_KPA: 0,
  MAX_KPA: 40,
  MIN_PRESCRIPTION_KPA: 1,
  MAX_MIN_PRESSURE_KPA: 38,
  MIN_MAX_PRESSURE_KPA: 3,
  MAX_PRESCRIPTION_KPA: 40,
  RECOMMENDED_CEILING_KPA: 36,
  SIM_OVERPRESSURE_MAX_KPA: 45,
});

export const PROFILE_COLORS = [
  '#0284c7',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0891b2',
];

export const KNEE_OPTIONS = [
  { value: 'Right Knee', key: 'kneeRight' },
  { value: 'Left Knee', key: 'kneeLeft' },
  { value: 'Both Knees', key: 'kneeBoth' },
];

export function formatKneeLabel(value, t) {
  const raw = String(value || '').trim();
  const normalized = raw.toLowerCase();
  if (normalized === 'bilateral' || normalized === 'both knees') {
    return t ? t('kneeBoth') : 'Both Knees';
  }
  if (normalized === 'left knee') {
    return t ? t('kneeLeft') : 'Left Knee';
  }
  if (normalized === 'right knee' || !raw) {
    return t ? t('kneeRight') : 'Right Knee';
  }
  return raw;
}

export function capitalizeProfileName(raw = '') {
  return String(raw ?? '').replace(/(^|\s)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

export function getPlainIntensityKey(cfg = {}) {
  const maxP = Number(cfg?.maxPressure ?? 25);
  if (maxP <= 26) return 'intensityGentle';
  if (maxP <= 32) return 'intensitySteady';
  return 'intensityFirm';
}

export function getPlainSessionStatus(session = {}) {
  const exceededTarget =
    typeof session?.maxPressure === 'number' &&
    typeof session?.prescribedMaxPressure === 'number' &&
    session.maxPressure > session.prescribedMaxPressure + 0.5;
  if (exceededTarget) {
    return { key: 'tooHard', labelKey: 'statusTooHard', badgeClass: 'badge-paused' };
  }
  if (session?.completionStatus === 'completed') {
    return { key: 'completed', labelKey: 'statusCompleted', badgeClass: 'badge-active' };
  }
  return { key: 'stoppedEarly', labelKey: 'statusStoppedEarly', badgeClass: 'badge-idle' };
}

export const COMFORT_PRESETS = [
  {
    id: 'gentle',
    labelKey: 'presetGentle',
    fallbackLabel: 'Gentle',
    desc: '12–25 kPa • 8s × 5',
    shortDesc: '12–25 kPa • 8s×5',
    config: {
      minPressure: 12,
      maxPressure: 25,
      holdDurationSec: 8,
      repetitions: 5,
      restDurationSec: 8,
      sessionDurationSec: 240,
    },
  },
  {
    id: 'standard',
    labelKey: 'presetStandard',
    fallbackLabel: 'Standard',
    desc: '16–32 kPa • 10s × 5',
    shortDesc: '16–32 kPa • 10s×5',
    config: {
      minPressure: 16,
      maxPressure: 32,
      holdDurationSec: 10,
      repetitions: 5,
      restDurationSec: 5,
      sessionDurationSec: 180,
    },
  },
  {
    id: 'progressive',
    labelKey: 'presetProgressive',
    fallbackLabel: 'Progressive',
    desc: '22–36 kPa • 10s × 8',
    shortDesc: '22–36 kPa • 10s×8',
    config: {
      minPressure: 22,
      maxPressure: 36,
      holdDurationSec: 10,
      repetitions: 8,
      restDurationSec: 5,
      sessionDurationSec: 300,
    },
  },
];

export function matchComfortPreset(cfg = {}) {
  return (
    COMFORT_PRESETS.find(
      (p) =>
        Number(p.config.minPressure) === Number(cfg.minPressure) &&
        Number(p.config.maxPressure) === Number(cfg.maxPressure) &&
        Number(p.config.holdDurationSec) === Number(cfg.holdDurationSec) &&
        Number(p.config.repetitions) === Number(cfg.repetitions) &&
        Number(p.config.restDurationSec) === Number(cfg.restDurationSec)
    )?.id || null
  );
}
