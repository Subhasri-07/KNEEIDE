import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Keyboard,
  Lock,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { DEFAULT_EXERCISE_CONFIG } from '../../core/config/exerciseValidation.js';
import { PROFILE_COLORS, capitalizeProfileName, formatKneeLabel } from '../../core/config/presets.js';
import { SESSION_PHASES } from '../../core/monitoring/repetitionCounter.js';
import TouchKeyboardModal from '../common/TouchKeyboardModal.jsx';

const EMPTY_FORM = {
  id: null,
  patientCode: '',
  name: '',
  age: '',
  affectedKnee: 'Right Knee',
  profileColor: '#0284c7',
  configLocked: true,
  notes: '',
};

export default function PatientManagement({
  patients,
  activePatientId,
  sessionPhase = SESSION_PHASES.IDLE,
  nextPatientCode = 'PT-004',
  onSelectPatient,
  onSavePatient,
  onDeletePatient,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [oskField, setOskField] = useState(null); // null | 'name' | 'age' | 'search'

  const isSessionInProgress =
    sessionPhase === SESSION_PHASES.ACTIVE_REP ||
    sessionPhase === SESSION_PHASES.RESTING ||
    sessionPhase === SESSION_PHASES.PAUSED;

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      (p) =>
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.patientCode || '').toLowerCase().includes(q) ||
        String(p.affectedKnee || '').toLowerCase().includes(q)
    );
  }, [patients, searchQuery]);

  function handleStartNew() {
    setFormData({
      ...EMPTY_FORM,
      patientCode: nextPatientCode,
      profileColor: PROFILE_COLORS[patients.length % PROFILE_COLORS.length],
    });
    setFormError('');
    setStatusMessage('');
    setConfirmDeleteId(null);
    setIsEditing(true);
  }

  function handleEdit(patient) {
    setFormData({
      id: patient.id,
      patientCode: patient.patientCode,
      name: patient.name,
      age: patient.age ?? '',
      affectedKnee:
        patient.affectedKnee === 'Bilateral' ? 'Both Knees' : patient.affectedKnee || 'Right Knee',
      profileColor: patient.profileColor || '#0284c7',
      configLocked: Boolean(patient.configLocked),
      notes: patient.notes || '',
    });
    setFormError('');
    setStatusMessage('');
    setConfirmDeleteId(null);
    setIsEditing(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSaving) return;

    const code = formData.patientCode.trim();
    const name = formData.name.trim();
    if (!code || !name) {
      setFormError('Both Member ID and Full Name are required.');
      return;
    }

    const duplicate = patients.find(
      (p) => p.patientCode.toLowerCase() === code.toLowerCase() && p.id !== formData.id
    );
    if (duplicate) {
      setFormError(`Member ID "${code}" already exists (${duplicate.name}).`);
      return;
    }

    const trimmedAge = String(formData.age).trim();
    let parsedAge = null;
    if (trimmedAge !== '') {
      const n = Number(trimmedAge);
      if (!Number.isInteger(n) || n < 1 || n > 120) {
        setFormError('Age must be a whole number between 1 and 120.');
        return;
      }
      parsedAge = n;
    }

    setIsSaving(true);
    try {
      const existing = patients.find((p) => p.id === formData.id);
      const saved = await onSavePatient({
        id: formData.id,
        patientCode: code,
        name,
        age: parsedAge,
        affectedKnee: formData.affectedKnee,
        profileColor: formData.profileColor,
        configLocked: formData.configLocked,
        notes: formData.notes.trim(),
        reminderTime: existing?.reminderTime || '',
        dailyGoal: existing?.dailyGoal || 1,
        defaultConfig: existing?.defaultConfig || {
          minPressure: DEFAULT_EXERCISE_CONFIG.minPressure,
          maxPressure: DEFAULT_EXERCISE_CONFIG.maxPressure,
          holdDurationSec: DEFAULT_EXERCISE_CONFIG.holdDurationSec,
          repetitions: DEFAULT_EXERCISE_CONFIG.repetitions,
          restDurationSec: DEFAULT_EXERCISE_CONFIG.restDurationSec,
          sessionDurationSec: DEFAULT_EXERCISE_CONFIG.sessionDurationSec,
        },
      });

      setStatusMessage(`Saved profile ${saved.name} (${saved.patientCode}).`);
      setFormError('');
      setIsEditing(false);
      setFormData(EMPTY_FORM);
    } catch (err) {
      setFormError(err?.message || 'Failed to save profile.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDeleteConfirm(patient) {
    if (!onDeletePatient) return;
    try {
      await onDeletePatient(patient.id);
      setConfirmDeleteId(null);
      if (isEditing && formData.id === patient.id) {
        setIsEditing(false);
        setFormData(EMPTY_FORM);
        setFormError('');
      }
      setStatusMessage(`Deleted profile ${patient.name} (${patient.patientCode}).`);
    } catch (err) {
      setFormError(err?.message || 'Failed to delete profile.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {isSessionInProgress && (
        <div className="alert-banner">
          Switching or deleting the active member is locked during an active workout. Pause or end the session first.
        </div>
      )}

      {isEditing && (
        <section className="card" aria-labelledby="patient-form-heading">
          <div className="card-header">
            <h2 id="patient-form-heading" className="card-title">
              <Plus size={15} aria-hidden="true" />
              {formData.id ? 'Edit Household Profile' : 'Register Household Member'}
            </h2>
          </div>

          <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="patient-code">Member ID *</label>
                <input
                  id="patient-code"
                  name="patientCode"
                  type="text"
                  required
                  value={formData.patientCode}
                  onChange={(e) => setFormData({ ...formData, patientCode: e.target.value })}
                  placeholder="PT-004"
                />
              </div>

              <div className="field">
                <label htmlFor="patient-name">Full Name *</label>
                <div className="input-with-osk">
                  <input
                    id="patient-name"
                    name="name"
                    type="text"
                    required
                    value={formData.name}
                    onClick={() => setOskField('name')}
                    onChange={(e) => setFormData({ ...formData, name: capitalizeProfileName(e.target.value) })}
                    placeholder="Member full name"
                  />
                  <button
                    type="button"
                    className="osk-trigger-btn"
                    onClick={() => setOskField('name')}
                    aria-label="Touch keyboard for full name"
                  >
                    <Keyboard size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="patient-age">Age (Years)</label>
                <div className="input-with-osk">
                  <input
                    id="patient-age"
                    name="age"
                    type="number"
                    min={1}
                    max={120}
                    value={formData.age}
                    onClick={() => setOskField('age')}
                    onChange={(e) => setFormData({ ...formData, age: e.target.value })}
                    placeholder="45"
                  />
                  <button
                    type="button"
                    className="osk-trigger-btn"
                    onClick={() => setOskField('age')}
                    aria-label="Touch keypad for age"
                  >
                    <Keyboard size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="patient-knee">Rehab Knee</label>
                <select
                  id="patient-knee"
                  name="affectedKnee"
                  value={formData.affectedKnee}
                  onChange={(e) => setFormData({ ...formData, affectedKnee: e.target.value })}
                >
                  <option value="Right Knee">Right Knee</option>
                  <option value="Left Knee">Left Knee</option>
                  <option value="Both Knees">Both Knees</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label>Badge Colour</label>
              <div className="color-dot-row">
                {PROFILE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`color-dot ${formData.profileColor === c ? 'selected' : ''}`}
                    style={{ backgroundColor: c }}
                    onClick={() => setFormData({ ...formData, profileColor: c })}
                    aria-label={`Select colour ${c}`}
                  />
                ))}
              </div>
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={formData.configLocked}
                onChange={(e) => setFormData({ ...formData, configLocked: e.target.checked })}
              />
              <span>Lock home threshold steppers (Physio-prescribed only)</span>
            </label>

            <div className="field">
              <label htmlFor="patient-notes">Rehab Guidance Notes</label>
              <textarea
                id="patient-notes"
                name="notes"
                rows={2}
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder="Post-ACL week 4, comfortable steady press..."
              />
            </div>

            {formError && (
              <div className="field-error" role="alert">
                {formError}
              </div>
            )}

            <div className="btn-row">
              <button type="submit" className="btn btn-primary btn-sm" disabled={isSaving}>
                {isSaving ? 'Saving...' : 'Save Patient Profile'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isSaving}
                onClick={() => {
                  setIsEditing(false);
                  setFormError('');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Household Profiles ({patients.length})</h2>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleStartNew}>
            <UserPlus size={14} aria-hidden="true" />
            Add Patient
          </button>
        </div>

        <search style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="patient-search" className="visually-hidden">
              Search patients by name, ID, or affected knee
            </label>
            <div className="input-with-osk">
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flex: 1 }}>
                <Search
                  size={14}
                  aria-hidden="true"
                  style={{ position: 'absolute', left: '9px', color: '#475569' }}
                />
                <input
                  id="patient-search"
                  type="search"
                  value={searchQuery}
                  onClick={() => setOskField('search')}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setConfirmDeleteId(null);
                    setStatusMessage('');
                  }}
                  placeholder="Search name, ID, knee..."
                  style={{ paddingLeft: '28px' }}
                />
              </div>
              <button
                type="button"
                className="osk-trigger-btn"
                onClick={() => setOskField('search')}
                aria-label="Touch keyboard for search"
              >
                <Keyboard size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
          {searchQuery && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </search>

        {statusMessage && (
          <div className="status-banner" role="status">
            <CheckCircle2 size={14} aria-hidden="true" />
            <span>{statusMessage}</span>
          </div>
        )}

        <div className="profile-mgmt-list">
          {patients.length === 0 ? (
            <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)', textAlign: 'center', padding: '10px' }}>
              No household profiles yet. Tap Add Patient to register someone.
            </div>
          ) : filteredPatients.length === 0 ? (
            <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)', textAlign: 'center', padding: '10px' }}>
              No profiles match &quot;{searchQuery}&quot;.
            </div>
          ) : (
            filteredPatients.map((patient) => {
              const isActive = patient.id === activePatientId;
              const cfg = patient.defaultConfig || DEFAULT_EXERCISE_CONFIG;
              const isConfirmingDel = confirmDeleteId === patient.id;
              return (
                <div
                  key={patient.id}
                  className={`profile-mgmt-row ${isActive ? 'active' : ''}`}
                >
                  <div className="profile-mgmt-top">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            width: '10px',
                            height: '10px',
                            borderRadius: '50%',
                            backgroundColor: patient.profileColor || '#0284c7',
                            display: 'inline-block',
                          }}
                        />
                        <strong>{patient.name}</strong>
                        <span style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                          ({patient.patientCode})
                        </span>
                        {patient.configLocked && (
                          <span className="badge badge-locked">
                            <Lock size={11} /> Locked
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {patient.age ? `${patient.age}y • ` : ''}
                        {formatKneeLabel(patient.affectedKnee)} • {cfg.minPressure}–{cfg.maxPressure} kPa ({cfg.holdDurationSec}s × {cfg.repetitions})
                      </div>
                    </div>
                  </div>

                  <div className="btn-row">
                    <button
                      type="button"
                      className={`btn btn-sm ${isActive ? 'btn-success' : 'btn-primary'}`}
                      disabled={isSessionInProgress && !isActive}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        setStatusMessage('');
                        onSelectPatient(patient);
                      }}
                    >
                      <UserCheck size={13} aria-hidden="true" />
                      {isActive ? 'Active' : 'Select'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleEdit(patient)}
                      aria-label={`Edit ${patient.name}`}
                    >
                      <Edit3 size={13} aria-hidden="true" />
                      Edit
                    </button>

                    {onDeletePatient &&
                      (isConfirmingDel ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteConfirm(patient)}
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isSessionInProgress && isActive}
                          onClick={() => setConfirmDeleteId(patient.id)}
                          aria-label={`Delete ${patient.name}`}
                          style={{ color: '#b91c1c' }}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <TouchKeyboardModal
        open={Boolean(oskField)}
        title={
          oskField === 'age'
            ? 'Enter Age'
            : oskField === 'search'
              ? 'Search Profiles'
              : 'Enter Full Name'
        }
        mode={oskField === 'age' ? 'numeric' : 'text'}
        autoCapitalizeWords={oskField === 'name'}
        initialValue={
          oskField === 'age'
            ? String(formData.age)
            : oskField === 'search'
              ? searchQuery
              : formData.name
        }
        maxLength={oskField === 'age' ? 3 : 60}
        onCancel={() => setOskField(null)}
        onDone={(val) => {
          if (oskField === 'age') setFormData((f) => ({ ...f, age: val.replace(/\D/g, '') }));
          else if (oskField === 'search') setSearchQuery(val);
          else if (oskField === 'name') setFormData((f) => ({ ...f, name: capitalizeProfileName(val) }));
          setOskField(null);
        }}
      />
    </div>
  );
}
