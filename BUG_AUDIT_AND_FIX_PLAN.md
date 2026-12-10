# KneeRehab — Comprehensive Bug Audit & Home-First Fix Plan

> **Audit Method:** 3 parallel specialized audit agents reading every file in `src/` and `electron/`
> **Date:** 2026-11-26
> **Status:** Audit complete — **awaiting approval before code edits**

---

## Executive Summary

Your observations match three distinct, concrete defect clusters uncovered in the code:

1. **"Sessions are mixing between patients"** — Caused by **4 separate state & database bugs**: an un-reset `SessionManager` carrying Patient A's `config` across profile switches, deleted `PT-XXX` codes being recycled onto new users, editing `patientCode` orphaning historical rows, and duplicate/leaked summary modals on exit.
2. **"Feels like a hospital where all controls belong to the doctor"** — Caused by **Stage 1 simulation controls being gated behind Doctor Mode** (`0 kPa` trap for patients), clinical/hospital copy (`"Doctor Access"`, `"Patient Directory"`, `"PT-001"`, `"Ask your doctor"`), and locking all threshold/profile adjustments away from home users.
3. **"Patients cannot see anything except the bare session"** — Caused by `PatientExerciseScreen` lacking a personal Home Dashboard (goals, streaks, trends), lacking a live `PressureChart`, hiding prescription details/notes/sensor checks before starting, lacking self-profile editing & safe goal steppers, plus **UI/CSS defects** (including a case-sensitivity bug that completely breaks all live banner colors in Doctor Monitoring, missing touch keypad on PIN entry, modal height overflow on `480×320`, and orphaned tabs).

---

## PART 1 — DETAILED BUG & DEFECT EXPLANATION

### Group 1: Cross-Patient Session Mixing & Data Integrity (Critical)

#### Bug 1.1 · `SessionManager` Never Resets Between Patients → Patient B's Workout Saves as Patient A
* **Severity:** **Critical**
* **Locations:**
  * `src/core/session/sessionManager.js` (`SessionManager.end` lines 72–107, `SessionManager.reset` lines 109–120)
  * `src/App.jsx` (`handleSelectPatient` lines 232–239, `handleProfileCardSelect` lines 346–351, `handleDeletePatient` lines 260–271, Doctor `← Exit` lines 478–485)
  * `src/components/patient/PatientExerciseScreen.jsx` (`activeCfg` line 46, `onStartSession(activeCfg)` line 357)
  * `src/components/monitoring/LiveMonitoring.jsx` (`activeCfg` line 39, `onStartSession(activeCfg)` line 199)
* **Exact Mechanism:**
  1. When Patient A finishes or ends a session, `SessionManager.end()` leaves `this.config` populated with Patient A's `{ patientId, patientName, minPressure, maxPressure, ... }` and leaves `repCounter.phase` as `COMPLETED` or `ENDED_EARLY`. `SessionManager.reset()` is **never called anywhere in the codebase**.
  2. Patient B opens their profile via `handleProfileCardSelect`. `App.jsx` updates `activePatient` and `exerciseConfig`, **but does not reset `sessionManager` or `sessionSnapshot`**.
  3. `PatientExerciseScreen` evaluates `const activeCfg = sessionSnapshot?.config || exerciseConfig;`. Because `sessionSnapshot.config` is non-null (still Patient A!), **Patient B sees Patient A's target kPa and rep counts**.
  4. When Patient B taps **Start**, it calls `onStartSession(activeCfg)`, passing **Patient A's config** into `handleStartSession`, saving Patient B's entire workout into SQLite under **Patient A's name and code**.
  5. Same flaw happens if Doctor exits (`← Exit`) mid-session: the timer keeps running in the background and streams Patient A's live workout onto Patient B's screen.

#### Bug 1.2 · Deleted Patient `PT-XXX` Code Recycling Inherits Deleted History
* **Severity:** **Critical**
* **Locations:**
  * `electron/database/sqliteService.cjs` (`sessions` table lines 48–70, `deletePatient` lines 465–468)
  * `src/components/patients/PatientManagement.jsx` (`nextCode` lines 42–49)
  * `src/components/profile/AddProfileWizard.jsx` (`nextCode` lines 18–25)
  * `src/App.jsx` (`handleDeletePatient` lines 260–271, `patientSessions` lines 371–373)
* **Exact Mechanism:**
  * `sessions.patient_db_id` has no foreign key constraint. `deletePatient()` runs `DELETE FROM patients WHERE id = ?` while leaving all `sessions` rows untouched in SQLite and in React `sessions` state.
  * `nextCode()` only scans *currently living* rows in `patients`. If `PT-003` (Rohan Verma) is deleted and a new household member adds a profile, `nextCode()` generates `PT-003` again.
  * Because `patientSessions` filters exclusively by string `s.patientId === activePatient.patientCode` (ignoring `patientDbId`), the new household member immediately inherits all of deleted Rohan Verma's sessions in `My Progress`.

#### Bug 1.3 · Editing `patientCode` / `name` Orphans History & Custom IDs Can Hijack Profiles
* **Severity:** **High**
* **Locations:**
  * `electron/database/sqliteService.cjs` (`savePatient` lines 200–217, `saveSession` lines 298–306)
  * `src/core/config/exerciseValidation.js` (`validateExerciseConfig` lines 87–96)
  * `src/core/session/sessionManager.js` (`end` lines 93–104)
* **Exact Mechanism:**
  * Updating `patientCode` in `PatientManagement` leaves older rows in `sessions` with the old `patient_code`, making past sessions vanish from `My Progress`.
  * `patientDbId` is never propagated through `exerciseConfig` -> `SessionManager` -> `generateSessionSummary`. Instead `saveSession()` guesses ownership via `SELECT id FROM patients WHERE patient_code = ?` (`=` is case-sensitive in SQLite). Typing `PT-001` in custom manual entry silently binds an unrelated session to `PT-001`'s database ID.

#### Bug 1.4 · Duplicate Session Inserts & Leaked Summary Modals / Chart Data Across Switches
* **Severity:** **High**
* **Locations:**
  * `src/App.jsx` (`onBack` lines 427–434, `persistCompletedSession` lines 179–190, `completedSummaryModal`, `liveChartPoints`, `selectedSessionDetail`)
  * `src/core/session/sessionManager.js` (`end` line 73)
* **Exact Mechanism:**
  * **`ENDED_EARLY` Double-Save:** Tapping **End** sets `phase = ENDED_EARLY` and saves session #1. Closing the modal and tapping **Profiles** hits `if (phase !== IDLE && phase !== COMPLETED)` — which is `true` for `ENDED_EARLY` — calling `handleEndSession()` again (`SessionManager.end()` does not reject `ENDED_EARLY` or `COMPLETED`) and saving a duplicate session + duplicate `pressure_readings`.
  * **Modal Leakage:** Exiting mid-session awaits `handleEndSession()` (opening `completedSummaryModal`) and then sets `MODES.PROFILE_SELECT`, leaving Patient A's modal queued so it pops up over **Patient B's** screen on next selection.
  * **Live Chart Leakage:** `liveChartPoints` keeps appending every 120ms even while idle and isn't cleared when switching profiles.
  * **Race Conditions:** Unawaited `persistCompletedSession` vs `onBack`, out-of-order `getSession` IPC responses overwriting newer clicks, and Patient Mode updates overwriting Doctor `selectedSessionDetail`.

#### Bug 1.5 · `getSettings()` Leaks `doctor_pin` & Resurrects Cleared PINs
* **Severity:** **High**
* **Locations:** `electron/database/sqliteService.cjs:441-463`, `src/App.jsx:151-153, 329-338`
* **Exact Mechanism:** `getSettings()` reads all rows from `app_settings` including `doctor_pin` and `active_profile_id` and merges them into React `settings`. When `setDoctorPin(null)` deletes `doctor_pin` in SQLite, `settings.doctor_pin` stays in React memory; toggling audio or simulator visibility writes `{ ...settings, ...patch }` back via `saveSettings()`, silently restoring the deleted PIN.

---

### Group 2: Why It Feels Hospital/Doctor-Locked & Patients See Only the Session

#### Gap 2.1 · Stage 1 Home Simulation Lockout (`0 kPa` Trap)
* **Locations:** `src/App.jsx:107-115, 411-440`, `src/core/sensor/simulatedSensorService.js:146-163`
* Sensor boots in `MANUAL` mode at `0 kPa`, and ALL simulator controls are confined to Doctor Mode (`LiveMonitoring.jsx`). When a home user taps their profile in Stage 1 and starts an exercise, pressure stays flat at `~0.0 kPa` (`"Apply more pressure."`) with zero way to test or simulate cushion compression from Patient Mode.

#### Gap 2.2 · No Personal Home Dashboard or Progress Intelligence
* **Locations:** `src/components/patient/PatientExerciseScreen.jsx:166-257`, `src/App.jsx:346-351`
* Selecting a profile skips straight to a bare console (`Exercise` + minimal 5-column `My Progress` table). Patients **cannot see**:
  * **Personal Home Overview:** Daily/weekly workouts, adherence streaks, recovery trend over time, or last session summary.
  * **Full Exercise Plan Before Starting:** Target knee reminder (`Left`/`Right`/`Bilateral`), clinician notes, hold/rest/session duration (only `Left: Xs` appears once running), or visual cushion readiness check (`!pressureAvailable` warning or Start guard).
  * **Live Pressure Chart While Exercising:** `liveChartPoints` is maintained in `App.jsx` and charted in Doctor Mode, but completely hidden from Patient Mode.
  * **Complete Breakdown & Export in History:** `My Progress` shows only 3 metrics (hiding `successfulHolds`, `actualDurationSec`, `minPressure`, timestamps on same-day runs, and JSON export).

#### Gap 2.3 · Zero Home Self-Management & Clinical/Hospital Jargon
* **Locations:** `AddProfileWizard.jsx:18-25, 147-155`, `ProfileSelectionScreen.jsx:51, 70-89`, `PatientExerciseScreen.jsx`, `SessionSummaryModal.jsx`
* Home users cannot edit their own profile (`name`, `age`, `affectedKnee`, `color`) or pick/adjust safe home workout levels (`Gentle` / `Standard` / `Progressive` or steppers) without going through `"Doctor Access"` (`PT-001` medical codes, `"Ask your doctor"`, `"Ended Early"`, `"Patient Directory"`, `"Quick Clinical Actions"`).

---

### Group 3: UI, CSS, Chart, Form & Hardware-Fit Bugs

| ID | Sev | Location | Defect |
|----|-----|----------|--------|
| **3.1** | **CRITICAL** | `app.css:699-702`, `LiveMonitoring.jsx:92`, `feedbackLogic.js:10-15` | **Doctor Live Feedback Banner Has NO Colors:** `feedbackLogic` emits lowercase `'green'/'red'/'yellow'/'grey'`, while `app.css` defines `.color-GREEN/.color-RED/.color-YELLOW/.color-GREY`. CSS classes are case-sensitive in HTML5 → color rules never match. |
| **3.2** | **CRITICAL** | `ExerciseConfiguration.jsx:42-45, 60-75`, `exerciseValidation.js:87-89` | **Manual Patient Entry Eats Spaces & Locks Name:** Every valid keystroke syncs `check.normalized` back via `useEffect`, `.trim()`ming trailing spaces (impossible to type `"John Doe"`) and snapping `patientName = patientId` whenever cleared. |
| **3.3** | **HIGH** | `BottomTabBar.jsx:4-10`, `App.jsx:490-567` | **Missing `monitoring` Tab in Doctor Nav:** 6 views exist, only 5 tabs render (`monitoring` omitted). Leaving Live Monitoring strands the user with no bottom tab back (and `Config` uses `Activity` icon instead of `Sliders`). |
| **3.4** | **HIGH** | `SessionSummaryModal.jsx`, `app.css:193, 307-328` | **`480×320` Modal Overflow:** Header (`61px`) + body (`220px`) + footer (`57px`) + border (`2px`) = **`340px` > `320px`**, clipping buttons/chart at small resolution. |
| **3.5** | **HIGH** | `app.css:179, 474, 554, 569` | **Invalid CSS `font` Shorthands:** `font: 600 var(--font-md)/1 inherit;` is invalid CSS syntax and silently dropped by Chromium, breaking button font scaling & weights. |
| **3.6** | **HIGH** | `DoctorPinModal.jsx`, `SettingsView.jsx` | **No Touch Keypad on 480×320 PIN Entry:** Relies on physical keyboard; fails on pasted 4-digit PINs; `Enter` with `< 4` digits wipes partial input; `Clear PIN` has no confirm; no recovery if forgotten. |
| **3.7** | **HIGH** | `PatientManagement.jsx:62-75, 129-134`, `sqliteService.cjs` | **Delete While Editing Crashes SQLite:** Deleting the patient currently open in the edit form lets `Save` attempt an `UPDATE` on 0 rows followed by `INSERT` into `exercise_configs` (`FOREIGN KEY constraint failed`). Also lacks `sessionPhase` lock and double-tap guard. |
| **3.8** | **HIGH** | `SettingsView.jsx`, `App.jsx:101` | **Unwired Settings:** `serialBaudRate`, `sensorSource`, `touchLargeMode`, `active_profile_id`, and `hardware:listPorts` do nothing when toggled/saved. |
| **3.9** | **HIGH** | `PressureChart.jsx:27-50, 165-168` | **Null Crash & Unclipped Target Band:** Missing `dataPoints` throws `TypeError`; `targetZonePlugin` paints outside `chartArea` without `ctx.clip()`; single-point sessions draw no dashed threshold lines; isolated points render blue instead of threshold status color. |
| **3.10** | **MEDIUM** | `PatientExerciseScreen.jsx:43-44, 63-94, 289, 313` | **Rest Pause Shows `0`, Stuck Confirm Prompts & `"Left:"` Ambiguity:** Pausing during Rest displays `0 / Paused`; `confirmEnd` lacks Cancel/timeout; `confirmBack` sticks after auto-completion; `"Left:"` used for both seconds and reps; offline sensor allowed to start without alert. |
| **3.11** | **MEDIUM** | `SimulatorControls.jsx:15-17, 106` | **Range Mismatch & Clamped Above/Below:** Presets fail when `minPressure <= 2` (`belowTarget = 2` is inside zone!) or `maxPressure >= 90` (`aboveTarget` & slider capped at `100` while validation allows `120`). |
| **3.12** | **MEDIUM** | `app.css` (multiple lines) | **Touch Target & Layout Issues:** 8 buttons below `40px` (`28–36px`), doubled vertical flex+margin gaps (`12px`), broken sticky table headers inside `.table-wrap`, `.grid-kpi` missing `minmax(0, 1fr)`, fixed `960×640` shell clips resizing windows, `SessionHistory` hides timestamps on same-day rows and retains stale detail under empty filters. |
| **3.13** | **MEDIUM** | `App.jsx:192-226, 130-149` | **Boot Race & `8.3Hz` Root Re-renders:** Doctor PIN can be bypassed before `bootstrap()` resolves; `Add Profile` before `bootstrap()` generates colliding `PT-001`; `120ms` sensor ticks re-render all 6 screens & redraw static historical charts 8×/sec; memory duplicates `readings` into `sessions` list. |

---

## PART 2 — REDESIGN & FIX ARCHITECTURE ("HOME-FIRST" MULTI-USER SYSTEM)

### Core Philosophy Shift
Instead of treating the unit as a locked **Hospital Kiosk** where patients are restricted to a bare timer, structure it as a **Home Knee Rehab Companion** with an optional **Physio / Clinician Mode**:

```
┌──────────────────────────────────────────────────────────┐
│                HOUSEHOLD PROFILE HOME                     │
│  Tap Your Name  •  + Add Family Member  •  Physio Setup  │
└──────────────┬──────────────────────────┬────────────────┘
               │                          │
               ▼                          ▼
     HOME USER WORKSPACE           PHYSIO / CLINICIAN MODE
  (4 Full Touch Tabs for Home)       (Optional PIN + Keypad)
  ┌──────────────────────────┐    ┌──────────────────────────┐
  │ 1. Home Hub              │    │ 1. Overview              │
  │    Streak, Weekly Goal,  │    │ 2. Household Profiles    │
  │    Target Knee Reminder, │    │ 3. Prescriptions         │
  │    Sensor Check, Start   │    │ 4. Live Monitor (+ Sim)  │
  │ 2. Exercise              │    │ 5. All Records           │
  │    Banner + Live Chart + │    │ 6. Setup & Diagnostics   │
  │    Hold/Rest/Reps + Demo │    └──────────────────────────┘
  │ 3. My Plan               │
  │    Difficulty Presets /  │
  │    Steppers (unless      │
  │    Clinician-Locked) +   │
  │    Edit My Profile       │
  │ 4. Progress              │
  │    My Trend + Full List  │
  │    + Session Curve + JSON│
  └──────────────────────────┘
```

---

## PART 3 — PHASED FIX PLAN (MODULE-BY-MODULE, VERIFIED AT EACH STEP)

### Phase 1 — Bulletproof Data & Session Isolation (SQLite + Core + State Lifecycle)
**Goal:** Make it structurally impossible for two patients' sessions, thresholds, charts, or modals to ever mix.

1. **Strict Patient Ownership by Primary Key (`patientDbId`)**:
   - Schema update in `sqliteService.cjs` (`PRAGMA user_version` migration):
     - Add `config_locked INTEGER NOT NULL DEFAULT 0` to `patients` (so physiotherapist can optionally lock thresholds for strict clinical protocols, while leaving home users free by default).
     - Add `FOREIGN KEY (patient_db_id) REFERENCES patients(id) ON DELETE CASCADE` (or explicitly delete sessions on profile delete + clean UI state) and index `sessions(patient_db_id)`.
     - Propagate `patientDbId` cleanly through `validateExerciseConfig` → `SessionManager` → `generateSessionSummary` → `saveSession`.
     - **Filter patient history by `patientDbId`** (`s.patientDbId === activePatient.id`), with safe fallback ONLY for legacy null rows matching exact code.
     - Keep `patient_code` immutable/unique after creation, or when a name is updated, propagate cleanly (`UPDATE sessions SET patient_name = ? WHERE patient_db_id = ?`).
     - Store `nextCode()` sequence counter persistently (`next_patient_seq` in `app_settings`) initialized above `MAX(id)` and existing codes so deleting `PT-003` **never** recycles `PT-003`.
2. **Idempotent `SessionManager` & Hard Profile-Switch Reset**:
   - Guard `SessionManager.end()` against `IDLE`, `COMPLETED`, and `ENDED_EARLY` so duplicate saves can never happen.
   - Reset `this.latestFeedback` inside `SessionManager.start()` and `SessionManager.reset()`.
   - Preserve `restRemainingSec` accurately when paused during `RESTING` (fix `"0 / Paused"` bug in `RepetitionCounter`).
   - Create a single `resetActiveSessionContext()` in `App.jsx` called on **every** profile switch, patient selection, patient deletion, patient clear, and mode exit:
     - Ends or aborts any running/paused session cleanly
     - Calls `sessionManager.reset()`
     - Clears `liveChartPoints`, `completedSummaryModal`, `patientSessionDetail`, `sessionSnapshot`
   - Fix `activeCfg` in both `PatientExerciseScreen` & `LiveMonitoring`: use `sessionSnapshot.config` **only when `isInProgress`**, otherwise always reflect live `exerciseConfig`!
3. **Fix Async Races & Settings Leaks**:
   - Exclude `doctor_pin`, `active_profile_id`, `next_patient_seq` from `sqliteService.getSettings()` so clearing a PIN never resurrects when saving audio/display toggles.
   - Add startup `isBootstrapping` loading state before allowing `Doctor Access` or `Add Profile` (eliminates startup PIN-bypass and `PT-001` collision races).
   - Add request-ID cancellation guards to async `getSession`, `savePatient`, `deletePatient`, and error banners when `saveSession` or IPC fails (never lose a finished session silently).
   - Wire `setActiveProfileId` safely (optional "Remember last user / Quick resume" badge on Profile Home) and isolate high-frequency `120ms` sensor ticks into a small dedicated hook/context or throttle `liveChartPoints` updates cleanly so static charts & unrelated screens don't re-render 8×/sec.

**Verification Gate 1:** Expand `tests/core.test.js` and `tests/sqlite.test.js` to verify: multi-patient back-to-back sessions never carry over config, double-`end()` produces zero duplicates, deleted patient sequence never recycles codes, `getSettings()` never leaks `doctor_pin`, and paused rest preserves countdown seconds.

---

### Phase 2 — Home-First Patient Experience (`480×320` & `960×640`)
**Goal:** Turn Patient Mode into an empowering, self-sufficient home rehab hub with friendly language.

1. **4-Tab Patient Workspace (`Home`, `Exercise`, `My Plan`, `Progress`)**:
   - **Tab 1 — `PatientHomeTab` (`Home`):**
     - Friendly header (`"Hi, Aarav! • Right Knee"`), **Weekly Activity Streak & Adherence KPIs**, last workout snapshot, current target band + hold/rep summary, clinician/personal notes, **Sensor Readiness Check** (shows live cushion idle kPa & green `"Ready"` or friendly disconnect tip), and prominent **Start Exercise** button.
   - **Tab 2 — `PatientExerciseScreen` (`Exercise`):**
     - Fullscreen-ready live workout with big pressure readout, exact spec color banner (`RED/GREEN/YELLOW/GREY`), target zone bar, **toggleable Live Pressure Chart**, hold/rest timer circle (fixes Rest-Pause `0` bug), clear distinct labels (`Time Left` vs `Reps Left`), two-tap **End** with **Cancel** & 5s auto-reset, and offline guard warning.
     - **Stage 1 Practice / Demo Simulation Drawer (Only when `source === 'simulated'`):** Non-clinical pill `"Practice Mode (Simulated)"` offering a simple **Auto Exercise Demo** toggle and cushion-press slider so home testers can actually complete exercises in Stage 1 without entering Clinician Mode (with every packet & session tagged `isSimulated = true`).
   - **Tab 3 — `PatientPlanTab` (`My Plan`):**
     - Home user can choose safe difficulty presets (**Gentle `15–30 kPa`**, **Standard `20–40 kPa`**, **Progressive `25–45 kPa`**) OR fine-tune thresholds/hold/reps/rest using touch `+ / -` stepper controls (disabled with friendly banner if Clinician Lock is enabled for that profile).
     - Edit **My Profile** (Name, Age with integer validation, Rehab Knee, Badge Colour) and safe self-delete option.
   - **Tab 4 — `PatientProgressTab` (`Progress`):**
     - Summary trend KPIs across the patient's own sessions (Workouts Completed, Avg Adherence %, Avg/Peak kPa), full date+time session list, detailed view (`Reps`, `Successful Holds`, `Avg/Max/Min kPa`, `Duration`, `In Target %`, `Mode`, Chart.js curve, JSON export).
2. **Friendly Home Language & Profile Screen Polish**:
   - Replace `"Doctor Access"` lock jargon on home screen with **`"Physio Setup"`**; add search/filter or scroll cues on Profile Selection when >3 household members; add quit confirmation dialog on exit button; auto-open newly created profile immediately after Step 2 confirmation in `AddProfileWizard`.

**Verification Gate 2:** Component & interactive verification ensuring all 4 Patient tabs fit cleanly inside `480×320` and `960×640`, Stage 1 Demo mode completes a full workout inside Patient Mode without touching Clinician Mode, and `My Plan` presets persist strictly per profile.

---

### Phase 3 — UI Bug Fixes, CSS Overhaul & Clinician Mode Polish
**Goal:** Eliminate every UI, Chart.js, form, PIN keypad, and `480×320` layout defect.

1. **Critical UI & Form Fixes:**
   - **Fix Doctor Banner Colors (`app.css`):** Rename `.color-GREEN/.color-RED/.color-YELLOW/.color-GREY` to lowercase `.color-green/.color-red/.color-yellow/.color-grey` matching `FEEDBACK_COLORS`.
   - **Fix Manual Patient Input (`ExerciseConfiguration.jsx`):** Remove the `check.normalized` round-trip overwrite during typing so spaces in names (`"John Doe"`) work smoothly and `Patient ID` / `Patient Name` stay independent until submit; reset `touched` when changing patients; add `try/catch` + focus on `Save Preset`.
   - **Add `Monitor` Tab (`BottomTabBar.jsx`):** Show all 6 clinician views cleanly (compact 6-icon bottom bar at `480px`, `80px` per tap target, proper `Sliders` icon on `Config`).
   - **Fix `PatientManagement`:** Lock row selection/delete while `sessionPhase` is active, close edit form cleanly if deleting the edited patient, guard against double-tap submits, use compact 2-row card/list layout instead of overflowing 4-column table on `480×320`.
2. **Touch PIN Keypad, Modals & `app.css` Layout Cleanup:**
   - **On-Screen Numeric Keypad (`DoctorPinModal.jsx` + PIN change in `SettingsView.jsx`):** Full `0–9`, Backspace, Clear touch keypad + paste support + `Escape` handling + hash stored PIN + reset/recovery flow (with confirmation).
   - **Fix `SessionSummaryModal` on `480×320`:** Tighter header/footer padding (`max-height: calc(100dvh - 104px)`), empty-readings fallback message (no blank canvas), eliminate `"Name (Name)"` duplicate display.
   - **Fix CSS Syntax & Responsive Scaling (`app.css`):**
     - Fix all invalid `font: 600 ... inherit;` rules to explicit `font-weight` / `font-size` / `line-height` / `font-family: inherit`.
     - Replace rigid `960×640` shell dimensions at `>= 481px` with flexible `100vw × 100dvh` (`min-width: 480px; min-height: 320px`) so resizing/maximizing works smoothly.
     - Enforce `>= 44px` minimum touch targets across all buttons, fix doubled flex+margin spacing, use `minmax(0, 1fr)` grids, remove duplicate `.chart-container`.
3. **Chart, Simulator & Settings Fixes:**
   - **`PressureChart.jsx`:** Default `dataPoints = []`, add `ctx.clip()` in `targetZonePlugin`, handle single-point reference lines cleanly, support historical vs live `aria-label`, downsample very large datasets.
   - **`SimulatorControls.jsx`:** Expand max target to `120 kPa` to match validation, ensure `belowTarget < minPressure` even when `minPressure <= 2`, display live waveform kPa in `Auto Waveform` mode.
   - **`SettingsView.jsx`:** Wire `touchLargeMode` cleanly to `.touch-large`, wire hardware baud/transport notes accurately for Stage 2 BLE (`ESP32-C3` 0–40 kPa + `ESP32-S3`), add save status feedback.

**Verification Gate 3:** Build production bundle (`npm run build:renderer`), run unit/integration tests (`npm test`), and run expanded E2E suite (`npm run test:e2e`) testing all 4 Patient tabs, all 6 Clinician tabs, color banner verification (`getComputedStyle`), cross-patient isolation, code non-reuse on deletion, touch PIN keypad, manual multi-word patient name entry, and zero horizontal/vertical overflow at both `480×320` and `960×640`.

---

## PART 4 — CONFIRMATION BEFORE IMPLEMENTATION

Once you review and confirm this plan, I will execute **Phase 1 → Phase 2 → Phase 3** step by step, running tests at every gate and keeping you updated along the way.
