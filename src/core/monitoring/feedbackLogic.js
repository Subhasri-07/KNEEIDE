import { isValidSensorPacket } from '../sensor/sensorInterface.js';

export const FEEDBACK_STATES = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  LOW: 'LOW',
  TARGET: 'TARGET',
  HIGH: 'HIGH',
});

export const FEEDBACK_COLORS = Object.freeze({
  GREY: 'grey',
  RED: 'red',
  GREEN: 'green',
  YELLOW: 'yellow',
});

/**
 * Pure feedback classifier independent of React/UI.
 * Evaluates a SensorPacket against minPressure / maxPressure thresholds.
 */
export function evaluatePressureFeedback(packet, thresholds = {}) {
  const minPressure = Number(thresholds.minPressure);
  const maxPressure = Number(thresholds.maxPressure);

  if (!isValidSensorPacket(packet)) {
    return {
      state: FEEDBACK_STATES.DISCONNECTED,
      color: FEEDBACK_COLORS.GREY,
      iconKey: 'offline',
      shortLabel: 'SENSOR OFFLINE',
      plainLabelKey: 'fbOfflineTitle',
      instruction: 'Check sensor connection.',
      plainInstructionKey: 'fbOfflineDesc',
      isAcceptable: false,
      isConnected: false,
      pressureKpa: null,
    };
  }

  const pressure = packet.pressureKpa;

  if (!Number.isFinite(minPressure) || !Number.isFinite(maxPressure) || minPressure >= maxPressure) {
    return {
      state: FEEDBACK_STATES.DISCONNECTED,
      color: FEEDBACK_COLORS.GREY,
      iconKey: 'offline',
      shortLabel: 'INVALID CONFIG',
      plainLabelKey: 'fbOfflineTitle',
      instruction: 'Check sensor connection.',
      plainInstructionKey: 'fbOfflineDesc',
      isAcceptable: false,
      isConnected: true,
      pressureKpa: pressure,
    };
  }

  if (pressure < minPressure) {
    return {
      state: FEEDBACK_STATES.LOW,
      color: FEEDBACK_COLORS.RED,
      iconKey: 'up',
      shortLabel: 'INSUFFICIENT PRESSURE',
      plainLabelKey: 'fbLowTitle',
      instruction: 'Apply more pressure.',
      plainInstructionKey: 'fbLowDesc',
      isAcceptable: false,
      isConnected: true,
      pressureKpa: pressure,
    };
  }

  if (pressure > maxPressure) {
    return {
      state: FEEDBACK_STATES.HIGH,
      color: FEEDBACK_COLORS.YELLOW,
      iconKey: 'down',
      shortLabel: 'EXCESSIVE PRESSURE',
      plainLabelKey: 'fbHighTitle',
      instruction: 'Reduce pressure.',
      plainInstructionKey: 'fbHighDesc',
      isAcceptable: false,
      isConnected: true,
      pressureKpa: pressure,
    };
  }

  return {
    state: FEEDBACK_STATES.TARGET,
    color: FEEDBACK_COLORS.GREEN,
    iconKey: 'check',
    shortLabel: 'TARGET ZONE',
    plainLabelKey: 'fbTargetTitle',
    instruction: 'Good! Hold this pressure.',
    plainInstructionKey: 'fbTargetDesc',
    isAcceptable: true,
    isConnected: true,
    pressureKpa: pressure,
  };
}
