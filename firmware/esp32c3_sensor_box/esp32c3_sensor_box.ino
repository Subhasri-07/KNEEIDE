/*
 * KneeFlex Rehab — ESP32-C3 SuperMini Sensor Box Firmware
 * ------------------------------------------------------------------
 * Matches hardware schematic:
 *   - MCU:            ESP32-C3 SuperMini (BLE 5.0 + USB CDC Serial)
 *   - ADC:            ADS1115 16-bit I2C ADC (ADDR -> GND = 0x48)
 *                     I2C SDA = GPIO 8 (Pin 12), SCL = GPIO 9 (Pin 13)
 *                     VDD = 3.3 V (from ESP32-C3 Pin 3)
 *   - Pressure Sensor:Sencoch GZP6847A040KPP (0-40 kPa, 5.0 V VDD, 0.50-4.50 V OUT)
 *   - Divider:        R1 = 10 kOhm (Pin 5 OUT -> A0), R2 = 22 kOhm (A0 -> GND)
 *                     Scale factor = (10k + 22k) / 22k = 32 / 22 = 1.454545x
 *                     ADC Pin A0 range = 0.344 V (0 kPa) .. 3.094 V (40 kPa)
 *
 * Outputs:
 *   1. USB Serial JSON telemetry at 115200 baud (compatible with KneeIDE & Serial Monitor)
 *   2. BLE GATT Notify service ("KneeFlex-Pad-C3") for ESP32-S3 Display Unit
 */

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <math.h>

// ===================== Pin & Hardware Constants ==================
static const int I2C_SDA_PIN = 8;               // ESP32-C3 SuperMini Pin 12
static const int I2C_SCL_PIN = 9;               // ESP32-C3 SuperMini Pin 13
static const uint32_t I2C_CLOCK_HZ = 100000;    // 100 kHz standard mode for reliable jumper/perfboard wiring

static const uint8_t ADS1115_DEFAULT_ADDR = 0x48;
static const float ADS1115_FSR_VOLTS = 4.096f;  // PGA +/-4.096 V -> 0.125 mV/LSB (ideal for 0.344-3.094 V)

// Voltage divider (Pressure A0): R1 = 10 kOhm (Sensor OUT -> A0), R2 = 22 kOhm (A0 -> GND)
static const float DIVIDER_R1_OHM = 10000.0f;
static const float DIVIDER_R2_OHM = 22000.0f;
static const float DIVIDER_SCALE = (DIVIDER_R1_OHM + DIVIDER_R2_OHM) / DIVIDER_R2_OHM; // 32/22 = 1.454545

// Battery divider (Battery A1): two 10 kOhm resistors (Switched Bat+ -> A1 -> GND)
static const float BAT_DIVIDER_SCALE = 2.0f; // (10k + 10k) / 10k = 2.0x (change to 32.0f/22.0f if using 10k+22k)

// GZP6847A040KPP (5 V supply): 0 kPa = 0.50 V, 40 kPa = 4.50 V
static const float SENSOR_V_MIN = 0.50f;
static const float SENSOR_V_MAX = 4.50f;
static const float SENSOR_MAX_KPA = 40.0f;

static const unsigned long SAMPLE_INTERVAL_MS = 200;
static const int ADC_OVERSAMPLE_COUNT = 4;

// ===================== BLE GATT UUIDs ============================
static const char* BLE_DEVICE_NAME = "KneeFlex-Pad-C3";
static const char* BLE_SERVICE_UUID = "4fafc201-1fb5-459e-8fcc-c5c9c331914b";
static const char* BLE_CHAR_PRESSURE_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26a8";

BLEServer* g_bleServer = nullptr;
BLECharacteristic* g_pressureChar = nullptr;
volatile bool g_bleConnected = false;
volatile bool g_bleNeedsRestartAdv = false;

class PadServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    g_bleConnected = true;
    Serial.println("[BLE] Display/client connected.");
  }
  void onDisconnect(BLEServer* pServer) override {
    g_bleConnected = false;
    g_bleNeedsRestartAdv = true;
    Serial.println("[BLE] Client disconnected; restarting advertising...");
  }
};

// ===================== Runtime State =============================
uint8_t g_adsAddr = ADS1115_DEFAULT_ADDR;
int g_activeSda = I2C_SDA_PIN;
int g_activeScl = I2C_SCL_PIN;
bool g_adcDetected = false;
float g_tareOffsetKpa = 0.0f;
unsigned long g_lastSampleMs = 0;

// ===================== I2C & ADS1115 Helpers =====================
bool probeI2cAddr(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

uint8_t scanBusForAds1115(int sda, int scl, int& totalDevicesOut) {
  static bool wireStarted = false;
  if (wireStarted) {
    Wire.end();
  }
  pinMode(sda, INPUT);
  pinMode(scl, INPUT);
  delay(2);
  int idleSda = digitalRead(sda);
  int idleScl = digitalRead(scl);

  wireStarted = Wire.begin(sda, scl);
  Wire.setClock(I2C_CLOCK_HZ);
  delay(25);

  totalDevicesOut = 0;
  uint8_t foundAds = 0;
  Serial.print("[I2C] SDA=GPIO");
  Serial.print(sda);
  Serial.print("(idle=");
  Serial.print(idleSda);
  Serial.print("), SCL=GPIO");
  Serial.print(scl);
  Serial.print("(idle=");
  Serial.print(idleScl);
  Serial.print(") -> ");

  for (uint8_t addr = 0x03; addr <= 0x77; addr++) {
    if (probeI2cAddr(addr)) {
      totalDevicesOut++;
      Serial.print("0x");
      if (addr < 16) Serial.print("0");
      Serial.print(addr, HEX);
      Serial.print(" ");
      if (addr >= 0x48 && addr <= 0x4B && foundAds == 0) {
        foundAds = addr;
      }
    }
  }
  if (totalDevicesOut == 0) {
    Serial.print("(no I2C devices found)");
  }
  Serial.println();
  return foundAds;
}

bool detectAds1115() {
  static const int CANDIDATE_PAIRS[][2] = {
    {0, 5},   // Corner-pin wiring detected on prototype (SDA=GPIO0, SCL=GPIO5)
    {8, 9},   // Default schematic wiring (SDA=GPIO8, SCL=GPIO9)
    {9, 8},   // Swapped SDA/SCL check
    {4, 5},   // Alternate non-strapping pair
    {5, 4},   // Swapped alternate
    {6, 7},
    {7, 6},
    {2, 3},
    {0, 1}
  };
  static const int NUM_PAIRS = sizeof(CANDIDATE_PAIRS) / sizeof(CANDIDATE_PAIRS[0]);

  for (int i = 0; i < NUM_PAIRS; i++) {
    int sda = CANDIDATE_PAIRS[i][0];
    int scl = CANDIDATE_PAIRS[i][1];
    int count = 0;
    uint8_t addr = scanBusForAds1115(sda, scl, count);
    if (addr != 0) {
      g_activeSda = sda;
      g_activeScl = scl;
      g_adsAddr = addr;
      if (sda != I2C_SDA_PIN || scl != I2C_SCL_PIN) {
        Serial.print("[I2C] NOTE: ADS1115 found on SDA=GPIO");
        Serial.print(sda);
        Serial.print(", SCL=GPIO");
        Serial.println(scl);
      }
      return true;
    }
  }

  // Full matrix check across all 13 SuperMini GPIOs for ADS1115 (0x48..0x4B)
  static const int ALL_GPIOS[] = {8, 9, 4, 5, 6, 7, 10, 3, 2, 1, 0, 20, 21};
  static const int NUM_GPIOS = sizeof(ALL_GPIOS) / sizeof(ALL_GPIOS[0]);
  for (int i = 0; i < NUM_GPIOS; i++) {
    for (int j = 0; j < NUM_GPIOS; j++) {
      if (i == j) continue;
      Wire.end();
      Wire.begin(ALL_GPIOS[i], ALL_GPIOS[j]);
      Wire.setClock(I2C_CLOCK_HZ);
      delay(2);
      for (uint8_t addr = 0x48; addr <= 0x4B; addr++) {
        if (probeI2cAddr(addr)) {
          g_activeSda = ALL_GPIOS[i];
          g_activeScl = ALL_GPIOS[j];
          g_adsAddr = addr;
          Serial.print("[I2C] FOUND ADS1115 (0x");
          Serial.print(addr, HEX);
          Serial.print(") on SDA=GPIO");
          Serial.print(g_activeSda);
          Serial.print(", SCL=GPIO");
          Serial.println(g_activeScl);
          return true;
        }
      }
    }
  }
  Serial.println("[I2C] Full 13x12 GPIO matrix scan: no ADS1115 (0x48-0x4B) detected on any pin pair.");

  // Restore primary bus (GPIO 8 / 9)
  Wire.end();
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  Wire.setClock(I2C_CLOCK_HZ);
  g_activeSda = I2C_SDA_PIN;
  g_activeScl = I2C_SCL_PIN;
  g_adsAddr = ADS1115_DEFAULT_ADDR;
  return false;
}

bool readAds1115ChannelSample(uint8_t configHighByte, int16_t& rawOut) {
  // Config register (0x01):
  //   0xC3 = OS=1, MUX=100 (AIN0 vs GND), PGA=001 (+/-4.096V), MODE=1 (single-shot)
  //   0xD3 = OS=1, MUX=101 (AIN1 vs GND), PGA=001 (+/-4.096V), MODE=1 (single-shot)
  Wire.beginTransmission(g_adsAddr);
  Wire.write(0x01);
  Wire.write(configHighByte);
  Wire.write(0x83);
  if (Wire.endTransmission() != 0) return false;

  delay(9); // >7.8 ms conversion time at 128 SPS

  Wire.beginTransmission(g_adsAddr);
  Wire.write(0x00); // Conversion register
  if (Wire.endTransmission() != 0) return false;

  if (Wire.requestFrom((int)g_adsAddr, 2) != 2) return false;
  uint8_t msb = Wire.read();
  uint8_t lsb = Wire.read();
  rawOut = (int16_t)((msb << 8) | lsb);
  return true;
}

bool readAds1115Averaged(int16_t& rawAvgOut, float& adcVoltsOut) {
  int32_t sum = 0;
  for (int i = 0; i < ADC_OVERSAMPLE_COUNT; i++) {
    int16_t sample = 0;
    if (!readAds1115ChannelSample(0xC3, sample)) return false;
    sum += sample;
  }
  rawAvgOut = (int16_t)(sum / ADC_OVERSAMPLE_COUNT);
  adcVoltsOut = ((float)rawAvgOut * ADS1115_FSR_VOLTS) / 32768.0f;
  return true;
}

int lipoVoltsToPercent(float v) {
  if (v >= 4.20f) return 100;
  if (v <= 3.20f) return 0;
  // Piecewise-linear single-cell 3.7V LiPo curve under light load
  struct Pt { float v; float pct; };
  static const Pt CURVE[] = {
    {3.20f,   0.0f},
    {3.50f,  10.0f},
    {3.68f,  30.0f},
    {3.80f,  55.0f},
    {3.95f,  78.0f},
    {4.10f,  94.0f},
    {4.20f, 100.0f}
  };
  static const int N = sizeof(CURVE) / sizeof(CURVE[0]);
  for (int i = 1; i < N; i++) {
    if (v <= CURVE[i].v) {
      float t = (v - CURVE[i - 1].v) / (CURVE[i].v - CURVE[i - 1].v);
      return (int)lroundf(CURVE[i - 1].pct + t * (CURVE[i].pct - CURVE[i - 1].pct));
    }
  }
  return 100;
}

bool readBatteryA1(int& batPctOut, float& batVoltsOut) {
  int32_t sum = 0;
  int16_t minS = 32767;
  int16_t maxS = -32768;
  for (int i = 0; i < ADC_OVERSAMPLE_COUNT; i++) {
    int16_t sample = 0;
    if (!readAds1115ChannelSample(0xD3, sample)) return false;
    sum += sample;
    if (sample < minS) minS = sample;
    if (sample > maxS) maxS = sample;
  }
  float vA1 = (((float)sum / (float)ADC_OVERSAMPLE_COUNT) * ADS1115_FSR_VOLTS) / 32768.0f;
  // Reject unwired/floating A1 pins: real LiPo divider sits in 1.45-2.20 V with <3 mV spread
  if (vA1 < 1.45f || vA1 > 2.20f || (maxS - minS) > 25) {
    return false;
  }
  batVoltsOut = vA1 * BAT_DIVIDER_SCALE;
  batPctOut = lipoVoltsToPercent(batVoltsOut);
  return true;
}

const char* evaluateSensorStatus(float sensorVolts, bool& sensorOkOut) {
  if (sensorVolts < 0.20f) {
    sensorOkOut = false;
    return "LOW_VOLTAGE_CHECK_SENSOR_5V_OR_OUT";
  }
  if (sensorVolts > 4.85f) {
    sensorOkOut = false;
    return "HIGH_VOLTAGE_CHECK_GND_OR_22K";
  }
  sensorOkOut = true;
  return "OK";
}

float convertSensorVoltsToKpa(float sensorVolts) {
  float span = SENSOR_V_MAX - SENSOR_V_MIN;
  float kpa = ((sensorVolts - SENSOR_V_MIN) / span) * SENSOR_MAX_KPA;
  if (kpa < 0.0f) kpa = 0.0f;
  if (kpa > SENSOR_MAX_KPA) kpa = SENSOR_MAX_KPA;
  return kpa;
}

void initBle() {
  BLEDevice::init(BLE_DEVICE_NAME);
  BLEDevice::setPower(ESP_PWR_LVL_N0, ESP_BLE_PWR_TYPE_DEFAULT);
  BLEDevice::setPower(ESP_PWR_LVL_N0, ESP_BLE_PWR_TYPE_ADV);
  BLEDevice::setMTU(160);
  g_bleServer = BLEDevice::createServer();
  g_bleServer->setCallbacks(new PadServerCallbacks());

  BLEService* service = g_bleServer->createService(BLE_SERVICE_UUID);
  g_pressureChar = service->createCharacteristic(
    BLE_CHAR_PRESSURE_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
  );
  g_pressureChar->addDescriptor(new BLE2902());
  g_pressureChar->setValue("{\"kpa\":0,\"adc\":0}");
  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  BLEAdvertisementData advData;
  advData.setFlags(0x06); // General Discoverable + BR/EDR Not Supported
  advData.setName(BLE_DEVICE_NAME);
  advertising->setAdvertisementData(advData);

  BLEAdvertisementData scanRespData;
  scanRespData.setCompleteServices(BLEUUID(BLE_SERVICE_UUID));
  advertising->setScanResponseData(scanRespData);

  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  BLEDevice::startAdvertising();
  Serial.println("[BLE] Advertising as \"KneeFlex-Pad-C3\"");
}

void handleSerialCommands() {
  while (Serial.available() > 0) {
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    cmd.toLowerCase();
    if (cmd == "scan") {
      g_adcDetected = detectAds1115();
    } else if (cmd == "tare") {
      int16_t raw = 0;
      float vAdc = 0.0f;
      if (g_adcDetected && readAds1115Averaged(raw, vAdc)) {
        float vSens = vAdc * DIVIDER_SCALE;
        g_tareOffsetKpa = convertSensorVoltsToKpa(vSens);
        Serial.print("[TARE] Zeroed offset at ");
        Serial.print(g_tareOffsetKpa, 2);
        Serial.println(" kPa");
      } else {
        Serial.println("[TARE] Cannot tare: ADS1115 not detected.");
      }
    } else if (cmd == "clear") {
      g_tareOffsetKpa = 0.0f;
      Serial.println("[TARE] Offset cleared.");
    }
  }
}

void setup() {
  setCpuFrequencyMhz(80); // Halve active CPU draw so LiPo/MT3608 rail avoids BLE brownout dips
  Serial.begin(115200);
  delay(800); // Allow USB CDC host port to attach after reset

  Serial.println();
  Serial.println("====================================================");
  Serial.println(" KneeFlex Rehab — ESP32-C3 SuperMini Sensor Box");
  Serial.println("====================================================");
  Serial.print("[BOOT] Chip: ");
  Serial.print(ESP.getChipModel());
  Serial.print(" | Rev: ");
  Serial.println(ESP.getChipRevision());

  g_adcDetected = detectAds1115();
  if (g_adcDetected) {
    Serial.print("[ADC] ADS1115 FOUND at 0x");
    Serial.print(g_adsAddr, HEX);
    Serial.print(" (SDA=GPIO");
    Serial.print(g_activeSda);
    Serial.print(", SCL=GPIO");
    Serial.print(g_activeScl);
    Serial.println(")");
  } else {
    Serial.println("[ADC] ERROR: ADS1115 NOT FOUND on GPIO 8/9 (or 4/5)!");
    Serial.println("[ADC] Check: Pin 1 VDD->3.3V, Pin 2 GND, Pin 3 SCL->GPIO9, Pin 4 SDA->GPIO8, Pin 5 ADDR->GND");
  }

  delay(150); // Let 5V/3.3V rail settle before BLE RF calibration
  initBle();
  if (g_activeSda != 8 && g_activeScl != 8) {
    pinMode(8, OUTPUT);
    digitalWrite(8, LOW); // Onboard blue LED ON -> confirms booted past BLE init
  }
  Serial.println("[CMD] Type 'scan' to re-scan I2C, 'tare' to zero current baseline, 'clear' to reset tare.");
}

void loop() {
  handleSerialCommands();

  if (g_bleNeedsRestartAdv) {
    delay(100);
    BLEDevice::startAdvertising();
    g_bleNeedsRestartAdv = false;
  }

  unsigned long now = millis();
  if (now - g_lastSampleMs < SAMPLE_INTERVAL_MS) return;
  g_lastSampleMs = now;

  if (g_activeSda != 8 && g_activeScl != 8) {
    static bool ledPhase = false;
    ledPhase = !ledPhase;
    // Steady ON when BLE client connected, slow blink when advertising
    digitalWrite(8, (g_bleConnected || ledPhase) ? LOW : HIGH);
  }

  bool nowDetected = probeI2cAddr(g_adsAddr);
  if (nowDetected != g_adcDetected) {
    g_adcDetected = nowDetected;
    if (!g_adcDetected) {
      Serial.println("[ADC] ADS1115 disconnected! Retrying probe...");
    } else {
      Serial.println("[ADC] ADS1115 reconnected!");
    }
  }

  if (!g_adcDetected) {
    // Retry full bus scan periodically in case wiring was fixed live
    static unsigned long lastRescanMs = 0;
    if (now - lastRescanMs >= 3000) {
      lastRescanMs = now;
      g_adcDetected = detectAds1115();
    }
    Serial.println("{\"pressureKpa\":null,\"simulated\":false,\"adcDetected\":false,\"sensorOk\":false,\"status\":\"ADS1115_NOT_DETECTED\"}");
    return;
  }

  int16_t raw = 0;
  float vAdc = 0.0f;
  if (!readAds1115Averaged(raw, vAdc)) {
    g_adcDetected = false;
    Serial.println("{\"pressureKpa\":null,\"simulated\":false,\"adcDetected\":false,\"sensorOk\":false,\"status\":\"ADS1115_READ_ERROR\"}");
    return;
  }

  float vSensor = vAdc * DIVIDER_SCALE;
  bool sensorOk = false;
  const char* sensorStatus = evaluateSensorStatus(vSensor, sensorOk);
  float rawKpa = convertSensorVoltsToKpa(vSensor);
  float netKpa = rawKpa - g_tareOffsetKpa;
  if (netKpa < 0.0f) netKpa = 0.0f;

  // Optional battery sense on ADS1115 A1 (10k + 10k divider from switched LiPo+)
  int batPct = -1;
  float vBat = 0.0f;
  bool hasBat = readBatteryA1(batPct, vBat);

  // 1. Emit USB Serial JSON line (parseable by KneeIDE & readable in Serial Monitor)
  char batField[48];
  if (hasBat) {
    snprintf(batField, sizeof(batField), ",\"batteryPct\":%d,\"vBat\":%.2f", batPct, vBat);
  } else {
    snprintf(batField, sizeof(batField), ",\"batteryPct\":null");
  }

  char jsonBuf[240];
  snprintf(
    jsonBuf,
    sizeof(jsonBuf),
    "{\"pressureKpa\":%.2f,\"rawAdc\":%d,\"adcVolts\":%.3f,\"voltage\":%.3f,\"simulated\":false,\"adcDetected\":true,\"i2cAddr\":\"0x%02X\",\"sensorOk\":%s,\"status\":\"%s\"%s}",
    netKpa,
    (int)raw,
    vAdc,
    vSensor,
    g_adsAddr,
    sensorOk ? "true" : "false",
    sensorStatus,
    batField
  );
  Serial.println(jsonBuf);

  // 2. Notify over BLE GATT
  if (g_pressureChar != nullptr) {
    char bleBatField[32];
    if (hasBat) {
      snprintf(bleBatField, sizeof(bleBatField), ",\"bat\":%d,\"vBat\":%.2f", batPct, vBat);
    } else {
      bleBatField[0] = '\0';
    }
    char bleBuf[120];
    snprintf(
      bleBuf,
      sizeof(bleBuf),
      "{\"kpa\":%.2f,\"raw\":%d,\"vAdc\":%.3f,\"vSens\":%.3f,\"adc\":1,\"ok\":%d%s}",
      netKpa,
      (int)raw,
      vAdc,
      vSensor,
      sensorOk ? 1 : 0,
      bleBatField
    );
    g_pressureChar->setValue((uint8_t*)bleBuf, strlen(bleBuf));
    if (g_bleConnected) {
      g_pressureChar->notify();
    }
  }
}
