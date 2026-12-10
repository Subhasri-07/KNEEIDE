import { FEEDBACK_STATES } from '../monitoring/feedbackLogic.js';

/**
 * Generate a clinical summary report from a completed or ended session and its readings.
 */
export function generateSessionSummary({
  sessionId = null,
  patientDbId = null,
  patientId,
  patientName,
  config,
  repSnapshot,
  holdSnapshot = null,
  readings = [],
  startedAtIso,
  endedAtIso,
  actualDurationSec,
  completionStatus,
  sensorSource = 'simulated',
}) {
  const validReadings = readings.filter(
    (r) => r && r.valid && typeof r.pressureKpa === 'number' && Number.isFinite(r.pressureKpa)
  );

  let sumPressure = 0;
  let maxPressure = null;
  let minPressure = null;
  let targetCount = 0;

  for (const r of validReadings) {
    sumPressure += r.pressureKpa;
    if (maxPressure === null || r.pressureKpa > maxPressure) {
      maxPressure = r.pressureKpa;
    }
    if (minPressure === null || r.pressureKpa < minPressure) {
      minPressure = r.pressureKpa;
    }
    if (r.feedbackState === FEEDBACK_STATES.TARGET) {
      targetCount += 1;
    }
  }

  const avgPressure =
    validReadings.length > 0
      ? Number((sumPressure / validReadings.length).toFixed(2))
      : null;

  const timeInTargetPct =
    validReadings.length > 0
      ? Number(((targetCount / validReadings.length) * 100).toFixed(1))
      : 0;

  const totalRepsPrescribed = Number(config?.repetitions ?? repSnapshot?.totalReps ?? 0);
  const completedReps = Number(repSnapshot?.completedReps ?? 0);
  const successfulHolds = Number(repSnapshot?.successfulHolds ?? completedReps);
  const bestHoldSec = Math.max(
    completedReps > 0 ? Number(config?.holdDurationSec ?? 0) : 0,
    Number(holdSnapshot?.bestHoldSec ?? 0)
  );

  return {
    sessionId,
    patientDbId: patientDbId ?? null,
    patientId,
    patientName,
    startedAtIso,
    endedAtIso,
    sensorSource,
    isSimulated: sensorSource === 'simulated',
    completionStatus,
    prescribedMinPressure: Number(config?.minPressure ?? 0),
    prescribedMaxPressure: Number(config?.maxPressure ?? 0),
    prescribedHoldDurationSec: Number(config?.holdDurationSec ?? 0),
    prescribedRestDurationSec: Number(config?.restDurationSec ?? 0),
    prescribedSessionDurationSec: Number(config?.sessionDurationSec ?? 0),
    totalRepsPrescribed,
    completedReps,
    successfulHolds,
    bestHoldSec,
    avgPressure,
    maxPressure: maxPressure !== null ? Number(maxPressure.toFixed(2)) : null,
    minPressure: minPressure !== null ? Number(minPressure.toFixed(2)) : null,
    timeInTargetPct,
    actualDurationSec: Math.max(0, Math.round(Number(actualDurationSec ?? 0))),
    readingsCount: readings.length,
    validReadingsCount: validReadings.length,
    readings,
  };
}
