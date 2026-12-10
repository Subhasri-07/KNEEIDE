const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const INTERNAL_SETTING_KEYS = new Set([
  'doctor_pin',
  'pin_recovery_code',
  'active_profile_id',
  'next_patient_seq',
  'wifi_portal_port',
  'esp32_wifi_ssid',
  'esp32_wifi_password_hash',
  'esp32_wifi_updated_at',
]);

const SENSOR_MAX_KPA = 40;
const SENSOR_MIN_MAX_KPA = 3;
const SENSOR_MAX_MIN_KPA = 38;

function hashPinValue(pin, existingSaltHex = null) {
  const saltHex = existingSaltHex || crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto.scryptSync(String(pin), saltHex, 32).toString('hex');
  return `v1:${saltHex}:${derivedHex}`;
}

function verifyPinHash(candidatePin, storedValue) {
  if (!storedValue || typeof storedValue !== 'string') return false;
  if (!storedValue.startsWith('v1:')) {
    // Legacy plaintext fallback for safe automatic migration
    const a = Buffer.from(String(candidatePin));
    const b = Buffer.from(String(storedValue));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const parts = storedValue.split(':');
  if (parts.length !== 3) return false;
  const [, saltHex, hashHex] = parts;
  const candidateHashHex = crypto.scryptSync(String(candidatePin), saltHex, 32).toString('hex');
  const a = Buffer.from(candidateHashHex, 'hex');
  const b = Buffer.from(hashHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function validateExerciseBounds({
  minPressure,
  maxPressure,
  holdDurationSec,
  repetitions,
  restDurationSec,
  sessionDurationSec,
}) {
  if (!Number.isFinite(minPressure) || minPressure < 1 || minPressure > SENSOR_MAX_MIN_KPA) {
    throw new Error(`Minimum pressure must be between 1 and ${SENSOR_MAX_MIN_KPA} kPa.`);
  }
  if (!Number.isFinite(maxPressure) || maxPressure < SENSOR_MIN_MAX_KPA || maxPressure > SENSOR_MAX_KPA) {
    if (Number.isFinite(minPressure) && Number.isFinite(maxPressure) && maxPressure <= minPressure) {
      throw new Error('Maximum pressure must be greater than minimum pressure.');
    }
    throw new Error(`Maximum pressure must be between ${SENSOR_MIN_MAX_KPA} and ${SENSOR_MAX_KPA} kPa.`);
  }
  if (maxPressure <= minPressure) {
    throw new Error('Maximum pressure must be greater than minimum pressure.');
  }
  if (maxPressure - minPressure < 2) {
    throw new Error('Target range must be at least 2 kPa wide.');
  }
  if (!Number.isInteger(holdDurationSec) || holdDurationSec < 1 || holdDurationSec > 120) {
    throw new Error('Hold duration must be between 1 and 120 seconds.');
  }
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 50) {
    throw new Error('Repetitions must be between 1 and 50.');
  }
  if (!Number.isInteger(restDurationSec) || restDurationSec < 0 || restDurationSec > 180) {
    throw new Error('Rest duration must be between 0 and 180 seconds.');
  }
  if (!Number.isInteger(sessionDurationSec) || sessionDurationSec < 10 || sessionDurationSec > 3600) {
    throw new Error('Session duration must be between 10 and 3600 seconds.');
  }
}

/**
 * Local SQLite persistence service for household profiles, exercise plans,
 * workouts, pressure readings, salted PIN hashing, recovery keys, and full backups.
 */
class SqliteService {
  constructor(dbFilePath) {
    this.dbFilePath = dbFilePath;
    fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
    this.db = new DatabaseSync(dbFilePath);
    this.initSchema();
    this.verifyIntegrity();
    this.seedDefaultsIfEmpty();
    this.ensurePinRecoveryCode();
    this.syncNextPatientSeq();
  }

  verifyIntegrity() {
    const check = this.db.prepare('PRAGMA quick_check(1)').get();
    const res = check ? Object.values(check)[0] : 'ok';
    if (res !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${res}`);
    }
  }

  initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 3000;

      CREATE TABLE IF NOT EXISTS patients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        patient_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        age INTEGER,
        affected_knee TEXT DEFAULT 'Right Knee',
        notes TEXT DEFAULT '',
        profile_color TEXT DEFAULT '#0284c7',
        config_locked INTEGER NOT NULL DEFAULT 1,
        reminder_time TEXT DEFAULT '',
        daily_goal INTEGER NOT NULL DEFAULT 1,
        share_remote INTEGER NOT NULL DEFAULT 0,
        pending_config_json TEXT DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS remote_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL,
        role TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        allowed_patient_ids_json TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        last_seen_at TEXT
      );

      CREATE TABLE IF NOT EXISTS remote_access_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_label TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        patient_db_id INTEGER,
        detail TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS exercise_configs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        patient_id INTEGER NOT NULL UNIQUE,
        min_pressure REAL NOT NULL,
        max_pressure REAL NOT NULL,
        hold_duration_sec INTEGER NOT NULL,
        repetitions INTEGER NOT NULL,
        rest_duration_sec INTEGER NOT NULL,
        session_duration_sec INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        patient_db_id INTEGER,
        patient_code TEXT NOT NULL,
        patient_name TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        sensor_source TEXT NOT NULL DEFAULT 'simulated',
        min_pressure REAL NOT NULL,
        max_pressure REAL NOT NULL,
        hold_duration_sec INTEGER NOT NULL,
        rest_duration_sec INTEGER NOT NULL,
        session_duration_sec INTEGER NOT NULL,
        total_reps_prescribed INTEGER NOT NULL,
        completed_reps INTEGER NOT NULL,
        successful_holds INTEGER NOT NULL,
        avg_pressure REAL,
        max_measured_pressure REAL,
        min_measured_pressure REAL,
        time_in_target_pct REAL NOT NULL DEFAULT 0,
        actual_duration_sec INTEGER NOT NULL,
        completion_status TEXT NOT NULL,
        pain_rating INTEGER DEFAULT NULL,
        FOREIGN KEY (patient_db_id) REFERENCES patients(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS pressure_readings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        timestamp_ms INTEGER NOT NULL,
        offset_sec REAL NOT NULL,
        pressure_kpa REAL,
        connected INTEGER NOT NULL,
        valid INTEGER NOT NULL,
        feedback_state TEXT NOT NULL,
        rep_number INTEGER NOT NULL,
        phase TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_readings_session_id ON pressure_readings(session_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sessions_patient_db_id ON sessions(patient_db_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_patient_code ON sessions(patient_code);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const cols = this.db.prepare('PRAGMA table_info(patients)').all();
    if (!cols.some((c) => c.name === 'profile_color')) {
      this.db.exec("ALTER TABLE patients ADD COLUMN profile_color TEXT DEFAULT '#0284c7'");
    }
    if (!cols.some((c) => c.name === 'config_locked')) {
      this.db.exec('ALTER TABLE patients ADD COLUMN config_locked INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.some((c) => c.name === 'reminder_time')) {
      this.db.exec("ALTER TABLE patients ADD COLUMN reminder_time TEXT DEFAULT ''");
    }
    if (!cols.some((c) => c.name === 'daily_goal')) {
      this.db.exec('ALTER TABLE patients ADD COLUMN daily_goal INTEGER NOT NULL DEFAULT 1');
    }
    if (!cols.some((c) => c.name === 'share_remote')) {
      this.db.exec('ALTER TABLE patients ADD COLUMN share_remote INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.some((c) => c.name === 'pending_config_json')) {
      this.db.exec('ALTER TABLE patients ADD COLUMN pending_config_json TEXT DEFAULT NULL');
    }
    const sessionCols = this.db.prepare('PRAGMA table_info(sessions)').all();
    if (!sessionCols.some((c) => c.name === 'pain_rating')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN pain_rating INTEGER DEFAULT NULL');
    }

    // Clamp legacy presets above the 40 kPa physical transducer span safely on upgrade
    const versionRow = this.db.prepare('PRAGMA user_version').get();
    const curVer = versionRow?.user_version ?? 0;
    if (curVer < 3) {
      this.db.exec(`
        UPDATE exercise_configs SET max_pressure = 36 WHERE max_pressure > 40;
        UPDATE exercise_configs SET min_pressure = 22 WHERE min_pressure >= max_pressure;
      `);
    }

    this.db.exec('PRAGMA user_version = 4');
  }

  seedDefaultsIfEmpty() {
    const countRow = this.db.prepare('SELECT COUNT(*) AS count FROM patients').get();
    if (countRow && countRow.count > 0) {
      return;
    }

    const now = new Date().toISOString();
    const insertPatient = this.db.prepare(`
      INSERT INTO patients (
        patient_code, name, age, affected_knee, notes,
        profile_color, config_locked, reminder_time, daily_goal, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertCfg = this.db.prepare(`
      INSERT INTO exercise_configs (
        patient_id, min_pressure, max_pressure, hold_duration_sec,
        repetitions, rest_duration_sec, session_duration_sec, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedPatients = [
      {
        code: 'PT-001',
        name: 'Aarav Sharma',
        age: 34,
        knee: 'Right Knee',
        color: '#0284c7',
        locked: 1,
        reminderTime: '',
        dailyGoal: 2,
        notes: 'ACL recovery — Week 4 steady quad press',
        cfg: [16, 32, 10, 5, 5, 180],
      },
      {
        code: 'PT-002',
        name: 'Meera Nair',
        age: 64,
        knee: 'Left Knee',
        color: '#16a34a',
        locked: 1,
        reminderTime: '09:00',
        dailyGoal: 2,
        notes: 'Gentle knee replacement strengthening',
        cfg: [12, 25, 8, 5, 8, 240],
      },
      {
        code: 'PT-003',
        name: 'Rohan Verma',
        age: 46,
        knee: 'Right Knee',
        color: '#d97706',
        locked: 1,
        reminderTime: '',
        dailyGoal: 1,
        notes: 'Meniscus recovery — progressive isometric hold',
        cfg: [22, 36, 10, 8, 5, 300],
      },
    ];

    this.db.exec('BEGIN');
    try {
      for (const p of seedPatients) {
        const res = insertPatient.run(
          p.code,
          p.name,
          p.age,
          p.knee,
          p.notes,
          p.color,
          p.locked,
          p.reminderTime,
          p.dailyGoal,
          now,
          now
        );
        insertCfg.run(res.lastInsertRowid, ...p.cfg, now);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  ensurePinRecoveryCode() {
    const existing = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'pin_recovery_code'")
      .get();
    if (existing) return;
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    this.db
      .prepare("INSERT INTO app_settings (key, value) VALUES ('pin_recovery_code', ?)")
      .run(JSON.stringify(formatted));
  }

  getRecoveryCode() {
    this.ensurePinRecoveryCode();
    const row = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'pin_recovery_code'")
      .get();
    try {
      return JSON.parse(row.value);
    } catch {
      return row?.value || null;
    }
  }

  resetDoctorPinWithRecovery(recoveryInput) {
    const stored = this.getRecoveryCode();
    const cleanInput = String(recoveryInput || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cleanStored = String(stored || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanStored || cleanInput !== cleanStored) {
      return { ok: false, error: 'Invalid recovery code.' };
    }
    this.db.prepare("DELETE FROM app_settings WHERE key = 'doctor_pin'").run();
    return { ok: true };
  }

  /**
   * Ensure next_patient_seq in app_settings stays strictly higher than any
   * previously assigned patient code or row id (so deleting a patient never recycles PT-XXX).
   */
  syncNextPatientSeq(candidateMinSeq = 1) {
    const seqRow = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'next_patient_seq'")
      .get();
    let storedSeq = 1;
    if (seqRow) {
      try {
        const parsed = Number(JSON.parse(seqRow.value));
        if (Number.isInteger(parsed) && parsed > 0) storedSeq = parsed;
      } catch {
        storedSeq = 1;
      }
    }

    const codeRows = this.db.prepare('SELECT id, patient_code FROM patients').all();
    const sessionCodeRows = this.db.prepare('SELECT DISTINCT patient_code FROM sessions').all();

    let maxUsed = Math.max(0, candidateMinSeq - 1);
    for (const r of codeRows) {
      if (Number.isInteger(r.id)) maxUsed = Math.max(maxUsed, r.id);
      const m = String(r.patient_code || '').match(/^PT-(\d+)$/i);
      if (m) maxUsed = Math.max(maxUsed, parseInt(m[1], 10));
    }
    for (const r of sessionCodeRows) {
      const m = String(r.patient_code || '').match(/^PT-(\d+)$/i);
      if (m) maxUsed = Math.max(maxUsed, parseInt(m[1], 10));
    }

    const nextSeq = Math.max(storedSeq, maxUsed + 1);
    if (!seqRow || nextSeq !== storedSeq) {
      this.db
        .prepare(
          "INSERT INTO app_settings (key, value) VALUES ('next_patient_seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(JSON.stringify(nextSeq));
    }
    return nextSeq;
  }

  getNextPatientCode() {
    const seq = this.syncNextPatientSeq();
    return `PT-${String(seq).padStart(3, '0')}`;
  }

  mapPatientRow(row) {
    if (!row) return null;
    let pendingConfig = null;
    if (row.pending_config_json) {
      try {
        pendingConfig = JSON.parse(row.pending_config_json);
      } catch {
        pendingConfig = null;
      }
    }
    return {
      id: row.id,
      patientCode: row.patient_code,
      name: row.name,
      age: row.age,
      affectedKnee: row.affected_knee,
      notes: row.notes,
      profileColor: row.profile_color || '#0284c7',
      configLocked: Boolean(row.config_locked),
      reminderTime: row.reminder_time || '',
      dailyGoal: Number(row.daily_goal || 1),
      shareRemote: Boolean(row.share_remote),
      pendingConfig,
      sessionsCount: Number(row.sessions_count || 0),
      lastSessionAt: row.last_session_at || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      defaultConfig: {
        minPressure: row.min_pressure ?? 16,
        maxPressure: row.max_pressure ?? 32,
        holdDurationSec: row.hold_duration_sec ?? 10,
        repetitions: row.repetitions ?? 5,
        restDurationSec: row.rest_duration_sec ?? 5,
        sessionDurationSec: row.session_duration_sec ?? 180,
      },
    };
  }

  listPatients() {
    const rows = this.db
      .prepare(
        `SELECT p.*,
                c.min_pressure, c.max_pressure, c.hold_duration_sec,
                c.repetitions, c.rest_duration_sec, c.session_duration_sec,
                COALESCE(s.sessions_count, 0) AS sessions_count,
                s.last_session_at
         FROM patients p
         LEFT JOIN exercise_configs c ON c.patient_id = p.id
         LEFT JOIN (
           SELECT patient_db_id, COUNT(*) AS sessions_count, MAX(started_at) AS last_session_at
           FROM sessions
           WHERE patient_db_id IS NOT NULL
           GROUP BY patient_db_id
         ) s ON s.patient_db_id = p.id
         ORDER BY p.id ASC`
      )
      .all();

    return rows.map((row) => this.mapPatientRow(row));
  }

  getPatientById(patientId) {
    const row = this.db
      .prepare(
        `SELECT p.*,
                c.min_pressure, c.max_pressure, c.hold_duration_sec,
                c.repetitions, c.rest_duration_sec, c.session_duration_sec,
                COALESCE(s.sessions_count, 0) AS sessions_count,
                s.last_session_at
         FROM patients p
         LEFT JOIN exercise_configs c ON c.patient_id = p.id
         LEFT JOIN (
           SELECT patient_db_id, COUNT(*) AS sessions_count, MAX(started_at) AS last_session_at
           FROM sessions
           WHERE patient_db_id IS NOT NULL
           GROUP BY patient_db_id
         ) s ON s.patient_db_id = p.id
         WHERE p.id = ?`
      )
      .get(patientId);
    return this.mapPatientRow(row);
  }

  savePatient(patient) {
    const code = String(patient?.patientCode ?? '').trim().slice(0, 32);
    const rawName = String(patient?.name ?? '').trim().slice(0, 80);
    const name = rawName.replace(/(^|\s)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
    if (!code || !name) {
      throw new Error('Member ID and Full Name are required.');
    }

    const now = new Date().toISOString();
    const cfg = patient.defaultConfig || {};
    const parsedCfg = {
      minPressure: Number(cfg.minPressure ?? 16),
      maxPressure: Number(cfg.maxPressure ?? 32),
      holdDurationSec: Math.trunc(Number(cfg.holdDurationSec ?? 10)),
      repetitions: Math.trunc(Number(cfg.repetitions ?? 5)),
      restDurationSec: Math.trunc(Number(cfg.restDurationSec ?? 5)),
      sessionDurationSec: Math.trunc(Number(cfg.sessionDurationSec ?? 180)),
    };
    validateExerciseBounds(parsedCfg);

    const profileColor = String(patient.profileColor || '#0284c7').slice(0, 24);
    const configLocked = patient.configLocked === undefined ? 1 : (patient.configLocked ? 1 : 0);
    const reminderRaw = String(patient.reminderTime || '').trim();
    const reminderTime = /^\d{2}:\d{2}$/.test(reminderRaw) ? reminderRaw : '';
    const dailyGoal = Math.max(1, Math.min(5, Math.trunc(Number(patient.dailyGoal || 1))));
    const parsedAge =
      patient.age === null || patient.age === undefined || patient.age === ''
        ? null
        : Math.trunc(Number(patient.age));
    if (parsedAge !== null && (!Number.isInteger(parsedAge) || parsedAge < 1 || parsedAge > 120)) {
      throw new Error('Age must be a whole number between 1 and 120.');
    }

    let patientId = patient.id ? Number(patient.id) : null;

    this.db.exec('BEGIN');
    try {
      if (patientId) {
        const res = this.db
          .prepare(
            `UPDATE patients
             SET patient_code = ?, name = ?, age = ?, affected_knee = ?,
                 notes = ?, profile_color = ?, config_locked = ?, reminder_time = ?, daily_goal = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            code,
            name,
            parsedAge,
            String(patient.affectedKnee || 'Right Knee').slice(0, 40),
            String(patient.notes || '').slice(0, 500),
            profileColor,
            configLocked,
            reminderTime,
            dailyGoal,
            now,
            patientId
          );

        if (res.changes === 0) {
          throw new Error('Cannot save: profile was deleted.');
        }

        this.db
          .prepare(
            `UPDATE sessions
             SET patient_code = ?, patient_name = ?
             WHERE patient_db_id = ?`
          )
          .run(code, name, patientId);
      } else {
        const res = this.db
          .prepare(
            `INSERT INTO patients (
               patient_code, name, age, affected_knee, notes,
               profile_color, config_locked, reminder_time, daily_goal, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            code,
            name,
            parsedAge,
            String(patient.affectedKnee || 'Right Knee').slice(0, 40),
            String(patient.notes || '').slice(0, 500),
            profileColor,
            configLocked,
            reminderTime,
            dailyGoal,
            now,
            now
          );
        patientId = Number(res.lastInsertRowid);
      }

      this.db
        .prepare(
          `INSERT INTO exercise_configs (
             patient_id, min_pressure, max_pressure, hold_duration_sec,
             repetitions, rest_duration_sec, session_duration_sec, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(patient_id) DO UPDATE SET
             min_pressure = excluded.min_pressure,
             max_pressure = excluded.max_pressure,
             hold_duration_sec = excluded.hold_duration_sec,
             repetitions = excluded.repetitions,
             rest_duration_sec = excluded.rest_duration_sec,
             session_duration_sec = excluded.session_duration_sec,
             updated_at = excluded.updated_at`
        )
        .run(
          patientId,
          parsedCfg.minPressure,
          parsedCfg.maxPressure,
          parsedCfg.holdDurationSec,
          parsedCfg.repetitions,
          parsedCfg.restDurationSec,
          parsedCfg.sessionDurationSec,
          now
        );

      const m = code.match(/^PT-(\d+)$/i);
      const minSeq = m ? parseInt(m[1], 10) + 1 : patientId + 1;
      this.syncNextPatientSeq(minSeq);

      this.db.exec('COMMIT');
      return this.getPatientById(patientId);
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      if (String(err?.message || '').includes('UNIQUE constraint failed')) {
        throw new Error(`Member ID "${code}" already exists.`);
      }
      throw err;
    }
  }

  upsertExerciseConfigRow(patientId, nums, now) {
    validateExerciseBounds(nums);
    this.db
      .prepare(
        `INSERT INTO exercise_configs (
           patient_id, min_pressure, max_pressure, hold_duration_sec,
           repetitions, rest_duration_sec, session_duration_sec, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(patient_id) DO UPDATE SET
           min_pressure = excluded.min_pressure,
           max_pressure = excluded.max_pressure,
           hold_duration_sec = excluded.hold_duration_sec,
           repetitions = excluded.repetitions,
           rest_duration_sec = excluded.rest_duration_sec,
           session_duration_sec = excluded.session_duration_sec,
           updated_at = excluded.updated_at`
      )
      .run(
        patientId,
        nums.minPressure,
        nums.maxPressure,
        nums.holdDurationSec,
        nums.repetitions,
        nums.restDurationSec,
        nums.sessionDurationSec,
        now
      );
  }

  savePatientExerciseConfig(patientDbId, config) {
    const id = Number(patientDbId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid patient ID for exercise config.');
    }

    const nums = {
      minPressure: Number(config?.minPressure),
      maxPressure: Number(config?.maxPressure),
      holdDurationSec: Math.trunc(Number(config?.holdDurationSec)),
      repetitions: Math.trunc(Number(config?.repetitions)),
      restDurationSec: Math.trunc(Number(config?.restDurationSec)),
      sessionDurationSec: Math.trunc(Number(config?.sessionDurationSec)),
    };
    validateExerciseBounds(nums);

    const existing = this.db.prepare('SELECT id FROM patients WHERE id = ?').get(id);
    if (!existing) {
      throw new Error('Patient profile does not exist.');
    }

    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.upsertExerciseConfigRow(id, nums, now);
      this.db.prepare('UPDATE patients SET updated_at = ? WHERE id = ?').run(now, id);
      this.db.exec('COMMIT');
      return this.getPatientById(id);
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  saveSession(summary) {
    if (!summary || (!summary.patientId && !summary.patientName)) {
      throw new Error('Session payload must include member identity.');
    }

    const insertSession = this.db.prepare(`
      INSERT INTO sessions (
        patient_db_id, patient_code, patient_name, started_at, ended_at,
        sensor_source, min_pressure, max_pressure, hold_duration_sec,
        rest_duration_sec, session_duration_sec, total_reps_prescribed,
        completed_reps, successful_holds, avg_pressure,
        max_measured_pressure, min_measured_pressure, time_in_target_pct,
        actual_duration_sec, completion_status, pain_rating
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.db.exec('BEGIN');
    try {
      let resolvedPatient = null;
      if (
        summary.patientDbId !== undefined &&
        summary.patientDbId !== null &&
        Number.isInteger(Number(summary.patientDbId))
      ) {
        resolvedPatient = this.db
          .prepare('SELECT id, patient_code, name FROM patients WHERE id = ?')
          .get(Number(summary.patientDbId));
      } else if (summary.patientId) {
        resolvedPatient = this.db
          .prepare('SELECT id, patient_code, name FROM patients WHERE UPPER(patient_code) = UPPER(?)')
          .get(String(summary.patientId));
      }

      const res = insertSession.run(
        resolvedPatient ? resolvedPatient.id : null,
        resolvedPatient ? resolvedPatient.patient_code : String(summary.patientId || '').slice(0, 32),
        resolvedPatient ? resolvedPatient.name : String(summary.patientName || '').slice(0, 80),
        String(summary.startedAtIso || new Date().toISOString()),
        String(summary.endedAtIso || new Date().toISOString()),
        summary.sensorSource === 'hardware' ? 'hardware' : 'simulated',
        Number(summary.prescribedMinPressure ?? 16),
        Number(summary.prescribedMaxPressure ?? 32),
        Math.max(1, Math.trunc(Number(summary.prescribedHoldDurationSec ?? 10))),
        Math.max(0, Math.trunc(Number(summary.prescribedRestDurationSec ?? 0))),
        Math.max(10, Math.trunc(Number(summary.prescribedSessionDurationSec ?? 180))),
        Math.max(1, Math.trunc(Number(summary.totalRepsPrescribed ?? 5))),
        Math.max(0, Math.trunc(Number(summary.completedReps ?? 0))),
        Math.max(0, Math.trunc(Number(summary.successfulHolds ?? 0))),
        typeof summary.avgPressure === 'number' && Number.isFinite(summary.avgPressure)
          ? summary.avgPressure
          : null,
        typeof summary.maxPressure === 'number' && Number.isFinite(summary.maxPressure)
          ? summary.maxPressure
          : null,
        typeof summary.minPressure === 'number' && Number.isFinite(summary.minPressure)
          ? summary.minPressure
          : null,
        Number(summary.timeInTargetPct ?? 0),
        Math.max(0, Math.trunc(Number(summary.actualDurationSec ?? 0))),
        summary.completionStatus === 'completed' ? 'completed' : 'ended_early',
        Number.isInteger(Number(summary.painRating)) && Number(summary.painRating) >= 0 && Number(summary.painRating) <= 10
          ? Number(summary.painRating)
          : null
      );

      const sessionId = Number(res.lastInsertRowid);
      const insertReading = this.db.prepare(`
        INSERT INTO pressure_readings (
          session_id, timestamp_ms, offset_sec, pressure_kpa,
          connected, valid, feedback_state, rep_number, phase
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const rawReadings = Array.isArray(summary.readings) ? summary.readings : [];
      // Cap stored points cleanly to max 20,000 rows per session (~1.1 hours at 5Hz)
      const cappedReadings = rawReadings.length > 20000 ? rawReadings.slice(-20000) : rawReadings;
      for (const r of cappedReadings) {
        insertReading.run(
          sessionId,
          Math.trunc(Number(r.timestampMs || Date.now())),
          Number(r.offsetSec || 0),
          typeof r.pressureKpa === 'number' && Number.isFinite(r.pressureKpa) ? r.pressureKpa : null,
          r.connected ? 1 : 0,
          r.valid ? 1 : 0,
          String(r.feedbackState || 'DISCONNECTED').slice(0, 24),
          Math.max(0, Math.trunc(Number(r.repNumber || 0))),
          String(r.phase || 'IDLE').slice(0, 24)
        );
      }

      // Queue saved session for Stage 2 cloud upload / offline retry
      this.db
        .prepare(
          `INSERT INTO sync_queue (entity_type, entity_id, status, attempts, last_error, updated_at)
           VALUES ('session', ?, 'pending', 0, '', ?)`
        )
        .run(sessionId, new Date().toISOString());

      this.db.exec('COMMIT');
      return this.getSessionById(sessionId);
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listSessions(limit = 500) {
    const safeLimit = Math.max(1, Math.min(2000, Math.trunc(Number(limit) || 500)));
    const rows = this.db
      .prepare(
        `SELECT * FROM sessions
         ORDER BY started_at DESC, id DESC
         LIMIT ?`
      )
      .all(safeLimit);

    return rows.map((row) => ({
      id: row.id,
      patientDbId: row.patient_db_id,
      patientId: row.patient_code,
      patientName: row.patient_name,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      sensorSource: row.sensor_source,
      isSimulated: row.sensor_source === 'simulated',
      prescribedMinPressure: row.min_pressure,
      prescribedMaxPressure: row.max_pressure,
      prescribedHoldDurationSec: row.hold_duration_sec,
      prescribedRestDurationSec: row.rest_duration_sec,
      prescribedSessionDurationSec: row.session_duration_sec,
      totalRepsPrescribed: row.total_reps_prescribed,
      completedReps: row.completed_reps,
      successfulHolds: row.successful_holds,
      avgPressure: row.avg_pressure,
      maxPressure: row.max_measured_pressure,
      minPressure: row.min_measured_pressure,
      timeInTargetPct: row.time_in_target_pct,
      actualDurationSec: row.actual_duration_sec,
      completionStatus: row.completion_status,
      painRating: row.pain_rating ?? null,
    }));
  }

  setSessionPainRating(sessionId, painRating) {
    const id = Number(sessionId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid session ID.');
    }
    const clean =
      painRating === null || painRating === undefined || painRating === ''
        ? null
        : Math.trunc(Number(painRating));
    if (clean !== null && (!Number.isInteger(clean) || clean < 0 || clean > 10)) {
      throw new Error('Pain rating must be a whole number from 0 to 10.');
    }
    this.db.prepare('UPDATE sessions SET pain_rating = ? WHERE id = ?').run(clean, id);
    return this.getSessionById(id);
  }

  getSessionById(sessionId) {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!row) return null;

    const readings = this.db
      .prepare(
        `SELECT timestamp_ms, offset_sec, pressure_kpa, connected, valid, feedback_state, rep_number, phase
         FROM pressure_readings
         WHERE session_id = ?
         ORDER BY id ASC`
      )
      .all(sessionId)
      .map((r) => ({
        timestampMs: r.timestamp_ms,
        offsetSec: r.offset_sec,
        pressureKpa: r.pressure_kpa,
        connected: Boolean(r.connected),
        valid: Boolean(r.valid),
        feedbackState: r.feedback_state,
        repNumber: r.rep_number,
        phase: r.phase,
      }));

    return {
      id: row.id,
      patientDbId: row.patient_db_id,
      patientId: row.patient_code,
      patientName: row.patient_name,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      sensorSource: row.sensor_source,
      isSimulated: row.sensor_source === 'simulated',
      prescribedMinPressure: row.min_pressure,
      prescribedMaxPressure: row.max_pressure,
      prescribedHoldDurationSec: row.hold_duration_sec,
      prescribedRestDurationSec: row.rest_duration_sec,
      prescribedSessionDurationSec: row.session_duration_sec,
      totalRepsPrescribed: row.total_reps_prescribed,
      completedReps: row.completed_reps,
      successfulHolds: row.successful_holds,
      avgPressure: row.avg_pressure,
      maxPressure: row.max_measured_pressure,
      minPressure: row.min_measured_pressure,
      timeInTargetPct: row.time_in_target_pct,
      actualDurationSec: row.actual_duration_sec,
      completionStatus: row.completion_status,
      painRating: row.pain_rating ?? null,
      readings,
    };
  }

  getSettings() {
    const rows = this.db.prepare('SELECT key, value FROM app_settings').all();
    const out = {};
    for (const r of rows) {
      if (INTERNAL_SETTING_KEYS.has(r.key)) continue;
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        out[r.key] = r.value;
      }
    }
    return out;
  }

  saveSettings(settingsObj) {
    if (!settingsObj || typeof settingsObj !== 'object' || Array.isArray(settingsObj)) {
      throw new Error('Invalid settings payload.');
    }
    const stmt = this.db.prepare(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    );
    for (const [k, v] of Object.entries(settingsObj)) {
      if (INTERNAL_SETTING_KEYS.has(k) || !/^[a-zA-Z0-9_]{1,64}$/.test(k)) continue;
      stmt.run(k, JSON.stringify(v));
    }
    return this.getSettings();
  }

  deletePatient(patientId) {
    const id = Number(patientId);
    if (!Number.isInteger(id) || id <= 0) {
      return { deleted: null };
    }

    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM sessions WHERE patient_db_id = ?').run(id);
      this.db.prepare('DELETE FROM patients WHERE id = ?').run(id);

      const activeId = this.getActiveProfileId();
      if (activeId === id) {
        this.setActiveProfileId(null);
      }
      this.db.exec('COMMIT');
      return { deleted: id };
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  hasDoctorPin() {
    const row = this.db.prepare("SELECT value FROM app_settings WHERE key = 'doctor_pin'").get();
    return Boolean(row && row.value);
  }

  verifyDoctorPin(candidatePin) {
    const row = this.db.prepare("SELECT value FROM app_settings WHERE key = 'doctor_pin'").get();
    if (!row) return true;
    let stored = row.value;
    try {
      stored = JSON.parse(row.value);
    } catch {
      stored = row.value;
    }
    const ok = verifyPinHash(candidatePin, stored);
    // Upgrade legacy plaintext PIN automatically to salted scrypt hash upon verification
    if (ok && typeof stored === 'string' && !stored.startsWith('v1:')) {
      this.setDoctorPin(candidatePin);
    }
    return ok;
  }

  setDoctorPin(pin) {
    const val = pin === null || pin === undefined || String(pin).trim() === '' ? null : String(pin).trim();
    if (val === null) {
      this.db.prepare("DELETE FROM app_settings WHERE key = 'doctor_pin'").run();
      return false;
    }
    if (!/^\d{4}$/.test(val)) {
      throw new Error('Physio PIN must be exactly 4 digits.');
    }
    const hashed = hashPinValue(val);
    this.db
      .prepare(
        "INSERT INTO app_settings (key, value) VALUES ('doctor_pin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(hashed));
    return true;
  }

  getActiveProfileId() {
    const row = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'active_profile_id'")
      .get();
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  setActiveProfileId(id) {
    if (id === null || id === undefined || id === '') {
      this.db.prepare("DELETE FROM app_settings WHERE key = 'active_profile_id'").run();
      return null;
    }
    const num = Number(id);
    if (!Number.isInteger(num) || num <= 0) {
      this.db.prepare("DELETE FROM app_settings WHERE key = 'active_profile_id'").run();
      return null;
    }
    this.db
      .prepare(
        "INSERT INTO app_settings (key, value) VALUES ('active_profile_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(num));
    return num;
  }

  exportBackupSnapshot() {
    const patients = this.listPatients();
    const sessionIds = this.db.prepare('SELECT id FROM sessions ORDER BY id ASC').all();
    const sessions = sessionIds.map((r) => this.getSessionById(r.id)).filter(Boolean);
    const settings = this.getSettings();
    return {
      format: 'kneerehab-backup-v1',
      exportedAt: new Date().toISOString(),
      patients,
      sessions,
      settings,
    };
  }

  restoreBackupSnapshot(snapshot) {
    if (!snapshot || snapshot.format !== 'kneerehab-backup-v1' || !Array.isArray(snapshot.patients)) {
      throw new Error('Invalid or unsupported KneeRehab backup file.');
    }
    const sessionsList = Array.isArray(snapshot.sessions) ? snapshot.sessions : [];

    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM pressure_readings; DELETE FROM sessions; DELETE FROM exercise_configs; DELETE FROM patients;');
      const oldToNewPatientId = new Map();

      const insertPatient = this.db.prepare(`
        INSERT INTO patients (
          patient_code, name, age, affected_knee, notes,
          profile_color, config_locked, reminder_time, daily_goal, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertCfg = this.db.prepare(`
        INSERT INTO exercise_configs (
          patient_id, min_pressure, max_pressure, hold_duration_sec,
          repetitions, rest_duration_sec, session_duration_sec, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const now = new Date().toISOString();
      for (const p of snapshot.patients) {
        const cfg = p.defaultConfig || {};
        const parsedCfg = {
          minPressure: Math.min(38, Math.max(1, Number(cfg.minPressure ?? 16))),
          maxPressure: Math.min(40, Math.max(3, Number(cfg.maxPressure ?? 32))),
          holdDurationSec: Math.min(120, Math.max(1, Math.trunc(Number(cfg.holdDurationSec ?? 10)))),
          repetitions: Math.min(50, Math.max(1, Math.trunc(Number(cfg.repetitions ?? 5)))),
          restDurationSec: Math.min(180, Math.max(0, Math.trunc(Number(cfg.restDurationSec ?? 5)))),
          sessionDurationSec: Math.min(3600, Math.max(10, Math.trunc(Number(cfg.sessionDurationSec ?? 180)))),
        };
        const res = insertPatient.run(
          String(p.patientCode || 'PT-001').slice(0, 32),
          String(p.name || 'Member').slice(0, 80),
          p.age ?? null,
          String(p.affectedKnee || 'Right Knee').slice(0, 40),
          String(p.notes || '').slice(0, 500),
          String(p.profileColor || '#0284c7').slice(0, 24),
          p.configLocked === undefined ? 1 : (p.configLocked ? 1 : 0),
          String(p.reminderTime || '').slice(0, 10),
          Math.max(1, Math.min(5, Math.trunc(Number(p.dailyGoal || 1)))),
          p.createdAt || now,
          p.updatedAt || now
        );
        const newId = Number(res.lastInsertRowid);
        oldToNewPatientId.set(p.id, newId);
        insertCfg.run(
          newId,
          parsedCfg.minPressure,
          parsedCfg.maxPressure,
          parsedCfg.holdDurationSec,
          parsedCfg.repetitions,
          parsedCfg.restDurationSec,
          parsedCfg.sessionDurationSec,
          now
        );
      }

      const insertSession = this.db.prepare(`
        INSERT INTO sessions (
          patient_db_id, patient_code, patient_name, started_at, ended_at,
          sensor_source, min_pressure, max_pressure, hold_duration_sec,
          rest_duration_sec, session_duration_sec, total_reps_prescribed,
          completed_reps, successful_holds, avg_pressure,
          max_measured_pressure, min_measured_pressure, time_in_target_pct,
          actual_duration_sec, completion_status, pain_rating
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertReading = this.db.prepare(`
        INSERT INTO pressure_readings (
          session_id, timestamp_ms, offset_sec, pressure_kpa,
          connected, valid, feedback_state, rep_number, phase
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const s of sessionsList) {
        const mappedPid = oldToNewPatientId.get(s.patientDbId) ?? null;
        const sRes = insertSession.run(
          mappedPid,
          String(s.patientId || ''),
          String(s.patientName || ''),
          s.startedAt || now,
          s.endedAt || now,
          s.sensorSource === 'hardware' ? 'hardware' : 'simulated',
          Number(s.prescribedMinPressure ?? 16),
          Number(s.prescribedMaxPressure ?? 32),
          Number(s.prescribedHoldDurationSec ?? 10),
          Number(s.prescribedRestDurationSec ?? 5),
          Number(s.prescribedSessionDurationSec ?? 180),
          Number(s.totalRepsPrescribed ?? 5),
          Number(s.completedReps ?? 0),
          Number(s.successfulHolds ?? 0),
          s.avgPressure ?? null,
          s.maxPressure ?? null,
          s.minPressure ?? null,
          Number(s.timeInTargetPct ?? 0),
          Number(s.actualDurationSec ?? 0),
          s.completionStatus === 'completed' ? 'completed' : 'ended_early',
          s.painRating ?? null
        );
        const sid = Number(sRes.lastInsertRowid);
        for (const r of s.readings || []) {
          insertReading.run(
            sid,
            r.timestampMs || Date.now(),
            r.offsetSec || 0,
            r.pressureKpa ?? null,
            r.connected ? 1 : 0,
            r.valid ? 1 : 0,
            r.feedbackState || 'DISCONNECTED',
            r.repNumber || 0,
            r.phase || 'IDLE'
          );
        }
      }

      if (snapshot.settings && typeof snapshot.settings === 'object') {
        this.saveSettings(snapshot.settings);
      }
      this.syncNextPatientSeq();
      this.db.exec('COMMIT');
      return {
        patientsCount: snapshot.patients.length,
        sessionsCount: sessionsList.length,
      };
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  setPatientShareRemote(patientId, enabled) {
    const id = Number(patientId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid patient ID.');
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE patients SET share_remote = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, now, id);
    if (res.changes === 0) throw new Error('Profile not found.');
    return this.getPatientById(id);
  }

  queuePendingPatientConfig(patientId, rawConfig, actorLabel = 'Remote Doctor') {
    const id = Number(patientId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid patient ID.');
    const patient = this.getPatientById(id);
    if (!patient) throw new Error('Patient profile does not exist.');
    if (!patient.shareRemote) {
      throw new Error('Remote access is disabled for this household profile.');
    }

    const parsedCfg = {
      minPressure: Number(rawConfig?.minPressure ?? patient.defaultConfig.minPressure),
      maxPressure: Number(rawConfig?.maxPressure ?? patient.defaultConfig.maxPressure),
      holdDurationSec: Math.trunc(Number(rawConfig?.holdDurationSec ?? patient.defaultConfig.holdDurationSec)),
      repetitions: Math.trunc(Number(rawConfig?.repetitions ?? patient.defaultConfig.repetitions)),
      restDurationSec: Math.trunc(Number(rawConfig?.restDurationSec ?? patient.defaultConfig.restDurationSec)),
      sessionDurationSec: Math.trunc(Number(rawConfig?.sessionDurationSec ?? patient.defaultConfig.sessionDurationSec)),
    };
    validateExerciseBounds(parsedCfg);

    const payload = {
      ...parsedCfg,
      configLocked:
        rawConfig?.configLocked !== undefined ? Boolean(rawConfig.configLocked) : patient.configLocked,
      notes:
        rawConfig?.notes !== undefined
          ? String(rawConfig.notes).trim().slice(0, 500)
          : patient.notes,
      updatedBy: String(actorLabel || 'Remote Doctor').slice(0, 64),
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare('UPDATE patients SET pending_config_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(payload), payload.updatedAt, id);

    this.logRemoteAccess({
      actorLabel: payload.updatedBy,
      role: 'doctor',
      action: 'queue_plan',
      patientDbId: id,
      detail: `${payload.minPressure}-${payload.maxPressure} kPa, ${payload.holdDurationSec}s x ${payload.repetitions}`,
    });

    return this.getPatientById(id);
  }

  applyPendingPatientConfig(patientId) {
    const id = Number(patientId);
    const patient = this.getPatientById(id);
    if (!patient || !patient.pendingConfig) return patient;
    const pCfg = patient.pendingConfig;
    const now = new Date().toISOString();

    this.db.exec('BEGIN');
    try {
      this.upsertExerciseConfigRow(
        id,
        {
          minPressure: Number(pCfg.minPressure),
          maxPressure: Number(pCfg.maxPressure),
          holdDurationSec: Math.trunc(Number(pCfg.holdDurationSec)),
          repetitions: Math.trunc(Number(pCfg.repetitions)),
          restDurationSec: Math.trunc(Number(pCfg.restDurationSec)),
          sessionDurationSec: Math.trunc(Number(pCfg.sessionDurationSec)),
        },
        now
      );
      this.db
        .prepare(
          `UPDATE patients
           SET config_locked = ?, notes = ?, pending_config_json = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(
          pCfg.configLocked ? 1 : 0,
          String(pCfg.notes ?? patient.notes ?? ''),
          now,
          id
        );
      this.db.exec('COMMIT');
      return this.getPatientById(id);
    } catch (err) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  dismissPendingPatientConfig(patientId) {
    const id = Number(patientId);
    if (!Number.isInteger(id) || id <= 0) return null;
    this.db
      .prepare('UPDATE patients SET pending_config_json = NULL, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
    return this.getPatientById(id);
  }

  createRemoteToken({ label = 'Caregiver Viewer', role = 'caregiver', allowedPatientIds = '*', ttlHours = 24 } = {}) {
    const safeRole = role === 'doctor' ? 'doctor' : 'caregiver';
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const now = new Date();
    const safeHours = Math.max(1, Math.min(720, Number(ttlHours) || 24));
    const expiresAt = new Date(now.getTime() + safeHours * 3600 * 1000).toISOString();
    const allowedJson = JSON.stringify(
      Array.isArray(allowedPatientIds)
        ? allowedPatientIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
        : '*'
    );

    const res = this.db
      .prepare(
        `INSERT INTO remote_tokens (label, role, token_hash, allowed_patient_ids_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(label || 'Viewer').trim().slice(0, 64) || 'Viewer',
        safeRole,
        tokenHash,
        allowedJson,
        expiresAt,
        now.toISOString()
      );

    this.logRemoteAccess({
      actorLabel: label,
      role: safeRole,
      action: 'pair',
      detail: `Expires ${expiresAt}`,
    });

    return {
      rawToken,
      tokenRecord: {
        id: Number(res.lastInsertRowid),
        label: String(label || 'Viewer').trim().slice(0, 64) || 'Viewer',
        role: safeRole,
        expiresAt,
        createdAt: now.toISOString(),
      },
    };
  }

  verifyRemoteToken(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const tokenHash = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
    const row = this.db
      .prepare('SELECT * FROM remote_tokens WHERE token_hash = ?')
      .get(tokenHash);
    if (!row || row.revoked_at) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) return null;

    let allowedPatientIds = '*';
    try {
      allowedPatientIds = JSON.parse(row.allowed_patient_ids_json);
    } catch {
      allowedPatientIds = '*';
    }

    this.db
      .prepare('UPDATE remote_tokens SET last_seen_at = ? WHERE id = ?')
      .run(new Date().toISOString(), row.id);

    return {
      id: row.id,
      label: row.label,
      role: row.role,
      allowedPatientIds,
      expiresAt: row.expires_at,
    };
  }

  listRemoteTokens() {
    const nowIso = new Date().toISOString();
    return this.db
      .prepare(
        `SELECT id, label, role, allowed_patient_ids_json, expires_at, created_at, last_seen_at
         FROM remote_tokens
         WHERE revoked_at IS NULL AND expires_at > ?
         ORDER BY id DESC`
      )
      .all(nowIso)
      .map((r) => ({
        id: r.id,
        label: r.label,
        role: r.role,
        expiresAt: r.expires_at,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
      }));
  }

  revokeRemoteToken(tokenId) {
    const id = Number(tokenId);
    if (!Number.isInteger(id) || id <= 0) return { revoked: 0 };
    const res = this.db
      .prepare('UPDATE remote_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id);
    return { revoked: res.changes };
  }

  revokeAllRemoteTokens() {
    const res = this.db
      .prepare('UPDATE remote_tokens SET revoked_at = ? WHERE revoked_at IS NULL')
      .run(new Date().toISOString());
    this.logRemoteAccess({
      actorLabel: 'Local Device',
      role: 'admin',
      action: 'revoke_all',
      detail: `Revoked ${res.changes} tokens`,
    });
    return { revoked: res.changes };
  }

  logRemoteAccess({ actorLabel, role, action, patientDbId = null, detail = '' }) {
    this.db
      .prepare(
        `INSERT INTO remote_access_logs (actor_label, role, action, patient_db_id, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(actorLabel || 'Unknown').slice(0, 64),
        String(role || 'caregiver').slice(0, 24),
        String(action || 'view').slice(0, 32),
        patientDbId ?? null,
        String(detail || '').slice(0, 200),
        new Date().toISOString()
      );
  }

  listRemoteAccessLogs(limit = 30) {
    const safeLim = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 30)));
    return this.db
      .prepare('SELECT * FROM remote_access_logs ORDER BY id DESC LIMIT ?')
      .all(safeLim)
      .map((r) => ({
        id: r.id,
        actorLabel: r.actor_label,
        role: r.role,
        action: r.action,
        patientDbId: r.patient_db_id,
        detail: r.detail,
        createdAt: r.created_at,
      }));
  }

  listSyncQueueSummary() {
    const rows = this.db
      .prepare('SELECT status, COUNT(*) AS cnt FROM sync_queue GROUP BY status')
      .all();
    let pendingCount = 0;
    let syncedCount = 0;
    for (const r of rows) {
      if (r.status === 'pending') pendingCount = Number(r.cnt);
      else if (r.status === 'synced') syncedCount = Number(r.cnt);
    }
    return { pendingCount, syncedCount };
  }

  listSharedPatients(allowedPatientIds = '*') {
    const all = this.listPatients().filter((p) => p.shareRemote);
    if (allowedPatientIds === '*') return all;
    const set = new Set((allowedPatientIds || []).map(Number));
    return all.filter((p) => set.has(p.id));
  }

  listSharedPatientSessions(patientId, allowedPatientIds = '*', limit = 60) {
    const sharedPatients = this.listSharedPatients(allowedPatientIds);
    const target = sharedPatients.find((p) => p.id === Number(patientId));
    if (!target) return null;
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 60)));
    return this.db
      .prepare(
        `SELECT * FROM sessions
         WHERE patient_db_id = ?
         ORDER BY started_at DESC, id DESC
         LIMIT ?`
      )
      .all(target.id, safeLimit)
      .map((row) => ({
        id: row.id,
        patientDbId: row.patient_db_id,
        patientId: row.patient_code,
        patientName: row.patient_name,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        sensorSource: row.sensor_source,
        isSimulated: row.sensor_source === 'simulated',
        prescribedMinPressure: row.min_pressure,
        prescribedMaxPressure: row.max_pressure,
        prescribedHoldDurationSec: row.hold_duration_sec,
        prescribedRestDurationSec: row.rest_duration_sec,
        prescribedSessionDurationSec: row.session_duration_sec,
        totalRepsPrescribed: row.total_reps_prescribed,
        completedReps: row.completed_reps,
        successfulHolds: row.successful_holds,
        avgPressure: row.avg_pressure,
        maxPressure: row.max_measured_pressure,
        minPressure: row.min_measured_pressure,
        timeInTargetPct: row.time_in_target_pct,
        actualDurationSec: row.actual_duration_sec,
        completionStatus: row.completion_status,
      }));
  }

  getSharedSessionById(sessionId, allowedPatientIds = '*') {
    const detail = this.getSessionById(sessionId);
    if (!detail) return null;
    const sharedPatients = this.listSharedPatients(allowedPatientIds);
    const allowed = sharedPatients.some((p) => p.id === detail.patientDbId);
    return allowed ? detail : false;
  }

  getEsp32WifiConfig() {
    const getVal = (k) => {
      const r = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k);
      if (!r) return null;
      try { return JSON.parse(r.value); } catch { return r.value; }
    };
    const ssid = getVal('esp32_wifi_ssid') || '';
    const hasPass = Boolean(getVal('esp32_wifi_password_hash'));
    const updatedAt = getVal('esp32_wifi_updated_at') || null;
    return { ssid, passwordSaved: hasPass, updatedAt };
  }

  saveEsp32WifiConfig({ ssid, password = '' }) {
    const cleanSsid = String(ssid || '').trim().slice(0, 64);
    if (!cleanSsid) {
      throw new Error('Wi-Fi network name (SSID) is required.');
    }
    const cleanPass = String(password || '');
    const now = new Date().toISOString();
    const upsert = this.db.prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    upsert.run('esp32_wifi_ssid', JSON.stringify(cleanSsid));
    if (cleanPass) {
      // Hash at rest locally; firmware receives credentials over direct BLE/Serial during Stage 2 provisioning
      const salt = crypto.randomBytes(8).toString('hex');
      const digest = crypto.scryptSync(cleanPass, salt, 16).toString('hex');
      upsert.run('esp32_wifi_password_hash', JSON.stringify(`v1:${salt}:${digest}`));
    }
    upsert.run('esp32_wifi_updated_at', JSON.stringify(now));
    return this.getEsp32WifiConfig();
  }

  close() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Best-effort checkpoint before closing
    }
    this.db.close();
  }
}

module.exports = { SqliteService };
