/*
 * KneeFlex Rehab — ESP32 Wi-Fi + GZP6847A040KPP (0–40 kPa) Firmware
 * ------------------------------------------------------------------
 * Zero third-party Arduino libraries required (uses built-in WiFi, WebServer, Wire).
 *
 * Features:
 *  1. Connects ESP32 (2.4 GHz Wi-Fi) to SSID "redme a3x" / "12345678".
 *  2. Auto-detects ADS1115 16-bit I2C ADC at address 0x48 (SDA=21, SCL=22 on classic ESP32).
 *  3. Reads GZP6847A040KPP (0–40 kPa) analog output when ADC is present, or outputs
 *     explicitly flagged `simulated: true` rehab demo telemetry when ADC is not attached yet.
 *  4. Serves a live status dashboard on http://<ESP32-IP>/ and JSON telemetry on
 *     http://<ESP32-IP>/api/packet so the KneeFlex laptop display & phone can inspect it.
 *  5. Streams newline-delimited JSON diagnostics to USB Serial at 115200 baud.
 */

#include <WiFi.h>
#include <WebServer.h>
#include <Wire.h>
#include <math.h>

// ===================== Wi-Fi Configuration =====================
static const char* WIFI_SSID = "redme a3x";
static const char* WIFI_PASS = "12345678";

// ===================== Sensor & ADC Constants ==================
// Classic ESP32 I2C defaults: SDA = 21, SCL = 22 (change if using ESP32-S3/C3 custom pins)
static const uint8_t ADS1115_ADDR = 0x48;
static const float ADS1115_FSR_VOLTS = 6.144f;   // PGA +/-6.144V (0x8000 = 6.144V -> 0.1875 mV/LSB)
static const float SENSOR_V_MIN = 0.50f;         // GZP6847A040KPP zero pressure output
static const float SENSOR_V_MAX = 4.50f;         // GZP6847A040KPP full-scale (40.0 kPa) output
static const float SENSOR_MAX_KPA = 40.0f;
static const unsigned long SAMPLE_INTERVAL_MS = 180;
static const unsigned long WIFI_RETRY_INTERVAL_MS = 10000;

WebServer server(80);

// ===================== Telemetry & Log Ring ====================
struct TelemetryState {
  float pressureKpa;
  bool simulated;
  bool adcDetected;
  int16_t rawAdc;
  float voltage;
  int32_t rssi;
  bool wifiConnected;
  unsigned long lastSampleMs;
  unsigned long lastWifiAttemptMs;
};

TelemetryState g_state = {
  0.0f, true, false, 0, 0.0f, -100, false, 0, 0
};

static const int MAX_LOG_LINES = 14;
String g_logs[MAX_LOG_LINES];
int g_logHead = 0;
int g_logCount = 0;

String jsonEscape(const String& input) {
  String out;
  out.reserve(input.length() + 8);
  for (size_t i = 0; i < input.length(); i++) {
    char c = input.charAt(i);
    if (c == '\\') out += "\\\\";
    else if (c == '"') out += "\\\"";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') continue;
    else out += c;
  }
  return out;
}

void pushLog(const String& msg) {
  String line = "[" + String(millis() / 1000) + "s] " + msg;
  g_logs[g_logHead] = line;
  g_logHead = (g_logHead + 1) % MAX_LOG_LINES;
  if (g_logCount < MAX_LOG_LINES) g_logCount++;
  Serial.println("[LOG] " + line);
}

// ===================== ADS1115 Minimal Driver ==================
bool probeAds1115() {
  Wire.beginTransmission(ADS1115_ADDR);
  return Wire.endTransmission() == 0;
}

bool readAds1115Channel0(int16_t& rawOut, float& voltsOut) {
  // Config register: OS=1 (single shot), MUX=100 (AIN0 vs GND), PGA=000 (+/-6.144V),
  // MODE=1 (single-shot), DR=100 (128 SPS), COMP_QUE=11 (disable comparator) -> 0xC183
  Wire.beginTransmission(ADS1115_ADDR);
  Wire.write(0x01); // Config register
  Wire.write(0xC1);
  Wire.write(0x83);
  if (Wire.endTransmission() != 0) return false;

  delay(9); // ~8ms conversion time at 128 SPS

  Wire.beginTransmission(ADS1115_ADDR);
  Wire.write(0x00); // Conversion register
  if (Wire.endTransmission() != 0) return false;

  if (Wire.requestFrom((int)ADS1115_ADDR, 2) != 2) return false;
  uint8_t msb = Wire.read();
  uint8_t lsb = Wire.read();
  rawOut = (int16_t)((msb << 8) | lsb);
  voltsOut = ((float)rawOut * ADS1115_FSR_VOLTS) / 32768.0f;
  return true;
}

float convertVoltageToKpa(float volts) {
  float span = SENSOR_V_MAX - SENSOR_V_MIN;
  if (span <= 0.01f) return 0.0f;
  float kpa = ((volts - SENSOR_V_MIN) / span) * SENSOR_MAX_KPA;
  if (kpa < 0.0f) kpa = 0.0f;
  if (kpa > SENSOR_MAX_KPA) kpa = SENSOR_MAX_KPA;
  return kpa;
}

float generateSimulatedDemoKpa(unsigned long nowMs) {
  // Smooth 14s rehab press/hold/relax curve centered in clinical target zone (12-26 kPa)
  float cycle = fmodf((float)nowMs / 1000.0f, 14.0f);
  if (cycle < 3.0f) {
    return 2.0f + (cycle / 3.0f) * 20.0f;
  } else if (cycle < 8.5f) {
    return 22.0f + sinf(cycle * 2.1f) * 1.4f;
  } else if (cycle < 11.5f) {
    return 22.0f - ((cycle - 8.5f) / 3.0f) * 20.0f;
  }
  return 2.0f + sinf(cycle * 1.5f) * 0.4f;
}

void sampleSensor() {
  unsigned long now = millis();
  if (now - g_state.lastSampleMs < SAMPLE_INTERVAL_MS) return;
  g_state.lastSampleMs = now;

  bool wifiOk = (WiFi.status() == WL_CONNECTED);
  if (wifiOk != g_state.wifiConnected) {
    g_state.wifiConnected = wifiOk;
    if (wifiOk) {
      pushLog("Wi-Fi connected! IP=" + WiFi.localIP().toString() + " RSSI=" + String(WiFi.RSSI()) + " dBm");
    } else {
      pushLog("Wi-Fi disconnected from " + String(WIFI_SSID));
    }
  }
  g_state.rssi = wifiOk ? WiFi.RSSI() : -100;

  bool adcNow = probeAds1115();
  if (adcNow != g_state.adcDetected) {
    g_state.adcDetected = adcNow;
    pushLog(adcNow ? "ADS1115 detected at 0x48 (Live sensor mode)" : "ADS1115 not found at 0x48 (Simulated demo mode)");
  }

  int16_t raw = 0;
  float volts = 0.0f;
  if (g_state.adcDetected && readAds1115Channel0(raw, volts)) {
    g_state.rawAdc = raw;
    g_state.voltage = volts;
    g_state.pressureKpa = convertVoltageToKpa(volts);
    g_state.simulated = false;
  } else {
    g_state.rawAdc = 0;
    g_state.voltage = 0.0f;
    g_state.pressureKpa = generateSimulatedDemoKpa(now);
    g_state.simulated = true;
  }

  // Serial JSON line for USB monitor & optional PC UART parsing
  Serial.print("{\"pressureKpa\":");
  Serial.print(g_state.pressureKpa, 2);
  Serial.print(",\"simulated\":");
  Serial.print(g_state.simulated ? "true" : "false");
  Serial.print(",\"adcDetected\":");
  Serial.print(g_state.adcDetected ? "true" : "false");
  Serial.print(",\"rawAdc\":");
  Serial.print(g_state.rawAdc);
  Serial.print(",\"voltage\":");
  Serial.print(g_state.voltage, 3);
  Serial.print(",\"rssi\":");
  Serial.print(g_state.rssi);
  Serial.print(",\"ip\":\"");
  Serial.print(wifiOk ? WiFi.localIP().toString() : "0.0.0.0");
  Serial.println("\"}");
}

// ===================== HTTP Handlers ===========================
String buildPacketJson() {
  String ipStr = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP().toString() : "0.0.0.0";
  String json = "{";
  json += "\"device\":\"ESP32-KneeFlex\",";
  json += "\"pressureKpa\":" + String(g_state.pressureKpa, 2) + ",";
  json += "\"simulated\":" + String(g_state.simulated ? "true" : "false") + ",";
  json += "\"adcDetected\":" + String(g_state.adcDetected ? "true" : "false") + ",";
  json += "\"rawAdc\":" + String(g_state.rawAdc) + ",";
  json += "\"voltage\":" + String(g_state.voltage, 3) + ",";
  json += "\"rssi\":" + String(g_state.rssi) + ",";
  json += "\"ssid\":\"" + jsonEscape(WIFI_SSID) + "\",";
  json += "\"ip\":\"" + ipStr + "\",";
  json += "\"uptimeMs\":" + String(millis()) + ",";
  json += "\"logs\":[";
  int start = (g_logCount < MAX_LOG_LINES) ? 0 : g_logHead;
  for (int i = 0; i < g_logCount; i++) {
    int idx = (start + i) % MAX_LOG_LINES;
    if (i > 0) json += ",";
    json += "\"" + jsonEscape(g_logs[idx]) + "\"";
  }
  json += "]}";
  return json;
}

void handleApiPacket() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", buildPacketJson());
}

void handleRootPage() {
  static const char HTML_PAGE[] PROGMEM = R"rawliteral(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ESP32 KneeFlex Live Node</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0b1220; color:#f8fafc; margin:0; padding:16px; }
  .card { background:#111c2e; border:1px solid #23334d; border-radius:12px; padding:16px; max-width:520px; margin:0 auto 14px; }
  .kpa { font-size:48px; font-weight:800; color:#38bdf8; margin:6px 0; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; }
  .hw { background:#065f46; color:#a7f3d0; }
  .sim { background:#78350f; color:#fde68a; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; font-size:13px; color:#cbd5e1; margin-top:10px; }
  pre { background:#070d17; padding:10px; border-radius:8px; font-size:12px; color:#94a3b8; overflow-x:auto; max-height:220px; }
</style>
</head>
<body>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong>ESP32 KneeFlex Node</strong>
      <span id="mode" class="badge sim">Connecting...</span>
    </div>
    <div class="kpa"><span id="kpa">--.-</span> <small style="font-size:20px">kPa</small></div>
    <div class="grid">
      <div>Wi-Fi SSID: <strong id="ssid">--</strong></div>
      <div>IP Address: <strong id="ip">--</strong></div>
      <div>RSSI: <strong id="rssi">--</strong> dBm</div>
      <div>ADS1115 (0x48): <strong id="adc">--</strong></div>
      <div>Raw ADC / V: <strong id="volts">--</strong></div>
      <div>Uptime: <strong id="up">--</strong>s</div>
    </div>
  </div>
  <div class="card">
    <strong>ESP32 Live Activity Log</strong>
    <pre id="logs">Waiting for ESP32 logs...</pre>
  </div>
<script>
async function tick() {
  try {
    const r = await fetch('/api/packet', { cache: 'no-store' });
    const d = await r.json();
    document.getElementById('kpa').textContent = Number(d.pressureKpa).toFixed(1);
    const badge = document.getElementById('mode');
    badge.textContent = d.simulated ? 'SIMULATED DEMO (No ADC)' : 'LIVE SENSOR (ADS1115)';
    badge.className = 'badge ' + (d.simulated ? 'sim' : 'hw');
    document.getElementById('ssid').textContent = d.ssid;
    document.getElementById('ip').textContent = d.ip;
    document.getElementById('rssi').textContent = d.rssi;
    document.getElementById('adc').textContent = d.adcDetected ? 'Connected' : 'Not Detected';
    document.getElementById('volts').textContent = d.rawAdc + ' / ' + Number(d.voltage).toFixed(3) + 'V';
    document.getElementById('up').textContent = Math.floor(d.uptimeMs / 1000);
    document.getElementById('logs').textContent = (d.logs || []).join('\n');
  } catch (e) {}
}
tick();
setInterval(tick, 350);
</script>
</body>
</html>
)rawliteral";
  server.send(200, "text/html", HTML_PAGE);
}

void connectWifiNonBlocking() {
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  if (g_state.lastWifiAttemptMs != 0 && (now - g_state.lastWifiAttemptMs < WIFI_RETRY_INTERVAL_MS)) {
    return;
  }
  g_state.lastWifiAttemptMs = now;
  pushLog("Connecting to 2.4 GHz Wi-Fi SSID: " + String(WIFI_SSID));
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void setup() {
  Serial.begin(115200);
  delay(200);
  pushLog("Booting KneeFlex ESP32 Firmware...");

  Wire.begin(); // Default SDA=21, SCL=22 on ESP32 DevKit
  g_state.adcDetected = probeAds1115();
  pushLog(g_state.adcDetected ? "ADS1115 found at 0x48" : "ADS1115 not attached yet — running clearly tagged Simulated Demo waveform");

  connectWifiNonBlocking();

  server.on("/", HTTP_GET, handleRootPage);
  server.on("/api/packet", HTTP_GET, handleApiPacket);
  server.begin();
  pushLog("HTTP Telemetry Server started on port 80 (/ and /api/packet)");
}

void loop() {
  connectWifiNonBlocking();
  server.handleClient();
  sampleSensor();
}
