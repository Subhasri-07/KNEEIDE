import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { HardwareSensorBridge, normalizeEsp32Url } = require('../electron/sensor/hardwareSensorBridge.cjs');

function startMockEsp32Server(payloadRef) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/api/packet') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payloadRef.current));
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

test('normalizeEsp32Url validates HTTP URLs cleanly', () => {
  assert.equal(normalizeEsp32Url('192.168.43.120'), 'http://192.168.43.120');
  assert.equal(normalizeEsp32Url('http://192.168.1.50:8080/'), 'http://192.168.1.50:8080');
  assert.equal(normalizeEsp32Url('ftp://192.168.1.50'), '');
  assert.equal(normalizeEsp32Url('http://user:pass@192.168.1.50'), '');
  assert.equal(normalizeEsp32Url(''), '');
});

test('HardwareSensorBridge connects to ESP32 Wi-Fi HTTP node, preserves simulated vs hardware tags, and emits null on shutdown', async () => {
  const payloadRef = {
    current: {
      pressureKpa: 18.4,
      simulated: true,
      adcDetected: false,
      rawAdc: 0,
      rssi: -54,
      logs: ['[1s] Wi-Fi connected', '[2s] ADS1115 not found — simulated demo'],
    },
  };

  const { server, url } = await startMockEsp32Server(payloadRef);
  const bridge = new HardwareSensorBridge();
  const packets = [];
  const unsub = bridge.onPacket((p) => packets.push(p));

  try {
    // 1. Simulated ADC-absent packet must never pretend to be live hardware
    const res1 = await bridge.connect({ transport: 'wifi', hostUrl: url });
    assert.equal(res1.ok, true);
    assert.equal(res1.packet.valid, true);
    assert.equal(res1.packet.connected, true);
    assert.equal(res1.packet.pressureKpa, 18.4);
    assert.equal(res1.packet.source, 'simulated');
    assert.equal(res1.status.simulatedFallback, true);
    assert.equal(res1.status.adcDetected, false);
    assert.equal(res1.status.rssi, -54);
    assert.ok(res1.status.logs.some((l) => l.includes('ADS1115 not found')));

    // 2. Real ADS1115 ADC active packet switches source cleanly to 'hardware'
    payloadRef.current = {
      pressureKpa: 24.75,
      simulated: false,
      adcDetected: true,
      rawAdc: 14200,
      rssi: -49,
      logs: ['[5s] ADS1115 detected at 0x48'],
    };
    const nextPkt = await bridge.pollWifiOnce();
    assert.equal(nextPkt.valid, true);
    assert.equal(nextPkt.source, 'hardware');
    assert.equal(nextPkt.pressureKpa, 24.75);
    assert.equal(bridge.getStatus().adcDetected, true);
    assert.equal(bridge.getStatus().simulatedFallback, false);

    // 3. Server goes down -> consecutive polling failures emit pressureKpa: null, connected: false
    await new Promise((resolve) => server.close(resolve));
    await bridge.pollWifiOnce();
    await bridge.pollWifiOnce();
    const failPkt = await bridge.pollWifiOnce();
    assert.equal(failPkt.connected, false);
    assert.equal(failPkt.valid, false);
    assert.equal(failPkt.pressureKpa, null);
    assert.equal(bridge.getStatus().connected, false);
  } finally {
    unsub();
    bridge.disconnect();
    server.close();
  }
});

test('HardwareSensorBridge parses serial JSON and rejects invalid packets safely', () => {
  const bridge = new HardwareSensorBridge();
  const validPkt = bridge.parseTelemetryLine('{"pressureKpa": 21.5, "rawAdc": 12000, "rssi": -61}');
  assert.equal(validPkt.valid, true);
  assert.equal(validPkt.pressureKpa, 21.5);
  assert.equal(validPkt.source, 'hardware');

  const badPkt = bridge.parseTelemetryLine('{"pressureKpa": 999}');
  assert.equal(badPkt.valid, false);
  assert.equal(badPkt.pressureKpa, null);

  const corruptPkt = bridge.parseTelemetryLine('{bad json');
  assert.equal(corruptPkt.valid, false);
  assert.equal(corruptPkt.pressureKpa, null);
});

test('HardwareSensorBridge ingests compact BLE payloads with batteryPct and tracks BLE disconnect cleanly', () => {
  const bridge = new HardwareSensorBridge();
  const res1 = bridge.ingestExternalPacket(
    { kpa: 19.4, raw: 14200, vAdc: 1.775, vSens: 2.582, adc: 1, ok: 1, bat: 84, vBat: 4.02 },
    { transport: 'ble', deviceName: 'KneeFlex-Pad-C3' }
  );
  assert.equal(res1.ok, true);
  assert.equal(res1.packet.valid, true);
  assert.equal(res1.packet.source, 'hardware');
  assert.equal(res1.packet.pressureKpa, 19.4);
  assert.equal(res1.packet.batteryPct, 84);
  assert.equal(res1.packet.batteryVolts, 4.02);
  assert.equal(res1.status.transport, 'ble');
  assert.equal(res1.status.deviceName, 'KneeFlex-Pad-C3');

  // Missing bat clears stale batteryPct instead of faking previous value
  const res2 = bridge.ingestExternalPacket(
    { kpa: 2.6, raw: 4182, adc: 1, ok: 1 },
    { transport: 'ble', deviceName: 'KneeFlex-Pad-C3' }
  );
  assert.equal(res2.packet.batteryPct, null);

  // BLE disconnect resets connected state and clears battery
  const st = bridge.setExternalTransportState({ connected: false, transport: 'ble', deviceName: 'KneeFlex-Pad-C3' });
  assert.equal(st.connected, false);
  assert.equal(st.batteryPct, null);
});
