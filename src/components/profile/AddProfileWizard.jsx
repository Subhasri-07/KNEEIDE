import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, HelpCircle, Keyboard, Lock, Power, UserPlus } from 'lucide-react';
import {
  KNEE_OPTIONS,
  PROFILE_COLORS,
  capitalizeProfileName,
  formatKneeLabel,
} from '../../core/config/presets.js';
import { createTranslator } from '../../core/i18n/translations.js';
import TouchKeyboardModal from '../common/TouchKeyboardModal.jsx';

const DEFAULT_LOCKED_ROUTINE = {
  minPressure: 12,
  maxPressure: 25,
  holdDurationSec: 8,
  repetitions: 5,
  restDurationSec: 8,
  sessionDurationSec: 240,
};

export default function AddProfileWizard({
  nextPatientCode,
  existingCount = 0,
  language = 'en',
  touchLargeMode = false,
  onToggleLargeText,
  onOpenGuide,
  onQuitApp,
  onSave,
  onCancel,
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [knee, setKnee] = useState('Right Knee');
  const [profileColor, setProfileColor] = useState(
    PROFILE_COLORS[existingCount % PROFILE_COLORS.length]
  );
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [oskTarget, setOskTarget] = useState(null); // null | 'name' | 'age'

  function handleNext() {
    if (!name.trim()) {
      setError('Full name is required.');
      return;
    }
    const trimmedAge = age.trim();
    if (trimmedAge !== '') {
      const n = Number(trimmedAge);
      if (!Number.isInteger(n) || n < 1 || n > 120) {
        setError('Age must be a whole number between 1 and 120.');
        return;
      }
    }
    setError('');
    setStep(2);
  }

  async function handleCreate() {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const trimmedAge = age.trim();
      const parsedAge = trimmedAge === '' ? null : parseInt(trimmedAge, 10);
      await onSave({
        id: null,
        patientCode: nextPatientCode,
        name: capitalizeProfileName(name.trim()),
        age: parsedAge,
        affectedKnee: knee,
        profileColor,
        configLocked: true,
        reminderTime: '',
        dailyGoal: 1,
        notes: '',
        defaultConfig: { ...DEFAULT_LOCKED_ROUTINE },
      });
    } catch (err) {
      setError(err?.message || 'Failed to create profile.');
      setSubmitting(false);
    }
  }

  return (
    <div className="wizard-screen patient-navy-root">
      <div className="wizard-header">
        <button
          type="button"
          className="wizard-back-btn"
          onClick={step === 1 ? onCancel : () => setStep(1)}
          aria-label="Go back"
        >
          <ChevronLeft size={20} />
        </button>
        <span className="wizard-title" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <UserPlus size={16} aria-hidden="true" /> {t('newMemberTitle', { step })}
        </span>
        {onToggleLargeText && (
          <button
            type="button"
            className={`header-icon-btn stacked ${touchLargeMode ? 'active' : ''}`}
            onClick={onToggleLargeText}
            aria-pressed={touchLargeMode}
            title="Toggle Text Size"
            aria-label="Toggle extra-large text"
          >
            <span style={{ fontSize: '12px', fontWeight: 800 }}>Aa</span>
            <span>{t('textSizeLbl')}</span>
          </button>
        )}
        {onOpenGuide && (
          <button
            type="button"
            className="header-icon-btn stacked"
            onClick={onOpenGuide}
            title="How to use cushion pad"
            aria-label="Open pad usage guide"
          >
            <HelpCircle size={14} aria-hidden="true" />
            <span>{t('helpGuideBtn')}</span>
          </button>
        )}
        {onQuitApp && (
          <button
            type="button"
            className="header-icon-btn stacked"
            onClick={onQuitApp}
            title="Close app"
            aria-label="Exit application"
          >
            <Power size={14} aria-hidden="true" />
            <span>{t('powerLbl')}</span>
          </button>
        )}
      </div>

      <div className="wizard-body">
        {step === 1 ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="wiz-name">{t('yourName')}</label>
                <div className="input-with-osk">
                  <input
                    id="wiz-name"
                    type="text"
                    className="touch-input"
                    value={name}
                    onClick={() => setOskTarget('name')}
                    onChange={(e) => {
                      setName(capitalizeProfileName(e.target.value));
                      setError('');
                    }}
                    placeholder="e.g. Priya Kumar"
                    autoFocus
                  />
                  <button
                    type="button"
                    className="osk-trigger-btn"
                    onClick={() => setOskTarget('name')}
                    aria-label="Open touch keyboard for name"
                    title="On-screen touch keyboard"
                  >
                    <Keyboard size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="wiz-age">{t('ageOptional')}</label>
                <div className="input-with-osk">
                  <input
                    id="wiz-age"
                    type="number"
                    inputMode="numeric"
                    className="touch-input"
                    value={age}
                    onClick={() => setOskTarget('age')}
                    onChange={(e) => { setAge(e.target.value); setError(''); }}
                    placeholder="e.g. 64"
                    min={1}
                    max={120}
                  />
                  <button
                    type="button"
                    className="osk-trigger-btn"
                    onClick={() => setOskTarget('age')}
                    aria-label="Open number pad for age"
                    title="On-screen number pad"
                  >
                    <Keyboard size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            <div className="field">
              <label>{t('whichKnee')}</label>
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

            <div className="field">
              <label>{t('badgeColour')}</label>
              <div className="color-dot-row">
                {PROFILE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`color-dot ${profileColor === c ? 'selected' : ''}`}
                    style={{ backgroundColor: c }}
                    onClick={() => setProfileColor(c)}
                    aria-label={`Select colour ${c}`}
                  />
                ))}
              </div>
            </div>

            {error && <div className="field-error" role="alert">{error}</div>}
          </>
        ) : (
          <div className="wizard-confirm">
            <div className="status-banner" role="status">
              <Lock size={14} aria-hidden="true" />
              <span>
                Routine: {DEFAULT_LOCKED_ROUTINE.repetitions} gentle squeezes • Hold {DEFAULT_LOCKED_ROUTINE.holdDurationSec}s each ({t('physioLockedBadge')})
              </span>
            </div>

            <div className="confirm-row">
              <span>Member Name</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <span
                  style={{
                    width: '12px',
                    height: '12px',
                    borderRadius: '50%',
                    backgroundColor: profileColor,
                    display: 'inline-block',
                  }}
                />
                <strong>{capitalizeProfileName(name.trim())}</strong>
              </span>
            </div>
            <div className="confirm-row">
              <span>Knee / Age</span>
              <strong>{formatKneeLabel(knee, t)} • {age.trim() || '—'}</strong>
            </div>
            <div className="confirm-row"><span>Member ID</span><strong>{nextPatientCode}</strong></div>
            {error && <div className="field-error" role="alert">{error}</div>}
          </div>
        )}
      </div>

      <div className="wizard-footer">
        {step === 1 ? (
          <button type="button" className="btn btn-primary full-width-btn" onClick={handleNext}>
            {t('next')} <ChevronRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setStep(1)} disabled={submitting}>
              {t('back')}
            </button>
            <button type="button" className="btn btn-success" style={{ flex: 1 }} onClick={handleCreate} disabled={submitting}>
              {submitting ? 'Creating...' : t('createOpenHome')}
            </button>
          </>
        )}
      </div>

      <TouchKeyboardModal
        open={Boolean(oskTarget)}
        title={oskTarget === 'age' ? 'Enter Age' : 'Enter Your Name'}
        mode={oskTarget === 'age' ? 'numeric' : 'text'}
        autoCapitalizeWords={oskTarget === 'name'}
        initialValue={oskTarget === 'age' ? age : name}
        maxLength={oskTarget === 'age' ? 3 : 40}
        onCancel={() => setOskTarget(null)}
        onDone={(val) => {
          if (oskTarget === 'age') setAge(val.replace(/\D/g, ''));
          else if (oskTarget === 'name') setName(capitalizeProfileName(val));
          setError('');
          setOskTarget(null);
        }}
      />
    </div>
  );
}
