import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  BluetoothSearching,
  CheckCircle2,
  Cpu,
  DatabaseBackup,
  Eye,
  EyeOff,
  Globe,
  Hand,
  KeyRound,
  Keyboard,
  Lock,
  MessageSquareText,
  Sliders,
  Upload,
  Volume2,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../../core/i18n/translations.js';
import { connectPreferredHardwarePad, disconnectBlePad } from '../../services/blePadClient.js';
import TouchKeyboardModal from '../common/TouchKeyboardModal.jsx';
import WifiSharingPanel from './WifiSharingPanel.jsx';

export default function SettingsView({
  settings,
  appInfo,
  hardwareStatus,
  hasDoctorPin,
  portalStatus,
  patients = [],
  onUpdateSettings,
  onSetDoctorPin,
  onGetRecoveryCode,
  onConfigureHardware,
  onConnectHardware,
  onDisconnectHardware,
  onRefreshHardwareStatus,
  onExportBackup,
  onRestoreBackup,
  onToggleWifiSharing,
  onTogglePatientShare,
  onCreatePairCode,
  onClearPairCode,
  onRevokeToken,
  onRevokeAllTokens,
  onSetWindowSize,
}) {
  const [pinDraft, setPinDraft] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [confirmClearPin, setConfirmClearPin] = useState(false);
  const [pinMsg, setPinMsg] = useState('');
  const [pinError, setPinError] = useState('');

  const [recoveryCode, setRecoveryCode] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);

  const [prefMsg, setPrefMsg] = useState('');
  const [prefError, setPrefError] = useState('');
  const [hwTestMsg, setHwTestMsg] = useState('');
  const [esp32Host, setEsp32Host] = useState(hardwareStatus?.hostUrl || '');
  const [hwConnecting, setHwConnecting] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');
  const [backupErr, setBackupErr] = useState('');
  const [confirmRestore, setConfirmRestore] = useState(false);

  const [pinOskTarget, setPinOskTarget] = useState(null); // null | 'pin' | 'confirm'

  useEffect(() => {
    if (hardwareStatus?.hostUrl && !esp32Host) {
      setEsp32Host(hardwareStatus.hostUrl);
    }
  }, [hardwareStatus?.hostUrl, esp32Host]);

  useEffect(() => {
    if (!hardwareStatus?.connected) return undefined;
    const timer = setInterval(() => {
      onRefreshHardwareStatus?.().catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [hardwareStatus?.connected, hardwareStatus?.transport, onRefreshHardwareStatus]);

  useEffect(() => {
    let mounted = true;
    onGetRecoveryCode?.().then((code) => {
      if (mounted && code) setRecoveryCode(code);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [onGetRecoveryCode]);

  async function handleSavePin(e) {
    e.preventDefault();
    const cleaned = pinDraft.trim();
    if (!/^\d{4}$/.test(cleaned)) {
      setPinError('Physio PIN must be exactly 4 digits.');
      setPinMsg('');
      return;
    }
    if (pinConfirm !== '' && pinConfirm !== cleaned) {
      setPinError('PIN confirmation does not match.');
      setPinMsg('');
      return;
    }
    try {
      await onSetDoctorPin?.(cleaned);
      setPinDraft('');
      setPinConfirm('');
      setPinError('');
      setConfirmClearPin(false);
      setPinMsg('Physio Setup PIN updated (scrypt hashed).');
    } catch (err) {
      setPinError(err?.message || 'Failed to update PIN.');
    }
  }

  async function handleClearPinTap() {
    if (!confirmClearPin) {
      setConfirmClearPin(true);
      setTimeout(() => setConfirmClearPin(false), 5000);
      return;
    }
    try {
      await onSetDoctorPin?.(null);
      setPinDraft('');
      setPinConfirm('');
      setPinError('');
      setConfirmClearPin(false);
      setPinMsg('Physio Setup PIN removed (open access enabled).');
    } catch (err) {
      setPinError(err?.message || 'Failed to remove PIN.');
    }
  }

  async function handleSettingPatch(patch, label) {
    setPrefError('');
    try {
      await onUpdateSettings(patch);
      if (patch.serialBaudRate && onConfigureHardware) {
        await onConfigureHardware({ baudRate: patch.serialBaudRate });
      }
      if (patch.sensorSource === 'simulated' && onDisconnectHardware) {
        await disconnectBlePad();
        await onDisconnectHardware();
        setHwTestMsg('Switched to Stage 1 Simulated Sensor.');
      }
      setPrefMsg(`${label} saved.`);
      setTimeout(() => setPrefMsg(''), 3000);
    } catch (err) {
      setPrefError(err?.message || 'Failed to save setting.');
    }
  }

  async function handleScanHardware() {
    if (hwConnecting) return;
    setHwConnecting(true);
    setHwTestMsg('Scanning BLE ("KneeFlex-Pad-C3") & USB Serial...');
    try {
      const res = await connectPreferredHardwarePad({ baudRate: settings.serialBaudRate });
      if (res?.ok && settings.sensorSource !== 'hardware') {
        await onUpdateSettings?.({ sensorSource: 'hardware' });
      }
      await onRefreshHardwareStatus?.();
      setHwTestMsg(res?.message || 'No ESP32-C3 pad detected.');
    } catch (err) {
      setHwTestMsg(err?.message || 'Hardware scan failed.');
    } finally {
      setHwConnecting(false);
    }
  }

  async function handleConnectUsbSerial() {
    if (hwConnecting) return;
    setHwConnecting(true);
    setHwTestMsg('Connecting to ESP32-C3 over USB Serial...');
    try {
      await disconnectBlePad();
      const res = await onConnectHardware?.({
        transport: 'serial',
        baudRate: settings.serialBaudRate,
      });
      if (res?.ok && settings.sensorSource !== 'hardware') {
        await onUpdateSettings?.({ sensorSource: 'hardware' });
      }
      setHwTestMsg(res?.status?.message || (res?.ok ? 'ESP32-C3 USB Serial connected.' : 'No ESP32 USB port detected.'));
    } catch (err) {
      setHwTestMsg(err?.message || 'USB Serial connection failed.');
    } finally {
      setHwConnecting(false);
    }
  }

  async function handleConnectEsp32Wifi() {
    const target = esp32Host.trim();
    if (!target) {
      setHwTestMsg('Enter the ESP32 IP printed on Serial Monitor (e.g. 192.168.43.120).');
      return;
    }
    setHwConnecting(true);
    setHwTestMsg(`Connecting to ESP32 Wi-Fi node (${target})...`);
    try {
      await disconnectBlePad();
      const res = await onConnectHardware?.({
        transport: 'wifi',
        hostUrl: target,
        baudRate: settings.serialBaudRate,
      });
      if (res?.ok && settings.sensorSource !== 'hardware') {
        await onUpdateSettings?.({ sensorSource: 'hardware' });
      }
      setHwTestMsg(res?.status?.message || (res?.ok ? 'ESP32 Wi-Fi connected.' : 'Unable to reach ESP32.'));
    } catch (err) {
      setHwTestMsg(err?.message || 'ESP32 Wi-Fi connection failed.');
    } finally {
      setHwConnecting(false);
    }
  }

  async function handleDisconnectEsp32() {
    try {
      await disconnectBlePad();
      const status = await onDisconnectHardware?.();
      setHwTestMsg(status?.message || 'ESP32 hardware bridge disconnected.');
    } catch (err) {
      setHwTestMsg(err?.message || 'Failed to disconnect.');
    }
  }

  async function handleExportBackupClick() {
    setBackupErr('');
    setBackupMsg('');
    try {
      const res = await onExportBackup?.();
      if (res?.saved) {
        setBackupMsg(`Backed up ${res.patientsCount} profiles & ${res.sessionsCount} sessions.`);
      }
    } catch (err) {
      setBackupErr(err?.message || 'Backup export failed.');
    }
  }

  async function handleRestoreBackupTap() {
    if (!confirmRestore) {
      setConfirmRestore(true);
      setTimeout(() => setConfirmRestore(false), 5000);
      return;
    }
    setConfirmRestore(false);
    setBackupErr('');
    setBackupMsg('');
    try {
      const res = await onRestoreBackup?.();
      if (res?.restored) {
        setBackupMsg(`Restored ${res.patientsCount} profiles & ${res.sessionsCount} sessions.`);
      }
    } catch (err) {
      setBackupErr(err?.message || 'Restore failed.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {/* Physio Setup PIN Security */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Lock size={15} aria-hidden="true" />
            Physio Setup PIN Lock
          </h2>
          <span className={`badge ${hasDoctorPin ? 'badge-active' : 'badge-idle'}`}>
            {hasDoctorPin ? 'PIN Set' : 'No PIN'}
          </span>
        </div>

        <form onSubmit={handleSavePin} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="setting-doctor-pin">New 4-Digit PIN</label>
              <div className="input-with-osk">
                <input
                  id="setting-doctor-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pinDraft}
                  onClick={() => setPinOskTarget('pin')}
                  onChange={(e) => {
                    setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setPinError('');
                    setPinMsg('');
                  }}
                  placeholder="e.g. 1234"
                />
                <button
                  type="button"
                  className="osk-trigger-btn"
                  onClick={() => setPinOskTarget('pin')}
                  aria-label="Touch keypad for new PIN"
                >
                  <Keyboard size={15} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="field">
              <label htmlFor="setting-doctor-pin-confirm">Confirm PIN (optional)</label>
              <div className="input-with-osk">
                <input
                  id="setting-doctor-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pinConfirm}
                  onClick={() => setPinOskTarget('confirm')}
                  onChange={(e) => {
                    setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setPinError('');
                  }}
                  placeholder="Repeat 4 digits"
                />
                <button
                  type="button"
                  className="osk-trigger-btn"
                  onClick={() => setPinOskTarget('confirm')}
                  aria-label="Touch keypad to confirm PIN"
                >
                  <Keyboard size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div className="btn-row">
            <button type="submit" className="btn btn-primary btn-sm">
              Save PIN
            </button>
            {hasDoctorPin && (
              <>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleClearPinTap}
                >
                  {confirmClearPin ? 'Confirm Clear PIN?' : 'Clear PIN'}
                </button>
                {confirmClearPin && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setConfirmClearPin(false)}
                  >
                    Cancel
                  </button>
                )}
              </>
            )}
          </div>
        </form>

        {recoveryCode && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '6px 8px', background: '#f8fafc', borderRadius: '6px', border: '1px solid var(--border-light)', fontSize: 'var(--font-xs)' }}>
            <span>
              <KeyRound size={12} aria-hidden="true" style={{ verticalAlign: 'text-bottom' }} />{' '}
              PIN Recovery Key: <strong>{showRecovery ? recoveryCode : '••••-••••'}</strong>
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: '34px', padding: '0 8px' }}
              onClick={() => setShowRecovery((v) => !v)}
            >
              {showRecovery ? <EyeOff size={13} /> : <Eye size={13} />}
              {showRecovery ? 'Hide' : 'Show'}
            </button>
          </div>
        )}

        {pinError && (
          <div className="field-error" role="alert">
            {pinError}
          </div>
        )}
        {pinMsg && (
          <div className="status-banner" role="status">
            <CheckCircle2 size={13} aria-hidden="true" />
            <span>{pinMsg}</span>
          </div>
        )}
      </section>

      {/* Sensor Source & Stage 2 ESP32 Bridge */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Cpu size={15} aria-hidden="true" />
            Sensor Pad &amp; ESP32 Bridge (0–40 kPa)
          </h2>
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            {typeof hardwareStatus?.batteryPct === 'number' && (
              <span className={`badge ${hardwareStatus.batteryPct <= 20 ? 'badge-paused' : 'badge-idle'}`}>
                <BatteryCharging size={11} aria-hidden="true" />
                {hardwareStatus.batteryPct}%
                {typeof hardwareStatus.batteryVolts === 'number' ? ` (${hardwareStatus.batteryVolts}V)` : ''}
              </span>
            )}
            <span className={`badge ${hardwareStatus?.connected ? 'badge-hw' : settings.sensorSource === 'hardware' ? 'badge-hw' : 'badge-sim'}`}>
              {hardwareStatus?.connected
                ? (hardwareStatus?.simulatedFallback ? 'ESP32 Demo' : 'ESP32 Live')
                : (settings.sensorSource === 'hardware' ? 'Stage 2 HW' : 'Stage 1: Simulated')}
            </span>
          </div>
        </div>

        <p style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>
          Connect an ESP32 over Wi-Fi IP (`http://&lt;ESP32-IP&gt;/api/packet`) or Stage 2 BLE/UART (`GZP6847A040KPP` `0–40 kPa`).
        </p>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="setting-sensor-source">Active Driver</label>
            <select
              id="setting-sensor-source"
              value={settings.sensorSource}
              onChange={(e) => handleSettingPatch({ sensorSource: e.target.value }, 'Sensor driver')}
            >
              <option value="simulated">Simulated Sensor (Stage 1)</option>
              <option value="hardware">ESP32 Wi-Fi / BLE / USB Pad (Stage 2)</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="setting-serial-baud">Stage 2 UART Baud Rate</label>
            <select
              id="setting-serial-baud"
              value={settings.serialBaudRate}
              onChange={(e) =>
                handleSettingPatch({ serialBaudRate: Number(e.target.value) }, 'Baud rate')
              }
            >
              <option value={9600}>9600 bps</option>
              <option value={57600}>57600 bps</option>
              <option value={115200}>115200 bps (Recommended)</option>
            </select>
          </div>
        </div>

        <div className="field" style={{ marginTop: '4px' }}>
          <label htmlFor="setting-esp32-host">ESP32 Wi-Fi IP Address or URL</label>
          <div className="input-with-osk">
            <input
              id="setting-esp32-host"
              type="text"
              placeholder="e.g. 192.168.43.120"
              value={esp32Host}
              onClick={() => setPinOskTarget('esp32Host')}
              onChange={(e) => setEsp32Host(e.target.value)}
              autoComplete="off"
            />
            <button
              type="button"
              className="osk-trigger-btn"
              onClick={() => setPinOskTarget('esp32Host')}
              aria-label="Touch keyboard for ESP32 host IP"
            >
              <Keyboard size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="btn-row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleScanHardware}
            disabled={hwConnecting}
          >
            <BluetoothSearching size={14} aria-hidden="true" />
            {hwConnecting ? 'Scanning...' : 'Scan BLE / USB'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleConnectUsbSerial}
            disabled={hwConnecting}
          >
            <Cpu size={14} aria-hidden="true" />
            Connect USB
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleConnectEsp32Wifi}
            disabled={hwConnecting}
          >
            <Globe size={14} aria-hidden="true" />
            Connect ESP32 Wi-Fi
          </button>
          {hardwareStatus?.connected && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleDisconnectEsp32}>
              Disconnect
            </button>
          )}
        </div>

        <p className="field-hint" style={{ marginTop: '4px', wordBreak: 'break-word' }}>
          {hwTestMsg || hardwareStatus?.message}
          {hardwareStatus?.connected && hardwareStatus?.hostUrl
            ? ` • Page: ${hardwareStatus.hostUrl}`
            : ''}
          {hardwareStatus?.rssi !== null && hardwareStatus?.rssi !== undefined
            ? ` • Wi-Fi RSSI: ${hardwareStatus.rssi} dBm`
            : ''}
          {hardwareStatus?.connected
            ? ` • ADC: ${hardwareStatus.adcDetected ? 'ADS1115 0x48' : 'Not Detected'}`
            : ''}
          {hardwareStatus?.connected && typeof hardwareStatus?.lastKpa === 'number'
            ? ` • Live: ${hardwareStatus.lastKpa.toFixed(1)} kPa`
            : ''}
          {hardwareStatus?.connected
            ? ` • Battery: ${typeof hardwareStatus.batteryPct === 'number' ? `${hardwareStatus.batteryPct}% (${hardwareStatus.batteryVolts} V)` : 'Not wired (ADS1115 A1)'}`
            : ''}
        </p>

        {Array.isArray(hardwareStatus?.logs) && hardwareStatus.logs.length > 0 && (
          <div style={{ marginTop: '6px' }}>
            <div style={{ fontSize: 'var(--font-xs)', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '3px' }}>
              Live ESP32 Activity Log
            </div>
            <pre
              aria-label="ESP32 live activity logs"
              style={{
                margin: 0,
                padding: '8px',
                background: 'var(--bg-elevated, rgba(15, 23, 42, 0.75))',
                border: '1px solid var(--border-subtle, rgba(148, 163, 184, 0.25))',
                borderRadius: '8px',
                fontSize: '11px',
                lineHeight: 1.35,
                color: 'var(--text-secondary)',
                maxHeight: '96px',
                overflowY: 'auto',
                overflowX: 'hidden',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {hardwareStatus.logs.slice(-10).join('\n')}
            </pre>
          </div>
        )}
      </section>

      {/* Wi-Fi Doctor & Caregiver Web Portal */}
      <WifiSharingPanel
        portalStatus={portalStatus}
        patients={patients}
        onToggleSharing={onToggleWifiSharing}
        onTogglePatientShare={onTogglePatientShare}
        onCreatePairCode={onCreatePairCode}
        onClearPairCode={onClearPairCode}
        onRevokeToken={onRevokeToken}
        onRevokeAllTokens={onRevokeAllTokens}
      />

      {/* Elderly Accessibility, Language & Audio */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Sliders size={15} aria-hidden="true" />
            Accessibility, Language &amp; Audio
          </h2>
        </div>

        {prefError && (
          <div className="error-banner" role="alert">
            <span>{prefError}</span>
          </div>
        )}
        {prefMsg && (
          <div className="status-banner" role="status">
            <CheckCircle2 size={13} aria-hidden="true" />
            <span>{prefMsg}</span>
          </div>
        )}

        <div className="field">
          <label htmlFor="setting-language">
            <Globe size={13} aria-hidden="true" style={{ verticalAlign: 'text-bottom' }} /> Patient Language
          </label>
          <select
            id="setting-language"
            value={settings.language || 'en'}
            onChange={(e) => handleSettingPatch({ language: e.target.value }, 'Language')}
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={Boolean(settings.touchLargeMode)}
            onChange={(e) => handleSettingPatch({ touchLargeMode: e.target.checked }, 'Large text & buttons')}
          />
          <Hand size={15} aria-hidden="true" />
          <span>Extra-Large Text &amp; Touch Buttons</span>
        </label>

        <label className="check-row">
          <input
            type="checkbox"
            checked={Boolean(settings.highContrastMode)}
            onChange={(e) => handleSettingPatch({ highContrastMode: e.target.checked }, 'High contrast')}
          />
          <span>High-Contrast Elderly Display Mode</span>
        </label>

        <label className="check-row">
          <input
            type="checkbox"
            checked={settings.voiceCoachEnabled !== false}
            onChange={(e) => handleSettingPatch({ voiceCoachEnabled: e.target.checked }, 'Voice Coach')}
          />
          <MessageSquareText size={15} aria-hidden="true" />
          <span>Voice Coach Prompts (&quot;Good, hold steady!&quot;)</span>
        </label>

        <label className="check-row">
          <input
            type="checkbox"
            checked={settings.audioCuesEnabled !== false}
            onChange={(e) => handleSettingPatch({ audioCuesEnabled: e.target.checked }, 'Audio cues')}
          />
          <Volume2 size={15} aria-hidden="true" />
          <span>Buzzer / Audio Tones (Hold, Drop, Rep Complete)</span>
        </label>

        <label className="check-row">
          <input
            type="checkbox"
            checked={settings.showSimControls !== false}
            onChange={(e) => handleSettingPatch({ showSimControls: e.target.checked }, 'Simulator panel')}
          />
          <span>Show Simulator Controls in Physio Monitor</span>
        </label>

        {onSetWindowSize && (
          <div className="btn-row" style={{ marginTop: '4px' }}>
            <button
              type="button"
              className={`btn btn-sm ${!appInfo?.devWindow ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => onSetWindowSize('compact')}
            >
              3.5&quot; Display (480×320)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${appInfo?.devWindow ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => onSetWindowSize('desktop')}
            >
              Laptop Preview (960×640)
            </button>
          </div>
        )}
      </section>

      {/* Household Data Backup & Restore */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <DatabaseBackup size={15} aria-hidden="true" />
            Backup &amp; Restore Household Data
          </h2>
        </div>

        {backupErr && (
          <div className="error-banner" role="alert">
            <span>{backupErr}</span>
          </div>
        )}
        {backupMsg && (
          <div className="status-banner" role="status">
            <CheckCircle2 size={14} aria-hidden="true" />
            <span>{backupMsg}</span>
          </div>
        )}

        <div className="btn-row">
          <button type="button" className="btn btn-primary btn-sm" onClick={handleExportBackupClick}>
            <DatabaseBackup size={14} aria-hidden="true" />
            Export Full Backup
          </button>
          <button
            type="button"
            className={`btn btn-sm ${confirmRestore ? 'btn-danger' : 'btn-secondary'}`}
            onClick={handleRestoreBackupTap}
          >
            <Upload size={14} aria-hidden="true" />
            {confirmRestore ? 'Confirm Overwrite Restore?' : 'Restore Backup'}
          </button>
          {confirmRestore && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmRestore(false)}>
              Cancel
            </button>
          )}
        </div>
      </section>

      {/* Safety & Diagnostics */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">Safety &amp; Environment</h2>
        </div>
        <div className="alert-banner">
          <AlertTriangle size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>
            Disconnected frames never default to 0 kPa. PINs are salted scrypt-hashed in SQLite.
          </span>
        </div>
        {appInfo && (
          <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            <div>
              Electron {appInfo.electronVersion} • Node {appInfo.nodeVersion} ({appInfo.platform})
            </div>
            <div>DB: <code>{appInfo.dbPath}</code></div>
            {appInfo.logPath && <div>Log: <code>{appInfo.logPath}</code></div>}
          </div>
        )}
      </section>

      <TouchKeyboardModal
        open={Boolean(pinOskTarget)}
        title={
          pinOskTarget === 'esp32Host'
            ? 'Enter ESP32 Wi-Fi IP'
            : pinOskTarget === 'confirm'
              ? 'Confirm 4-Digit PIN'
              : 'Enter New 4-Digit PIN'
        }
        mode={pinOskTarget === 'esp32Host' ? 'text' : 'pin'}
        initialValue={
          pinOskTarget === 'esp32Host'
            ? esp32Host
            : pinOskTarget === 'confirm'
              ? pinConfirm
              : pinDraft
        }
        maxLength={pinOskTarget === 'esp32Host' ? 60 : 4}
        onCancel={() => setPinOskTarget(null)}
        onDone={(val) => {
          if (pinOskTarget === 'esp32Host') {
            setEsp32Host(val.trim());
          } else {
            const clean = val.replace(/\D/g, '').slice(0, 4);
            if (pinOskTarget === 'confirm') setPinConfirm(clean);
            else setPinDraft(clean);
            setPinError('');
          }
          setPinOskTarget(null);
        }}
      />
    </div>
  );
}
