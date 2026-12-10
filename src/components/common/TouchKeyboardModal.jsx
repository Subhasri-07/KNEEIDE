import React, { useEffect, useState } from 'react';
import { Check, Delete, Space, X } from 'lucide-react';
import { capitalizeProfileName } from '../../core/config/presets.js';

const ALPHA_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
];

const NUM_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['CLR', '0', 'BKSP'],
];

/**
 * Compact 480x320-friendly touch keyboard modal so standalone capacitive
 * touchscreen devices without a USB keyboard can still enter names, ages, and PINs.
 */
export default function TouchKeyboardModal({
  open,
  title = 'Enter Text',
  mode = 'text', // 'text' | 'numeric' | 'pin'
  initialValue = '',
  maxLength = 60,
  autoCapitalizeWords = false,
  onDone,
  onCancel,
}) {
  const [val, setVal] = useState(String(initialValue ?? ''));
  const [lower, setLower] = useState(false);

  useEffect(() => {
    if (open) {
      setVal(String(initialValue ?? ''));
    }
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(e) {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel?.();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        onDone?.(autoCapitalizeWords ? capitalizeProfileName(val) : val);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        setVal((prev) => prev.slice(0, -1));
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if ((mode === 'numeric' || mode === 'pin') && !/^\d$/.test(e.key)) return;
        e.preventDefault();
        setVal((prev) => {
          if (prev.length >= maxLength) return prev;
          const next = prev + e.key;
          return autoCapitalizeWords ? capitalizeProfileName(next) : next;
        });
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, val, mode, maxLength, autoCapitalizeWords, onDone, onCancel]);

  if (!open) return null;

  function appendChar(ch) {
    setVal((prev) => {
      if (prev.length >= maxLength) return prev;
      const next = prev + ch;
      return autoCapitalizeWords ? capitalizeProfileName(next) : next;
    });
  }

  function backspace() {
    setVal((prev) => prev.slice(0, -1));
  }

  const displayPreview =
    mode === 'pin' ? '•'.repeat(val.length) : val || ' ';

  return (
    <div
      className="osk-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel?.();
      }}
    >
      <div className="osk-modal">
        <div className="osk-header">
          <span className="osk-title">{title}</span>
          <button type="button" className="osk-icon-btn" onClick={onCancel} aria-label="Close keyboard">
            <X size={16} />
          </button>
        </div>

        <div className="osk-preview" aria-live="polite">
          {displayPreview}
        </div>

        {mode === 'numeric' || mode === 'pin' ? (
          <div className="osk-num-grid">
            {NUM_ROWS.flat().map((k) => (
              <button
                key={k}
                type="button"
                className="osk-key"
                onClick={() => {
                  if (k === 'CLR') setVal('');
                  else if (k === 'BKSP') backspace();
                  else appendChar(k);
                }}
              >
                {k === 'BKSP' ? <Delete size={16} aria-hidden="true" /> : k}
              </button>
            ))}
          </div>
        ) : (
          <div className="osk-alpha-wrap">
            {ALPHA_ROWS.map((row, idx) => (
              <div key={idx} className="osk-alpha-row">
                {row.map((ch) => {
                  const char = val.length === 0 ? ch : lower ? ch.toLowerCase() : ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      className="osk-key osk-key-sm"
                      onClick={() => {
                        appendChar(char);
                        if (val.length === 0) setLower(true);
                      }}
                    >
                      {char}
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="osk-alpha-row">
              <button
                type="button"
                className="osk-key osk-key-wide"
                onClick={() => setLower((l) => !l)}
              >
                {lower ? 'ABC' : 'abc'}
              </button>
              <button
                type="button"
                className="osk-key osk-key-space"
                onClick={() => {
                  appendChar(' ');
                  setLower(false);
                }}
              >
                <Space size={15} aria-hidden="true" /> Space
              </button>
              <button
                type="button"
                className="osk-key osk-key-wide"
                onClick={backspace}
                aria-label="Backspace"
              >
                <Delete size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <div className="osk-footer">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-success btn-sm"
            style={{ flex: 1 }}
            onClick={() => onDone?.(autoCapitalizeWords ? capitalizeProfileName(val) : val)}
          >
            <Check size={15} aria-hidden="true" />
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
