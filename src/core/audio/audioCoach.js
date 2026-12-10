/**
 * Hardware-aligned multi-tone buzzer cue synthesizer + debounced SpeechSynthesis Voice Coach
 * designed for elderly patients looking at their knee cushion rather than the 3.5" screen.
 */

const SPEECH_LANG_CODES = {
  en: 'en-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
};

class AudioCoachService {
  constructor() {
    this.ctx = null;
    this.lastSpeechKey = '';
    this.lastSpeechAtMs = 0;
  }

  getContext() {
    if (typeof window === 'undefined') return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playToneSequence(notes = []) {
    try {
      const ctx = this.getContext();
      if (!ctx || !notes.length) return;
      let offset = ctx.currentTime;
      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = note.type || 'sine';
        osc.frequency.setValueAtTime(note.freq, offset);
        if (note.endFreq) {
          osc.frequency.exponentialRampToValueAtTime(note.endFreq, offset + note.dur);
        }
        const vol = note.gain ?? 0.08;
        gain.gain.setValueAtTime(vol, offset);
        gain.gain.exponentialRampToValueAtTime(0.001, offset + note.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(offset);
        osc.stop(offset + note.dur + 0.02);
        offset += note.dur + (note.gap ?? 0.04);
      }
    } catch {
      // Ignore audio errors when platform disables WebAudio
    }
  }

  playZoneEntered() {
    this.playToneSequence([{ freq: 523.25, endFreq: 587.33, dur: 0.1, gain: 0.06 }]);
  }

  playDropWarning() {
    this.playToneSequence([
      { freq: 330, dur: 0.09, gain: 0.07, gap: 0.05 },
      { freq: 262, dur: 0.12, gain: 0.07 },
    ]);
  }

  playOverpressureWarning() {
    this.playToneSequence([
      { freq: 784, dur: 0.08, type: 'triangle', gain: 0.07, gap: 0.04 },
      { freq: 784, dur: 0.08, type: 'triangle', gain: 0.07 },
    ]);
  }

  playRepComplete() {
    this.playToneSequence([{ freq: 660, endFreq: 880, dur: 0.22, gain: 0.09 }]);
  }

  playRestEnded() {
    this.playToneSequence([
      { freq: 440, dur: 0.09, gain: 0.06, gap: 0.04 },
      { freq: 587.33, dur: 0.14, gain: 0.07 },
    ]);
  }

  playSessionComplete() {
    this.playToneSequence([
      { freq: 523.25, dur: 0.12, gain: 0.08, gap: 0.04 },
      { freq: 659.25, dur: 0.12, gain: 0.08, gap: 0.04 },
      { freq: 783.99, dur: 0.28, gain: 0.1 },
    ]);
  }

  speak(key, text, { enabled = true, lang = 'en', minGapMs = 3800, force = false } = {}) {
    if (!enabled || !text) return;
    if (typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
      return;
    }
    const now = Date.now();
    if (!force && key === this.lastSpeechKey && now - this.lastSpeechAtMs < minGapMs) {
      return;
    }
    if (!force && now - this.lastSpeechAtMs < 1500) {
      return;
    }
    try {
      this.lastSpeechKey = key;
      this.lastSpeechAtMs = now;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = SPEECH_LANG_CODES[lang] || 'en-IN';
      utter.rate = 0.92; // Slightly slower pace for elderly comprehension
      utter.pitch = 1;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors if speech voices aren't installed
    }
  }

  cancelSpeech() {
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore
    }
  }

  dispose() {
    this.cancelSpeech();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const audioCoach = new AudioCoachService();
