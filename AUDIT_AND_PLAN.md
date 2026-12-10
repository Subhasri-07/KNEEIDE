# Smart Knee Rehabilitation System — UI Audit & Complete Rebuild Plan

> **Status:** Audit complete. Plan ready for review. No code has been changed yet.
> **Date:** 2026-11-26
> **Audited by:** Antigravity AI (full codebase read of all 20 source files)

---

## HARDWARE CONTEXT (from component list, 20 Nov 2026)

```
┌─────────────────────────────────────────────────────────┐
│                    DISPLAY UNIT                         │
│  ESP32-S3 (N16R8)                                       │
│  + Waveshare 3.5" Capacitive Touch (ST7796S + FT6336U) │
│  + Active buzzer, microSD, USB-C power                  │
│  Resolution: 480 × 320 px  (landscape)                  │
│  Physical screen size: ~73 mm × 48 mm                   │
└───────────────────┬─────────────────────────────────────┘
                    │  Bluetooth (BLE)
┌───────────────────▼─────────────────────────────────────┐
│                    SENSOR BOX (inside the pad)          │
│  ESP32-C3 SuperMini                                     │
│  + GZP6847A040KPP pressure sensor (0–40 kPa)           │
│  + ADS1115 16-bit ADC                                   │
│  + 3.7V LiPo battery + TP4056 charger                  │
└─────────────────────────────────────────────────────────┘
```

> **What this means for the Electron app:**
> The Electron app runs ON the **ESP32-S3 display unit** — which is a small
> computer running the full desktop OS stack (via something like a
> companion PC/RPi with HDMI/SPI to the Waveshare display), OR the
> Electron app targets a window size of **480 × 320 px** to match the
> display resolution exactly.
>
> **The Waveshare 3.5" (ST7796S + FT6336U) display resolution is 480 × 320 px.**
> Every UI element must be designed for this physical pixel budget.
> Minimum touch target: **48 px** (finger on small capacitive glass).

---

## DISPLAY CONSTRAINTS — Design Rules

| Property | Value |
|----------|-------|
| Resolution | **480 × 320 px** (landscape) |
| Physical size | ~73 mm × 48 mm |
| PPI | ~167 PPI |
| Touch type | Capacitive (FT6336U) |
| Min tap target | **48 × 48 px** (physical finger ~7 mm) |
| Recommended tap target | **60+ px height** for primary actions |
| Font — body | **14–16 px minimum** |
| Font — pressure reading | **48–72 px** (must be legible at arm's length) |
| Font — feedback label | **20–28 px** |
| Electron window | Fixed **480 × 320 px**, `resizable: false`, no title bar |
| Sidebar | **NO sidebar** — 320 px height, 0 px for a sidebar wastes too much space |
| Navigation | **Bottom tab bar** (4 tabs max) OR **top tab bar** in doctor mode |
| Scrolling | Minimise scrolling — each screen must fit within 480 × 320 px |
| Cards | Compact — max 1–2 cards visible at once |

---

## PART 1 — BUG & ISSUE AUDIT

### Category A — CRITICAL (Architecture / Safety)

#### A-1 · No Role Separation — Single Mixed Interface (CRITICAL)
**Files:** `App.jsx`, `Sidebar.jsx`, `LiveMonitoring.jsx`, `ExerciseConfiguration.jsx`

The entire application is one combined view. A patient sees physiotherapist exercise config, developer simulator controls, and database management. On a 480×320 touch screen this is completely unusable and clinically unsafe — a patient can change their own pressure thresholds.

**Impact:** Patient can change min/max pressure thresholds. Sessions recorded with wrong parameters.

---

#### A-2 · No Profile / Household Multi-User System (CRITICAL MISSING FEATURE)
**File:** `App.jsx` lines 119–125

App auto-selects the first patient in the DB on boot. No profile selection screen. On a touch device shared by 4–5 household members, every session is recorded under the same person.

**Impact:** All sessions mixed under one person. No household multi-user support.

---

#### A-3 · Simulator Panel Visible to Patients (CRITICAL)
**File:** `LiveMonitoring.jsx`

The developer simulator panel (slider, disconnect/corrupt buttons) is rendered unconditionally during exercise. On a touch screen, patient accidentally taps "Simulate Disconnect" or the pressure slider.

**Impact:** Session integrity destroyed. Patient can fake effort.

---

#### A-4 · Sidebar is Unusable on 480×320 Display (CRITICAL FOR THIS HARDWARE)
**File:** `Sidebar.jsx`, `app.css`

The current sidebar is **260 px wide**. On a 480 px wide screen, that leaves only **220 px for content** — less than half the screen. The sidebar layout completely breaks the design for this display.

```css
/* Current — BREAKS on 480px screen */
.app-shell {
  grid-template-columns: 260px minmax(0, 1fr); /* 260px sidebar = 54% of screen! */
}
```

**Impact:** No usable content area. Must be replaced with a bottom/top tab bar.

---

#### A-5 · `visually-hidden` CSS Class Missing (BUG)
**File:** `src/styles/app.css`, used in `ExerciseConfiguration.jsx`

`.visually-hidden` is used as a `className` in the form but is not defined anywhere in `app.css`. Legend renders visibly, disrupts layout.

---

#### A-6 · Sensor Init in Render Body — Double-Init in StrictMode (BUG)
**File:** `App.jsx`

Sensor service and session manager created during render body, not in `useEffect`. In React 18 StrictMode (dev), this causes double-initialization, duplicate sensor ticks, potential duplicate rep counts.

---

#### A-7 · Hardcoded Default Patient Name "Aarav Sharma" (BUG)
**File:** `App.jsx` `handleResetConfig`

After reset, `patientName` defaults to `'Aarav Sharma'`. Wrong patient recorded in sessions.

---

#### A-8 · Window Size Not Set for Target Display (CRITICAL FOR THIS HARDWARE)
**File:** `electron/main.cjs`

```js
// Current — wrong for 480×320 display
mainWindow = new BrowserWindow({ width: 1380, height: 880, minWidth: 1024, minHeight: 700 })
```

Must be changed to `width: 480, height: 320, resizable: false, frame: false`.

---

### Category B — UX / Architecture Bugs

| ID | File | Bug |
|----|------|-----|
| B-1 | `TopBar.jsx` | Session phase shows raw enum: "ACTIVE_REP" not "Active" |
| B-2 | `ExerciseConfiguration.jsx` | No confirmation before "End Session" |
| B-3 | `PressureChart.jsx` | `minPressure`/`maxPressure` missing from chart init `useEffect` deps — stale segment colours |
| B-4 | `SessionHistory.jsx` | `URL.revokeObjectURL` called synchronously before browser processes download click |
| B-5 | `PatientManagement.jsx` | `patientCode` auto-number uses `patients.length + 1` → collision if any patient deleted |
| B-6 | `ExerciseConfiguration.jsx` | `patientId` locked to dropdown patient but `patientName` accepts free text → mismatch |
| B-7 | `App.jsx` | New `AudioContext()` created per rep completion → resource leak after several reps |
| B-8 | `OverviewDashboard.jsx` | "Start Session" not disabled when `activePatient` is null |
| B-9 | `SessionSummaryModal.jsx` | If `summary` changes without going through `null`, second summary never shows |
| B-10 | `OverviewDashboard.jsx` | `recentSessions.slice(0, 5)` not sorted by date — may not be 5 most recent |

### Category C — Minor

| ID | File | Issue |
|----|------|-------|
| C-1 | `app.css` | No dark-mode media query |
| C-2 | `SessionHistory.jsx` | "Avg / Max kPa" column cells missing "kPa" unit |
| C-3 | `ExerciseConfiguration.jsx` | "Est. Minimum Time: 630s" not human-formatted (10m 30s) |
| C-4 | `main.cjs` | No timeout fallback if test runner crashes before `app.quit()` |

---

## PART 2 — COMPLETE REBUILD PLAN

### 2.1 — Architecture for 480 × 320 px Touchscreen

**No sidebar.** Replace with a **bottom tab bar** (doctor mode) or **no nav at all** (patient mode — single-purpose fullscreen exercise screen).

```
PATIENT MODE — Fullscreen Exercise (480 × 320)
┌────────────────────────────────────────────┐  ← 480px wide
│ ← Back   Aarav Sharma    Rep 2/5     🔊  │  ← 48px top bar
├────────────────────────────────────────────┤
│                                            │
│      ████  32.4 kPa  ████                 │  ← 72px pressure number
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │  🟢  GOOD! Hold this pressure.       │  │  ← 60px feedback banner
│  └──────────────────────────────────────┘  │
│                                            │
│          ╭──────────╮                      │
│          │   07     │  HOLD               │  ← 100px timer circle
│          ╰──────────╯                      │
│                                            │
│  [         Start Exercise         ]        │  ← 52px button
└────────────────────────────────────────────┘
         ↑ no sidebar, no nav tabs

DOCTOR MODE — Tab Bar Navigation (480 × 320)
┌────────────────────────────────────────────┐
│ KneeRehab      PT-001: Aarav  [Session: ✓]│  ← 48px top bar
├────────────────────────────────────────────┤
│                                            │
│          CONTENT AREA (228px tall)         │
│          scrollable if needed              │
│                                            │
│                                            │
│                                            │
└────────────────────────────────────────────┘
│ 🏠 Home │ 👤 Patients │ ⚙️ Config │ 📋 History│  ← 44px bottom tabs
└────────────────────────────────────────────┘
```

---

### 2.2 — Electron Window Config (main.cjs)

```js
mainWindow = new BrowserWindow({
  width: 480,
  height: 320,
  resizable: false,
  frame: false,          // no OS title bar — maximise pixel space
  fullscreen: false,
  minWidth: 480,
  minHeight: 320,
  backgroundColor: '#0f172a',
  webPreferences: { /* unchanged */ }
});
```

> For development on a regular monitor: add a `--dev-window` flag that opens at 960×640 (2× scale) for easier design. Production always 480×320.

---

### 2.3 — Bluetooth Sensor Integration (Stage 2 path)

The **ESP32-C3** in the sensor box sends pressure readings over **BLE** to the **ESP32-S3** display unit. For Stage 1 (simulated), no change needed. For Stage 2:

```
GZP6847A pressure sensor
    → ADS1115 ADC (I²C)
    → ESP32-C3 reads ADC
    → BLE GATT characteristic (notify)
    → ESP32-S3 receives BLE
    → Electron app receives via IPC from main process
```

The existing `hardwareSensorBridge.cjs` stub will be updated to use BLE (via `noble` or Web Bluetooth API in Electron) instead of USB serial. The `SensorPacket` interface is unchanged — the swap-out point is clean.

> **Note:** The original design planned USB serial. With BLE it is cleaner (wireless). The `SensorPacket` contract stays the same. Only `hardwareSensorBridge.cjs` changes in Stage 2.

---

### 2.4 — New CSS Design Rules for 480 × 320 px

```css
/* Root overrides for 480×320 target */
:root {
  --touch-target-min: 48px;    /* capacitive touch minimum */
  --touch-target-btn: 52px;    /* primary buttons */
  --font-body: 14px;           /* minimum readable on 167 PPI */
  --font-label: 12px;          /* secondary labels */
  --font-pressure: 64px;       /* main pressure reading */
  --font-feedback: 22px;       /* feedback message text */
  --font-timer: 48px;          /* hold countdown */
  --gap-sm: 6px;
  --gap-md: 10px;
  --gap-lg: 16px;
  --radius-md: 8px;
  --radius-lg: 10px;
}

/* No sidebar — full width content */
.app-shell {
  display: flex;
  flex-direction: column;
  width: 480px;
  height: 320px;
  overflow: hidden;
}

/* Bottom tab bar replaces sidebar */
.bottom-tab-bar {
  height: 44px;
  display: flex;
  border-top: 1px solid #1e293b;
  flex-shrink: 0;
}
.tab-btn {
  flex: 1;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  font-size: 10px;
  font-weight: 600;
}

/* Content area height: 320 - 48 (topbar) - 44 (tabs) = 228px */
.content-area {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  padding: 8px 10px;
}

/* Compact cards for small screen */
.card {
  padding: 10px 12px;
  border-radius: var(--radius-md);
}

/* Pressure display — patient mode */
.pressure-number { font-size: 64px; font-weight: 800; }
.feedback-banner {
  font-size: 22px;
  font-weight: 700;
  min-height: 60px;
  border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
}
/* Hold timer */
.hold-timer-circle {
  width: 100px; height: 100px;
  border-radius: 50%;
  display: grid; place-items: center;
  border: 6px solid #e2e8f0;
}
.hold-timer-value { font-size: 48px; font-weight: 800; }
```

---

### 2.5 — New Screens to Build

#### Screen 1: `ProfileSelectionScreen` (HOME — first screen on boot)
Fits in 480×320. No scrolling needed for ≤4 profiles.

```
┌────────────────────────────────────────────┐
│          Who is using the device?          │  ← 32px title
├────────────┬───────────┬───────────────────┤
│  🔵 A      │  🟢 M     │  🟠 R             │  ← Profile cards
│  Aarav     │  Meera    │  Rohan            │    each 140×100px
│  Right Knee│ Left Knee │  Bilateral        │
├────────────┴───────────┴───────────────────┤
│  [+  Add New Profile ]  [ 🔒 Doctor Mode ] │  ← 52px buttons
└────────────────────────────────────────────┘
```

If >4 profiles: horizontal scrollable row of cards.

---

#### Screen 2: `PatientExerciseScreen` (PATIENT MODE — single screen)

```
┌────────────────────────────────────────────┐  320px
│ ← Aarav Sharma            Rep 2/5    🔊   │  48px
├────────────────────────────────────────────┤
│           64.0 kPa                         │  pressure (64px font)
│    Target: 25 – 50 kPa                     │  12px hint
│ ┌──────────────────────────────────────┐   │
│ │  🟢  Good! Hold this pressure.       │   │  60px feedback
│ └──────────────────────────────────────┘   │
│  ┌──────────┐  Completed: 1               │
│  │   07s    │  Remaining: 4               │  timer + stats
│  └──────────┘                             │
│  [         START EXERCISE         ]        │  52px button
└────────────────────────────────────────────┘
      ↑ No sidebar. No tabs. No config.
```

---

#### Screen 3: `DoctorPinModal`
Overlay modal. 240×200 px centred on screen.

4-digit input field + "Enter" button + "Cancel". If no PIN set, skip to doctor mode directly.

---

#### Screen 4: `AddProfileWizard`
Two-step wizard, same 480×320 frame.

Step 1: Name field (large input, 52px), Age field, Knee selector (3 big tap buttons: Left / Right / Both)
Step 2: Confirm card → "Create Profile"

---

### 2.6 — Doctor Mode Navigation

Bottom tab bar with 4 tabs (icons + labels):

| Tab | Icon | Screen |
|-----|------|--------|
| Home | 🏠 | Compact overview: active patient, sensor status, quick-start |
| Patients | 👤 | Patient list (scrollable compact rows) + edit/add |
| Config | ⚙️ | Exercise prescription form (scrollable) + session controls |
| History | 📋 | Session list (compact rows) + view report |

Settings moved into Home tab as a gear icon in the top-right corner.

---

### 2.7 — SQLite Schema Changes (minimal)

```sql
-- Additions only — no existing tables removed

-- In app_settings (existing key-value store):
-- New keys:
--   doctor_pin         TEXT  (NULL = no PIN)
--   active_profile_id  INTEGER (NULL = show profile select on boot)
--   dev_window         INTEGER (0/1 — open at 2× scale for development)

-- In patients table (existing):
-- New column:
ALTER TABLE patients ADD COLUMN profile_color TEXT DEFAULT '#0284c7';
```

---

### 2.8 — New IPC Handlers

```
settings:getDoctorPin       → TEXT or null
settings:setDoctorPin       → saves PIN
settings:getActiveProfile   → INTEGER or null
settings:setActiveProfile   → saves patient id
patients:delete             → doctor-only: delete a patient
```

---

### 2.9 — Implementation Steps

> **Rule:** Each step ends with running the app, verifying it works, then proceeding.
> `src/core/` is NOT modified. All 8 existing tests stay green throughout.

#### STEP 1 — Window + Layout Foundation
*Fix the display size and replace sidebar with correct layout.*

- `electron/main.cjs` → window 480×320, `frame: false`, `resizable: false`
- `app.css` → full rewrite for 480×320 layout, bottom tab bar, compact cards, touch targets
- `App.jsx` → remove sidebar layout, add bottom-tab navigation for doctor mode
- `Sidebar.jsx` → replaced by `BottomTabBar.jsx`

**Test:** App opens at 480×320. Bottom tabs visible. Content fits without horizontal scroll.

---

#### STEP 2 — Profile Selection Screen + App Mode System
*The home screen every user sees on boot.*

- `src/components/profile/ProfileSelectionScreen.jsx` — NEW
- `src/components/profile/AddProfileWizard.jsx` — NEW
- `src/components/profile/DoctorPinModal.jsx` — NEW
- `App.jsx` — `appMode` state: `'profile_select' | 'patient' | 'doctor'`
- `sqliteService.cjs` — `profile_color` column, `doctor_pin` / `active_profile_id` settings keys
- `main.cjs` + `preload.cjs` + `databaseClient.js` — 4 new IPC handlers

**Test:** Boot → profile screen → select Aarav → patient mode. Doctor Access → no PIN → doctor mode. Add new profile → appears as card.

---

#### STEP 3 — Patient Exercise Screen
*Simplified fullscreen UI — no config, no simulator controls.*

- `src/components/patient/PatientExerciseScreen.jsx` — NEW (all patient-facing exercise UI)
- `LiveMonitoring.jsx` — keep for doctor mode; pass `isPatientMode` prop to hide simulator
- Fix all A-5, A-6, A-7, B-7 bugs in `App.jsx`

**Test:** Patient selects profile → exercise screen. Feedback colours update. Hold timer counts. No simulator panel visible. Rep completes correctly.

---

#### STEP 4 — Doctor Mode Screens (Compact for 480×320)
*Reformat all existing doctor screens for the small display.*

- `OverviewDashboard.jsx` → compact KPI layout, 2 stats visible at once, quick-start guard (B-8)
- `ExerciseConfiguration.jsx` → scrollable form, end-session confirm (B-2), fix B-6 binding
- `PatientManagement.jsx` → compact list rows, fix B-5 code collision, add delete
- `SessionHistory.jsx` → compact table, fix B-4 export race, add kPa units
- `TopBar.jsx` → compact 48px height, human phase labels (B-1), "Exit to Profile Select" button
- `SessionSummaryModal.jsx` → fix B-9 re-open, fit within 480×320 modal
- `PressureChart.jsx` → fix B-3 stale deps; chart height 160px for small screen
- `SettingsView.jsx` → add Doctor PIN management UI

**Test:** All 4 doctor tabs work. Session runs and saves. History shows. Summary modal shows.

---

#### STEP 5 — Integration + Sensor Plumbing Notes
*Final wiring, polish, and BLE prep.*

- `app.css` → add `.visually-hidden`, polish touch targets, hover states (none needed on touch)
- `hardwareSensorBridge.cjs` → update comments for BLE integration path (no code change yet)
- `README.md` → document BLE pairing procedure for Stage 2
- Run full test suite: `npm test` (8 tests) + E2E verify at 480×320

**Test scenarios:**
1. Fresh boot → profile select → patient exercise → 3 reps → summary → history
2. Doctor access → configure for Meera → start session → pause → resume → end
3. Add new profile from patient-side → run session → verify stored under new patient
4. Sensor disconnect simulation → GREY banner → timer stops → reconnect → resumes
5. 4 patients → each selects → each runs session → history shows separate correct entries

---

### 2.10 — What Does NOT Change

The following are **completely untouched**:
- `src/core/` — all 8 domain logic files
- `tests/` — all 8 existing tests keep passing
- `package.json`, `vite.config.js`, `index.html`
- `electron/sensor/hardwareSensorBridge.cjs` (Stage 2 BLE stub — cosmetic comment only)

---

## PART 3 — DECISIONS NEEDED BEFORE STARTING

### Q1 — Doctor PIN (required?)
- **A** — Optional PIN (default: none; can set one in Settings) ← **Recommended**
- **B** — No PIN — just tap "Doctor Mode" button  
- **C** — Mandatory PIN always

### Q2 — Can patients start their own session?
- **A** — Yes, if a prescription exists for them ← **Recommended**
- **B** — Doctor must start sessions; patient only sees live monitoring

### Q3 — Patient can view their own history?
- **A** — Yes — "My Progress" tab in patient mode ← **Recommended**
- **B** — No — history is doctor-only

### Q4 — Simulator controls in doctor mode?
- **A** — Toggle-hidden (clean demo mode available) ← **Recommended**
- **B** — Always visible in doctor mode

### Q5 — Dev window (2× scale on regular monitor)?
- **A** — Yes — `--dev-window` flag opens at 960×640 ← **Recommended**
- **B** — Always 480×320 even in development

---

*Approve the plan + answer the 5 questions → implementation starts at Step 1.*
