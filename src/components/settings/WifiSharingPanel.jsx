import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  QrCode,
  ShieldAlert,
  Trash2,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { generateQrMatrix, generateQrSvgPath } from '../../core/utils/qrCode.js';
import { databaseClient } from '../../services/databaseClient.js';

export default function WifiSharingPanel({
  portalStatus,
  patients = [],
  onToggleSharing,
  onTogglePatientShare,
  onCreatePairCode,
  onClearPairCode,
  onRevokeToken,
  onRevokeAllTokens,
}) {
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [copiedMsg, setCopiedMsg] = useState('');

  const isRunning = Boolean(portalStatus?.running);
  const activePairing = portalStatus?.activePairing || null;
  const primaryUrl = portalStatus?.primaryUrl || '';
  const tokens = portalStatus?.tokens || [];
  const syncPending = portalStatus?.syncQueue?.pendingCount || 0;

  const qrData = useMemo(() => {
    if (!isRunning || !primaryUrl) return null;
    const targetUrl = activePairing?.code
      ? `${primaryUrl}?pair=${activePairing.code}`
      : primaryUrl;
    const mat = generateQrMatrix(targetUrl);
    return {
      targetUrl,
      ...generateQrSvgPath(mat, 2),
    };
  }, [isRunning, primaryUrl, activePairing]);

  async function runAction(fn) {
    if (busy) return;
    setBusy(true);
    setErrMsg('');
    try {
      await fn();
    } catch (err) {
      setErrMsg(err?.message || 'Wi-Fi sharing action failed.');
    } finally {
      setBusy(false);
    }
  }

  function handleCopyUrl(text) {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedMsg('Link copied!');
    setTimeout(() => setCopiedMsg(''), 2500);
  }

  return (
    <section className="card" aria-labelledby="wifi-sharing-heading">
      <div className="card-header">
        <h2 id="wifi-sharing-heading" className="card-title">
          {isRunning ? <Wifi size={15} aria-hidden="true" /> : <WifiOff size={15} aria-hidden="true" />}
          Wi-Fi Doctor &amp; Caregiver Portal
        </h2>
        <span className={`badge ${isRunning ? 'badge-hw' : 'badge-idle'}`}>
          {isRunning ? `Live • ${portalStatus.connectedClients || 0} watching` : 'Sharing Off'}
        </span>
      </div>

      <p style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>
        Allow doctors or family members on the same Wi-Fi to watch workouts live and inspect reports in any mobile or laptop browser.
      </p>

      {errMsg && (
        <div className="error-banner" role="alert">
          <span>{errMsg}</span>
        </div>
      )}
      {copiedMsg && (
        <div className="status-banner" role="status">
          <CheckCircle2 size={13} aria-hidden="true" />
          <span>{copiedMsg}</span>
        </div>
      )}

      <div className="btn-row">
        <button
          type="button"
          className={`btn btn-sm ${isRunning ? 'btn-danger' : 'btn-success'}`}
          disabled={busy}
          onClick={() => runAction(() => onToggleSharing(!isRunning))}
        >
          {isRunning ? (
            <>
              <WifiOff size={14} aria-hidden="true" /> Turn Off Wi-Fi Portal
            </>
          ) : (
            <>
              <Wifi size={14} aria-hidden="true" /> Enable Wi-Fi Portal
            </>
          )}
        </button>

        {syncPending > 0 && (
          <span className="badge badge-paused">
            {syncPending} workout{syncPending === 1 ? '' : 's'} queued for Stage 2 cloud
          </span>
        )}
      </div>

      {/* Household Profile Consent Checkboxes */}
      <div
        style={{
          padding: '6px 8px',
          background: '#f8fafc',
          border: '1px solid var(--border-light)',
          borderRadius: 'var(--radius-sm)',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        <div style={{ fontSize: 'var(--font-xs)', fontWeight: 700, color: 'var(--text-secondary)' }}>
          Household Profiles Allowed to Share Remotely:
        </div>
        {patients.map((p) => (
          <label key={p.id} className="check-row" style={{ minHeight: '38px' }}>
            <input
              type="checkbox"
              checked={Boolean(p.shareRemote)}
              onChange={(e) => runAction(() => onTogglePatientShare(p.id, e.target.checked))}
            />
            <span>
              {p.name} ({p.patientCode})
            </span>
          </label>
        ))}
      </div>

      {isRunning && (
        <>
          <div
            style={{
              padding: '8px',
              background: '#f0f9ff',
              border: '1px solid #7dd3fc',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--font-xs)', fontWeight: 700, color: '#0c4a6e' }}>
                Wi-Fi Link: <code style={{ userSelect: 'text' }}>{primaryUrl}</code>
              </span>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ minHeight: '34px', padding: '0 8px' }}
                  onClick={() =>
                    databaseClient.openLocalPortalBrowser(activePairing?.code || '').catch(() => {})
                  }
                >
                  <ExternalLink size={13} aria-hidden="true" />
                  Open Laptop Browser
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ minHeight: '34px', padding: '0 8px' }}
                  onClick={() => handleCopyUrl(qrData?.targetUrl || primaryUrl)}
                >
                  Copy URL
                </button>
              </div>
            </div>

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => runAction(() => onCreatePairCode({ role: 'caregiver' }))}
              >
                <QrCode size={14} aria-hidden="true" />
                Pair Caregiver (Read-Only)
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={busy}
                onClick={() => runAction(() => onCreatePairCode({ role: 'doctor' }))}
              >
                <KeyRound size={14} aria-hidden="true" />
                Pair Doctor (Can Edit Plan)
              </button>
            </div>

            {activePairing && qrData && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '8px',
                  background: '#fff',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  flexWrap: 'wrap',
                }}
              >
                <svg
                  viewBox={qrData.viewBox}
                  width="92"
                  height="92"
                  aria-label="Scan QR code to open Wi-Fi portal"
                  style={{ background: '#fff', borderRadius: '4px', flexShrink: 0 }}
                >
                  <rect width={qrData.size} height={qrData.size} fill="#ffffff" />
                  <path d={qrData.pathD} fill="#0f172a" />
                </svg>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0, flex: 1 }}>
                  <span className="badge badge-patient">
                    {activePairing.role === 'doctor' ? 'Doctor Access Code' : 'Caregiver Access Code'}
                  </span>
                  <div style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '0.14em', color: '#0f172a' }}>
                    {activePairing.code}
                  </div>
                  <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-muted)' }}>
                    Scan QR or type code in browser (expires in 5 min)
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ minHeight: '34px' }}
                      onClick={() => runAction(() => onClearPairCode())}
                    >
                      Cancel Code
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Connected Devices List + Revoke Controls */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: 'var(--font-xs)', fontWeight: 700, color: 'var(--text-secondary)' }}>
                <UserCheck size={12} aria-hidden="true" style={{ verticalAlign: 'text-bottom' }} /> Active Linked Viewers ({tokens.length})
              </span>
              {tokens.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  style={{ minHeight: '34px', padding: '0 8px' }}
                  onClick={() => runAction(() => onRevokeAllTokens())}
                >
                  <ShieldAlert size={13} aria-hidden="true" />
                  Revoke All
                </button>
              )}
            </div>

            {tokens.length === 0 ? (
              <div className="field-hint">No external browsers linked right now.</div>
            ) : (
              tokens.map((tk) => (
                <div
                  key={tk.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    padding: '5px 8px',
                    background: '#f8fafc',
                    border: '1px solid var(--border-light)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: 'var(--font-xs)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong>{tk.label}</strong> ({tk.role})
                    <div style={{ color: 'var(--text-muted)' }}>
                      Expires {new Date(tk.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ color: '#b91c1c', minHeight: '36px' }}
                    aria-label={`Revoke ${tk.label}`}
                    onClick={() => runAction(() => onRevokeToken(tk.id))}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </section>
  );
}
