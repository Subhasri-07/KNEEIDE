import { HARDWARE_SENSOR_LIMITS } from '../config/presets.js';
import {
  BaseSensorService,
  SENSOR_SOURCES,
  createSensorPacket,
} from './sensorInterface.js';

export const SIMULATION_MODES = Object.freeze({
  MANUAL: 'manual',
  AUTO_CYCLE: 'auto_cycle',
});

/**
 * Simulated pneumatic cushion pressure sensor matching GZP6847A040KPP (0-40 kPa)
 * + ADS1115 16-bit ADC + 3.7V LiPo pad telemetry.
 */
export class SimulatedSensorService extends BaseSensorService {
  constructor(options = {}) {
    super(SENSOR_SOURCES.SIMULATED);
    this.intervalMs = options.intervalMs ?? 120;
    this.mode = options.mode ?? SIMULATION_MODES.MANUAL;
    this.connected = options.connected ?? true;
    this.forceInvalid = options.forceInvalid ?? false;
    this.targetPressureKpa = options.initialPressureKpa ?? 0;
    this.currentPressureKpa = options.initialPressureKpa ?? 0;
    this.noiseAmplitudeKpa = options.noiseAmplitudeKpa ?? 0.25;
    this.smoothingFactor = options.smoothingFactor ?? 0.35;
    this.instantResponse = options.instantResponse ?? false;
    this.batteryPct = options.batteryPct ?? 88;

    // Auto-cycle parameters (updated from active exercise configuration)
    this.cycleConfig = {
      minPressure: 16,
      maxPressure: 32,
      holdDurationSec: 5,
      restDurationSec: 4,
    };
    this.cycleStartMs = Date.now();
    this.timerId = null;
    this.isRunning = false;
  }

  setCycleConfig(config = {}) {
    this.cycleConfig = {
      minPressure: Number(config.minPressure ?? this.cycleConfig.minPressure),
      maxPressure: Number(config.maxPressure ?? this.cycleConfig.maxPressure),
      holdDurationSec: Number(config.holdDurationSec ?? this.cycleConfig.holdDurationSec),
      restDurationSec: Number(config.restDurationSec ?? this.cycleConfig.restDurationSec),
    };
  }

  setMode(mode) {
    if (mode !== SIMULATION_MODES.MANUAL && mode !== SIMULATION_MODES.AUTO_CYCLE) {
      return;
    }
    this.mode = mode;
    if (mode === SIMULATION_MODES.AUTO_CYCLE) {
      this.cycleStartMs = Date.now();
    }
    this.tick(Date.now());
  }

  setTargetPressure(pressureKpa) {
    const clamped = Math.max(
      0,
      Math.min(HARDWARE_SENSOR_LIMITS.SIM_OVERPRESSURE_MAX_KPA, Number(pressureKpa) || 0)
    );
    this.targetPressureKpa = clamped;
    if (this.instantResponse) {
      this.currentPressureKpa = clamped;
    }
    if (this.mode === SIMULATION_MODES.MANUAL) {
      this.tick(Date.now());
    }
  }

  setInstantResponse(enabled) {
    this.instantResponse = Boolean(enabled);
    if (this.instantResponse) {
      this.currentPressureKpa = this.targetPressureKpa;
    }
  }

  setNoiseAmplitude(amplitude) {
    this.noiseAmplitudeKpa = Math.max(0, Math.min(3, Number(amplitude) || 0));
  }

  setConnected(connected) {
    this.connected = Boolean(connected);
    this.tick(Date.now());
  }

  setForceInvalid(invalid) {
    this.forceInvalid = Boolean(invalid);
    this.tick(Date.now());
  }

  computeAutoCycleTarget(nowMs) {
    const { minPressure, maxPressure, holdDurationSec, restDurationSec } = this.cycleConfig;
    const midpoint = (minPressure + maxPressure) / 2;
    const baseline = Math.min(4, Math.max(1, minPressure * 0.25));
    const rampUpSec = 1.5;
    const rampDownSec = 1.5;
    const holdSec = Math.max(1, holdDurationSec);
    const restSec = Math.max(1, restDurationSec);
    const totalCycleSec = rampUpSec + holdSec + rampDownSec + restSec;

    const elapsedSec = ((nowMs - this.cycleStartMs) / 1000) % totalCycleSec;

    if (elapsedSec < rampUpSec) {
      const progress = elapsedSec / rampUpSec;
      return baseline + (midpoint - baseline) * progress;
    }
    if (elapsedSec < rampUpSec + holdSec) {
      const holdProgress = (elapsedSec - rampUpSec) / holdSec;
      const gentleRipple = Math.sin(holdProgress * Math.PI * 3) * ((maxPressure - minPressure) * 0.12);
      return midpoint + gentleRipple;
    }
    if (elapsedSec < rampUpSec + holdSec + rampDownSec) {
      const progress = (elapsedSec - rampUpSec - holdSec) / rampDownSec;
      return midpoint - (midpoint - baseline) * progress;
    }
    return baseline;
  }

  generatePacket(nowMs = Date.now()) {
    if (!this.connected) {
      return createSensorPacket({
        pressureKpa: null,
        timestampMs: nowMs,
        connected: false,
        valid: false,
        source: SENSOR_SOURCES.SIMULATED,
        rawValue: null,
        batteryPct: null,
        statusMessage: 'Simulated sensor disconnected',
      });
    }

    if (this.forceInvalid) {
      return createSensorPacket({
        pressureKpa: null,
        timestampMs: nowMs,
        connected: true,
        valid: false,
        source: SENSOR_SOURCES.SIMULATED,
        rawValue: 'CORRUPT_FRAME',
        batteryPct: this.batteryPct,
        statusMessage: 'Simulated invalid sensor frame',
      });
    }

    const desiredTarget =
      this.mode === SIMULATION_MODES.AUTO_CYCLE
        ? this.computeAutoCycleTarget(nowMs)
        : this.targetPressureKpa;

    if (this.instantResponse && this.mode === SIMULATION_MODES.MANUAL) {
      this.currentPressureKpa = desiredTarget;
    } else {
      this.currentPressureKpa +=
        (desiredTarget - this.currentPressureKpa) * this.smoothingFactor;
    }

    const jitter =
      this.noiseAmplitudeKpa > 0
        ? (Math.random() * 2 - 1) * this.noiseAmplitudeKpa
        : 0;
    const measured = Math.max(0, this.currentPressureKpa + jitter);

    // 16-bit ADS1115 positive span (0-32767) scaled over 0-40 kPa physical transducer span
    const rawAdc = Math.min(
      32767,
      Math.round((measured / HARDWARE_SENSOR_LIMITS.MAX_KPA) * 32767)
    );

    return createSensorPacket({
      pressureKpa: measured,
      timestampMs: nowMs,
      connected: true,
      valid: true,
      source: SENSOR_SOURCES.SIMULATED,
      rawValue: rawAdc,
      batteryPct: this.batteryPct,
      rssi: -52,
      statusMessage:
        this.mode === SIMULATION_MODES.AUTO_CYCLE
          ? 'Simulated auto-exercise waveform'
          : 'Simulated manual cushion reading',
    });
  }

  tick(nowMs = Date.now()) {
    const packet = this.generatePacket(nowMs);
    this.emit(packet);
    return packet;
  }

  start() {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    this.cycleStartMs = Date.now();
    this.tick(Date.now());
    this.timerId = setInterval(() => {
      this.tick(Date.now());
    }, this.intervalMs);
  }

  stop() {
    this.isRunning = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  getStatus() {
    return {
      source: this.source,
      isRunning: this.isRunning,
      mode: this.mode,
      connected: this.connected,
      forceInvalid: this.forceInvalid,
      targetPressureKpa: this.targetPressureKpa,
      currentPressureKpa: Number(this.currentPressureKpa.toFixed(2)),
      instantResponse: this.instantResponse,
      noiseAmplitudeKpa: this.noiseAmplitudeKpa,
      batteryPct: this.batteryPct,
    };
  }
}
