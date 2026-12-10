import { databaseClient } from './databaseClient.js';

const PAD_SERVICE_UUID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const PAD_CHAR_UUID = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';

let activeDevice = null;
let activeCharacteristic = null;
let notifyHandler = null;
let disconnectHandler = null;
let connectInFlight = null;

function parseNotificationText(dataView) {
  const text = new TextDecoder().decode(dataView).trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function isBlePadConnected() {
  return Boolean(activeDevice?.gatt?.connected && activeCharacteristic);
}

export async function disconnectBlePad() {
  if (activeCharacteristic && notifyHandler) {
    try {
      activeCharacteristic.removeEventListener('characteristicvaluechanged', notifyHandler);
      await activeCharacteristic.stopNotifications().catch(() => {});
    } catch {
      // Ignore already-closed characteristic
    }
  }
  if (activeDevice && disconnectHandler) {
    activeDevice.removeEventListener('gattserverdisconnected', disconnectHandler);
  }
  if (activeDevice?.gatt?.connected) {
    try {
      activeDevice.gatt.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
  activeCharacteristic = null;
  activeDevice = null;
  notifyHandler = null;
  disconnectHandler = null;
}

export async function connectBlePad({ timeoutMs = 8500 } = {}) {
  if (connectInFlight) return connectInFlight;
  connectInFlight = runBleConnectAttempt({ timeoutMs }).finally(() => {
    connectInFlight = null;
  });
  return connectInFlight;
}

async function runBleConnectAttempt({ timeoutMs = 8500 } = {}) {
  if (typeof navigator === 'undefined' || !navigator.bluetooth) {
    return { ok: false, reason: 'Web Bluetooth unavailable in this environment.' };
  }

  await disconnectBlePad();

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    databaseClient.cancelBleHardwareScan().catch(() => {});
  }, timeoutMs);

  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'KneeFlex' }],
      optionalServices: [PAD_SERVICE_UUID],
    });
    clearTimeout(timer);

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(PAD_SERVICE_UUID);
    const characteristic = await service.getCharacteristic(PAD_CHAR_UUID);

    activeDevice = device;
    activeCharacteristic = characteristic;

    const deviceName = device.name || 'KneeFlex-Pad-C3';
    disconnectHandler = () => {
      activeCharacteristic = null;
      databaseClient
        .setBleHardwareState({
          connected: false,
          transport: 'ble',
          deviceName,
          message: `BLE Pad "${deviceName}" disconnected.`,
        })
        .catch(() => {});
    };
    device.addEventListener('gattserverdisconnected', disconnectHandler);

    let lastStatus = await databaseClient.setBleHardwareState({
      connected: true,
      transport: 'ble',
      deviceName,
      message: `Connected to BLE Pad "${deviceName}".`,
    });

    const handleValue = async (dataView) => {
      const parsed = parseNotificationText(dataView);
      if (!parsed) return;
      const res = await databaseClient.ingestHardwarePacket(parsed, {
        transport: 'ble',
        deviceName,
      });
      if (res?.status) lastStatus = res.status;
    };

    try {
      const initialVal = await characteristic.readValue();
      await handleValue(initialVal);
    } catch {
      // Initial read optional if notifications start cleanly
    }

    notifyHandler = (event) => {
      const dv = event?.target?.value;
      if (dv) handleValue(dv).catch(() => {});
    };
    characteristic.addEventListener('characteristicvaluechanged', notifyHandler);
    await characteristic.startNotifications();

    return { ok: true, deviceName, status: lastStatus };
  } catch (err) {
    clearTimeout(timer);
    await disconnectBlePad();
    const reason = timedOut
      ? 'No "KneeFlex-Pad-C3" Bluetooth pad found nearby (check battery switch is ON).'
      : err?.message || 'BLE connection failed.';
    return { ok: false, reason };
  }
}

export async function connectPreferredHardwarePad({ baudRate = 115200, bleTimeoutMs = 8500 } = {}) {
  const bleRes = await connectBlePad({ timeoutMs: bleTimeoutMs });
  if (bleRes?.ok) {
    return {
      ok: true,
      transport: 'ble',
      status: bleRes.status,
      message: `Connected wirelessly via BLE (${bleRes.deviceName}).`,
    };
  }

  const usbRes = await databaseClient.connectHardware({
    transport: 'serial',
    baudRate,
  });
  if (usbRes?.ok) {
    return {
      ok: true,
      transport: 'serial',
      status: usbRes.status,
      message: usbRes?.status?.message || 'ESP32-C3 USB Serial connected.',
    };
  }

  return {
    ok: false,
    transport: null,
    status: usbRes?.status || null,
    message: `${bleRes?.reason || 'No BLE pad found'} • ${usbRes?.status?.message || 'No USB ESP32 found.'}`,
  };
}
