import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Keyboard,
  QrCode,
  RefreshCw,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { generateQrMatrix, generateQrSvgPath } from '../../core/utils/qrCode.js';
import { databaseClient } from '../../services/databaseClient.js';
import TouchKeyboardModal from './TouchKeyboardModal.jsx';

export default function PatientWifiModal({
  open,
  activePatient = null,
  patients = [],
  portalStatus,
  onClose,
  onToggleSharing,
  onTogglePatientShare,
  onCreatePairCode,
}) {
  const [tab, setTab] = useState('wifi'); // 'wifi' | 'watch'
  const [wifiState, setWifiState] = useState(null);
  const [networks, setNetworks] = useState([]);
  const [scanning, setScanning] = useState(false);

  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [wifiMsg, setWifiMsg] = useState('');
  const [wifiErr, setWifiErr] = useState('');
  const [oskTarget, setOskTarget] = useState(null); // null | 'ssid' | 'password'
  const [busyWatch, setBusyWatch] = useState(false);
  const [watchErr, setWatchErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setWifiErr('');
    setWifiMsg('');
    setWatchErr('');
    databaseClient
      .getWifiStatus()
      .then((res) => {
        setWifiState(res);
        const initialSsid = res?.esp32Config?.ssid || res?.hostWifi?.ssid || '';
        if (initialSsid) setSsid((prev) => prev || initialSsid);
      })
      .catch(() => {});
  }, [open]);

  const isSharing = Boolean(portalStatus?.running);
  const activePairing = portalStatus?.activePairing || null;
  const primaryUrl = portalStatus?.primaryUrl || '';

  const qrData = useMemo(() => {
    if (!isSharing || !primaryUrl) return null;
    const url = activePairing?.code ? `${primaryUrl}?pair=${activePairing.code}` : primaryUrl;
    const mat = generateQrMatrix(url);
    return { url, ...generateQrSvgPath(mat, 2) };
  }, [isSharing, primaryUrl, activePairing]);

  if (!open) return null;

  async function handleScanWifi() {
    if (scanning) return;
    setScanning(true);
    setWifiErr('');
    try {
      const list = await databaseClient.scanWifiNetworks();
      setNetworks(list || []);
      if (!list || list.length === 0) {
        setWifiMsg('No Wi-Fi adapter networks listed here — enter your Wi-Fi name manually.');
      }
    } catch (err) {
      setWifiErr(err?.message || 'Wi-Fi scan failed.');
    } finally {
      setScanning(false);
    }
  }

  async function handleSaveWifi(e) {
    e.preventDefault();
    if (!ssid.trim()) {
      setWifiErr('Enter or select a Wi-Fi network name (SSID).');
      return;
    }
    setWifiErr('');
    setWifiMsg('');
    try {
      const res = await databaseClient.saveEsp32WifiConfig({
        ssid: ssid.trim(),
        password,
      });
      setWifiState((prev) => ({
        ...prev,
        esp32Config: res.esp32Config,
        hostWifi: res.hostWifi,
      }));
      setPassword('');
      setWifiMsg(`Saved Wi-Fi "${res.esp32Config.ssid}" for ESP32-S3! Open the "Watch Live" tab next.`);
    } catch (err) {
      setWifiErr(err?.message || 'Failed to save Wi-Fi details.');
    }
  }

  async function handleQuickStartLiveWatch(role = 'caregiver') {
    if (busyWatch) return;
    setBusyWatch(true);
    setWatchErr('');
    try {
      if (!isSharing) {
        await onToggleSharing?.(true);
      }
      if (activePatient && !activePatient.shareRemote) {
        await onTogglePatientShare?.(activePatient.id, true);
      }
      await onCreatePairCode?.({ role });
    } catch (err) {
      setWatchErr(err?.message || 'Could not start live sharing.');
    } finally {
      setBusyWatch(false);
    }
  }

  async function handleOpenLaptop() {
    try {
      await databaseClient.openLocalPortalBrowser(activePairing?.code || '');
    } catch (err) {
      setWatchErr(err?.message || 'Could not open browser.');
    }
  }

  const hostConnected = Boolean(wifiState?.hostWifi?.connected);
  const hostSsid = wifiState?.hostWifi?.ssid;
  const hostIp = wifiState?.hostWifi?.ipAddress;

  return (
    <div
      className="pin-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="patient-wifi-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="pin-modal" style={{ width: 'min(454px, 97vw)', padding: '8px 10px' }}>
        <div className="pin-modal-header">
          <Wifi size={17} color="#0284c7" aria-hidden="true" />
          <span id="patient-wifi-title">Wi-Fi &amp; Phone / Laptop Live View</span>
          <button type="button" className="pin-close-btn" onClick={onClose} aria-label="Close Wi-Fi setup">
            <X size={16} />
          </button>
        </div>

        {/* Two clear tabs inside modal */}
        <div className="knee-btn-row">
          <button
            type="button"
            className={`knee-btn ${tab === 'wifi' ? 'active' : ''}`}
            onClick={() => setTab('wifi')}
          >
            1. Connect ESP32 Wi-Fi
          </button>
          <button
            type="button"
            className={`knee-btn ${tab === 'watch' ? 'active' : ''}`}
            onClick={() => setTab('watch')}
          >
            2. Watch on Phone / Laptop
          </button>
        </div>

        {tab === 'wifi' ? (
          <form onSubmit={handleSaveWifi} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div
              className={hostConnected ? 'status-banner' : 'alert-banner'}
              style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
            >
              <span>
                {hostConnected
                  ? `Host Wi-Fi: ${hostSsid || 'Connected'} (${hostIp || 'LAN ready'})`
                  : 'Not connected to Wi-Fi network'}
              </span>
              {wifiState?.esp32Config?.ssid && (
                <span className="badge badge-patient">
                  ESP32 Target: {wifiState.esp32Config.ssid}
                </span>
              )}
            </div>

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={scanning}
                onClick={handleScanWifi}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {scanning ? 'Scanning...' : 'Scan Wi-Fi Networks'}
              </button>
            </div>

            {networks.length > 0 && (
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', maxHeight: '72px', overflowY: 'auto' }}>
                {networks.map((n) => (
                  <button
                    key={n.ssid}
                    type="button"
                    className={`btn btn-sm ${ssid === n.ssid ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ minHeight: '36px', padding: '0 8px' }}
                    onClick={() => setSsid(n.ssid)}
                  >
                    <Wifi size={12} aria-hidden="true" />
                    {n.ssid}
                    {n.signalPct !== null ? ` (${n.signalPct}%)` : ''}
                  </button>
                ))}
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label htmlFor="wifi-ssid-input">Wi-Fi Name (SSID)</label>
                <div className="input-with-osk">
                  <input
                    id="wifi-ssid-input"
                    type="text"
                    value={ssid}
                    onClick={() => setOskTarget('ssid')}
                    onChange={(e) => setSsid(e.target.value)}
                    placeholder="Home Wi-Fi name"
                  />
                  <button
                    type="button"
                    className="osk-trigger-btn"
                    onClick={() => setOskTarget('ssid')}
                    aria-label="Touch keyboard for Wi-Fi name"
                  >
                    <Keyboard size={15} />
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="wifi-pass-input">Wi-Fi Password</label>
                <div className="input-with-osk">
                  <input
                    id="wifi-pass-input"
                    type="password"
                    value={password}
                    onClick={() => setOskTarget('password')}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                  />
                  <button
                    type="button"
                    className="osk-trigger-btn"
                    onClick={() => setOskTarget('password')}
                    aria-label="Touch keyboard for Wi-Fi password"
                  >
                    <Keyboard size={15} />
                  </button>
                </div>
              </div>
            </div>

            {wifiErr && <div className="error-banner" role="alert"><span>{wifiErr}</span></div>}
            {wifiMsg && (
              <div className="status-banner" role="status">
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>{wifiMsg}</span>
              </div>
            )}

            <div className="btn-row">
              <button type="submit" className="btn btn-primary btn-sm" style={{ flex: 1 }}>
                <Wifi size={14} aria-hidden="true" /> Save ESP32 Wi-Fi
              </button>
              <button
                type="button"
                className="btn btn-success btn-sm"
                onClick={() => setTab('watch')}
              >
                Next: Watch Live →
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {watchErr && <div className="error-banner" role="alert"><span>{watchErr}</span></div>}

            {!isSharing || !activePairing ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div className="alert-banner">
                  <span>
                    Tap below to turn on Wi-Fi Live View and get a QR Code + 6-digit code for your phone or laptop on the same Wi-Fi.
                  </span>
                </div>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    style={{ flex: 1 }}
                    disabled={busyWatch}
                    onClick={() => handleQuickStartLiveWatch('caregiver')}
                  >
                    <Smartphone size={15} aria-hidden="true" />
                    {busyWatch ? 'Starting...' : 'Get Family Live Code & QR'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    disabled={busyWatch}
                    onClick={() => handleQuickStartLiveWatch('doctor')}
                  >
                    Doctor Code
                  </button>
                </div>
              </div>
            ) : (
              qrData && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px',
                    background: '#f0f9ff',
                    border: '1px solid #7dd3fc',
                    borderRadius: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <svg
                    viewBox={qrData.viewBox}
                    width="88"
                    height="88"
                    aria-label="Scan QR code to view live on phone"
                    style={{ background: '#fff', borderRadius: '4px', flexShrink: 0 }}
                  >
                    <rect width={qrData.size} height={qrData.size} fill="#ffffff" />
                    <path d={qrData.pathD} fill="#0f172a" />
                  </svg>

                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <span className="badge badge-patient">
                      {activePairing.role === 'doctor' ? 'Doctor Link' : 'Family Live Link'} • 6-Digit Code
                    </span>
                    <div style={{ fontSize: '20px', fontWeight: 800, letterSpacing: '0.14em' }}>
                      {activePairing.code}
                    </div>
                    <div style={{ fontSize: 'var(--font-xs)', wordBreak: 'break-all' }}>
                      Phone / Laptop URL: <code style={{ userSelect: 'text' }}>{primaryUrl}</code>
                    </div>
                    <div className="btn-row" style={{ marginTop: '2px' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ minHeight: '36px' }}
                        onClick={handleOpenLaptop}
                      >
                        <ExternalLink size={13} aria-hidden="true" />
                        Open Laptop Browser
                      </button>
                    </div>
                  </div>
                </div>
              )
            )}

            {/* Quick member sharing switches right here for convenience */}
            {patients.length > 0 && (
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', fontSize: 'var(--font-xs)' }}>
                <span style={{ fontWeight: 700 }}>Visible members:</span>
                {patients.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`btn btn-sm ${p.shareRemote ? 'btn-success' : 'btn-secondary'}`}
                    style={{ minHeight: '34px', padding: '0 8px' }}
                    onClick={() => onTogglePatientShare?.(p.id, !p.shareRemote)}
                  >
                    {p.name.split(' ')[0]} {p.shareRemote ? '✓' : 'Private'}
                  </button>
                ))}
              </div>
            )}

            {isSharing && (
              <div className="btn-row" style={{ justifyContent: 'space-between' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleQuickStartLiveWatch('caregiver')}
                >
                  <QrCode size={14} aria-hidden="true" /> New QR Code
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => onToggleSharing?.(false)}
                >
                  <WifiOff size={14} aria-hidden="true" /> Stop Sharing
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <TouchKeyboardModal
        open={Boolean(oskTarget)}
        title={oskTarget === 'password' ? 'Enter Wi-Fi Password' : 'Enter Wi-Fi Name (SSID)'}
        mode="text"
        initialValue={oskTarget === 'password' ? password : ssid}
        maxLength={64}
        onCancel={() => setOskTarget(null)}
        onDone={(val) => {
          if (oskTarget === 'password') setPassword(val);
          else if (oskTarget === 'ssid') setSsid(val);
          setOskTarget(null);
        }}
      />
    </div>
  );
}
