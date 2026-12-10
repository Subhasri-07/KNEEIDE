export const HOLD_TIMER_STATUS = Object.freeze({
  IDLE: 'IDLE',
  HOLDING: 'HOLDING',
  PAUSED: 'PAUSED',
  DISCONNECTED: 'DISCONNECTED',
  COMPLETED: 'COMPLETED',
});

/**
 * Elapsed-time hold timer.
 * Uses monotonic/wall timestamps rather than assuming fixed tick intervals.
 */
export class HoldTimer {
  constructor({ targetHoldSec = 10, disconnectGraceMs = 2500 } = {}) {
    this.targetHoldSec = Math.max(1, Number(targetHoldSec) || 10);
    this.targetHoldMs = this.targetHoldSec * 1000;
    this.disconnectGraceMs = Math.max(0, Number(disconnectGraceMs) || 0);

    this.elapsedMs = 0;
    this.bestHoldMs = 0;
    this.lastTimestampMs = null;
    this.disconnectedSinceMs = null;
    this.completedCurrentHold = false;
    this.status = HOLD_TIMER_STATUS.IDLE;
  }

  setTargetHoldSec(seconds) {
    this.targetHoldSec = Math.max(1, Number(seconds) || 10);
    this.targetHoldMs = this.targetHoldSec * 1000;
    this.reset({ resetBest: true });
  }

  reset({ clearCompletionLock = true, resetBest = false } = {}) {
    this.elapsedMs = 0;
    if (resetBest) {
      this.bestHoldMs = 0;
    }
    this.lastTimestampMs = null;
    this.disconnectedSinceMs = null;
    if (clearCompletionLock) {
      this.completedCurrentHold = false;
    }
    this.status = HOLD_TIMER_STATUS.IDLE;
  }

  pause() {
    this.lastTimestampMs = null;
    this.status = HOLD_TIMER_STATUS.PAUSED;
  }

  /**
   * Advance hold timer using explicit timestampMs.
   * Returns snapshot including justCompleted flag (fires at most once per hold).
   */
  update({ isAcceptable, isConnected, isActive, timestampMs = Date.now() }) {
    if (!isActive) {
      this.lastTimestampMs = null;
      if (this.status !== HOLD_TIMER_STATUS.PAUSED) {
        this.status = HOLD_TIMER_STATUS.IDLE;
      }
      return this.getSnapshot(false);
    }

    // Safety rule: NEVER count time while sensor is disconnected or invalid
    if (!isConnected) {
      this.lastTimestampMs = null;
      if (this.disconnectedSinceMs === null) {
        this.disconnectedSinceMs = timestampMs;
      } else if (
        this.disconnectGraceMs > 0 &&
        timestampMs - this.disconnectedSinceMs > this.disconnectGraceMs
      ) {
        this.elapsedMs = 0;
        this.completedCurrentHold = false;
      }
      this.status = HOLD_TIMER_STATUS.DISCONNECTED;
      return this.getSnapshot(false);
    }

    this.disconnectedSinceMs = null;

    // Leaving acceptable pressure range immediately resets countdown and unlocks next hold
    if (!isAcceptable) {
      this.reset({ clearCompletionLock: true });
      return this.getSnapshot(false);
    }

    // Prevent multiple completions from a single sustained hold
    if (this.completedCurrentHold) {
      this.lastTimestampMs = timestampMs;
      this.status = HOLD_TIMER_STATUS.COMPLETED;
      return this.getSnapshot(false);
    }

    if (this.lastTimestampMs === null) {
      this.lastTimestampMs = timestampMs;
      this.status = HOLD_TIMER_STATUS.HOLDING;
      return this.getSnapshot(false);
    }

    const deltaMs = Math.max(0, timestampMs - this.lastTimestampMs);
    this.lastTimestampMs = timestampMs;
    this.elapsedMs = Math.min(this.targetHoldMs, this.elapsedMs + deltaMs);
    this.bestHoldMs = Math.max(this.bestHoldMs, this.elapsedMs);

    if (this.elapsedMs >= this.targetHoldMs) {
      this.completedCurrentHold = true;
      this.status = HOLD_TIMER_STATUS.COMPLETED;
      return this.getSnapshot(true);
    }

    this.status = HOLD_TIMER_STATUS.HOLDING;
    return this.getSnapshot(false);
  }

  getSnapshot(justCompleted = false) {
    const remainingMs = Math.max(0, this.targetHoldMs - this.elapsedMs);
    const remainingSec = remainingMs <= 0 ? 0 : Math.ceil(remainingMs / 1000);
    const progressPct =
      this.targetHoldMs > 0
        ? Math.min(100, Math.round((this.elapsedMs / this.targetHoldMs) * 1000) / 10)
        : 0;
    const bestHoldSec = Math.round(this.bestHoldMs / 1000);

    return {
      status: this.status,
      targetHoldSec: this.targetHoldSec,
      elapsedMs: this.elapsedMs,
      bestHoldMs: this.bestHoldMs,
      bestHoldSec,
      remainingMs,
      remainingSec,
      progressPct,
      completedCurrentHold: this.completedCurrentHold,
      justCompleted,
    };
  }
}
