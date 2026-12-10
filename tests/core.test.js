import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SENSOR_SOURCES,
  applyTareOffset,
  createSensorPacket,
  isValidSensorPacket,
} from '../src/core/sensor/sensorInterface.js';
import {
  SIMULATION_MODES,
  SimulatedSensorService,
} from '../src/core/sensor/simulatedSensorService.js';
import {
  FEEDBACK_COLORS,
  FEEDBACK_STATES,
  evaluatePressureFeedback,
} from '../src/core/monitoring/feedbackLogic.js';
import { HOLD_TIMER_STATUS, HoldTimer } from '../src/core/monitoring/holdTimer.js';
import {
  RepetitionCounter,
  SESSION_PHASES,
} from '../src/core/monitoring/repetitionCounter.js';
import { validateExerciseConfig } from '../src/core/config/exerciseValidation.js';
import { SessionManager } from '../src/core/session/sessionManager.js';
import {
  formatClinicalHtmlReport,
  formatSessionCsv,
} from '../src/core/reports/exportFormatters.js';

test('Sensor packet never treats disconnected or invalid data as 0 kPa and supports tare offset', () => {
  const disconnected = createSensorPacket({
    pressureKpa: 0,
    connected: false,
    valid: true,
    source: SENSOR_SOURCES.SIMULATED,
  });
  assert.equal(disconnected.connected, false);
  assert.equal(disconnected.valid, false);
  assert.equal(disconnected.pressureKpa, null);
  assert.equal(isValidSensorPacket(disconnected), false);
  assert.equal(applyTareOffset(disconnected, 4).pressureKpa, null);

  const invalid = createSensorPacket({
    pressureKpa: Number.NaN,
    connected: true,
    valid: true,
  });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.pressureKpa, null);

  const zeroValid = createSensorPacket({
    pressureKpa: 12.5,
    connected: true,
    valid: true,
    batteryPct: 84,
  });
  assert.equal(zeroValid.valid, true);
  assert.equal(zeroValid.pressureKpa, 12.5);
  assert.equal(zeroValid.batteryPct, 84);
  assert.equal(applyTareOffset(zeroValid, 2.5).pressureKpa, 10);
});

test('Feedback logic evaluates RED, GREEN, YELLOW, and GREY states accurately', () => {
  const thresholds = { minPressure: 16, maxPressure: 32 };

  const low = evaluatePressureFeedback(
    createSensorPacket({ pressureKpa: 15.5, connected: true, valid: true }),
    thresholds
  );
  assert.equal(low.state, FEEDBACK_STATES.LOW);
  assert.equal(low.color, FEEDBACK_COLORS.RED);
  assert.equal(low.instruction, 'Apply more pressure.');
  assert.equal(low.isAcceptable, false);

  const target = evaluatePressureFeedback(
    createSensorPacket({ pressureKpa: 20, connected: true, valid: true }),
    thresholds
  );
  assert.equal(target.state, FEEDBACK_STATES.TARGET);
  assert.equal(target.color, FEEDBACK_COLORS.GREEN);
  assert.equal(target.instruction, 'Good! Hold this pressure.');
  assert.equal(target.isAcceptable, true);

  const high = evaluatePressureFeedback(
    createSensorPacket({ pressureKpa: 32.5, connected: true, valid: true }),
    thresholds
  );
  assert.equal(high.state, FEEDBACK_STATES.HIGH);
  assert.equal(high.color, FEEDBACK_COLORS.YELLOW);
  assert.equal(high.instruction, 'Reduce pressure.');
  assert.equal(high.isAcceptable, false);

  const offline = evaluatePressureFeedback(
    createSensorPacket({ pressureKpa: null, connected: false, valid: false }),
    thresholds
  );
  assert.equal(offline.state, FEEDBACK_STATES.DISCONNECTED);
  assert.equal(offline.color, FEEDBACK_COLORS.GREY);
  assert.equal(offline.instruction, 'Check sensor connection.');
});

test('HoldTimer counts elapsed time reliably, resets on leaving range or prolonged disconnect, and completes once', () => {
  const timer = new HoldTimer({ targetHoldSec: 10, disconnectGraceMs: 2000 });

  // Enter target at t=1000
  let snap = timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 1000 });
  assert.equal(snap.remainingSec, 10);
  assert.equal(snap.justCompleted, false);

  // Advance irregular ticks -> t=4200 (3.2s elapsed => 6.8s left => ceil 7)
  snap = timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 4200 });
  assert.equal(snap.remainingSec, 7);

  // Brief disconnect within grace window (1s) preserves elapsed time
  snap = timer.update({ isAcceptable: false, isConnected: false, isActive: true, timestampMs: 5200 });
  assert.equal(snap.status, HOLD_TIMER_STATUS.DISCONNECTED);
  assert.equal(snap.remainingSec, 7);

  // Reconnect at t=5500 inside target: resumes from 3.2s elapsed
  snap = timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 5500 });
  assert.equal(snap.remainingSec, 7);

  // Disconnect exceeding disconnectGraceMs (2000ms): resets elapsedMs to 0
  timer.update({ isAcceptable: false, isConnected: false, isActive: true, timestampMs: 6000 });
  snap = timer.update({ isAcceptable: false, isConnected: false, isActive: true, timestampMs: 8500 });
  assert.equal(snap.elapsedMs, 0);
  assert.equal(snap.remainingSec, 10);

  // Re-enter at t=9000 and hold full 10s -> t=19000
  timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 9000 });
  snap = timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 19000 });
  assert.equal(snap.remainingSec, 0);
  assert.equal(snap.justCompleted, true);

  // Subsequent ticks in same sustained hold must NOT fire completion again
  snap = timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 20500 });
  assert.equal(snap.justCompleted, false);
});

test('RepetitionCounter tracks rest countdown and auto-advances to next repetition', () => {
  const counter = new RepetitionCounter({ totalReps: 2, restDurationSec: 5 });
  let snap = counter.start();
  assert.equal(snap.currentRep, 1);
  assert.equal(snap.remainingReps, 2);

  snap = counter.recordCompletedHold(1000);
  assert.equal(snap.completedReps, 1);
  assert.equal(snap.phase, SESSION_PHASES.RESTING);
  assert.equal(snap.restRemainingSec, 5);

  let restCheck = counter.updateRest(3500);
  assert.equal(restCheck.restEnded, false);
  assert.equal(restCheck.snapshot.restRemainingSec, 3);

  restCheck = counter.updateRest(6000);
  assert.equal(restCheck.restEnded, true);
  assert.equal(restCheck.snapshot.phase, SESSION_PHASES.ACTIVE_REP);
  assert.equal(restCheck.snapshot.currentRep, 2);

  snap = counter.recordCompletedHold(12000);
  assert.equal(snap.completedReps, 2);
  assert.equal(snap.remainingReps, 0);
  assert.equal(snap.phase, SESSION_PHASES.COMPLETED);
});

test('Exercise validation enforces GZP6847A040KPP (0-40 kPa) bounds and blocks invalid configs', () => {
  const invalid = validateExerciseConfig({
    patientId: '',
    minPressure: 50,
    maxPressure: 40,
    holdDurationSec: 0,
    repetitions: 0,
    restDurationSec: -2,
    sessionDurationSec: 5,
  });
  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.patientId);
  assert.ok(invalid.errors.minPressure);
  assert.ok(invalid.errors.maxPressure);
  assert.ok(invalid.errors.holdDurationSec);
  assert.ok(invalid.errors.repetitions);
  assert.ok(invalid.errors.restDurationSec);
  assert.ok(invalid.errors.sessionDurationSec);

  const over40 = validateExerciseConfig({
    patientId: 'PT-001',
    minPressure: 25,
    maxPressure: 45,
    holdDurationSec: 10,
    repetitions: 5,
    restDurationSec: 5,
    sessionDurationSec: 180,
  });
  assert.equal(over40.isValid, false);
  assert.ok(over40.errors.maxPressure);

  const valid = validateExerciseConfig({
    patientId: 'PT-001',
    patientName: 'Aarav Mehta',
    minPressure: 16,
    maxPressure: 32,
    holdDurationSec: 10,
    repetitions: 5,
    restDurationSec: 5,
    sessionDurationSec: 180,
  });
  assert.equal(valid.isValid, true);
  assert.equal(valid.warnings.length, 0);
});

test('SessionManager completes 2-rep session, freezes clock on disconnect, preserves hold across pause, and respects timeout', () => {
  const manager = new SessionManager();
  manager.start(
    {
      patientId: 'PT-101',
      patientName: 'Test Patient',
      minPressure: 16,
      maxPressure: 32,
      holdDurationSec: 2,
      repetitions: 2,
      restDurationSec: 2,
      sessionDurationSec: 15,
    },
    1000
  );

  // Disconnect for 60s should NOT advance activeElapsedMs or auto-expire session
  const disc = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: null, connected: false, valid: false, timestampMs: 61000 })
  );
  assert.equal(disc.sessionFinished, false);
  assert.equal(disc.snapshot.activeElapsedMs, 0);

  // Hold 1s, pause during hold, resume and hold remaining 1s
  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 62000 })
  );
  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 63000 })
  );
  const pausedSnap = manager.pause(63000);
  assert.equal(pausedSnap.phase, SESSION_PHASES.PAUSED);
  assert.equal(pausedSnap.hold.remainingSec, 1);
  manager.resume(70000);
  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 70000 })
  );
  const rep1Done = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 71000 })
  );
  assert.equal(rep1Done.justCompletedRep, true);
  assert.equal(rep1Done.snapshot.phase, SESSION_PHASES.RESTING);

  // Rest 2s -> Rep 2 -> finish
  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 4, connected: true, valid: true, timestampMs: 73000 })
  );
  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 73200 })
  );
  const rep2Done = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 25, connected: true, valid: true, timestampMs: 75200 })
  );
  assert.equal(rep2Done.sessionFinished, true);
  assert.equal(rep2Done.summary.completedReps, 2);
  assert.equal(rep2Done.summary.completionStatus, 'completed');

  // Verify timeout auto-ends when activeElapsedMs >= sessionDurationSec * 1000
  manager.reset();
  manager.start(
    {
      patientId: 'PT-102',
      patientName: 'Timeout Test',
      minPressure: 16,
      maxPressure: 32,
      holdDurationSec: 5,
      repetitions: 3,
      restDurationSec: 5,
      sessionDurationSec: 10,
    },
    1000
  );
  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 5, connected: true, valid: true, timestampMs: 1000 })
  );
  const timedOut = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 5, connected: true, valid: true, timestampMs: 11000 })
  );
  assert.equal(timedOut.sessionFinished, true);
  assert.equal(timedOut.summary.completionStatus, 'ended_early');
});

test('SimulatedSensorService supports auto_cycle, forceInvalid, and ADS1115 16-bit raw values', () => {
  const sim = new SimulatedSensorService({
    mode: SIMULATION_MODES.MANUAL,
    instantResponse: true,
    noiseAmplitudeKpa: 0,
  });
  sim.setTargetPressure(20);
  const p1 = sim.generatePacket(1000);
  assert.equal(p1.pressureKpa, 20);
  assert.equal(p1.source, SENSOR_SOURCES.SIMULATED);
  assert.ok(p1.rawValue > 15000 && p1.rawValue <= 32767);

  sim.setForceInvalid(true);
  const bad = sim.generatePacket(1100);
  assert.equal(bad.valid, false);
  assert.equal(bad.pressureKpa, null);

  sim.setForceInvalid(false);
  sim.setMode(SIMULATION_MODES.AUTO_CYCLE);
  const autoPkt = sim.generatePacket(Date.now() + 2000);
  assert.equal(autoPkt.valid, true);
  assert.ok(autoPkt.pressureKpa >= 0 && autoPkt.pressureKpa <= 45);
});

test('SessionManager end is idempotent, reset clears patient config, and rest pause preserves countdown', () => {
  const manager = new SessionManager();
  manager.start(
    {
      patientDbId: 7,
      patientId: 'PT-007',
      patientName: 'Patient Seven',
      minPressure: 16,
      maxPressure: 32,
      holdDurationSec: 2,
      repetitions: 2,
      restDurationSec: 5,
      sessionDurationSec: 60,
    },
    1000
  );

  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 1000 })
  );
  const rep1 = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 24, connected: true, valid: true, timestampMs: 3000 })
  );
  assert.equal(rep1.snapshot.phase, SESSION_PHASES.RESTING);

  manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 4, connected: true, valid: true, timestampMs: 5000 })
  );
  const pausedSnap = manager.pause(5000);
  assert.equal(pausedSnap.phase, SESSION_PHASES.PAUSED);
  assert.equal(pausedSnap.rep.wasResting, true);
  assert.equal(pausedSnap.rep.restRemainingSec, 3);

  const firstEnd = manager.end(5500, 'ended_early');
  assert.equal(firstEnd.patientDbId, 7);
  const secondEnd = manager.end(6000, 'ended_early');
  assert.equal(secondEnd, null);

  manager.reset();
  const afterReset = manager.getSnapshot(6100);
  assert.equal(afterReset.config, null);
  assert.equal(afterReset.phase, SESSION_PHASES.IDLE);
});

test('Export formatters generate valid CSV and XSS-safe HTML clinical report', () => {
  const detail = {
    id: 42,
    patientName: 'Meera, <script>alert(1)</script>',
    patientId: 'PT-002',
    startedAt: '2026-11-26T09:00:00.000Z',
    completionStatus: 'completed',
    prescribedMinPressure: 12,
    prescribedMaxPressure: 25,
    prescribedHoldDurationSec: 8,
    completedReps: 5,
    totalRepsPrescribed: 5,
    avgPressure: 19.4,
    maxPressure: 24.2,
    minPressure: 12.1,
    timeInTargetPct: 91.5,
    actualDurationSec: 72,
    isSimulated: true,
    readings: [
      { offsetSec: 0, pressureKpa: 18, connected: true, valid: true, feedbackState: 'TARGET', repNumber: 1, phase: 'ACTIVE_REP' },
      { offsetSec: 8, pressureKpa: 20, connected: true, valid: true, feedbackState: 'TARGET', repNumber: 1, phase: 'ACTIVE_REP' },
    ],
  };

  const csv = formatSessionCsv(detail);
  assert.ok(csv.includes('"Meera, <script>alert(1)</script>"'));
  assert.ok(csv.includes('Offset (s),Pressure (kPa)'));

  const html = formatClinicalHtmlReport(detail);
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<svg'));
});

test('HoldTimer tracks bestHoldSec across early drops and SessionManager.skipRest jumps straight to ACTIVE_REP', () => {
  const timer = new HoldTimer({ targetHoldSec: 6 });
  timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 1000 });
  timer.update({ isAcceptable: true, isConnected: true, isActive: true, timestampMs: 4200 }); // 3.2s hold before drop
  timer.update({ isAcceptable: false, isConnected: true, isActive: true, timestampMs: 4400 }); // dropped early
  assert.equal(timer.getSnapshot().bestHoldSec, 3);

  const manager = new SessionManager();
  manager.start(
    {
      patientDbId: 9,
      patientId: 'PT-009',
      patientName: 'Sita Rao',
      minPressure: 12,
      maxPressure: 25,
      holdDurationSec: 2,
      repetitions: 2,
      restDurationSec: 10,
      sessionDurationSec: 120,
    },
    1000
  );

  // Complete Rep 1 (2s hold) -> enters RESTING
  manager.processSensorPacket(createSensorPacket({ pressureKpa: 18, connected: true, valid: true, timestampMs: 1000 }));
  const rep1Done = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 18, connected: true, valid: true, timestampMs: 3100 })
  );
  assert.equal(rep1Done.snapshot.phase, SESSION_PHASES.RESTING);

  // "Start now" skipRest() transitions immediately from RESTING to ACTIVE_REP for Rep 2
  const skipped = manager.skipRest(3500);
  assert.equal(skipped.phase, SESSION_PHASES.ACTIVE_REP);
  assert.equal(skipped.rep.currentRep, 2);

  // Finish Rep 2 and verify summary preserves bestHoldSec >= 2
  manager.processSensorPacket(createSensorPacket({ pressureKpa: 18, connected: true, valid: true, timestampMs: 3600 }));
  const finished = manager.processSensorPacket(
    createSensorPacket({ pressureKpa: 18, connected: true, valid: true, timestampMs: 5700 })
  );
  assert.equal(finished.sessionFinished, true);
  assert.equal(finished.summary.bestHoldSec, 2);
});
