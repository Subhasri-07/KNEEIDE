import { HARDWARE_SENSOR_LIMITS } from './presets.js';

export const DEFAULT_EXERCISE_CONFIG = Object.freeze({
  patientDbId: null,
  patientId: '',
  patientName: '',
  minPressure: 16,
  maxPressure: 32,
  holdDurationSec: 10,
  repetitions: 5,
  restDurationSec: 5,
  sessionDurationSec: 180,
});

/**
 * Validate all exercise configuration fields against safe clinical and
 * GZP6847A040KPP (0-40 kPa) pad sensor bounds before starting or saving a plan.
 */
export function validateExerciseConfig(rawConfig = {}) {
  const errors = {};
  const warnings = [];

  const rawDbId = rawConfig.patientDbId;
  const patientDbId =
    rawDbId !== undefined && rawDbId !== null && rawDbId !== '' && Number.isFinite(Number(rawDbId))
      ? Number(rawDbId)
      : null;
  const patientId = String(rawConfig.patientId ?? '').trim();
  const patientName = String(rawConfig.patientName ?? '').trim();

  if (!patientId && !patientName) {
    errors.patientId = 'Select a member or enter a Member Name / ID.';
  }

  const minPressure = Number(rawConfig.minPressure);
  const maxPressure = Number(rawConfig.maxPressure);
  const holdDurationSec = Number(rawConfig.holdDurationSec);
  const repetitions = Number(rawConfig.repetitions);
  const restDurationSec = Number(rawConfig.restDurationSec);
  const sessionDurationSec = Number(rawConfig.sessionDurationSec);

  if (
    !Number.isFinite(minPressure) ||
    minPressure < HARDWARE_SENSOR_LIMITS.MIN_PRESCRIPTION_KPA ||
    minPressure > HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA
  ) {
    errors.minPressure = `Minimum pressure must be between ${HARDWARE_SENSOR_LIMITS.MIN_PRESCRIPTION_KPA} and ${HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA} kPa.`;
  }

  if (
    !Number.isFinite(maxPressure) ||
    maxPressure < HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA ||
    maxPressure > HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA
  ) {
    if (Number.isFinite(minPressure) && Number.isFinite(maxPressure) && maxPressure <= minPressure) {
      errors.maxPressure = 'Maximum pressure must be greater than minimum pressure.';
    } else {
      errors.maxPressure = `Maximum pressure must be between ${HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA} and ${HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA} kPa (pad sensor limit).`;
    }
  } else if (Number.isFinite(minPressure) && maxPressure <= minPressure) {
    errors.maxPressure = 'Maximum pressure must be greater than minimum pressure.';
  } else if (Number.isFinite(minPressure) && maxPressure - minPressure < 2) {
    errors.maxPressure = 'Target range must be at least 2 kPa wide.';
  } else if (maxPressure > HARDWARE_SENSOR_LIMITS.RECOMMENDED_CEILING_KPA) {
    warnings.push(
      `Upper target ${maxPressure} kPa leaves little headroom under the 40 kPa pad sensor ceiling.`
    );
  }

  if (
    !Number.isFinite(holdDurationSec) ||
    !Number.isInteger(holdDurationSec) ||
    holdDurationSec < 1 ||
    holdDurationSec > 120
  ) {
    errors.holdDurationSec = 'Hold duration must be a whole number between 1 and 120 seconds.';
  }

  if (
    !Number.isFinite(repetitions) ||
    !Number.isInteger(repetitions) ||
    repetitions < 1 ||
    repetitions > 50
  ) {
    errors.repetitions = 'Repetitions must be a whole number between 1 and 50.';
  }

  if (
    !Number.isFinite(restDurationSec) ||
    !Number.isInteger(restDurationSec) ||
    restDurationSec < 0 ||
    restDurationSec > 180
  ) {
    errors.restDurationSec = 'Rest duration must be a whole number between 0 and 180 seconds.';
  }

  if (
    !Number.isFinite(sessionDurationSec) ||
    !Number.isInteger(sessionDurationSec) ||
    sessionDurationSec < 10 ||
    sessionDurationSec > 3600
  ) {
    errors.sessionDurationSec =
      'Session duration must be a whole number between 10 and 3600 seconds.';
  } else if (Number.isFinite(holdDurationSec) && sessionDurationSec < holdDurationSec) {
    errors.sessionDurationSec =
      'Session duration must be at least as long as one target hold duration.';
  }

  const normalized = {
    patientDbId,
    patientId: patientId || patientName,
    patientName: patientName || patientId,
    minPressure,
    maxPressure,
    holdDurationSec,
    repetitions,
    restDurationSec,
    sessionDurationSec,
  };

  const estimatedMinDurationSec =
    Object.keys(errors).length === 0
      ? repetitions * holdDurationSec + Math.max(0, repetitions - 1) * restDurationSec
      : 0;

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    warnings,
    normalized,
    estimatedMinDurationSec,
  };
}
