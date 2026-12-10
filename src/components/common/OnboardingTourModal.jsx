import React, { useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, HelpCircle, X } from 'lucide-react';

const STEPS = [
  {
    title: '1. Place Air Pad Under Knee',
    body: 'Sit comfortably with your leg straight. Place the padded cushion neatly under the knee you are exercising.',
    tip: 'Make sure the wipeable top faces up and tubes are not kinked.',
  },
  {
    title: '2. Pump Bulb Gently (If Flat)',
    body: 'Use the hand bulb to put a soft pillow of air under your knee, then tap Zero Cushion before starting.',
    tip: 'Pump only until it feels gently cushioned, not tight or bulging.',
  },
  {
    title: '3. Press Knee Down Until GREEN',
    body: 'Tap Start, then push the back of your knee into the cushion until the bar reaches the target line and turns green.',
    tip: 'Listen for the beep or Voice Coach so you do not need to stare at the screen.',
  },
  {
    title: '4. Hold Steady & Rest',
    body: 'Hold steady in the green zone until the countdown ring finishes, then rest completely before the next rep.',
    tip: 'If anything hurts sharply, tap Menu to pause or leave right away.',
  },
];

export default function OnboardingTourModal({ open, onClose }) {
  const [stepIdx, setStepIdx] = useState(0);
  if (!open) return null;

  const step = STEPS[stepIdx];

  return (
    <div
      className="pin-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="pin-modal" style={{ width: 'min(420px, 95vw)' }}>
        <div className="pin-modal-header">
          <HelpCircle size={17} color="#0284c7" aria-hidden="true" />
          <span id="guide-modal-title">Quick Pad Guide ({stepIdx + 1}/{STEPS.length})</span>
          <button type="button" className="pin-close-btn" onClick={onClose} aria-label="Close guide">
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            background: '#f0f9ff',
            border: '1px solid #bae6fd',
            borderRadius: '8px',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ fontSize: 'var(--font-md)', fontWeight: 800, color: '#0369a1' }}>
            {step.title}
          </div>
          <p style={{ fontSize: 'var(--font-sm)', color: '#0f172a', lineHeight: 1.4 }}>
            {step.body}
          </p>
          <div style={{ fontSize: 'var(--font-xs)', color: '#0c4a6e', fontWeight: 600 }}>
            Tip: {step.tip}
          </div>
        </div>

        <div className="btn-row" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft size={15} aria-hidden="true" /> Back
          </button>
          {stepIdx < STEPS.length - 1 ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
            >
              Next <ChevronRight size={15} aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="btn btn-success btn-sm" onClick={onClose}>
              <CheckCircle2 size={15} aria-hidden="true" /> Got It
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
