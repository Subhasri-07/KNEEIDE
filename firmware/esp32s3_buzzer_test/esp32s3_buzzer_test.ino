/*
 * KneeFlex Rehab — ESP32-S3 Display Unit Buzzer Hardware Check
 * ------------------------------------------------------------
 * Wiring for 3-pin buzzer module on ESP32-S3-DevKitC-1 N16R8:
 *   - Signal (S / I/O / SIG) -> GPIO 21 (J3 Pin 18)
 *   - Ground (- / GND)       -> GND     (J3 Pin 21 or any GND)
 *   - Power  (+ / VCC)       -> 3V3     (J1 Pin 1 / 3.3 V — do NOT use 5 V)
 *
 * Tests all three common buzzer module types automatically at boot,
 * whenever BOOT (GPIO 0) is pressed, or when "buzz" is sent via Serial (115200):
 *   1/3 Active-HIGH  (250 ms HIGH)
 *   2/3 Active-LOW   (250 ms LOW — for PNP transistor modules)
 *   3/3 Passive Tone (300 ms 2 kHz square wave)
 * Leaves GPIO 21 as high-impedance INPUT when idle so neither Active-HIGH
 * nor Active-LOW buzzer modules stay stuck ON.
 */

static const int BUZZER_PIN = 21;   // ESP32-S3 J3 Pin 18 (GPIO 21)
static const int BOOT_BTN_PIN = 0;  // Onboard BOOT button (active LOW)

void runBuzzerTest() {
  Serial.println("[BUZZER] Running 3-stage check on GPIO 21...");

  // Stage 1: Active-HIGH buzzer module (3.3 V on SIG)
  Serial.println("[BUZZER] 1/3 Active-HIGH (250 ms)...");
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, HIGH);
  delay(250);
  pinMode(BUZZER_PIN, INPUT);
  delay(150);

  // Stage 2: Active-LOW PNP buzzer module (0 V on SIG)
  Serial.println("[BUZZER] 2/3 Active-LOW PNP (250 ms)...");
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  delay(250);
  pinMode(BUZZER_PIN, INPUT);
  delay(150);

  // Stage 3: Passive buzzer 2 kHz tone burst (300 ms)
  Serial.println("[BUZZER] 3/3 Passive 2 kHz tone (300 ms)...");
  pinMode(BUZZER_PIN, OUTPUT);
  for (int i = 0; i < 600; i++) {
    digitalWrite(BUZZER_PIN, HIGH);
    delayMicroseconds(250);
    digitalWrite(BUZZER_PIN, LOW);
    delayMicroseconds(250);
  }

  // Leave hi-Z so neither Active-HIGH nor Active-LOW buzzers remain latched ON
  pinMode(BUZZER_PIN, INPUT);
  Serial.println("[BUZZER] Done. Press BOOT (GPIO 0) or type 'buzz' to repeat.");
}

void setup() {
  pinMode(BUZZER_PIN, INPUT);
  pinMode(BOOT_BTN_PIN, INPUT_PULLUP);
  Serial.begin(115200);
  delay(400);
  Serial.println();
  Serial.println("===========================================");
  Serial.println(" KneeFlex ESP32-S3 Buzzer Test (GPIO 21)   ");
  Serial.println("===========================================");
  runBuzzerTest();
}

void loop() {
  if (digitalRead(BOOT_BTN_PIN) == LOW) {
    delay(40);
    if (digitalRead(BOOT_BTN_PIN) == LOW) {
      runBuzzerTest();
      while (digitalRead(BOOT_BTN_PIN) == LOW) {
        delay(20);
      }
    }
  }

  if (Serial.available() > 0) {
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    cmd.toLowerCase();
    if (cmd == "buzz" || cmd == "beep" || cmd == "test") {
      runBuzzerTest();
    }
  }
}
