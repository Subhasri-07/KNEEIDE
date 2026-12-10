import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { generateQrMatrix, generateQrSvgPath } from '../src/core/utils/qrCode.js';

const require = createRequire(import.meta.url);
const { SqliteService } = require('../electron/database/sqliteService.cjs');
const { WifiPortalServer } = require('../electron/server/wifiPortalServer.cjs');

test('QR generator builds valid ISO 18004 square matrix with finder patterns and SVG path', () => {
  const mat = generateQrMatrix('http://192.168.1.42:4321/portal.html?pair=482913');
  assert.ok(Array.isArray(mat));
  assert.ok(mat.length >= 29 && mat.length % 4 === 1);
  assert.equal(mat[0].length, mat.length);
  // Top-left 7x7 finder outer border must be dark (1) and adjacent separator light (0)
  for (let i = 0; i < 7; i++) {
    assert.equal(mat[0][i], 1);
    assert.equal(mat[i][0], 1);
  }
  assert.equal(mat[1][1], 0);
  assert.equal(mat[3][3], 1);
  assert.equal(mat[7][0], 0);

  const svg = generateQrSvgPath(mat, 2);
  assert.ok(svg.viewBox.startsWith('0 0 '));
  assert.ok(svg.pathD.startsWith('M'));
});

test('WifiPortalServer enforces pairing auth, household privacy, RBAC roles, SSE privacy filtering, and pending plan queue', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knee-portal-test-'));
  const dbPath = path.join(tempDir, 'portal.db');
  const distDir = path.join(tempDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'portal.html'), '<html><body>Portal OK</body></html>');

  const db = new SqliteService(dbPath);
  const server = new WifiPortalServer({ sqliteService: db, distDir });

  try {
    const patients = db.listPatients();
    const sharedPatient = patients[0];   // PT-001 Aarav
    const privatePatient = patients[1];  // PT-002 Meera (kept private!)

    db.setPatientShareRemote(sharedPatient.id, true);
    assert.equal(db.getPatientById(sharedPatient.id).shareRemote, true);
    assert.equal(db.getPatientById(privatePatient.id).shareRemote, false);

    // Save a session for sharedPatient -> auto enters sync_queue as pending
    const savedSess = db.saveSession({
      patientDbId: sharedPatient.id,
      patientId: sharedPatient.patientCode,
      patientName: sharedPatient.name,
      startedAtIso: '2026-11-26T09:00:00.000Z',
      endedAtIso: '2026-11-26T09:02:00.000Z',
      sensorSource: 'simulated',
      prescribedMinPressure: 16,
      prescribedMaxPressure: 32,
      prescribedHoldDurationSec: 10,
      prescribedRestDurationSec: 5,
      prescribedSessionDurationSec: 180,
      totalRepsPrescribed: 5,
      completedReps: 5,
      successfulHolds: 5,
      avgPressure: 23.4,
      maxPressure: 30.1,
      minPressure: 17.0,
      timeInTargetPct: 92,
      actualDurationSec: 110,
      completionStatus: 'completed',
      readings: [{ timestampMs: 1000, offsetSec: 0, pressureKpa: 23.4, connected: true, valid: true, feedbackState: 'TARGET', repNumber: 1, phase: 'ACTIVE_REP' }],
    });
    assert.equal(db.listSyncQueueSummary().pendingCount, 1);

    const status = await server.start(0); // Ephemeral localhost port
    const baseUrl = `http://127.0.0.1:${status.port}`;

    // 1. Unauthenticated /api/patients MUST return 401
    const unauth = await fetch(`${baseUrl}/api/patients`);
    assert.equal(unauth.status, 401);

    // 2. Pair as Caregiver (read-only) & test brute-force check first
    const carePair = server.createPairingCode({ role: 'caregiver' });
    const badAttempt = await fetch(`${baseUrl}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '000000', deviceLabel: 'Attacker' }),
    });
    assert.equal(badAttempt.status, 401);

    const goodCarePair = await fetch(`${baseUrl}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: carePair.code, deviceLabel: 'Daughter Phone' }),
    });
    assert.equal(goodCarePair.status, 200);
    const { token: careToken } = await goodCarePair.json();

    // Reuse of consumed one-time code must fail!
    const reuseRes = await fetch(`${baseUrl}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: carePair.code }),
    });
    assert.equal(reuseRes.status, 401);

    // 3. Caregiver sees ONLY shareRemote=true patients (never privatePatient!)
    const carePatientsRes = await fetch(`${baseUrl}/api/patients`, {
      headers: { Authorization: `Bearer ${careToken}` },
    });
    assert.equal(carePatientsRes.status, 200);
    const { patients: visiblePatients } = await carePatientsRes.json();
    assert.equal(visiblePatients.length, 1);
    assert.equal(visiblePatients[0].id, sharedPatient.id);

    // Caregiver trying to read private patient sessions gets 403 Forbidden
    const privRes = await fetch(`${baseUrl}/api/patients/${privatePatient.id}/sessions`, {
      headers: { Authorization: `Bearer ${careToken}` },
    });
    assert.equal(privRes.status, 403);

    // Caregiver can export HTML/CSV reports
    const htmlExport = await fetch(`${baseUrl}/api/sessions/${savedSess.id}/export?format=html`, {
      headers: { Authorization: `Bearer ${careToken}` },
    });
    assert.equal(htmlExport.status, 200);
    const htmlText = await htmlExport.text();
    assert.ok(htmlText.includes('KneeRehab Home — Session Report'));

    // Caregiver trying to alter medical targets gets 403 Forbidden!
    const carePlanEdit = await fetch(`${baseUrl}/api/patients/${sharedPatient.id}/plan`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${careToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ minPressure: 18, maxPressure: 34, holdDurationSec: 10, repetitions: 6, restDurationSec: 5, sessionDurationSec: 200 }),
    });
    assert.equal(carePlanEdit.status, 403);

    // 4. Pair as Doctor -> CAN queue valid pending config, blocked for >40 kPa!
    const docPair = server.createPairingCode({ role: 'doctor' });
    const docPairRes = await fetch(`${baseUrl}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: docPair.code, deviceLabel: 'Dr. Rao Laptop' }),
    });
    const { token: docToken } = await docPairRes.json();

    const badBounds = await fetch(`${baseUrl}/api/patients/${sharedPatient.id}/plan`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${docToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ minPressure: 20, maxPressure: 55 }),
    });
    assert.equal(badBounds.status, 400);

    const goodQueue = await fetch(`${baseUrl}/api/patients/${sharedPatient.id}/plan`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${docToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        minPressure: 18,
        maxPressure: 34,
        holdDurationSec: 12,
        repetitions: 6,
        restDurationSec: 6,
        sessionDurationSec: 240,
        configLocked: true,
        notes: 'Remote update from clinic',
      }),
    });
    assert.equal(goodQueue.status, 200);
    const queuedPatient = db.getPatientById(sharedPatient.id);
    assert.equal(queuedPatient.pendingConfig.minPressure, 18);
    assert.equal(queuedPatient.pendingConfig.maxPressure, 34);
    assert.equal(queuedPatient.defaultConfig.minPressure, 16); // Active config unchanged until applied!

    const applied = db.applyPendingPatientConfig(sharedPatient.id);
    assert.equal(applied.pendingConfig, null);
    assert.equal(applied.defaultConfig.minPressure, 18);
    assert.equal(applied.configLocked, true);

    // 5. Verify telemetry privacy filter hides private sessions
    const fakeAuth = { allowedPatientIds: '*' };
    const filteredPriv = server.filterTelemetryForAuth(
      { active: true, patientDbId: privatePatient.id, patientName: 'Meera Nair', pressureKpa: 22 },
      fakeAuth
    );
    assert.equal(filteredPriv.privateSession, true);
    assert.equal(filteredPriv.pressureKpa, undefined);

    const filteredShared = server.filterTelemetryForAuth(
      { active: true, patientDbId: sharedPatient.id, patientName: 'Aarav Sharma', pressureKpa: 22 },
      fakeAuth
    );
    assert.equal(filteredShared.privateSession, false);
    assert.equal(filteredShared.pressureKpa, 22);

    // 6. Revoke all tokens -> subsequent API call fails immediately with 401
    server.revokeAllTokensAndDropStreams();
    const afterRevoke = await fetch(`${baseUrl}/api/patients`, {
      headers: { Authorization: `Bearer ${docToken}` },
    });
    assert.equal(afterRevoke.status, 401);
  } finally {
    await server.stop();
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
