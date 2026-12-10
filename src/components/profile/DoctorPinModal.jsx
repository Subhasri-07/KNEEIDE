import React, { useEffect, useRef, useState } from 'react';
import { Delete, KeyRound, Lock, X } from 'lucide-react';

const HEX_KEYS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C', 'D', 'E', 'F'];

export default function DoctorPinModal({
  hasPin,
  onVerifyPin,
  onResetPinWithRecovery,
  onSuccess,
  onCancel,
}) {
  const [digits, setDigits] = useState(['', '', '', '']);
  const digitsRef = useRef(['', '', '', '']);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');

  const refs = [useRef(), useRef(), useRef(), useRef()];

  useEffect(() => {
    if (!hasPin) {
      onSuccess();
      return;
    }
    refs[0].current?.focus();
  }, [hasPin]); // eslint-disable-line react-hooks/exhaustive-deps

  function commitDigits(next) {
    digitsRef.current = next;
    setDigits(next);
  }

  async function verify(pin) {
    if (!hasPin) {
      onSuccess();
      return;
    }
    if (pin.length < 4) {
      setError('Enter all 4 digits.');
      return;
    }
    if (checking) return;
    setChecking(true);
    try {
      const res = await onVerifyPin(pin);
      if (res?.ok) {
        onSuccess();
      } else {
        setError(res?.error || 'Incorrect PIN. Try again.');
        commitDigits(['', '', '', '']);
        refs[0].current?.focus();
      }
    } catch (err) {
      setError(err?.message || 'Verification failed.');
      commitDigits(['', '', '', '']);
    } finally {
      setChecking(false);
    }
  }

  function handleDigitInput(idx, val) {
    const cleaned = val.replace(/\D/g, '');
    if (cleaned.length > 1) {
      const pasted = cleaned.slice(0, 4).split('');
      const next = ['', '', '', ''];
      for (let i = 0; i < pasted.length; i++) next[i] = pasted[i];
      commitDigits(next);
      setError('');
      if (pasted.length === 4) verify(next.join(''));
      else refs[Math.min(3, pasted.length)].current?.focus();
      return;
    }
    const next = [...digitsRef.current];
    next[idx] = cleaned;
    commitDigits(next);
    setError('');
    if (cleaned && idx < 3) refs[idx + 1].current?.focus();
    if (next.every((d) => d !== '')) {
      verify(next.join(''));
    }
  }

  function handleKeyDown(idx, e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key === 'Backspace') {
      const cur = digitsRef.current;
      if (cur[idx]) {
        const next = [...cur];
        next[idx] = '';
        commitDigits(next);
        setError('');
      } else if (idx > 0) {
        const next = [...cur];
        next[idx - 1] = '';
        commitDigits(next);
        refs[idx - 1].current?.focus();
      }
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter') {
      verify(digitsRef.current.join(''));
    }
  }

  function handleKeypadDigit(d) {
    const cur = digitsRef.current;
    const emptyIdx = cur.findIndex((x) => x === '');
    if (emptyIdx === -1) return;
    const next = [...cur];
    next[emptyIdx] = d;
    commitDigits(next);
    setError('');
    if (emptyIdx === 3) {
      verify(next.join(''));
    } else {
      refs[emptyIdx + 1].current?.focus();
    }
  }

  function handleKeypadBackspace() {
    const cur = digitsRef.current;
    let lastFilled = -1;
    for (let i = 3; i >= 0; i--) {
      if (cur[i] !== '') {
        lastFilled = i;
        break;
      }
    }
    if (lastFilled >= 0) {
      const next = [...cur];
      next[lastFilled] = '';
      commitDigits(next);
      setError('');
      refs[lastFilled].current?.focus();
    }
  }

  function handleKeypadClear() {
    commitDigits(['', '', '', '']);
    setError('');
    refs[0].current?.focus();
  }

  async function handleRecoverySubmit() {
    if (!onResetPinWithRecovery) return;
    setError('');
    try {
      const res = await onResetPinWithRecovery(recoveryCode);
      if (res?.ok) {
        onSuccess();
      } else {
        setError(res?.error || 'Invalid recovery code.');
      }
    } catch (err) {
      setError(err?.message || 'Failed to verify recovery code.');
    }
  }

  if (!hasPin) return null;

  return (
    <div
      className="pin-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="pin-modal">
        <div className="pin-modal-header">
          {recoveryMode ? <KeyRound size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}
          <span id="pin-title">
            {recoveryMode ? 'Reset PIN with Recovery Key' : 'Physio Setup PIN'}
          </span>
          <button type="button" className="pin-close-btn" onClick={onCancel} aria-label="Cancel">
            <X size={16} />
          </button>
        </div>

        {!recoveryMode ? (
          <>
            <div className="pin-inputs">
              {digits.map((d, i) => (
                <input
                  key={i}
                  ref={refs[i]}
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  className="pin-digit"
                  value={d}
                  onChange={(e) => handleDigitInput(i, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  aria-label={`PIN digit ${i + 1}`}
                />
              ))}
            </div>

            {error && <div className="pin-error" role="alert">{error}</div>}

            <div className="pin-keypad" aria-label="Touch numeric keypad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
                <button
                  key={k}
                  type="button"
                  className="pin-key-btn"
                  onClick={() => handleKeypadDigit(k)}
                >
                  {k}
                </button>
              ))}
              <button type="button" className="pin-key-btn" onClick={handleKeypadClear}>
                CLR
              </button>
              <button type="button" className="pin-key-btn" onClick={() => handleKeypadDigit('0')}>
                0
              </button>
              <button
                type="button"
                className="pin-key-btn"
                onClick={handleKeypadBackspace}
                aria-label="Backspace"
              >
                <Delete size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="pin-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              {onResetPinWithRecovery ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setError('');
                    setRecoveryMode(true);
                  }}
                >
                  Forgot PIN?
                </button>
              ) : (
                <span />
              )}
              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={checking || digits.some((d) => d === '')}
                  onClick={() => verify(digitsRef.current.join(''))}
                >
                  Unlock
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <p style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>
              Enter the 8-character Device Recovery Key found in Physio Setup Settings.
            </p>
            <input
              type="text"
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
              placeholder="XXXX-XXXX"
              aria-label="Device recovery key"
            />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '4px' }}>
              {HEX_KEYS.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  className="pin-key-btn"
                  style={{ minHeight: '36px' }}
                  onClick={() =>
                    setRecoveryCode((prev) => {
                      const clean = prev.replace(/[^A-Z0-9]/g, '');
                      if (clean.length >= 8) return prev;
                      const next = clean + ch;
                      return next.length > 4 ? `${next.slice(0, 4)}-${next.slice(4)}` : next;
                    })
                  }
                >
                  {ch}
                </button>
              ))}
            </div>
            {error && <div className="pin-error" role="alert">{error}</div>}
            <div className="pin-actions" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setRecoveryMode(false);
                  setError('');
                }}
              >
                Back to PIN
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setRecoveryCode((p) => p.slice(0, -1))}
              >
                Del
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleRecoverySubmit}>
                Clear Lock
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
