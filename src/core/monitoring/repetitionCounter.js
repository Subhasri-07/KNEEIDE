export const SESSION_PHASES = Object.freeze({
  IDLE: 'IDLE',
  ACTIVE_REP: 'ACTIVE_REP',
  RESTING: 'RESTING',
  PAUSED: 'PAUSED',
  COMPLETED: 'COMPLETED',
  ENDED_EARLY: 'ENDED_EARLY',
});

/**
 * Repetition & rest-period state machine.
 * Uses elapsed-time timestamps for rest countdown and enforces one completion per hold.
 */
export class RepetitionCounter {
  constructor({ totalReps = 5, restDurationSec = 5 } = {}) {
    this.totalReps = Math.max(1, Math.floor(Number(totalReps) || 5));
    this.restDurationSec = Math.max(0, Number(restDurationSec) || 0);
    this.restTargetMs = this.restDurationSec * 1000;

    this.completedReps = 0;
    this.successfulHolds = 0;
    this.phase = SESSION_PHASES.IDLE;
    this.phaseBeforePause = null;
    this.restElapsedMs = 0;
    this.restLastTimestampMs = null;
  }

  start({ totalReps, restDurationSec } = {}) {
    if (totalReps !== undefined) {
      this.totalReps = Math.max(1, Math.floor(Number(totalReps) || 5));
    }
    if (restDurationSec !== undefined) {
      this.restDurationSec = Math.max(0, Number(restDurationSec) || 0);
      this.restTargetMs = this.restDurationSec * 1000;
    }

    this.completedReps = 0;
    this.successfulHolds = 0;
    this.restElapsedMs = 0;
    this.restLastTimestampMs = null;
    this.phaseBeforePause = null;
    this.phase = SESSION_PHASES.ACTIVE_REP;
    return this.getSnapshot();
  }

  pause() {
    if (
      this.phase === SESSION_PHASES.ACTIVE_REP ||
      this.phase === SESSION_PHASES.RESTING
    ) {
      this.phaseBeforePause = this.phase;
      this.restLastTimestampMs = null;
      this.phase = SESSION_PHASES.PAUSED;
    }
    return this.getSnapshot();
  }

  resume(timestampMs = Date.now()) {
    if (this.phase === SESSION_PHASES.PAUSED && this.phaseBeforePause) {
      this.phase = this.phaseBeforePause;
      this.phaseBeforePause = null;
      if (this.phase === SESSION_PHASES.RESTING) {
        this.restLastTimestampMs = timestampMs;
      }
    }
    return this.getSnapshot();
  }

  skipRest() {
    if (this.phase === SESSION_PHASES.RESTING) {
      this.phase = SESSION_PHASES.ACTIVE_REP;
      this.restElapsedMs = 0;
      this.restLastTimestampMs = null;
    }
    return this.getSnapshot();
  }

  endEarly() {
    if (
      this.phase !== SESSION_PHASES.COMPLETED &&
      this.phase !== SESSION_PHASES.IDLE
    ) {
      this.phase = SESSION_PHASES.ENDED_EARLY;
      this.restLastTimestampMs = null;
    }
    return this.getSnapshot();
  }

  reset() {
    this.completedReps = 0;
    this.successfulHolds = 0;
    this.restElapsedMs = 0;
    this.restLastTimestampMs = null;
    this.phaseBeforePause = null;
    this.phase = SESSION_PHASES.IDLE;
    return this.getSnapshot();
  }

  recordCompletedHold(timestampMs = Date.now()) {
    if (this.phase !== SESSION_PHASES.ACTIVE_REP) {
      return this.getSnapshot();
    }

    this.completedReps = Math.min(this.totalReps, this.completedReps + 1);
    this.successfulHolds += 1;

    if (this.completedReps >= this.totalReps) {
      this.phase = SESSION_PHASES.COMPLETED;
      this.restElapsedMs = 0;
      this.restLastTimestampMs = null;
      return this.getSnapshot();
    }

    if (this.restTargetMs > 0) {
      this.phase = SESSION_PHASES.RESTING;
      this.restElapsedMs = 0;
      this.restLastTimestampMs = timestampMs;
    }

    return this.getSnapshot();
  }

  updateRest(timestampMs = Date.now()) {
    if (this.phase !== SESSION_PHASES.RESTING) {
      return { snapshot: this.getSnapshot(), restEnded: false };
    }

    if (this.restLastTimestampMs === null) {
      this.restLastTimestampMs = timestampMs;
      return { snapshot: this.getSnapshot(), restEnded: false };
    }

    const deltaMs = Math.max(0, timestampMs - this.restLastTimestampMs);
    this.restLastTimestampMs = timestampMs;
    this.restElapsedMs = Math.min(this.restTargetMs, this.restElapsedMs + deltaMs);

    if (this.restElapsedMs >= this.restTargetMs) {
      this.phase = SESSION_PHASES.ACTIVE_REP;
      this.restElapsedMs = 0;
      this.restLastTimestampMs = null;
      return { snapshot: this.getSnapshot(), restEnded: true };
    }

    return { snapshot: this.getSnapshot(), restEnded: false };
  }

  getSnapshot() {
    const remainingReps = Math.max(0, this.totalReps - this.completedReps);
    const currentRep =
      this.phase === SESSION_PHASES.IDLE
        ? 0
        : this.completedReps >= this.totalReps
          ? this.totalReps
          : this.completedReps + 1;

    const isRestingState =
      this.phase === SESSION_PHASES.RESTING ||
      (this.phase === SESSION_PHASES.PAUSED && this.phaseBeforePause === SESSION_PHASES.RESTING);

    const restRemainingMs = isRestingState
      ? Math.max(0, this.restTargetMs - this.restElapsedMs)
      : 0;
    const restRemainingSec =
      restRemainingMs <= 0 ? 0 : Math.ceil(restRemainingMs / 1000);

    return {
      phase: this.phase,
      phaseBeforePause: this.phaseBeforePause,
      wasResting: this.phase === SESSION_PHASES.PAUSED && this.phaseBeforePause === SESSION_PHASES.RESTING,
      totalReps: this.totalReps,
      completedReps: this.completedReps,
      successfulHolds: this.successfulHolds,
      currentRep,
      remainingReps,
      restDurationSec: this.restDurationSec,
      restRemainingMs,
      restRemainingSec,
    };
  }
}
