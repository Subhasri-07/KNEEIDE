const { app, BrowserWindow, Notification, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { SqliteService } = require('./database/sqliteService.cjs');
const { HardwareSensorBridge } = require('./sensor/hardwareSensorBridge.cjs');
const { WifiPortalServer } = require('./server/wifiPortalServer.cjs');
const { getHostWifiStatus, scanWifiNetworks } = require('./sensor/wifiScanner.cjs');

let mainWindow = null;
let sqliteService = null;
let wifiPortal = null;
let dbBootError = null;
let isQuitting = false;
let pendingBleCallback = null;
let hwAutoScanTimer = null;
let hwScanBusy = false;
let autoConnectPaused = false;
const hardwareBridge = new HardwareSensorBridge();

// Rate-limiting guard for Doctor PIN verification (5 failed attempts -> 30s lock)
let failedPinAttempts = 0;
let pinLockedUntilMs = 0;

function appendAppLog(level, message) {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, 'app.log');
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) {
      fs.renameSync(logFile, path.join(logDir, 'app.prev.log'));
    }
    const line = `[${new Date().toISOString()}] [${level}] ${String(message)}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // Logging must never throw inside error handler
  }
}

process.on('uncaughtException', (err) => {
  appendAppLog('ERROR', `uncaughtException: ${err?.stack || err}`);
});
process.on('unhandledRejection', (reason) => {
  appendAppLog('ERROR', `unhandledRejection: ${reason?.stack || reason}`);
});

function getDbPath() {
  return process.env.KNEE_REHAB_DB_PATH || path.join(app.getPath('userData'), 'knee-rehab.db');
}

function createWindow() {
  const isSmokeTest = process.argv.includes('--smoke-test');
  const isE2eTest = process.argv.includes('--e2e-test');
  const devWindow = process.argv.includes('--dev-window');
  const w = devWindow ? 960 : 480;
  const h = devWindow ? 640 : 320;

  mainWindow = new BrowserWindow({
    width: w,
    height: h,
    minWidth: w,
    minHeight: h,
    maxWidth: devWindow ? 1920 : 480,
    maxHeight: devWindow ? 1080 : 320,
    resizable: devWindow,
    frame: false,
    show: !(isSmokeTest || isE2eTest),
    title: 'KneeRehab Pro',
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Block untrusted popups and external redirects
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isAllowed =
      (devUrl && targetUrl.startsWith(devUrl)) || targetUrl.startsWith('file://');
    if (!isAllowed) {
      event.preventDefault();
      appendAppLog('WARN', `Blocked external navigation to: ${targetUrl}`);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    appendAppLog('ERROR', `Renderer crashed: ${JSON.stringify(details)}`);
    if (!isQuitting && !isE2eTest && !isSmokeTest && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  if (isE2eTest) {
    setTimeout(() => {
      console.error('E2E_TIMEOUT_ABORT');
      process.exitCode = 1;
      app.quit();
    }, 45000).unref();
    require('./e2eRunner.cjs')(mainWindow, app);
  } else if (isSmokeTest) {
    setTimeout(() => {
      console.error('SMOKE_TIMEOUT_ABORT');
      process.exitCode = 1;
      app.quit();
    }, 15000).unref();
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        const title = await mainWindow.webContents.executeJavaScript('document.title');
        const rootLen = await mainWindow.webContents.executeJavaScript(
          'document.getElementById("root")?.innerHTML?.length || 0'
        );
        console.log('SMOKE_TEST_OK', JSON.stringify({ title, rootLen, dbPath: getDbPath() }));
      } catch (err) {
        console.error('SMOKE_TEST_FAIL', err);
        process.exitCode = 1;
      } finally {
        app.quit();
      }
    });
  }

  mainWindow.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    pendingBleCallback = callback;
    const match = deviceList.find((d) => /kneeflex/i.test(d.deviceName || ''));
    if (match) {
      pendingBleCallback = null;
      callback(match.deviceId);
    }
  });

  mainWindow.on('closed', () => {
    if (typeof pendingBleCallback === 'function') {
      const cb = pendingBleCallback;
      pendingBleCallback = null;
      try {
        cb('');
      } catch {
        // Ignore already-settled Web Bluetooth callback
      }
    }
    mainWindow = null;
  });
}

function withDb(fn, fallback = null) {
  if (!sqliteService) {
    if (isQuitting) return fallback;
    throw new Error(dbBootError || 'Local database is unavailable.');
  }
  return fn(sqliteService);
}

function assertObject(val, label) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`Invalid ${label} payload.`);
  }
}

function registerIpcHandlers() {
  hardwareBridge.onPacket((packet) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('hardware:packet', packet);
    }
  });

  ipcMain.handle('app:getInfo', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    userDataPath: app.getPath('userData'),
    dbPath: getDbPath(),
    logPath: path.join(app.getPath('userData'), 'logs', 'app.log'),
    dbBootError,
    devWindow: process.argv.includes('--dev-window'),
  }));
  ipcMain.handle('app:quit', () => {
    app.quit();
  });
  ipcMain.handle('app:setWindowSize', (_e, mode) => {
    if (!mainWindow || mainWindow.isDestroyed() || process.argv.includes('--e2e-test')) {
      return { width: 480, height: 320 };
    }
    const desktop = mode === 'desktop';
    const w = desktop ? 960 : 480;
    const h = desktop ? 640 : 320;
    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(480, 320);
    mainWindow.setMaximumSize(1920, 1080);
    mainWindow.setSize(w, h, true);
    mainWindow.setResizable(desktop);
    if (!desktop) {
      mainWindow.setMinimumSize(480, 320);
      mainWindow.setMaximumSize(480, 320);
    }
    mainWindow.center();
    return { width: w, height: h, desktop };
  });

  ipcMain.handle('patients:list', () => withDb((db) => db.listPatients(), []));
  ipcMain.handle('patients:nextCode', () => withDb((db) => db.getNextPatientCode(), 'PT-001'));
  ipcMain.handle('patients:save', (_e, patient) => {
    assertObject(patient, 'patient');
    return withDb((db) => db.savePatient(patient));
  });
  ipcMain.handle('patients:saveConfig', (_e, payload) => {
    assertObject(payload, 'exercise config');
    if (!payload.patientDbId || !payload.config) {
      throw new Error('Missing patientDbId or exercise config payload.');
    }
    return withDb((db) => db.savePatientExerciseConfig(payload.patientDbId, payload.config));
  });
  ipcMain.handle('patients:delete', (_e, patientId) => {
    const id = Number(patientId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid patient ID for deletion.');
    }
    return withDb((db) => db.deletePatient(id));
  });

  ipcMain.handle('sessions:list', (_e, limit) => withDb((db) => db.listSessions(limit), []));
  ipcMain.handle('sessions:get', (_e, sessionId) => {
    const id = Number(sessionId);
    if (!Number.isInteger(id) || id <= 0) return null;
    return withDb((db) => db.getSessionById(id));
  });
  ipcMain.handle('sessions:save', (_e, summary) => {
    assertObject(summary, 'session summary');
    return withDb((db) => db.saveSession(summary));
  });
  ipcMain.handle('sessions:setPainRating', (_e, payload) => {
    assertObject(payload, 'pain rating payload');
    return withDb((db) => db.setSessionPainRating(payload.sessionId, payload.painRating));
  });

  ipcMain.handle('settings:get', () => withDb((db) => db.getSettings(), {}));
  ipcMain.handle('settings:save', (_e, settingsObj) => {
    assertObject(settingsObj, 'settings');
    return withDb((db) => db.saveSettings(settingsObj), {});
  });

  ipcMain.handle('settings:hasDoctorPin', () => withDb((db) => db.hasDoctorPin(), false));
  ipcMain.handle('settings:verifyDoctorPin', (_e, pin) => {
    const now = Date.now();
    if (now < pinLockedUntilMs) {
      const waitSec = Math.ceil((pinLockedUntilMs - now) / 1000);
      return { ok: false, lockedSec: waitSec, error: `Too many wrong attempts. Wait ${waitSec}s.` };
    }
    const clean = String(pin ?? '').trim();
    if (!/^\d{4}$/.test(clean)) {
      return { ok: false, lockedSec: 0, error: 'Enter a 4-digit PIN.' };
    }
    const matched = withDb((db) => db.verifyDoctorPin(clean), false);
    if (matched) {
      failedPinAttempts = 0;
      pinLockedUntilMs = 0;
      return { ok: true, lockedSec: 0 };
    }
    failedPinAttempts += 1;
    if (failedPinAttempts >= 5) {
      pinLockedUntilMs = now + 30000;
      failedPinAttempts = 0;
      return { ok: false, lockedSec: 30, error: 'Too many wrong attempts. Wait 30s.' };
    }
    return {
      ok: false,
      lockedSec: 0,
      error: `Incorrect PIN (${5 - failedPinAttempts} tries left).`,
    };
  });
  ipcMain.handle('settings:setDoctorPin', (_e, pin) => {
    failedPinAttempts = 0;
    pinLockedUntilMs = 0;
    return withDb((db) => db.setDoctorPin(pin), false);
  });
  ipcMain.handle('settings:getRecoveryCode', () => withDb((db) => db.getRecoveryCode(), null));
  ipcMain.handle('settings:resetPinWithRecovery', (_e, code) =>
    withDb((db) => {
      const res = db.resetDoctorPinWithRecovery(code);
      if (res.ok) {
        failedPinAttempts = 0;
        pinLockedUntilMs = 0;
      }
      return res;
    })
  );

  ipcMain.handle('settings:getActiveProfile', () => withDb((db) => db.getActiveProfileId(), null));
  ipcMain.handle('settings:setActiveProfile', (_e, id) =>
    withDb((db) => db.setActiveProfileId(id), null)
  );

  ipcMain.handle('export:saveFile', async (_e, { defaultName, content, filters }) => {
    if (typeof content !== 'string') throw new Error('Export content must be text.');
    const safeDefault = String(defaultName || 'kneerehab-export.txt').replace(/[\\/:*?"<>|]/g, '_');
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('documents'), safeDefault),
      filters: Array.isArray(filters) ? filters : undefined,
    });
    if (result.canceled || !result.filePath) {
      return { saved: false, canceled: true };
    }
    fs.writeFileSync(result.filePath, content, 'utf8');
    return { saved: true, canceled: false, filePath: result.filePath };
  });

  ipcMain.handle('backup:export', async () => {
    const snapshot = withDb((db) => db.exportBackupSnapshot());
    const dateTag = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('documents'), `kneerehab-backup-${dateTag}.json`),
      filters: [{ name: 'KneeRehab Backup (JSON)', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { saved: false, canceled: true };
    }
    fs.writeFileSync(result.filePath, JSON.stringify(snapshot, null, 2), 'utf8');
    return {
      saved: true,
      canceled: false,
      filePath: result.filePath,
      patientsCount: snapshot.patients.length,
      sessionsCount: snapshot.sessions.length,
    };
  });

  ipcMain.handle('backup:restore', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'KneeRehab Backup (JSON)', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths?.[0]) {
      return { restored: false, canceled: true };
    }
    const raw = fs.readFileSync(result.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw);
    const summary = withDb((db) => db.restoreBackupSnapshot(parsed));
    return { restored: true, canceled: false, ...summary };
  });

  ipcMain.handle('system:notify', (_e, { title, body }) => {
    try {
      if (Notification.isSupported()) {
        new Notification({
          title: String(title || 'KneeRehab Reminder').slice(0, 80),
          body: String(body || '').slice(0, 200),
          silent: false,
        }).show();
        return { shown: true };
      }
    } catch {
      // Ignore notification errors on unsupported headless hosts
    }
    return { shown: false };
  });

  ipcMain.handle('hardware:getStatus', () => hardwareBridge.getStatus());
  ipcMain.handle('hardware:listPorts', () => hardwareBridge.listAvailablePorts());
  ipcMain.handle('hardware:connect', (_e, cfg) => {
    autoConnectPaused = false;
    return hardwareBridge.connect(cfg);
  });
  ipcMain.handle('hardware:disconnect', () => {
    autoConnectPaused = true;
    return hardwareBridge.disconnect();
  });
  ipcMain.handle('hardware:configure', (_e, cfg) => hardwareBridge.setConfig(cfg));
  ipcMain.handle('hardware:ingestPacket', (_e, req) => {
    assertObject(req, 'hardware ingest request');
    assertObject(req.payload, 'hardware packet');
    autoConnectPaused = false;
    return hardwareBridge.ingestExternalPacket(req.payload, {
      transport: req.transport || 'ble',
      deviceName: req.deviceName || '',
    });
  });
  ipcMain.handle('hardware:setBleState', (_e, stateObj) => {
    assertObject(stateObj, 'BLE state');
    if (stateObj.connected) autoConnectPaused = false;
    return hardwareBridge.setExternalTransportState(stateObj);
  });
  ipcMain.handle('hardware:cancelBleScan', () => {
    if (typeof pendingBleCallback === 'function') {
      const cb = pendingBleCallback;
      pendingBleCallback = null;
      try {
        cb('');
      } catch {
        // Ignore already-settled Web Bluetooth callback
      }
    }
    return { canceled: true };
  });

  // Wi-Fi Caregiver & Doctor Portal controls
  ipcMain.handle('patients:setShareRemote', (_e, { patientId, enabled }) =>
    withDb((db) => db.setPatientShareRemote(patientId, enabled))
  );
  ipcMain.handle('patients:applyPendingConfig', (_e, patientId) =>
    withDb((db) => db.applyPendingPatientConfig(patientId))
  );
  ipcMain.handle('patients:dismissPendingConfig', (_e, patientId) =>
    withDb((db) => db.dismissPendingPatientConfig(patientId))
  );

  ipcMain.handle('portal:getStatus', () => {
    if (!wifiPortal) return { running: false, urls: [], tokens: [], logs: [], syncQueue: { pendingCount: 0, syncedCount: 0 } };
    return wifiPortal.getStatus();
  });
  ipcMain.handle('portal:start', async () => {
    if (!wifiPortal) throw new Error('Wi-Fi portal unavailable.');
    return wifiPortal.start(4321);
  });
  ipcMain.handle('portal:stop', async () => {
    if (!wifiPortal) return { running: false, urls: [], tokens: [], logs: [] };
    return wifiPortal.stop();
  });
  ipcMain.handle('portal:createPairCode', (_e, payload) => {
    if (!wifiPortal) throw new Error('Wi-Fi portal unavailable.');
    assertObject(payload || {}, 'pairing request');
    return wifiPortal.createPairingCode(payload || {});
  });
  ipcMain.handle('portal:clearPairCode', () =>
    wifiPortal ? wifiPortal.clearPairingCode() : null
  );
  ipcMain.handle('portal:revokeToken', (_e, tokenId) => {
    if (!wifiPortal) return null;
    wifiPortal.revokeSingleToken(tokenId);
    return wifiPortal.getStatus();
  });
  ipcMain.handle('portal:revokeAll', () => {
    if (!wifiPortal) return null;
    wifiPortal.revokeAllTokensAndDropStreams();
    return wifiPortal.getStatus();
  });
  ipcMain.handle('portal:openLocalBrowser', async (_e, pairCode) => {
    if (!wifiPortal || !wifiPortal.running || !wifiPortal.port) {
      throw new Error('Enable Live Wi-Fi Sharing first.');
    }
    const cleanPair = String(pairCode || '').replace(/\D/g, '').slice(0, 6);
    const localUrl = `http://127.0.0.1:${wifiPortal.port}/portal.html${cleanPair ? `?pair=${cleanPair}` : ''}`;
    await shell.openExternal(localUrl);
    return { opened: true, url: localUrl };
  });
  ipcMain.handle('wifi:getStatus', async () => {
    const hostWifi = await getHostWifiStatus();
    const esp32Config = withDb((db) => db.getEsp32WifiConfig(), { ssid: '', passwordSaved: false, updatedAt: null });
    return { hostWifi, esp32Config };
  });
  ipcMain.handle('wifi:scan', () => scanWifiNetworks());
  ipcMain.handle('wifi:saveEsp32Config', async (_e, payload) => {
    assertObject(payload, 'wifi config');
    const saved = withDb((db) => db.saveEsp32WifiConfig(payload));
    const hostWifi = await getHostWifiStatus();
    return { ok: true, esp32Config: saved, hostWifi };
  });
  ipcMain.on('portal:telemetry', (_e, frame) => {
    if (wifiPortal && wifiPortal.running) {
      wifiPortal.broadcastTelemetry(frame);
    }
  });
}

async function attemptAutoConnectHardware() {
  if (
    isQuitting ||
    hwScanBusy ||
    autoConnectPaused ||
    process.argv.includes('--e2e-test') ||
    process.argv.includes('--smoke-test')
  ) {
    return;
  }
  const cur = hardwareBridge.getStatus();
  if (cur.connected && !cur.simulatedFallback) return;
  hwScanBusy = true;
  try {
    const savedBaud = Number(sqliteService?.getSettings?.()?.serialBaudRate) || 115200;
    const ports = await hardwareBridge.findEsp32SerialPorts();
    if (ports.length > 0) {
      const serialRes = await hardwareBridge.connect({
        transport: 'serial',
        portPath: ports[0].port,
        baudRate: savedBaud,
      });
      if (serialRes?.ok) return;
    }
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
      await mainWindow.webContents.executeJavaScript(
        'window.__kneeAutoConnectBle ? window.__kneeAutoConnectBle() : null',
        true
      );
    }
  } catch {
    // Retry on next cycle if hardware isn't powered/advertising yet
  } finally {
    hwScanBusy = false;
  }
}

app.whenReady().then(async () => {
  try {
    sqliteService = new SqliteService(getDbPath());
    wifiPortal = new WifiPortalServer({
      sqliteService,
      distDir: path.join(__dirname, '..', 'dist'),
      onPlanQueued: (patient) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('portal:planQueued', patient);
        }
      },
      onActivity: () => {
        if (mainWindow && !mainWindow.isDestroyed() && wifiPortal) {
          mainWindow.webContents.send('portal:statusChanged', wifiPortal.getStatus());
        }
      },
    });
    const saved = sqliteService.getSettings();
    if (saved.wifiSharingEnabled && !process.argv.includes('--e2e-test') && !process.argv.includes('--smoke-test')) {
      wifiPortal.start(4321).catch((e) => appendAppLog('WARN', `Portal auto-start skipped: ${e?.message}`));
    }
  } catch (err) {
    dbBootError = err?.message || 'Failed to initialize local SQLite database.';
    appendAppLog('ERROR', `SQLite init error: ${err?.stack || err}`);
  }
  registerIpcHandlers();
  createWindow();

  if (!process.argv.includes('--e2e-test') && !process.argv.includes('--smoke-test')) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          attemptAutoConnectHardware().catch(() => {});
        }, 900).unref();
      });
    }
    hwAutoScanTimer = setInterval(() => {
      attemptAutoConnectHardware().catch(() => {});
    }, 10000);
    hwAutoScanTimer.unref();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  isQuitting = true;
  if (hwAutoScanTimer) {
    clearInterval(hwAutoScanTimer);
    hwAutoScanTimer = null;
  }
  hardwareBridge.disconnect();
  if (wifiPortal) {
    wifiPortal.stop().catch(() => {});
  }
  if (sqliteService) {
    sqliteService.close();
    sqliteService = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
