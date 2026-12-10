import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SqliteService } = require('../electron/database/sqliteService.cjs');

test('SqliteService persists profiles, isolates sessions, hashes PINs with recovery, enforces 0-40 kPa bounds, and backs up/restores', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knee-rehab-db-'));
  const dbPath = path.join(tempDir, 'test.db');
  const db = new SqliteService(dbPath);

  try {
    // 1. Seeded default patients exist with <=40 kPa safe prescriptions
    const initialPatients = db.listPatients();
    assert.ok(initialPatients.length >= 3);
    for (const p of initialPatients) {
      assert.ok(p.defaultConfig.maxPressure <= 40, `Expected <=40 kPa for ${p.name}`);
    }
    assert.equal(db.getNextPatientCode(), 'PT-004');

    // 2. Reject out-of-range IPC prescription (>40 kPa)
    assert.throws(() => {
      db.savePatient({
        patientCode: 'PT-BAD',
        name: 'Bad Range',
        defaultConfig: {
          minPressure: 25,
          maxPressure: 60,
          holdDurationSec: 10,
          repetitions: 5,
          restDurationSec: 5,
          sessionDurationSec: 180,
        },
      });
    }, /Maximum pressure/);

    // 3. Save new patient and custom preset
    const created = db.savePatient({
      patientCode: 'PT-004',
      name: 'Priya Menon',
      age: 62,
      affectedKnee: 'Left Knee',
      profileColor: '#7c3aed',
      configLocked: true,
      reminderTime: '08:30',
      dailyGoal: 2,
      notes: 'Integration test patient',
      defaultConfig: {
        minPressure: 14,
        maxPressure: 28,
        holdDurationSec: 12,
        repetitions: 4,
        restDurationSec: 6,
        sessionDurationSec: 200,
      },
    });
    assert.equal(created.patientCode, 'PT-004');
    assert.equal(created.reminderTime, '08:30');
    assert.equal(created.dailyGoal, 2);
    assert.equal(created.configLocked, true);
    assert.equal(created.defaultConfig.minPressure, 14);
    assert.equal(db.getNextPatientCode(), 'PT-005');

    // Test savePatientExerciseConfig directly
    const updatedCfg = db.savePatientExerciseConfig(created.id, {
      minPressure: 16,
      maxPressure: 30,
      holdDurationSec: 10,
      repetitions: 6,
      restDurationSec: 5,
      sessionDurationSec: 240,
    });
    assert.equal(updatedCfg.defaultConfig.minPressure, 16);
    assert.equal(updatedCfg.defaultConfig.maxPressure, 30);

    // 4. Save a completed session scoped via explicit patientDbId
    const savedSession = db.saveSession({
      patientDbId: created.id,
      patientId: 'PT-004',
      patientName: 'Priya Menon',
      startedAtIso: '2026-11-25T10:00:00.000Z',
      endedAtIso: '2026-11-25T10:02:00.000Z',
      sensorSource: 'simulated',
      prescribedMinPressure: 16,
      prescribedMaxPressure: 30,
      prescribedHoldDurationSec: 10,
      prescribedRestDurationSec: 5,
      prescribedSessionDurationSec: 240,
      totalRepsPrescribed: 6,
      completedReps: 6,
      successfulHolds: 6,
      avgPressure: 22.5,
      maxPressure: 28.1,
      minPressure: 17.2,
      timeInTargetPct: 88.5,
      actualDurationSec: 120,
      completionStatus: 'completed',
      readings: [
        {
          timestampMs: 1000,
          offsetSec: 0,
          pressureKpa: 17.2,
          connected: true,
          valid: true,
          feedbackState: 'TARGET',
          repNumber: 1,
          phase: 'ACTIVE_REP',
        },
        {
          timestampMs: 2000,
          offsetSec: 1,
          pressureKpa: 28.1,
          connected: true,
          valid: true,
          feedbackState: 'TARGET',
          repNumber: 1,
          phase: 'ACTIVE_REP',
        },
      ],
    });
    assert.ok(savedSession.id);
    assert.equal(savedSession.patientDbId, created.id);
    assert.equal(savedSession.readings.length, 2);

    // Updating patient name syncs sessions
    const renamed = db.savePatient({ ...updatedCfg, name: 'priya nair' });
    assert.equal(renamed.name, 'Priya Nair');
    assert.equal(renamed.configLocked, true);
    assert.equal(renamed.sessionsCount, 1);
    assert.equal(db.listSessions()[0].patientName, 'Priya Nair');

    // Comfort / Pain Rating persists on sessions and in detail view
    const rated = db.setSessionPainRating(savedSession.id, 3);
    assert.equal(rated.painRating, 3);
    assert.equal(db.listSessions()[0].painRating, 3);
    assert.equal(db.getSessionById(savedSession.id).painRating, 3);

    // 5. Salted scrypt PIN hashing + recovery key + internal setting isolation
    assert.equal(db.hasDoctorPin(), false);
    db.setDoctorPin('2468');
    assert.equal(db.hasDoctorPin(), true);
    assert.equal(db.verifyDoctorPin('2468'), true);
    assert.equal(db.verifyDoctorPin('9999'), false);

    // Verify stored row is hashed (`v1:...`) and NEVER plaintext
    const rawPinRow = db.db.prepare("SELECT value FROM app_settings WHERE key = 'doctor_pin'").get();
    assert.ok(JSON.parse(rawPinRow.value).startsWith('v1:'));

    const recovery = db.getRecoveryCode();
    assert.ok(recovery && recovery.includes('-'));
    assert.equal(db.resetDoctorPinWithRecovery('WRONG-CODE').ok, false);
    assert.equal(db.resetDoctorPinWithRecovery(recovery).ok, true);
    assert.equal(db.hasDoctorPin(), false);

    db.setActiveProfileId(created.id);
    assert.equal(db.getActiveProfileId(), created.id);

    const publicSettings = db.getSettings();
    assert.equal('doctor_pin' in publicSettings, false);
    assert.equal('pin_recovery_code' in publicSettings, false);
    assert.equal('active_profile_id' in publicSettings, false);
    assert.equal('next_patient_seq' in publicSettings, false);

    db.saveSettings({ showSimControls: false, highContrastMode: true });
    assert.equal(db.getSettings().highContrastMode, true);

    // Verify ESP32 Wi-Fi credentials persist SSID while hiding password hash from getSettings()
    const wifiCfg = db.saveEsp32WifiConfig({ ssid: 'Home_Rehab_2.4G', password: 'secret-wifi-pass' });
    assert.equal(wifiCfg.ssid, 'Home_Rehab_2.4G');
    assert.equal(wifiCfg.passwordSaved, true);
    assert.equal('esp32_wifi_password_hash' in db.getSettings(), false);

    // 6. Export full backup, delete patient, verify code non-recycling, then restore backup
    const backup = db.exportBackupSnapshot();
    assert.equal(backup.format, 'kneerehab-backup-v1');
    assert.equal(backup.sessions.length, 1);

    db.deletePatient(created.id);
    assert.equal(db.listSessions().length, 0);
    assert.equal(db.getNextPatientCode(), 'PT-005');

    const restoreSummary = db.restoreBackupSnapshot(backup);
    assert.equal(restoreSummary.sessionsCount, 1);
    assert.equal(db.listSessions().length, 1);
    assert.equal(db.listPatients().some((p) => p.patientCode === 'PT-004'), true);
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
