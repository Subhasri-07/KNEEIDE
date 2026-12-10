import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sliders,
  Square,
} from 'lucide-react';
import { validateExerciseConfig } from '../../core/config/exerciseValidation.js';
import { HARDWARE_SENSOR_LIMITS } from '../../core/config/presets.js';
import { SESSION_PHASES } from '../../core/monitoring/repetitionCounter.js';

function formatMinDuration(sec) {
  if (!sec) return '0s';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export default function ExerciseConfiguration({
  patients,
  activePatient,
  exerciseConfig,
  sessionPhase,
  onSelectPatient,
  onClearActivePatient,
  onUpdateConfig,
  onSavePatientPreset,
  onStartSession,
  onPauseSession,
  onResumeSession,
  onEndSession,
  onResetConfig,
}) {
  const [draft, setDraft] = useState(exerciseConfig);
  const [touched, setTouched] = useState({});
  const [submittedErrors, setSubmittedErrors] = useState({});
  const [feedbackBanner, setFeedbackBanner] = useState('');
  const [saveError, setSaveError] = useState('');
  const [confirmEnd, setConfirmEnd] = useState(false);

  const activePatientId = activePatient?.id ?? null;

  useEffect(() => {
    setDraft(exerciseConfig);
    setTouched({});
    setSubmittedErrors({});
    setSaveError('');
  }, [activePatientId, exerciseConfig.patientDbId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setDraft((prev) => ({
      ...prev,
      patientDbId: exerciseConfig.patientDbId ?? null,
      patientId: exerciseConfig.patientId,
      patientName: exerciseConfig.patientName,
      minPressure: exerciseConfig.minPressure,
      maxPressure: exerciseConfig.maxPressure,
      holdDurationSec: exerciseConfig.holdDurationSec,
      repetitions: exerciseConfig.repetitions,
      restDurationSec: exerciseConfig.restDurationSec,
      sessionDurationSec: exerciseConfig.sessionDurationSec,
    }));
  }, [
    exerciseConfig.patientDbId,
    exerciseConfig.minPressure,
    exerciseConfig.maxPressure,
    exerciseConfig.holdDurationSec,
    exerciseConfig.repetitions,
    exerciseConfig.restDurationSec,
    exerciseConfig.sessionDurationSec,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const isSessionRunning =
    sessionPhase === SESSION_PHASES.ACTIVE_REP || sessionPhase === SESSION_PHASES.RESTING;
  const isSessionPaused = sessionPhase === SESSION_PHASES.PAUSED;
  const isSessionInProgress = isSessionRunning || isSessionPaused;

  useEffect(() => {
    if (!isSessionInProgress) setConfirmEnd(false);
  }, [isSessionInProgress]);

  useEffect(() => {
    if (!confirmEnd) return undefined;
    const t = setTimeout(() => setConfirmEnd(false), 5000);
    return () => clearTimeout(t);
  }, [confirmEnd]);

  const liveValidation = validateExerciseConfig(draft);

  function getFieldError(field) {
    if (submittedErrors[field]) return submittedErrors[field];
    if (touched[field] && liveValidation.errors[field]) return liveValidation.errors[field];
    return '';
  }

  function handleFieldChange(field, value) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    setFeedbackBanner('');
    setSaveError('');
    if (submittedErrors[field]) {
      const check = validateExerciseConfig(next);
      if (!check.errors[field]) {
        setSubmittedErrors((prev) => {
          const copy = { ...prev };
          delete copy[field];
          return copy;
        });
      }
    }
  }

  function handleBlur(field) {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const check = validateExerciseConfig(draft);
    if (check.isValid) {
      onUpdateConfig(check.normalized);
    }
  }

  function handlePatientDropdownChange(patientId) {
    setTouched({});
    setSubmittedErrors({});
    setSaveError('');
    if (!patientId) {
      onClearActivePatient?.();
      setFeedbackBanner('Switched to custom manual entry.');
      return;
    }
    const chosen = patients.find((p) => String(p.id) === String(patientId));
    if (chosen) {
      onSelectPatient(chosen);
      setFeedbackBanner(`Loaded exercise parameters for ${chosen.name}.`);
    }
  }

  function handleStartSubmit(e) {
    e.preventDefault();
    const check = validateExerciseConfig({
      ...draft,
      patientDbId: activePatient?.id ?? null,
    });
    if (!check.isValid) {
      setSubmittedErrors(check.errors);
      const firstErrorField = Object.keys(check.errors)[0];
      document.getElementById(`cfg-${firstErrorField}`)?.focus();
      return;
    }
    setSubmittedErrors({});
    setConfirmEnd(false);
    setSaveError('');
    onUpdateConfig(check.normalized);
    onStartSession(check.normalized);
  }

  async function handleSavePreset() {
    const check = validateExerciseConfig({
      ...draft,
      patientDbId: activePatient?.id ?? null,
    });
    if (!check.isValid) {
      setSubmittedErrors(check.errors);
      const firstErrorField = Object.keys(check.errors)[0];
      document.getElementById(`cfg-${firstErrorField}`)?.focus();
      return;
    }
    try {
      onUpdateConfig(check.normalized);
      await onSavePatientPreset(check.normalized);
      setSaveError('');
      setFeedbackBanner(`Saved prescription for ${check.normalized.patientName}.`);
    } catch (err) {
      setSaveError(err?.message || 'Failed to save prescription preset.');
    }
  }

  function handleReset() {
    setTouched({});
    setSubmittedErrors({});
    setSaveError('');
    setFeedbackBanner('Configuration reset to clinical baseline.');
    onResetConfig();
  }

  function handleEndClick() {
    if (!confirmEnd) {
      setConfirmEnd(true);
      return;
    }
    setConfirmEnd(false);
    onEndSession();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <section className="card" aria-labelledby="physio-config-heading">
        <div className="card-header">
          <h2 id="physio-config-heading" className="card-title">
            <Sliders size={15} aria-hidden="true" />
            Exercise Prescription (0–40 kPa Sensor)
          </h2>
          {liveValidation.isValid && (
            <span className="badge badge-patient">
              Est: {formatMinDuration(liveValidation.estimatedMinDurationSec)}
            </span>
          )}
        </div>

        <form onSubmit={handleStartSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <fieldset disabled={isSessionInProgress} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="visually-hidden">Exercise Parameters</legend>

            <div className="form-grid">
              <div className="field full">
                <label htmlFor="cfg-patientSelect">Select Registered Household Profile</label>
                <select
                  id="cfg-patientSelect"
                  value={activePatient?.id ?? ''}
                  onChange={(e) => handlePatientDropdownChange(e.target.value)}
                >
                  <option value="">-- Custom / Manual Member ID --</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.patientCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="cfg-patientId">Member ID *</label>
                <input
                  id="cfg-patientId"
                  name="patientId"
                  type="text"
                  required
                  readOnly={Boolean(activePatient)}
                  aria-invalid={getFieldError('patientId') ? 'true' : 'false'}
                  value={draft.patientId}
                  onChange={(e) => handleFieldChange('patientId', e.target.value)}
                  onBlur={() => handleBlur('patientId')}
                  placeholder="PT-001"
                />
                {getFieldError('patientId') && (
                  <span className="field-error" role="alert">
                    {getFieldError('patientId')}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="cfg-patientName">Member Name</label>
                <input
                  id="cfg-patientName"
                  name="patientName"
                  type="text"
                  readOnly={Boolean(activePatient)}
                  value={draft.patientName}
                  onChange={(e) => handleFieldChange('patientName', e.target.value)}
                  onBlur={() => handleBlur('patientName')}
                  placeholder="Full name"
                />
              </div>

              <div className="field">
                <label htmlFor="cfg-minPressure">
                  Min Pressure (1–{HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA} kPa) *
                </label>
                <input
                  id="cfg-minPressure"
                  name="minPressure"
                  type="number"
                  step="1"
                  min={1}
                  max={HARDWARE_SENSOR_LIMITS.MAX_MIN_PRESSURE_KPA}
                  required
                  aria-invalid={getFieldError('minPressure') ? 'true' : 'false'}
                  value={draft.minPressure}
                  onChange={(e) => handleFieldChange('minPressure', e.target.value)}
                  onBlur={() => handleBlur('minPressure')}
                />
                {getFieldError('minPressure') && (
                  <span className="field-error" role="alert">
                    {getFieldError('minPressure')}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="cfg-maxPressure">
                  Max Pressure ({HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA}–{HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA} kPa) *
                </label>
                <input
                  id="cfg-maxPressure"
                  name="maxPressure"
                  type="number"
                  step="1"
                  min={HARDWARE_SENSOR_LIMITS.MIN_MAX_PRESSURE_KPA}
                  max={HARDWARE_SENSOR_LIMITS.MAX_PRESCRIPTION_KPA}
                  required
                  aria-invalid={getFieldError('maxPressure') ? 'true' : 'false'}
                  value={draft.maxPressure}
                  onChange={(e) => handleFieldChange('maxPressure', e.target.value)}
                  onBlur={() => handleBlur('maxPressure')}
                />
                {getFieldError('maxPressure') && (
                  <span className="field-error" role="alert">
                    {getFieldError('maxPressure')}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="cfg-holdDurationSec">Hold Time (s) *</label>
                <input
                  id="cfg-holdDurationSec"
                  name="holdDurationSec"
                  type="number"
                  step="1"
                  min={1}
                  max={120}
                  required
                  aria-invalid={getFieldError('holdDurationSec') ? 'true' : 'false'}
                  value={draft.holdDurationSec}
                  onChange={(e) => handleFieldChange('holdDurationSec', e.target.value)}
                  onBlur={() => handleBlur('holdDurationSec')}
                />
                {getFieldError('holdDurationSec') && (
                  <span className="field-error" role="alert">
                    {getFieldError('holdDurationSec')}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="cfg-repetitions">Repetitions *</label>
                <input
                  id="cfg-repetitions"
                  name="repetitions"
                  type="number"
                  step="1"
                  min={1}
                  max={50}
                  required
                  aria-invalid={getFieldError('repetitions') ? 'true' : 'false'}
                  value={draft.repetitions}
                  onChange={(e) => handleFieldChange('repetitions', e.target.value)}
                  onBlur={() => handleBlur('repetitions')}
                />
                {getFieldError('repetitions') && (
                  <span className="field-error" role="alert">
                    {getFieldError('repetitions')}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="cfg-restDurationSec">Rest Time (s) *</label>
                <input
                  id="cfg-restDurationSec"
                  name="restDurationSec"
                  type="number"
                  step="1"
                  min={0}
                  max={180}
                  required
                  aria-invalid={getFieldError('restDurationSec') ? 'true' : 'false'}
                  value={draft.restDurationSec}
                  onChange={(e) => handleFieldChange('restDurationSec', e.target.value)}
                  onBlur={() => handleBlur('restDurationSec')}
                />
                {getFieldError('restDurationSec') && (
                  <span className="field-error" role="alert">
                    {getFieldError('restDurationSec')}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="cfg-sessionDurationSec">Session Limit (s) *</label>
                <input
                  id="cfg-sessionDurationSec"
                  name="sessionDurationSec"
                  type="number"
                  step="1"
                  min={10}
                  max={3600}
                  required
                  aria-invalid={getFieldError('sessionDurationSec') ? 'true' : 'false'}
                  value={draft.sessionDurationSec}
                  onChange={(e) => handleFieldChange('sessionDurationSec', e.target.value)}
                  onBlur={() => handleBlur('sessionDurationSec')}
                />
                {getFieldError('sessionDurationSec') && (
                  <span className="field-error" role="alert">
                    {getFieldError('sessionDurationSec')}
                  </span>
                )}
              </div>
            </div>
          </fieldset>

          {liveValidation.warnings?.length > 0 && (
            <div className="alert-banner">
              <AlertTriangle size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>{liveValidation.warnings[0]}</span>
            </div>
          )}

          {isSessionInProgress && (
            <div className="alert-banner">Parameters locked while session is active.</div>
          )}

          {saveError && (
            <div className="error-banner" role="alert">
              <span>{saveError}</span>
            </div>
          )}

          {feedbackBanner && (
            <div className="status-banner" role="status">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{feedbackBanner}</span>
            </div>
          )}

          <div className="btn-row">
            <button type="submit" className="btn btn-success btn-sm" disabled={isSessionInProgress}>
              <Play size={14} aria-hidden="true" />
              Start Session
            </button>

            <button
              type="button"
              className="btn btn-warning btn-sm"
              disabled={!isSessionRunning}
              onClick={() => {
                setConfirmEnd(false);
                onPauseSession();
              }}
            >
              <Pause size={14} aria-hidden="true" />
              Pause
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!isSessionPaused}
              onClick={() => {
                setConfirmEnd(false);
                onResumeSession();
              }}
            >
              <Play size={14} aria-hidden="true" />
              Resume
            </button>

            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!isSessionInProgress}
              onClick={handleEndClick}
            >
              <Square size={14} aria-hidden="true" />
              {confirmEnd ? 'Confirm End?' : 'End Session'}
            </button>

            {confirmEnd && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setConfirmEnd(false)}
              >
                Cancel
              </button>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isSessionInProgress}
              onClick={handleReset}
            >
              <RotateCcw size={14} aria-hidden="true" />
              Reset Configuration
            </button>

            {activePatient && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isSessionInProgress}
                onClick={handleSavePreset}
              >
                <Save size={14} aria-hidden="true" />
                Save Preset
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
