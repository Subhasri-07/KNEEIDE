const { execFile, spawn } = require('node:child_process');

/**
 * Stage 2 Hardware Sensor Bridge (Wi-Fi HTTP ESP32 Node / USB Serial / BLE Integration).
 *
 * Physical target architecture:
 * - Pad Sensor Box: Sencoch GZP6847A040KPP (0-40 kPa) -> ADS1115 16-bit ADC (0x48) -> ESP32
 * - Local ESP32 Wi-Fi HTTP telemetry endpoint: GET http://<esp32-ip>/api/packet
 * - Display Unit: Laptop / Waveshare 3.5" Capacitive Touch (480x320)
 */
const MAX_LOG_LINES = 30;
const WIFI_POLL_INTERVAL_MS = 180;
const WIFI_TIMEOUT_MS = 1500;
const MAX_CONSECUTIVE_FAILURES = 3;

function normalizeEsp32Url(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed || /^(javascript|data|file|vbscript):/i.test(trimmed)) return '';
  const withScheme = trimmed.includes('://') ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || parsed.username || parsed.password) return '';
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

class HardwareSensorBridge {
  constructor({ fetchImpl = null } = {}) {
    this.fetchImpl = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.connected = false;
    this.transport = 'ble';
    this.portPath = '';
    this.hostUrl = '';
    this.baudRate = 115200;
    this.tareOffsetKpa = 0;
    this.batteryPct = null;
    this.batteryVolts = null;
    this.lastKpa = null;
    this.deviceName = '';
    this.rssi = null;
    this.adcDetected = false;
    this.simulatedFallback = false;
    this.lastPacketAt = null;
    this.lastError = '';
    this.pollTimer = null;
    this.pollingInFlight = false;
    this.consecutiveFailures = 0;
    this.serialProc = null;
    this.serialBuffer = '';
    this.logs = [];
    this.remoteLogSeen = new Set();
    this.listeners = new Set();
    this.lastStatusMessage =
      'Stage 1 Prototype: Simulated sensor active. Plug in ESP32 USB/BLE or connect ESP32 Wi-Fi IP.';
    this.appendLog('Bridge initialized (Simulated Stage 1 ready).');
  }

  appendLog(message) {
    const text = String(message || '').trim();
    if (!text) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const entry = `[${hh}:${mm}:${ss}] ${text}`;
    this.logs.push(entry);
    if (this.logs.length > MAX_LOG_LINES) {
      this.logs = this.logs.slice(this.logs.length - MAX_LOG_LINES);
    }
  }

  mergeRemoteLogs(remoteLogs) {
    if (!Array.isArray(remoteLogs)) return;
    for (const line of remoteLogs) {
      const clean = String(line || '').trim();
      if (!clean || this.remoteLogSeen.has(clean)) continue;
      this.remoteLogSeen.add(clean);
      if (this.remoteLogSeen.size > 200) {
        const first = this.remoteLogSeen.values().next().value;
        this.remoteLogSeen.delete(first);
      }
      this.logs.push(`[ESP32] ${clean}`);
      if (this.logs.length > MAX_LOG_LINES) {
        this.logs = this.logs.slice(this.logs.length - MAX_LOG_LINES);
      }
    }
  }

  onPacket(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emitPacket(packet) {
    for (const cb of this.listeners) {
      try {
        cb(packet);
      } catch {
        // Isolate subscriber callback exceptions so telemetry continues
      }
    }
  }

  getStatus() {
    return {
      connected: this.connected,
      source: this.simulatedFallback ? 'simulated' : 'hardware',
      transport: this.transport,
      baudRate: this.baudRate,
      portPath: this.portPath,
      hostUrl: this.hostUrl,
      tareOffsetKpa: this.tareOffsetKpa,
      batteryPct: this.batteryPct,
      batteryVolts: this.batteryVolts,
      lastKpa: this.lastKpa,
      deviceName: this.deviceName,
      rssi: this.rssi,
      adcDetected: this.adcDetected,
      simulatedFallback: this.simulatedFallback,
      lastPacketAt: this.lastPacketAt,
      lastError: this.lastError,
      logs: [...this.logs],
      message: this.lastStatusMessage,
    };
  }

  async listAvailablePorts() {
    if (process.platform !== 'win32') return [];
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-Command', '[System.IO.Ports.SerialPort]::GetPortNames()'],
        { timeout: 1500 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve([]);
            return;
          }
          const ports = stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          resolve(ports);
        }
      );
    });
  }

  async findEsp32SerialPorts() {
    if (process.platform !== 'win32') return [];
    const fromRegistry = await new Promise((resolve) => {
      execFile(
        'reg.exe',
        ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'],
        { timeout: 4000, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve([]);
            return;
          }
          const rows = [];
          for (const rawLine of String(stdout).split(/\r?\n/)) {
            const line = rawLine.trim();
            const m = line.match(/^(\S+)\s+REG_SZ\s+(COM\d+)$/i);
            if (!m) continue;
            const devName = m[1];
            const port = m[2].toUpperCase();
            if (/BthModem/i.test(devName)) continue;
            const prio = /USBSER/i.test(devName) ? 0 : /Silabser|VCP|CH34/i.test(devName) ? 1 : 2;
            rows.push({ priority: prio, port, name: devName });
          }
          rows.sort((a, b) => a.priority - b.priority);
          resolve(rows);
        }
      );
    });
    if (fromRegistry.length > 0) return fromRegistry;

    return new Promise((resolve) => {
      const psCmd =
        "Get-PnpDevice -Class Ports -Status OK -ErrorAction SilentlyContinue | " +
        "Where-Object { $_.InstanceId -notmatch '^BTHENUM' -and $_.FriendlyName -match '\\((COM\\d+)\\)' } | " +
        "ForEach-Object { $m = [regex]::Match($_.FriendlyName, '\\((COM\\d+)\\)'); " +
        "$prio = if ($_.InstanceId -match 'VID_303A') { 0 } elseif ($_.InstanceId -match 'CP210|CH340|CH910') { 1 } else { 2 }; " +
        "\"$prio|$($m.Groups[1].Value)|$($_.FriendlyName)\" }";
      execFile('powershell.exe', ['-NoProfile', '-Command', psCmd], { timeout: 5000, windowsHide: true }, (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        const rows = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((line) => {
            const [prio, port, ...rest] = line.split('|');
            return { priority: Number(prio) || 2, port, name: rest.join('|') };
          })
          .filter((r) => /^COM\d+$/i.test(r.port))
          .sort((a, b) => a.priority - b.priority);
        resolve(rows);
      });
    });
  }

  buildInvalidPacket(statusMessage) {
    this.lastKpa = null;
    return {
      pressureKpa: null,
      timestampMs: Date.now(),
      connected: this.connected,
      valid: false,
      source: 'hardware',
      rawValue: null,
      batteryPct: null,
      rssi: this.rssi,
      statusMessage,
    };
  }

  processPayloadObject(parsed, { fromWifi = false } = {}) {
    if (!parsed || typeof parsed !== 'object') {
      const pkt = this.buildInvalidPacket('Invalid hardware telemetry payload');
      this.emitPacket(pkt);
      return pkt;
    }

    const kpa = Number(parsed.pressureKpa ?? parsed.pressure ?? parsed.kpa);
    if (!Number.isFinite(kpa) || kpa < -5 || kpa > 60) {
      const pkt = this.buildInvalidPacket('Out-of-range pressure reading');
      this.emitPacket(pkt);
      return pkt;
    }

    const rawAdc = parsed.rawAdc ?? parsed.raw ?? null;
    const bat = parsed.bat ?? parsed.batteryPct ?? null;
    const vBat = parsed.vBat ?? parsed.batteryVolts ?? null;
    const rssi = parsed.rssi ?? null;
    const isSimulated = Boolean(parsed.simulated);
    const adcDetected =
      typeof parsed.adcDetected === 'boolean'
        ? parsed.adcDetected
        : parsed.adc !== undefined
          ? Boolean(parsed.adc)
          : !isSimulated;

    const netKpa = Math.max(0, Math.min(40, kpa - this.tareOffsetKpa));
    if (typeof bat === 'number' && Number.isFinite(bat)) {
      this.batteryPct = Math.max(0, Math.min(100, Math.round(bat)));
    } else if (bat === null || bat === undefined) {
      this.batteryPct = null;
    }
    if (typeof vBat === 'number' && Number.isFinite(vBat)) {
      this.batteryVolts = Number(vBat.toFixed(2));
    } else if (vBat === null || vBat === undefined) {
      this.batteryVolts = null;
    }
    if (typeof rssi === 'number' && Number.isFinite(rssi)) {
      this.rssi = Math.round(rssi);
    }

    this.adcDetected = adcDetected;
    this.simulatedFallback = isSimulated;
    this.connected = true;
    this.lastKpa = Number(netKpa.toFixed(2));
    this.lastPacketAt = new Date().toISOString();
    this.lastError = '';

    if (fromWifi) {
      this.mergeRemoteLogs(parsed.logs);
    }

    const statusMessage = isSimulated
      ? 'ESP32 Connected (Simulated Demo — ADS1115 ADC not detected)'
      : fromWifi
        ? 'ESP32 Wi-Fi Sensor Active'
        : this.transport === 'serial'
          ? `ESP32-C3 USB Serial Active (${this.portPath || 'USB'})`
          : `ESP32-C3 BLE Pad Active${this.deviceName ? ` (${this.deviceName})` : ''}`;
    this.lastStatusMessage = statusMessage;

    const pkt = {
      pressureKpa: Number(netKpa.toFixed(2)),
      timestampMs: Date.now(),
      connected: true,
      valid: true,
      // Clinical safety: never present unattached ADC simulated telemetry as hardware data.
      source: isSimulated ? 'simulated' : 'hardware',
      simulated: isSimulated,
      adcDetected,
      rawValue: rawAdc,
      batteryPct: this.batteryPct,
      batteryVolts: this.batteryVolts,
      rssi: this.rssi,
      statusMessage,
    };
    this.emitPacket(pkt);
    return pkt;
  }

  ingestExternalPacket(parsed, { transport = 'ble', deviceName = '' } = {}) {
    this.stopWifiPolling();
    this.stopSerialReader();
    this.transport = transport === 'serial' ? 'serial' : 'ble';
    if (deviceName) this.deviceName = String(deviceName);
    if (parsed && parsed.adc === 0) {
      this.connected = true;
      this.adcDetected = false;
      this.simulatedFallback = false;
      this.lastPacketAt = new Date().toISOString();
      this.lastStatusMessage = 'ESP32-C3 BLE Connected (ADS1115 not detected)';
      const pkt = this.buildInvalidPacket(this.lastStatusMessage);
      this.emitPacket(pkt);
      return { ok: true, status: this.getStatus(), packet: pkt };
    }
    const packet = this.processPayloadObject(parsed, { fromWifi: false });
    return { ok: Boolean(packet?.valid), status: this.getStatus(), packet };
  }

  setExternalTransportState({ connected = false, transport = 'ble', deviceName = '', message = '', error = '' } = {}) {
    if (!connected) {
      this.connected = false;
      this.adcDetected = false;
      this.simulatedFallback = false;
      this.batteryPct = null;
      this.batteryVolts = null;
      this.lastKpa = null;
      this.lastError = error || '';
      this.lastStatusMessage = message || 'ESP32-C3 BLE disconnected.';
      this.appendLog(this.lastStatusMessage);
      const pkt = this.buildInvalidPacket(this.lastStatusMessage);
      this.emitPacket(pkt);
      return this.getStatus();
    }
    this.transport = transport;
    if (deviceName) this.deviceName = String(deviceName);
    this.connected = true;
    this.lastError = '';
    this.lastStatusMessage = message || `Connected to ${this.deviceName || 'ESP32-C3 BLE'}`;
    this.appendLog(this.lastStatusMessage);
    return this.getStatus();
  }

  parseTelemetryLine(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        return this.processPayloadObject(parsed, { fromWifi: false });
      } catch {
        const pkt = this.buildInvalidPacket('Corrupt hardware JSON packet');
        this.emitPacket(pkt);
        return pkt;
      }
    }

    const parts = trimmed.split(',').map((p) => Number(p.trim()));
    if (!Number.isFinite(parts[0])) {
      const pkt = this.buildInvalidPacket('Unrecognized hardware packet format');
      this.emitPacket(pkt);
      return pkt;
    }

    return this.processPayloadObject(
      {
        pressureKpa: parts[0],
        rawAdc: Number.isFinite(parts[1]) ? parts[1] : null,
        batteryPct: Number.isFinite(parts[2]) ? parts[2] : null,
        rssi: Number.isFinite(parts[3]) ? parts[3] : null,
        simulated: false,
        adcDetected: true,
      },
      { fromWifi: false }
    );
  }

  stopWifiPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.pollingInFlight = false;
  }

  startWifiPolling() {
    this.stopWifiPolling();
    if (!this.hostUrl) return;
    this.pollTimer = setInterval(() => {
      this.pollWifiOnce().catch(() => {});
    }, WIFI_POLL_INTERVAL_MS);
  }

  async pollWifiOnce() {
    if (this.pollingInFlight || !this.hostUrl) return null;
    if (!this.fetchImpl) {
      throw new Error('HTTP fetch API unavailable in this Node runtime.');
    }
    this.pollingInFlight = true;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), WIFI_TIMEOUT_MS);
      let res;
      try {
        res = await this.fetchImpl(`${this.hostUrl}/api/packet`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!res || !res.ok) {
        throw new Error(`HTTP ${res ? res.status : 'error'} from ESP32`);
      }
      const data = await res.json();
      const hadFailed = this.consecutiveFailures > 0;
      this.consecutiveFailures = 0;
      if (hadFailed) {
        this.appendLog(`ESP32 Wi-Fi stream recovered (${this.hostUrl}).`);
      }
      return this.processPayloadObject(data, { fromWifi: true });
    } catch (err) {
      this.consecutiveFailures += 1;
      const errMsg = err?.name === 'AbortError'
        ? `ESP32 Wi-Fi timeout (${this.hostUrl})`
        : (err?.message || 'ESP32 Wi-Fi unreachable');
      this.lastError = errMsg;
      if (this.consecutiveFailures === 1) {
        this.appendLog(`Wi-Fi poll warning: ${errMsg}`);
      }
      if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES || !this.connected) {
        this.connected = false;
        this.rssi = null;
        this.adcDetected = false;
        this.lastStatusMessage = `ESP32 Wi-Fi unreachable (${errMsg})`;
        const disconnectedPkt = this.buildInvalidPacket(this.lastStatusMessage);
        this.emitPacket(disconnectedPkt);
        return disconnectedPkt;
      }
      return null;
    } finally {
      this.pollingInFlight = false;
    }
  }

  stopSerialReader() {
    if (this.serialProc) {
      try {
        this.serialProc.kill();
      } catch {
        // Ignore already-exited child
      }
      this.serialProc = null;
    }
    this.serialBuffer = '';
  }

  startSerialReader(portPath, baudRate = 115200) {
    this.stopSerialReader();
    if (process.platform !== 'win32') {
      return Promise.resolve({ ok: false, error: 'Serial reader helper currently supports Windows COM ports.' });
    }
    return new Promise((resolve) => {
      const safePort = String(portPath || '').replace(/[^A-Za-z0-9]/g, '');
      const safeBaud = Number(baudRate) || 115200;
      const psScript = [
        `$p = New-Object System.IO.Ports.SerialPort "${safePort}", ${safeBaud}, "None", 8, "One"`,
        '$p.ReadTimeout = 500',
        '$p.DtrEnable = $true',
        '$p.RtsEnable = $false',
        'try {',
        '  $p.Open()',
        '  Write-Output "__SERIAL_OPEN_OK__"',
        '  while ($p.IsOpen) {',
        '    try { $line = $p.ReadLine(); if ($line) { Write-Output $line } } catch [System.TimeoutException] { }',
        '  }',
        '} catch { Write-Output ("__SERIAL_ERR__:" + $_.Exception.Message) } finally { if ($p.IsOpen) { $p.Close() }; $p.Dispose() }',
      ].join('\n');

      const proc = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.serialProc = proc;
      let settled = false;
      const finish = (res) => {
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          resolve(res);
        }
      };

      const bootTimer = setTimeout(() => {
        finish({ ok: this.connected, error: this.lastError || 'Timed out waiting for serial telemetry.' });
      }, 6000);

      proc.stdout.on('data', (chunk) => {
        this.serialBuffer += chunk.toString('utf8');
        const lines = this.serialBuffer.split(/\r?\n/);
        this.serialBuffer = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === '__SERIAL_OPEN_OK__') {
            this.appendLog(`Opened USB serial port ${safePort} at ${safeBaud} baud.`);
            continue;
          }
          if (line.startsWith('__SERIAL_ERR__:')) {
            const msg = line.slice('__SERIAL_ERR__:'.length).trim();
            this.lastError = msg;
            this.appendLog(`USB Serial error (${safePort}): ${msg}`);
            finish({ ok: false, error: msg });
            continue;
          }
          if (line.startsWith('{')) {
            const pkt = this.parseTelemetryLine(line);
            if (pkt?.valid) {
              finish({ ok: true, packet: pkt });
            } else if (line.includes('ADS1115_NOT_DETECTED')) {
              this.connected = true;
              this.adcDetected = false;
              this.lastStatusMessage = `USB ${safePort} connected (ADS1115 not detected)`;
              finish({ ok: true, packet: pkt });
            }
          } else if (line.startsWith('[')) {
            this.appendLog(line);
          }
        }
      });

      proc.stderr.on('data', (chunk) => {
        const errText = chunk.toString('utf8').trim();
        if (errText) this.appendLog(`Serial stderr: ${errText}`);
      });

      proc.on('exit', () => {
        if (this.serialProc === proc) {
          this.serialProc = null;
          if (this.transport === 'serial' && this.connected) {
            this.connected = false;
            this.adcDetected = false;
            this.lastStatusMessage = `USB Serial port ${safePort} disconnected.`;
            this.appendLog(this.lastStatusMessage);
            this.emitPacket(this.buildInvalidPacket(this.lastStatusMessage));
          }
        }
        finish({ ok: false, error: this.lastError || 'Serial process exited.' });
      });
    });
  }

  async connect({ portPath = '', hostUrl = '', baudRate = 115200, transport = 'ble' } = {}) {
    this.stopWifiPolling();
    this.stopSerialReader();
    this.baudRate = Number(baudRate) || 115200;

    const normalizedUrl = normalizeEsp32Url(hostUrl || (transport === 'wifi' ? portPath : ''));
    if (transport === 'wifi' || normalizedUrl) {
      if (!normalizedUrl) {
        this.connected = false;
        this.transport = 'wifi';
        this.hostUrl = '';
        this.lastError = 'Invalid ESP32 IP/URL. Example: 192.168.43.120';
        this.lastStatusMessage = this.lastError;
        this.appendLog(this.lastError);
        const packet = this.buildInvalidPacket(this.lastStatusMessage);
        this.emitPacket(packet);
        return { ok: false, status: this.getStatus(), packet };
      }

      this.transport = 'wifi';
      this.hostUrl = normalizedUrl;
      this.portPath = normalizedUrl;
      this.consecutiveFailures = 0;
      this.remoteLogSeen.clear();
      this.appendLog(`Connecting to ESP32 Wi-Fi node at ${normalizedUrl}/api/packet ...`);

      const firstPacket = await this.pollWifiOnce();
      if (firstPacket && firstPacket.valid) {
        this.appendLog(
          `Connected to ESP32 (${firstPacket.simulated ? 'Simulated demo — no ADC' : 'ADS1115 active'}).`
        );
        this.startWifiPolling();
        return { ok: true, status: this.getStatus(), packet: firstPacket };
      }

      const failPacket = firstPacket || this.buildInvalidPacket(this.lastStatusMessage);
      return { ok: false, status: this.getStatus(), packet: failPacket };
    }

    if (transport === 'serial' || /^COM\d+$/i.test(String(portPath || '').trim())) {
      this.hostUrl = '';
      this.transport = 'serial';
      let targetPort = String(portPath || '').trim();
      if (!targetPort) {
        const candidates = await this.findEsp32SerialPorts();
        targetPort = candidates[0]?.port || '';
      }
      if (!targetPort) {
        this.connected = false;
        this.portPath = '';
        this.lastError = 'No ESP32 USB serial port found (plug USB-C into ESP32-C3 with battery switch OFF).';
        this.lastStatusMessage = this.lastError;
        this.appendLog(this.lastError);
        const packet = this.buildInvalidPacket(this.lastStatusMessage);
        this.emitPacket(packet);
        return { ok: false, status: this.getStatus(), packet };
      }
      this.portPath = targetPort;
      this.appendLog(`Connecting to ESP32-C3 on ${targetPort} (${this.baudRate} baud)...`);
      const res = await this.startSerialReader(targetPort, this.baudRate);
      if (res.ok) {
        return { ok: true, status: this.getStatus(), packet: res.packet || null };
      }
      this.stopSerialReader();
      this.connected = false;
      this.lastStatusMessage = res.error || `Failed to read ESP32 telemetry on ${targetPort}`;
      const failPkt = this.buildInvalidPacket(this.lastStatusMessage);
      this.emitPacket(failPkt);
      return { ok: false, status: this.getStatus(), packet: failPkt };
    }

    this.hostUrl = '';
    this.portPath = String(portPath || '');
    this.transport = 'ble';
    this.connected = false;
    this.adcDetected = false;
    this.simulatedFallback = false;
    this.lastStatusMessage =
      'No ESP32-C3 BLE/USB sensor pad detected yet. Connect over ESP32 Wi-Fi IP or keep Simulated Mode active.';
    this.appendLog(this.lastStatusMessage);
    const packet = this.buildInvalidPacket(this.lastStatusMessage);
    this.emitPacket(packet);
    return { ok: false, status: this.getStatus(), packet };
  }

  setConfig({ baudRate, transport, tareOffsetKpa, hostUrl } = {}) {
    if (baudRate) this.baudRate = Number(baudRate) || 115200;
    if (transport === 'serial' || transport === 'ble' || transport === 'wifi') {
      this.transport = transport;
    }
    if (hostUrl !== undefined) {
      const normalized = normalizeEsp32Url(hostUrl);
      if (normalized) this.hostUrl = normalized;
    }
    if (tareOffsetKpa !== undefined && Number.isFinite(Number(tareOffsetKpa))) {
      this.tareOffsetKpa = Math.max(0, Math.min(20, Number(tareOffsetKpa)));
    }
    return this.getStatus();
  }

  disconnect() {
    this.stopWifiPolling();
    this.stopSerialReader();
    this.connected = false;
    this.batteryPct = null;
    this.batteryVolts = null;
    this.lastKpa = null;
    this.deviceName = '';
    this.rssi = null;
    this.adcDetected = false;
    this.simulatedFallback = false;
    this.consecutiveFailures = 0;
    this.lastStatusMessage = 'Hardware bridge disconnected.';
    this.appendLog(this.lastStatusMessage);
    const packet = this.buildInvalidPacket(this.lastStatusMessage);
    this.emitPacket(packet);
    return this.getStatus();
  }
}

module.exports = { HardwareSensorBridge, normalizeEsp32Url };
