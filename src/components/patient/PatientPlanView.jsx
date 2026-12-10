import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CheckCircle2, Gauge, Keyboard, Lock, Save, Sliders, Unlock, User } from 'lucide-react';
import { validateExerciseConfig } from '../../core/config/exerciseValidation.js';
import {
  HARDWARE_SENSOR_LIMITS,
  KNEE_OPTIONS,
  PROFILE_COLORS,
  capitalizeProfileName,
} from '../../core/config/presets.js';
import { createTranslator } from '../../core/i18n/translations.js';
import { useTelemetry } from '../../context/TelemetryContext.jsx';
import TouchKeyboardModal from '../common/TouchKeyboardModal.jsx';
import DoctorPinModal from '../profile/DoctorPinModal.jsx';

export default function PatientPlanView({
  activePatient,
  exerciseConfig,
  language = 'en',
  hasDoctorPin = false,
  onVerifyDoctorPin,
  onResetPinWithRecovery,
  onSavePlan,
  onSaveProfile,
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const { sensorPacket } = useTelemetry(exerciseConfig);
  const latestPacketRef = useRef(sensorPacket);
  latestPacketRef.current = sensorPacket;

  const [physioUnlocked, setPhysioUnlocked] = useState(false);
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [calibratingSec, setCalibratingSec] = useState(0);
  const calibTimersRef = useRef({ sample: null, finish: null, tick: null });

  const [planDraft, setPlanDraft] = useState(exerciseConfig);
  const [name, setName] = useState(activePatient?.name || '');
  const [age, setAge] = useState(activePatient?.age ?? '');
  const [knee, setKnee] = useState(
    activePatient?.affectedKnee === 'Bilateral' ? 'Both Knees' : activePatient?.affectedKnee || 'Right Knee'
  );
  const [color, setColor] = useState(activePatient?.profileColor || '#0284c7');
  const [reminderTime, setReminderTime] = useState(activePatient?.reminderTime || '');
  const [dailyGoal, setDailyGoal] = useState(Number(activePatient?.dailyGoal || 1));

  const [planStatus, setPlanStatus] = useState('');
  const [planError, setPlanError] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  const [profileError, setProfileError] = useState('');
  const [oskTarget, setOskTarget] = useState(null); // null | 'name' | 'age'

  function clearCalibrationTimers() {
    const timers = calibTimersRef.current;
    if (timers.sample) clearInterval(timers.sample);
    if (timers.tick) clearInterval(timers.tick);
    if (timers.finish) clearTimeout(timers.finish);
    calibTimersRef.current = { sample: null, finish: null, tick: null };
  }

  useEffect(() => () => clearCalibrationTimers(), []);

  // Re-lock routine and clear banners whenever switching household profiles
  useEffect(() => {
    clearCalibrationTimers();
    setCalibratingSec(0);
    setPhysioUnlocked(false);
    setShowUnlockModal(false);
    setPlanStatus('');
    setPlanError('');
    setProfileStatus('');
    setProfileError('');
  }, [activePatient?.id]);

  // Keep draft inputs aligned when saved profile/config updates from DB
  useEffect(() => {
    setPlanDraft(exerciseConfig);
    setName(activePatient?.name || '');
    setAge(activePatient?.age ?? '');
    setKnee(
      activePatient?.affectedKnee === 'Bilateral'
        ? 'Both Knees'
        : activePatient?.affectedKnee || 'Right Knee'
    );
    setColor(activePatient?.profileColor || '#0284c7');
    setReminderTime(activePatient?.reminderTime || '');
    setDailyGoal(Number(activePatient?.dailyGoal || 1));
  }, [activePatient, exerciseConfig]);

  const isLocked = !physioUnlocked;
  const hasUnsavedPlanChanges =
    Number(planDraft.minPressure) !== Number(exerciseConfig.minPressure) ||
    Number(planDraft.maxPressure) !== Number(exerciseConfig.maxPressure) ||
    Number(planDraft.holdDurationSec) !== Number(exerciseConfig.holdDurationSec) ||
    Number(planDraft.repetitions) !== Number(exerciseConfig.repetitions) ||
    Number(planDraft.restDurationSec) !== Number(exerciseConfig.restDurationSec) ||
    Number(planDraft.sessionDurationSec) !== Number(exerciseConfig.sessionDurationSec);

  function stepValue(field, delta, min, max) {
    if (isLocked) return;
    setPlanStatus('');
    setPlanError('');
    setPlanDraft((prev) => {
      const nextVal = Math.max(min, Math.min(max, Number(prev[field]) + delta));
      const candidate = { ...prev, [field]: nextVal };
      if (field === 'minPressure' && candidate.maxPressure - nextVal < 2) {
        candidate.maxPressure = Math.min(HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA, nextVal + 2);
      }
      if (field === 'maxPressure' && nextVal - candidate.minPressure < 2) {
        candidate.minPressure = Math.max(HARDWARE_SENSOR_LIMITS.MIN_PRESCRIPTION_KPA, nextVal - 2);
      }
      return candidate;
    });
  }

  function handleStartCalibrateGentle() {
    if (isLocked || calibratingSec > 0) return;
    const pkt = latestPacketRef.current;
    if (!pkt?.connected || !pkt?.valid || typeof pkt?.pressureKpa !== 'number') {
      setPlanError(t('sensorOffline'));
      return;
    }

    clearCalibrationTimers();
    setPlanError('');
    setPlanStatus('');
    setCalibratingSec(3);

    const samples = [pkt.pressureKpa];
    calibTimersRef.current.sample = setInterval(() => {
      const cur = latestPacketRef.current;
      if (cur?.connected && cur?.valid && typeof cur?.pressureKpa === 'number') {
        samples.push(cur.pressureKpa);
      }
    }, 150);

    calibTimersRef.current.tick = setInterval(() => {
      setCalibratingSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);

    calibTimersRef.current.finish = setTimeout(() => {
      clearCalibrationTimers();
      setCalibratingSec(0);
      const validSamples = samples.filter((v) => Number.isFinite(v) && v >= 0);
      const avg = validSamples.length
        ? validSamples.reduce((a, b) => a + b, 0) / validSamples.length
        : 18;
      const base = Math.max(4, avg);
      const minP = Math.max(
        HARDWARE_SENSOR_LIMITS.MIN_PRESCRIPTION_KPA,
        Math.min(HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA, Math.round(base * 0.75))
      );
      const maxP = Math.min(
        HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA,
        Math.max(
          HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA,
          Math.max(minP + 4, Math.round(base * 1.25))
        )
      );
      const safeMin = Math.min(minP, maxP - 2);
      setPlanDraft((prev) => ({ ...prev, minPressure: safeMin, maxPressure: maxP }));
      setPlanStatus(t('calibratedMsg', { min: safeMin, max: maxP }));
    }, 3000);
  }

  async function handleSavePlanClick() {
    if (isLocked) return;
    const check = validateExerciseConfig({
      ...planDraft,
      patientDbId: activePatient?.id ?? null,
      patientId: activePatient?.patientCode || planDraft.patientId,
      patientName: activePatient?.name || planDraft.patientName,
    });
    if (!check.isValid) {
      setPlanError(Object.values(check.errors)[0] || 'Invalid exercise routine.');
      return;
    }
    try {
      await onSavePlan(check.normalized);
      setPlanError('');
      setPlanStatus(t('planSavedMsg'));
    } catch (err) {
      setPlanError(err?.message || 'Failed to save routine.');
    }
  }

  async function handleSaveProfileSubmit(e) {
    e.preventDefault();
    const cleanName = capitalizeProfileName(name);
    if (!cleanName) {
      setProfileError('Your name cannot be empty.');
      return;
    }
    const trimmedAge = String(age).trim();
    if (trimmedAge !== '') {
      const n = Number(trimmedAge);
      if (!Number.isInteger(n) || n < 1 || n > 120) {
        setProfileError('Age must be a whole number between 1 and 120.');
        return;
      }
    }
    try {
      setName(cleanName);
      await onSaveProfile({
        ...activePatient,
        name: cleanName,
        age: trimmedAge === '' ? null : parseInt(trimmedAge, 10),
        affectedKnee: knee,
        profileColor: color,
        reminderTime,
        dailyGoal,
      });
      setProfileError('');
      setProfileStatus(t('profileUpdatedMsg'));
    } catch (err) {
      setProfileError(err?.message || 'Could not update profile.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {/* My Routine Card — locked by default behind Physio Unlock PIN */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Sliders size={15} aria-hidden="true" />
            {t('myExerciseTargets')}
          </h2>
          {isLocked ? (
            <span className="badge badge-locked">
              <Lock size={12} aria-hidden="true" /> {t('physioLockedBadge')}
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: '30px', padding: '0 8px' }}
              onClick={() => {
                clearCalibrationTimers();
                setCalibratingSec(0);
                setPhysioUnlocked(false);
              }}
            >
              <Lock size={12} aria-hidden="true" /> {t('lockRoutineBtn')}
            </button>
          )}
        </div>

        {isLocked ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div className="alert-banner">
              <Lock size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>
                {t('physioLockedInfo', {
                  hold: planDraft.holdDurationSec,
                  reps: planDraft.repetitions,
                  rest: planDraft.restDurationSec,
                })}
              </span>
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-sm full-width-btn"
              onClick={() => setShowUnlockModal(true)}
            >
              <Unlock size={14} aria-hidden="true" /> {t('physioUnlockBtn')}
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={`btn btn-sm full-width-btn ${calibratingSec > 0 ? 'btn-warning' : 'btn-secondary'}`}
              disabled={calibratingSec > 0}
              onClick={handleStartCalibrateGentle}
            >
              <Gauge size={14} aria-hidden="true" />
              {calibratingSec > 0
                ? t('calibratingMsg', { s: calibratingSec })
                : t('calibrateGentleBtn')}
            </button>

            <div className="stepper-grid">
              <div className="stepper-tile">
                <span className="kpi-label">Min Pressure (1–38)</span>
                <div className="stepper-controls">
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => stepValue('minPressure', -2, 1, HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA)}
                    aria-label="Decrease min pressure"
                  >
                    −
                  </button>
                  <span className="stepper-val">{planDraft.minPressure} kPa</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => stepValue('minPressure', 2, 1, HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA)}
                    aria-label="Increase min pressure"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="stepper-tile">
                <span className="kpi-label">Max Pressure (3–40)</span>
                <div className="stepper-controls">
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() =>
                      stepValue(
                        'maxPressure',
                        -2,
                        HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA,
                        HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA
                      )
                    }
                    aria-label="Decrease max pressure"
                  >
                    −
                  </button>
                  <span className="stepper-val">{planDraft.maxPressure} kPa</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() =>
                      stepValue(
                        'maxPressure',
                        2,
                        HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA,
                        HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA
                      )
                    }
                    aria-label="Increase max pressure"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="stepper-tile">
                <span className="kpi-label">Hold Duration</span>
                <div className="stepper-controls">
                  <button type="button" className="stepper-btn" onClick={() => stepValue('holdDurationSec', -1, 1, 120)} aria-label="Decrease hold duration">−</button>
                  <span className="stepper-val">{planDraft.holdDurationSec}s</span>
                  <button type="button" className="stepper-btn" onClick={() => stepValue('holdDurationSec', 1, 1, 120)} aria-label="Increase hold duration">+</button>
                </div>
              </div>

              <div className="stepper-tile">
                <span className="kpi-label">Repetitions</span>
                <div className="stepper-controls">
                  <button type="button" className="stepper-btn" onClick={() => stepValue('repetitions', -1, 1, 50)} aria-label="Decrease repetitions">−</button>
                  <span className="stepper-val">{planDraft.repetitions}</span>
                  <button type="button" className="stepper-btn" onClick={() => stepValue('repetitions', 1, 1, 50)} aria-label="Increase repetitions">+</button>
                </div>
              </div>

              <div className="stepper-tile">
                <span className="kpi-label">Rest Between Reps</span>
                <div className="stepper-controls">
                  <button type="button" className="stepper-btn" onClick={() => stepValue('restDurationSec', -1, 0, 180)} aria-label="Decrease rest duration">−</button>
                  <span className="stepper-val">{planDraft.restDurationSec}s</span>
                  <button type="button" className="stepper-btn" onClick={() => stepValue('restDurationSec', 1, 0, 180)} aria-label="Increase rest duration">+</button>
                </div>
              </div>

              <div className="stepper-tile">
                <span className="kpi-label">Max Time Limit</span>
                <div className="stepper-controls">
                  <button type="button" className="stepper-btn" onClick={() => stepValue('sessionDurationSec', -30, 10, 3600)} aria-label="Decrease session limit">−</button>
                  <span className="stepper-val">{planDraft.sessionDurationSec}s</span>
                  <button type="button" className="stepper-btn" onClick={() => stepValue('sessionDurationSec', 30, 10, 3600)} aria-label="Increase session limit">+</button>
                </div>
              </div>
            </div>

            {hasUnsavedPlanChanges && !planStatus && (
              <div className="alert-banner" role="status">
                <span>{t('unsavedPlanWarning')}</span>
              </div>
            )}
            {planError && (
              <div className="error-banner" role="alert">
                <span>{planError}</span>
              </div>
            )}
            {planStatus && (
              <div className="status-banner" role="status">
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>{planStatus}</span>
              </div>
            )}

            <button type="button" className="btn btn-primary btn-sm full-width-btn" onClick={handleSavePlanClick}>
              <Save size={15} aria-hidden="true" />
              {t('savePlanBtn')}
            </button>
          </>
        )}
      </section>

      {/* Self Profile + Daily Reminder Editor (permanent delete intentionally restricted to Physio Setup) */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">
            <User size={15} aria-hidden="true" />
            {t('myProfileDetails')}
          </h3>
          <span className="badge badge-patient">{activePatient?.patientCode}</span>
        </div>

        <form onSubmit={handleSaveProfileSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="my-name">Name *</label>
              <div className="input-with-osk">
                <input
                  id="my-name"
                  type="text"
                  value={name}
                  onClick={() => setOskTarget('name')}
                  onChange={(e) => setName(capitalizeProfileName(e.target.value))}
                />
                <button
                  type="button"
                  className="osk-trigger-btn"
                  onClick={() => setOskTarget('name')}
                  aria-label="Open touch keyboard for name"
                >
                  <Keyboard size={15} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="field">
              <label htmlFor="my-age">Age</label>
              <div className="input-with-osk">
                <input
                  id="my-age"
                  type="number"
                  value={age}
                  onClick={() => setOskTarget('age')}
                  onChange={(e) => setAge(e.target.value)}
                  min={1}
                  max={120}
                />
                <button
                  type="button"
                  className="osk-trigger-btn"
                  onClick={() => setOskTarget('age')}
                  aria-label="Open number pad for age"
                >
                  <Keyboard size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div className="field">
            <label>Rehabilitation Knee</label>
            <div className="knee-btn-row">
              {KNEE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`knee-btn ${knee === opt.value ? 'active' : ''}`}
                  onClick={() => setKnee(opt.value)}
                >
                  {t(opt.key)}
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Daily Sessions Goal</label>
              <div className="stepper-controls">
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() => setDailyGoal((g) => Math.max(1, g - 1))}
                  aria-label="Decrease daily goal"
                >
                  −
                </button>
                <span className="stepper-val">{dailyGoal}/day</span>
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() => setDailyGoal((g) => Math.min(4, g + 1))}
                  aria-label="Increase daily goal"
                >
                  +
                </button>
              </div>
            </div>

            <div className="field">
              <label htmlFor="my-reminder">
                <Bell size={12} aria-hidden="true" style={{ verticalAlign: 'text-bottom' }} /> {t('enableReminderLbl')}
              </label>
              <div style={{ display: 'flex', gap: '4px' }}>
                <input
                  id="my-reminder"
                  type="time"
                  value={reminderTime}
                  onChange={(e) => setReminderTime(e.target.value)}
                />
                {reminderTime && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setReminderTime('')}
                  >
                    Off
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="field">
            <label>Badge Colour</label>
            <div className="color-dot-row">
              {PROFILE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`color-dot ${color === c ? 'selected' : ''}`}
                  style={{ backgroundColor: c }}
                  onClick={() => setColor(c)}
                  aria-label={`Select colour ${c}`}
                />
              ))}
            </div>
          </div>

          {profileError && (
            <div className="error-banner" role="alert">
              <span>{profileError}</span>
            </div>
          )}
          {profileStatus && (
            <div className="status-banner" role="status">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{profileStatus}</span>
            </div>
          )}

          <button type="submit" className="btn btn-secondary btn-sm full-width-btn">
            <Save size={14} aria-hidden="true" /> {t('updateProfileBtn')}
          </button>
        </form>
      </section>

      <TouchKeyboardModal
        open={Boolean(oskTarget)}
        title={oskTarget === 'age' ? 'Enter Age' : 'Edit Your Name'}
        mode={oskTarget === 'age' ? 'numeric' : 'text'}
        autoCapitalizeWords={oskTarget === 'name'}
        initialValue={oskTarget === 'age' ? String(age) : name}
        maxLength={oskTarget === 'age' ? 3 : 40}
        onCancel={() => setOskTarget(null)}
        onDone={(val) => {
          if (oskTarget === 'age') setAge(val.replace(/\D/g, ''));
          else if (oskTarget === 'name') setName(capitalizeProfileName(val));
          setProfileError('');
          setOskTarget(null);
        }}
      />

      {showUnlockModal && (
        <DoctorPinModal
          hasPin={hasDoctorPin}
          onVerifyPin={onVerifyDoctorPin}
          onResetPinWithRecovery={onResetPinWithRecovery}
          onCancel={() => setShowUnlockModal(false)}
          onSuccess={() => {
            setShowUnlockModal(false);
            setPhysioUnlocked(true);
          }}
        />
      )}
    </div>
  );
}
