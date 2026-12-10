export const SENSOR_SOURCES = Object.freeze({
  SIMULATED: 'simulated',
  HARDWARE: 'hardware',
});

/**
 * Create a standardized sensor reading packet shared by simulated and BLE/UART drivers.
 * Safety rule: disconnected or invalid readings NEVER default to 0 kPa; pressureKpa is null.
 */
export function createSensorPacket({
  pressureKpa = null,
  timestampMs = Date.now(),
  connected = false,
  valid = false,
  source = SENSOR_SOURCES.SIMULATED,
  rawValue = null,
  batteryPct = null,
  rssi = null,
  statusMessage = '',
} = {}) {
  const numericPressure =
    pressureKpa === null || pressureKpa === undefined || pressureKpa === ''
      ? null
      : Number(pressureKpa);

  const isFiniteNonNegative =
    typeof numericPressure === 'number' &&
    Number.isFinite(numericPressure) &&
    numericPressure >= 0;

  const isConnected = Boolean(connected);
  const isValid = Boolean(valid) && isConnected && isFiniteNonNegative;

  const numericBattery =
    batteryPct === null || batteryPct === undefined || batteryPct === ''
      ? null
      : Number(batteryPct);
  const safeBattery =
    isConnected &&
      typeof numericBattery === 'number' &&
      Number.isFinite(numericBattery)
      ? Math.max(0, Math.min(100, Math.round(numericBattery)))
      : null;

  return {
    pressureKpa: isValid ? Number(numericPressure.toFixed(2)) : null,
    timestampMs: Number.isFinite(timestampMs) ? timestampMs : Date.now(),
    connected: isConnected,
    valid: isValid,
    source: source === SENSOR_SOURCES.HARDWARE ? SENSOR_SOURCES.HARDWARE : SENSOR_SOURCES.SIMULATED,
    rawValue,
    batteryPct: safeBattery,
    rssi: typeof rssi === 'number' && Number.isFinite(rssi) ? rssi : null,
    statusMessage,
  };
}

/**
 * Return calibrated net cushion pressure after subtracting an optional resting tare offset.
 * Never returns negative pressure or converts an invalid packet into 0 kPa.
 */
export function applyTareOffset(packet, tareOffsetKpa = 0) {
  if (!isValidSensorPacket(packet)) return packet;
  const offset = Number(tareOffsetKpa) || 0;
  if (offset <= 0) return packet;
  const adjusted = Math.max(0, Number((packet.pressureKpa - offset).toFixed(2)));
  return {
    ...packet,
    pressureKpa: adjusted,
    rawPressureKpa: packet.pressureKpa,
  };
}

/**
 * Validate whether a SensorPacket carries a usable pressure measurement.
 */
export function isValidSensorPacket(packet) {
  return Boolean(
    packet &&
    packet.connected === true &&
    packet.valid === true &&
    typeof packet.pressureKpa === 'number' &&
    Number.isFinite(packet.pressureKpa) &&
    packet.pressureKpa >= 0
  );
}

/**
 * Abstract base contract implemented by both SimulatedSensorService and
 * HardwareSensorBridge streaming drivers.
 */
export class BaseSensorService {
  constructor(source = SENSOR_SOURCES.SIMULATED) {
    this.source = source;
    this.listeners = new Set();
    this.latestPacket = createSensorPacket({
      pressureKpa: null,
      connected: false,
      valid: false,
      source,
      statusMessage: 'Sensor not started',
    });
  }

  getSource() {
    return this.source;
  }

  getLatestPacket() {
    return this.latestPacket;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Sensor listener must be a function');
    }
    this.listeners.add(listener);
    listener(this.latestPacket);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(packet) {
    this.latestPacket = packet;
    for (const listener of this.listeners) {
      listener(packet);
    }
  }

  start() {
    throw new Error('start() must be implemented by subclass');
  }

  stop() {
    throw new Error('stop() must be implemented by subclass');
  }
}
