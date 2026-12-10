# Smart Knee Rehabilitation & Pressure Monitoring System

Home-first & clinical desktop/touchscreen application built with **Electron**, **React**, **Chart.js**, **Node.js**, and **SQLite (`node:sqlite`)** for pneumatic cushion isometric knee rehabilitation on a **480×320 px Waveshare 3.5" capacitive display** (plus responsive desktop `--dev-window` preview starting at **960×640 px**).

> **Prototype Safety Notice:** Stage 1 operates exclusively with **simulated pressure sensor readings** (`source: "simulated"`). Disconnected or invalid frames are never treated as `0 kPa`, and simulated values are not clinically validated measurements.

## Home-First Household & Physio Architecture

- **Household Profile Selection Home:** Multi-member household picker (`4–5+` family members) with colour-coded avatars, workout counts, horizontal touch scroll arrows, quit confirmation, and a 2-step **Add Profile** wizard with comfort-level presets (`Gentle`, `Standard`, `Progressive`).
- **4-Tab Home User Workspace (`Home`, `Exercise`, `My Plan`, `Progress`):**
  - **Home:** Personal greeting, weekly workout streak & target accuracy KPIs, current goal/knee reminder, live sensor readiness badge, and **Start Workout**.
  - **Exercise:** Large numerical pressure display, exact `RED / GREEN / YELLOW / GREY` feedback banner, visual target zone bar, automatic hold countdown & rest timer (preserving remaining rest across pause), toggleable **Live Pressure Graph**, and collapsible **Stage 1 Practice Demo** controls (`SIMULATED` badged).
  - **My Plan:** Quick presets + touch `- / +` steppers to customize targets safely (unless locked by a physiotherapist in Physio Setup), plus personal profile editor & delete.
  - **Progress:** Strictly per-member workout history (`patient_db_id` isolated), recovery summary KPIs, Chart.js pressure curves, and JSON export.
- **Physio Setup (`Clinician Mode`, Optional PIN + Touch Keypad):** Protected by an optional 4-digit PIN with an on-screen numeric keypad (`Home`, `Profiles`, `Config`, `Monitor`, `History`, `Setup`) for threshold overrides, per-profile lock toggles, live simulator inspection, and device settings.

## Hardware Target & Stage 2 BLE Pairing Plan

- **Display Unit:** ESP32-S3 (N16R8) + Waveshare 3.5" Capacitive Touch (`ST7796S` + `FT6336U`, `480×320`) + active buzzer + microSD + USB-C.
- **Pad Sensor Box:** Sencoch `GZP6847A040KPP` (0–40 kPa) -> `ADS1115` 16-bit ADC -> `ESP32-C3 SuperMini` streaming over Bluetooth LE (BLE) + 3.7 V LiPo & `TP4056`.
- **Stage 2 Integration Path:** Implement BLE/serial stream inside `electron/sensor/hardwareSensorBridge.cjs` emitting standard `SensorPacket` objects without changing React views or `src/core/`.

## Running & Testing

```sh
# Unit & SQLite isolation tests
npm test

# Production build & full 480x320 Electron E2E verification
npm run build:renderer
npm run test:e2e

# Launch at 480x320 target resolution
npm start

# Launch desktop resizable preview (960x640 default)
npm run start:devwindow
```
