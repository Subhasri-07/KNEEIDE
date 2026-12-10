const assert = require('node:assert/strict');

module.exports = function attachE2eRunner(mainWindow, app) {
  const consoleErrors = [];

  mainWindow.webContents.on('console-message', (event) => {
    if (event.level === 'error') {
      consoleErrors.push(event.message);
    }
  });

  mainWindow.webContents.on('did-finish-load', async () => {
    try {
      const result = await mainWindow.webContents.executeJavaScript(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitForText = async (text, timeoutMs = 3000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (document.body.textContent.includes(text)) return true;
            await sleep(50);
          }
          return false;
        };
        const clickButtonByText = (text) => {
          const btns = [...document.querySelectorAll('button')];
          const btn = btns.find((b) => b.textContent.includes(text));
          if (!btn) throw new Error('Button not found: ' + text);
          btn.click();
          return btn;
        };
        const clickTab = (label) => {
          const btns = [...document.querySelectorAll('nav button')];
          const btn = btns.find((b) => b.textContent.trim() === label);
          if (!btn) throw new Error('Tab not found: ' + label);
          btn.click();
          return btn;
        };
        const setReactInputValue = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, String(value));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const assertNoHorizontalOverflow = (context) => {
          if (document.documentElement.scrollWidth > window.innerWidth) {
            throw new Error(
              'Horizontal overflow in ' + context + ': ' +
              document.documentElement.scrollWidth + ' > ' + window.innerWidth
            );
          }
        };

        await sleep(350);

        // 0. Verify initial Welcome Screen opens with time-based greeting and tap-anywhere entry
        const dims = { w: window.innerWidth, h: window.innerHeight };
        if (dims.w !== 480 || dims.h !== 320) {
          throw new Error('Unexpected window size: ' + JSON.stringify(dims));
        }
        assertNoHorizontalOverflow('WelcomeScreen');
        const welcomeBtn = document.querySelector('button.welcome-screen');
        if (!welcomeBtn) throw new Error('WelcomeScreen missing on initial load');
        if (
          !welcomeBtn.textContent.includes("Let's do your exercises today") ||
          !welcomeBtn.textContent.includes('Tap anywhere to begin')
        ) {
          throw new Error('WelcomeScreen copy missing expected text');
        }
        welcomeBtn.click();
        await sleep(180);

        // 1. Verify Profile Selection screen loads cleanly in navy theme at 480x320
        assertNoHorizontalOverflow('ProfileSelectionScreen');
        if (!document.body.textContent.includes('Who is exercising today?')) {
          throw new Error('Profile selection screen did not load after tapping Welcome');
        }

        // Verify Aa Large Text toggle works directly from Profile Selection
        const largeTextBtn = document.querySelector('button[aria-label="Toggle extra-large text"]');
        if (!largeTextBtn) throw new Error('Aa Large Text toggle missing');
        largeTextBtn.click();
        await sleep(100);
        if (!document.querySelector('.touch-large')) {
          throw new Error('Aa Large Text toggle did not apply .touch-large class');
        }
        largeTextBtn.click();
        await sleep(80);

        // Verify patient-accessible Wi-Fi & Phone Link modal opens cleanly at 480x320 (Tab 1 + Tab 2 QR)
        const wifiBtn = document.querySelector('button[aria-label="Open Wi-Fi and phone link"]');
        if (!wifiBtn) throw new Error('Wi-Fi & phone link button missing on ProfileSelectionScreen');
        wifiBtn.click();
        await sleep(200);
        assertNoHorizontalOverflow('PatientWifiModal-Tab1');
        setReactInputValue(document.getElementById('wifi-ssid-input'), 'HomeTestWiFi');
        setReactInputValue(document.getElementById('wifi-pass-input'), 'pass1234');
        clickButtonByText('Save ESP32 Wi-Fi');
        if (!(await waitForText('HomeTestWiFi', 3000))) {
          throw new Error('ESP32 Wi-Fi save status missing');
        }
        clickButtonByText('2. Watch on Phone / Laptop');
        await sleep(150);
        clickButtonByText('Get Family Live Code & QR');
        await sleep(250);
        if (!document.querySelector('svg[aria-label="Scan QR code to view live on phone"]')) {
          throw new Error('Phone live QR SVG missing in PatientWifiModal');
        }
        assertNoHorizontalOverflow('PatientWifiModal-Tab2');
        clickButtonByText('Stop Sharing');
        await sleep(150);
        document.querySelector('button[aria-label="Close Wi-Fi setup"]').click();
        await sleep(120);

        // Verify Power confirmation dialog opens and cancels safely without quitting
        const quitBtn = document.querySelector('button[aria-label="Exit application"]');
        if (!quitBtn) throw new Error('Power button missing in header');
        quitBtn.click();
        await sleep(100);
        if (!document.body.textContent.includes('Close App?')) {
          throw new Error('Power confirmation dialog did not open');
        }
        clickButtonByText('Cancel');
        await sleep(80);

        // 2. Household Add Profile wizard creates PT-004 ('Kavya Home', auto-capitalized) without presets
        clickButtonByText('Add Profile');
        await sleep(150);
        assertNoHorizontalOverflow('AddProfileWizard-Step1');
        setReactInputValue(document.getElementById('wiz-name'), 'kavya home');
        setReactInputValue(document.getElementById('wiz-age'), '64');
        clickButtonByText('Left Knee');
        clickButtonByText('Next');
        await sleep(120);
        if (document.body.textContent.includes('Progressive')) {
          throw new Error('Removed 3-tier preset buttons still visible in AddProfileWizard');
        }
        clickButtonByText('Create & Open Home');
        await sleep(300);

        if (!document.body.textContent.includes("Today's exercises") || !document.body.textContent.includes('Hi, Kavya Home!')) {
          throw new Error("Today's exercises home did not appear for newly created household profile");
        }
        if (
          document.body.textContent.includes('kPa') ||
          document.body.textContent.includes('mmHg') ||
          document.body.textContent.includes('Sim Ready') ||
          document.body.textContent.includes('Demo Mode') ||
          document.body.textContent.includes('Adjust Plan') ||
          document.body.textContent.includes('Accuracy')
        ) {
          throw new Error('Patient Home still displays technical kPa/Sim/Accuracy/Adjust Plan labels!');
        }
        if (!document.body.textContent.includes('Knee press') || !document.body.textContent.includes('5 reps • 1 set')) {
          throw new Error('Prescribed Knee press card with reps/sets missing on Patient Home');
        }
        assertNoHorizontalOverflow('Patient-HomeTab');

        // 3. Verify My Routine defaults to locked behind Physio Unlock
        clickTab('My Routine');
        await sleep(150);
        assertNoHorizontalOverflow('Patient-MyRoutine-Locked');
        if (!document.body.textContent.includes('Set by your Physiotherapist')) {
          throw new Error('My Routine is not locked by default with physiotherapist badge');
        }
        if (document.querySelector('button[aria-label="Decrease hold duration"]')) {
          throw new Error('Hold duration stepper should be hidden until Physio Unlock');
        }
        clickButtonByText('Physio Unlock');
        await sleep(150);
        if (!document.body.textContent.includes('Calibrate Gentle Target')) {
          throw new Error('Calibrate Gentle Target missing after Physio Unlock');
        }
        const decHold = document.querySelector('button[aria-label="Decrease hold duration"]');
        const decReps = document.querySelector('button[aria-label="Decrease repetitions"]');
        for (let i = 0; i < 7; i++) decHold.click();
        for (let i = 0; i < 3; i++) decReps.click();
        await sleep(80);
        clickButtonByText('Save Routine');
        await sleep(200);
        if (!document.body.textContent.includes('Routine saved!')) {
          throw new Error('Patient routine save feedback missing');
        }
        clickButtonByText('Lock Routine');
        await sleep(100);

        // 4. Tap Start from Today's exercises -> Pre-Exercise How-To Screen -> Active Vertical Tube Gauge -> Exit Modal
        clickTab('Home');
        await sleep(150);
        if (!document.body.textContent.includes('2 reps • 1 set')) {
          throw new Error('Updated 2 reps volume missing from home card: ' + document.body.textContent);
        }
        clickButtonByText('Start');
        await sleep(180);
        assertNoHorizontalOverflow('Patient-HowToScreen');
        if (
          !document.body.textContent.includes('1. Sit with your leg straight') ||
          !document.body.textContent.includes('2. Put the cushion under your knee') ||
          !document.body.textContent.includes('3. Press your knee down and hold') ||
          !document.querySelector('svg[role="img"]') ||
          !document.body.textContent.includes('Zero Cushion')
        ) {
          throw new Error('Pre-Exercise How-To screen illustration or 3 steps missing');
        }
        if (document.body.textContent.includes('kPa') || document.querySelectorAll('canvas').length > 0) {
          throw new Error('Pre-Exercise How-To screen leaked kPa or canvas waveform');
        }

        // Start Active Workout -> verify vertical target tube gauge & State 1 prompt
        clickButtonByText('Start');
        await sleep(200);
        assertNoHorizontalOverflow('Patient-ActiveVerticalTube');
        if (
          !document.querySelector('.vtube-track') ||
          !document.body.textContent.includes('TARGET') ||
          !document.body.textContent.includes('Rep 1 of 2') ||
          !document.body.textContent.includes('Press down gently') ||
          !document.body.textContent.includes('Fill the bar up to the line')
        ) {
          throw new Error('Vertical Target Tube Gauge, rep counter, or Ready prompt missing');
        }
        if (document.querySelectorAll('.rep-dot').length !== 2) {
          throw new Error('Expected 2 rep progress dots for 2-rep routine');
        }
        if (document.body.textContent.includes('kPa') || document.querySelectorAll('canvas').length > 0) {
          throw new Error('Active Exercise screen leaked kPa numbers or waveform graph!');
        }

        // Tap <- Menu mid-workout -> Exit Confirmation Modal ("Leave this exercise?")
        clickButtonByText('Menu');
        await sleep(150);
        const leaveDlg = document.querySelector('dialog.rehab-dialog.patient-dialog[open]');
        if (!leaveDlg || !leaveDlg.textContent.includes('Leave this exercise?') || !leaveDlg.textContent.includes('Your 0 reps so far will be saved')) {
          throw new Error('Mid-workout Leave confirmation modal missing');
        }
        clickButtonByText('Keep going');
        await sleep(120);
        if (!document.querySelector('.vtube-track')) {
          throw new Error('Keep going did not stay inside active exercise screen');
        }
        clickButtonByText('Menu');
        await sleep(120);
        clickButtonByText('Main menu');
        await sleep(250);

        if (!document.body.textContent.includes("Today's exercises")) {
          throw new Error('Main menu button did not return to home exercises');
        }

        // Verify Progress tab saved the partial workout cleanly with no kPa/% columns
        clickTab('Progress');
        await sleep(180);
        assertNoHorizontalOverflow('Patient-Progress');
        if (!document.body.textContent.includes('My Workouts (1)')) {
          throw new Error('Kavya Home should show 1 saved workout after leaving early');
        }
        if (
          !document.body.textContent.includes('Reps Done') ||
          !document.body.textContent.includes('Stopped Early') ||
          document.body.textContent.includes('Avg kPa') ||
          document.body.textContent.includes('Target %')
        ) {
          throw new Error('Patient Progress table still shows technical kPa/% columns or missing plain status tags');
        }

        // 5. Switch to Aarav Sharma -> verify ZERO cross-patient session/config leakage without kPa
        clickButtonByText('Profiles');
        await sleep(200);
        clickButtonByText('Aarav Sharma');
        await sleep(200);
        if (!document.body.textContent.includes("Today's exercises") || !document.body.textContent.includes('5 reps • 1 set')) {
          throw new Error('Cross-patient config leak or home card missing for Aarav');
        }
        clickTab('Progress');
        await sleep(200);
        if (!document.body.textContent.includes('My Workouts (0)')) {
          throw new Error('Cross-patient session leak: Aarav inherited Kavya workouts!');
        }
        // Quick start & Exit-to-Main-Menu save check for Aarav
        clickTab('Home');
        await sleep(120);
        clickButtonByText('Start');
        await sleep(120);
        clickButtonByText('Start');
        await sleep(150);
        clickButtonByText('Menu');
        await sleep(100);
        clickButtonByText('Main menu');
        await sleep(250);
        clickButtonByText('Profiles');
        await sleep(200);

        // 5. Physio Setup + Salted PIN touch keypad + lazy-loaded tabs
        clickButtonByText('Physio Setup');
        await sleep(250);
        for (const label of ['Profiles', 'Config', 'Monitor', 'History', 'Setup', 'Home']) {
          clickTab(label);
          await sleep(180);
          assertNoHorizontalOverflow('Physio-' + label);
        }

        // Test Wi-Fi Portal toggle + QR pairing generation inside Setup with zero horizontal overflow
        clickTab('Setup');
        await sleep(200);
        clickButtonByText('Enable Wi-Fi Portal');
        await sleep(300);
        clickButtonByText('Pair Caregiver');
        await sleep(200);
        if (!document.querySelector('svg[aria-label="Scan QR code to open Wi-Fi portal"]')) {
          throw new Error('QR code SVG did not render in Wi-Fi Sharing panel');
        }
        assertNoHorizontalOverflow('Physio-Setup-WithWifiQR');
        clickButtonByText('Turn Off Wi-Fi Portal');
        await sleep(200);

        setReactInputValue(document.getElementById('setting-doctor-pin'), '4321');
        clickButtonByText('Save PIN');
        await sleep(250);
        clickButtonByText('← Profiles');
        await sleep(180);
        clickButtonByText('Physio Setup');
        await sleep(180);
        for (const digit of ['4', '3', '2', '1']) {
          const key = [...document.querySelectorAll('.pin-key-btn')].find((b) => b.textContent.trim() === digit);
          if (!key) throw new Error('Touch keypad digit missing: ' + digit);
          key.click();
        }
        await sleep(400);
        if (!document.body.textContent.includes('Quick Setup Actions')) {
          throw new Error('Touch PIN keypad failed to unlock Physio Setup');
        }
        clickTab('Setup');
        await sleep(200);
        clickButtonByText('Clear PIN');
        await sleep(100);
        clickButtonByText('Confirm Clear PIN?');
        await sleep(200);

        // 6. Test Config validation (40 kPa sensor ceiling) + Meera 2-rep completion
        clickTab('Config');
        await sleep(200);
        const sel = document.getElementById('cfg-patientSelect');
        sel.value = '';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(120);
        const nameInput = document.getElementById('cfg-patientName');
        setReactInputValue(nameInput, 'John ');
        await sleep(80);
        if (document.getElementById('cfg-patientName').value !== 'John ') {
          throw new Error('ExerciseConfiguration stripped trailing space during manual name entry!');
        }

        const meeraOpt = [...sel.options].find((o) => o.textContent.includes('Meera Nair'));
        sel.value = meeraOpt.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(150);

        // Exceed 40 kPa hardware ceiling -> validation blocks cleanly
        setReactInputValue(document.getElementById('cfg-maxPressure'), '55');
        clickButtonByText('Start Session');
        await sleep(150);
        if (!document.body.textContent.includes('pad sensor limit')) {
          throw new Error('40 kPa hardware sensor cap validation error missing');
        }

        setReactInputValue(document.getElementById('cfg-minPressure'), '16');
        setReactInputValue(document.getElementById('cfg-maxPressure'), '30');
        setReactInputValue(document.getElementById('cfg-holdDurationSec'), '1');
        setReactInputValue(document.getElementById('cfg-repetitions'), '2');
        setReactInputValue(document.getElementById('cfg-restDurationSec'), '1');
        setReactInputValue(document.getElementById('cfg-sessionDurationSec'), '60');
        await sleep(100);
        clickButtonByText('Save Preset');
        await sleep(150);
        clickButtonByText('Start Session');
        await sleep(250);
        assertNoHorizontalOverflow('Physio-Monitor');

        const instantCheckbox = [...document.querySelectorAll('input[type="checkbox"]')].find((cb) =>
          cb.parentElement?.textContent?.includes('Instant step response')
        );
        if (instantCheckbox && !instantCheckbox.checked) instantCheckbox.click();

        const banner = document.querySelector('.feedback-banner');
        clickButtonByText('Below (');
        await sleep(200);
        if (!document.body.textContent.includes('Apply more pressure.')) throw new Error('RED feedback text missing');
        const redBg = getComputedStyle(banner).backgroundColor;

        clickButtonByText('Above (');
        await sleep(200);
        if (!document.body.textContent.includes('Reduce pressure.')) throw new Error('YELLOW feedback text missing');
        const yellowBg = getComputedStyle(banner).backgroundColor;
        if (yellowBg === redBg) throw new Error('YELLOW banner color did not change from RED');

        clickButtonByText('Disconnect');
        await sleep(200);
        if (!document.body.textContent.includes('Check sensor connection.')) throw new Error('GREY text missing');
        if (!document.querySelector('.pressure-number')?.textContent?.includes('---')) {
          throw new Error('Disconnected pressure readout did not show ---');
        }

        clickButtonByText('Reconnect');
        await sleep(200);
        clickButtonByText('Inside (');
        await sleep(200);
        if (!document.body.textContent.includes('Good! Hold this pressure.')) throw new Error('GREEN text missing');
        const greenBg = getComputedStyle(banner).backgroundColor;
        if (greenBg === redBg || greenBg === yellowBg) throw new Error('GREEN banner color did not change');

        // Complete 2 reps (1s + 1s + 1s + buffer)
        await sleep(3800);

        const dialog = document.querySelector('dialog.rehab-dialog[open]');
        if (!dialog) throw new Error('Physio SessionSummaryModal did not open');

        clickButtonByText('View in Session History');
        await sleep(250);
        assertNoHorizontalOverflow('Physio-History');
        if (!document.body.textContent.includes('Session Summary Report')) {
          throw new Error('Session History report missing');
        }
        const aaravRows = [...document.querySelectorAll('tbody tr')].filter((r) => r.textContent.includes('Aarav Sharma'));
        if (aaravRows.length !== 1) {
          throw new Error('Expected 1 session for Aarav Sharma (duplicate save bug!), found ' + aaravRows.length);
        }

        // 7. Delete Kavya Home (PT-004) & verify next code never recycles PT-004 -> becomes PT-005
        clickTab('Profiles');
        await sleep(200);
        const delBtn = document.querySelector('button[aria-label="Delete Kavya Home"]');
        if (!delBtn) throw new Error('Delete button for Kavya Home missing');
        delBtn.click();
        await sleep(100);
        clickButtonByText('Confirm Delete');
        await sleep(200);
        clickButtonByText('Add Patient');
        await sleep(150);
        const newCode = document.getElementById('patient-code').value;
        if (newCode !== 'PT-005') {
          throw new Error('Deleted patient code PT-004 was recycled! Got: ' + newCode);
        }

        const canvasCount = document.querySelectorAll('canvas').length;
        return { ok: true, dims, newCode, redBg, greenBg, canvasCount };
      })()`);

      assert.equal(result.ok, true);
      assert.equal(consoleErrors.length, 0, `Renderer console errors: ${consoleErrors.join('; ')}`);
      console.log('E2E_VERIFICATION_PASSED', JSON.stringify(result));
      app.quit();
    } catch (err) {
      console.error('E2E_VERIFICATION_FAILED:', err);
      app.exit(1);
    }
  });
};
