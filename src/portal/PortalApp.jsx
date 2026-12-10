import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BatteryCharging,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  KeyRound,
  Lock,
  LogOut,
  Save,
  ShieldCheck,
  Sliders,
  TrendingUp,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { HARDWARE_SENSOR_LIMITS, formatKneeLabel } from '../core/config/presets.js';
import { validateExerciseConfig } from '../core/config/exerciseValidation.js';
import PressureChart from '../components/monitoring/PressureChart.jsx';

const TOKEN_KEY = 'kneerehab_portal_token';
const MAX_LIVE_PTS = 80;

function readInitialPairCode() {
  try {
    const u = new URL(window.location.href);
    return (u.searchParams.get('pair') || '').replace(/\D/g, '').slice(0, 6);
  } catch {
    return '';
  }
}

export default function PortalApp() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '');
  const [viewer, setViewer] = useState(null);
  const [authError, setAuthError] = useState('');

  // Pairing form
  const [pairCode, setPairCode] = useState(readInitialPairCode);
  const [deviceLabel, setDeviceLabel] = useState(() => {
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    return isMobile ? 'Mobile Browser' : 'Laptop Browser';
  });
  const [pairing, setPairing] = useState(false);

  // Portal workspace state
  const [patients, setPatients] = useState([]);
  const [selectedPatientId, setSelectedPatientId] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [selectedSessionDetail, setSelectedSessionDetail] = useState(null);
  const [activeTab, setActiveTab] = useState('live');
  const [streamConnected, setStreamConnected] = useState(false);
  const [telemetry, setTelemetry] = useState({ active: false, status: 'IDLE' });
  const [livePoints, setLivePoints] = useState([]);
  const [portalError, setPortalError] = useState('');

  // Doctor plan editor state
  const [planDraft, setPlanDraft] = useState(null);
  const [planNotes, setPlanNotes] = useState('');
  const [planLocked, setPlanLocked] = useState(false);
  const [planSaveMsg, setPlanSaveMsg] = useState('');
  const [planSaveErr, setPlanSaveErr] = useState('');

  const apiFetch = useCallback(
    async (path, opts = {}) => {
      const headers = { ...(opts.headers || {}) };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (opts.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(path, { ...opts, headers });
      if (res.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        setToken('');
        setViewer(null);
        setAuthError('Session expired or revoked by device.');
        throw new Error('Unauthorized');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    },
    [token]
  );

  const loadPatientsAndSessions = useCallback(
    async (keepPatientId = null) => {
      const [meData, pData] = await Promise.all([apiFetch('/api/me'), apiFetch('/api/patients')]);
      setViewer(meData.viewer);
      const list = pData.patients || [];
      setPatients(list);

      const targetId =
        keepPatientId && list.some((p) => p.id === keepPatientId)
          ? keepPatientId
          : list[0]?.id || null;
      setSelectedPatientId(targetId);
    },
    [apiFetch]
  );

  useEffect(() => {
    if (!token) return;
    loadPatientsAndSessions().catch((err) => {
      if (err.message !== 'Unauthorized') setPortalError(err.message);
    });
  }, [token, loadPatientsAndSessions]);

  const loadPatientSessions = useCallback(
    async (pid) => {
      if (!pid || !token) {
        setSessions([]);
        return;
      }
      try {
        const res = await apiFetch(`/api/patients/${pid}/sessions`);
        setSessions(res.sessions || []);
        setSelectedSessionDetail(null);
      } catch (err) {
        if (err.message !== 'Unauthorized') setPortalError(err.message);
      }
    },
    [apiFetch, token]
  );

  useEffect(() => {
    loadPatientSessions(selectedPatientId);
  }, [selectedPatientId, loadPatientSessions]);

  // Keep Doctor plan draft synced when patient changes
  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === selectedPatientId) || null,
    [patients, selectedPatientId]
  );

  useEffect(() => {
    if (!selectedPatient) {
      setPlanDraft(null);
      return;
    }
    const baseCfg = selectedPatient.pendingConfig || selectedPatient.defaultConfig;
    setPlanDraft({ ...baseCfg });
    setPlanNotes(selectedPatient.pendingConfig?.notes ?? selectedPatient.notes ?? '');
    setPlanLocked(
      Boolean(selectedPatient.pendingConfig?.configLocked ?? selectedPatient.configLocked)
    );
    setPlanSaveMsg('');
    setPlanSaveErr('');
  }, [selectedPatient]);

  // Live SSE telemetry stream
  const lastActiveRef = useRef(false);
  useEffect(() => {
    if (!token) return undefined;
    const es = new EventSource(`/api/stream?token=${encodeURIComponent(token)}`);

    const handleFrame = (raw) => {
      try {
        const frame = JSON.parse(raw);
        setTelemetry(frame);
        setStreamConnected(true);

        if (frame.active && !frame.privateSession && typeof frame.pressureKpa === 'number') {
          const label = new Date(frame.timestampMs || Date.now()).toLocaleTimeString([], {
            minute: '2-digit',
            second: '2-digit',
          });
          setLivePoints((prev) => {
            const next = [...prev, { label, pressureKpa: frame.pressureKpa }];
            return next.length > MAX_LIVE_PTS ? next.slice(next.length - MAX_LIVE_PTS) : next;
          });
        } else if (!frame.active && lastActiveRef.current) {
          // Workout just ended -> auto-refresh patient session history!
          loadPatientSessions(selectedPatientId);
          loadPatientsAndSessions(selectedPatientId).catch(() => {});
        }
        lastActiveRef.current = Boolean(frame.active);
      } catch {
        // Ignore malformed frame
      }
    };

    es.addEventListener('telemetry', (e) => handleFrame(e.data));
    es.addEventListener('heartbeat', (e) => handleFrame(e.data));
    es.addEventListener('revoked', () => {
      localStorage.removeItem(TOKEN_KEY);
      setToken('');
      setViewer(null);
      setAuthError('Access revoked from the KneeRehab unit.');
      es.close();
    });
    es.onerror = () => {
      setStreamConnected(false);
    };

    return () => {
      es.close();
      setStreamConnected(false);
    };
  }, [token, selectedPatientId, loadPatientSessions, loadPatientsAndSessions]);

  async function handlePairSubmit(e) {
    e.preventDefault();
    if (pairing) return;
    setAuthError('');
    setPairing(true);
    try {
      const res = await fetch('/api/auth/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pairCode.trim(), deviceLabel: deviceLabel.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Pairing failed.');
      localStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setViewer(data.viewer);
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setPairing(false);
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network race
    } finally {
      localStorage.removeItem(TOKEN_KEY);
      setToken('');
      setViewer(null);
      setPatients([]);
      setSessions([]);
      setLivePoints([]);
    }
  }

  async function handleOpenSessionDetail(sid) {
    try {
      const data = await apiFetch(`/api/sessions/${sid}`);
      setSelectedSessionDetail(data.session);
    } catch (err) {
      setPortalError(err.message);
    }
  }

  async function handleDownloadExport(sid, fmt) {
    try {
      const res = await fetch(`/api/sessions/${sid}/export?format=${fmt}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Export failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kneerehab-session-${sid}.${fmt}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setPortalError(err.message);
    }
  }

  async function handleDoctorSavePlan(e) {
    e.preventDefault();
    if (!selectedPatient || !planDraft) return;
    setPlanSaveErr('');
    setPlanSaveMsg('');

    const check = validateExerciseConfig({
      ...planDraft,
      patientDbId: selectedPatient.id,
      patientId: selectedPatient.patientCode,
      patientName: selectedPatient.name,
    });
    if (!check.isValid) {
      setPlanSaveErr(Object.values(check.errors)[0] || 'Invalid target values.');
      return;
    }

    try {
      const res = await apiFetch(`/api/patients/${selectedPatient.id}/plan`, {
        method: 'PUT',
        body: JSON.stringify({
          ...check.normalized,
          configLocked: planLocked,
          notes: planNotes,
        }),
      });
      setPlanSaveMsg(res.message || 'Queued prescription update on device.');
      await loadPatientsAndSessions(selectedPatient.id);
    } catch (err) {
      setPlanSaveErr(err.message);
    }
  }

  // Compute trend series & aggregate metrics
  const trendStats = useMemo(() => {
    const total = sessions.length;
    const completed = sessions.filter((s) => s.completionStatus === 'completed').length;
    const avgTarget =
      total > 0
        ? Math.round(sessions.reduce((a, s) => a + Number(s.timeInTargetPct || 0), 0) / total)
        : 0;
    const peakKpa = sessions.reduce(
      (max, s) => (typeof s.maxPressure === 'number' && s.maxPressure > max ? s.maxPressure : max),
      0
    );
    const ordered = [...sessions].slice(0, 14).reverse();
    const chartPoints = ordered.map((s) => ({
      label: new Date(s.startedAt).toLocaleDateString([], { month: 'short', day: 'numeric' }),
      pressureKpa: typeof s.avgPressure === 'number' ? s.avgPressure : null,
    }));
    return { total, completed, avgTarget, peakKpa, chartPoints };
  }, [sessions]);

  const detailChartPoints = useMemo(
    () =>
      (selectedSessionDetail?.readings || []).map((r) => ({
        label: `${r.offsetSec}s`,
        pressureKpa: r.valid ? r.pressureKpa : null,
      })),
    [selectedSessionDetail]
  );

  // ── Pairing Screen ──────────────────────────────────────────────────
  if (!token) {
    return (
      <main className="portal-pair-page">
        <form className="portal-pair-card" onSubmit={handlePairSubmit}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={24} color="#0284c7" aria-hidden="true" />
            <div>
              <h1 style={{ fontSize: '18px', fontWeight: 800 }}>KneeRehab Wi-Fi Portal</h1>
              <p style={{ fontSize: '13px', color: '#475569' }}>
                Live workout monitor &amp; clinical reports for Caregivers &amp; Physiotherapists
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="pair-code" style={{ display: 'block', fontSize: '13px', fontWeight: 700, marginBottom: '4px' }}>
              6-Digit Pairing Code (from KneeRehab Settings)
            </label>
            <input
              id="pair-code"
              className="p-input"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={pairCode}
              onChange={(e) => setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="e.g. 482913"
              style={{ fontSize: '20px', fontWeight: 800, letterSpacing: '0.2em', textAlign: 'center' }}
            />
          </div>

          <div>
            <label htmlFor="device-lbl" style={{ display: 'block', fontSize: '13px', fontWeight: 700, marginBottom: '4px' }}>
              Your Device / Name
            </label>
            <input
              id="device-lbl"
              className="p-input"
              type="text"
              maxLength={48}
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              placeholder="e.g. Dr. Rao Laptop or Home Tablet"
            />
          </div>

          {authError && (
            <div className="p-alert err" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          <button type="submit" className="p-btn primary" disabled={pairing || pairCode.length < 6}>
            <KeyRound size={16} aria-hidden="true" />
            {pairing ? 'Linking Device...' : 'Connect to KneeRehab Unit'}
          </button>

          <p style={{ fontSize: '12px', color: '#64748b', textAlign: 'center' }}>
            Only family profiles with remote sharing explicitly enabled are visible. Access can be revoked from the unit anytime.
          </p>
        </form>
      </main>
    );
  }

  // ── Connected Mobile / Laptop Dashboard ─────────────────────────────
  const isDoctor = viewer?.role === 'doctor';
  const liveMatch =
    telemetry.active &&
    !telemetry.privateSession &&
    selectedPatient &&
    Number(telemetry.patientDbId) === selectedPatient.id;

  const liveColor = liveMatch ? telemetry.feedbackColor || 'grey' : 'grey';
  const isRestingLive = liveMatch && telemetry.status === 'RESTING';
  const livePct =
    liveMatch && typeof telemetry.pressureKpa === 'number'
      ? Math.min(100, (telemetry.pressureKpa / HARDWARE_SENSOR_LIMITS.MAX_KPA) * 100)
      : 0;
  const minBandPct = selectedPatient
    ? Math.min(100, (selectedPatient.defaultConfig.minPressure / HARDWARE_SENSOR_LIMITS.MAX_KPA) * 100)
    : 40;
  const maxBandPct = selectedPatient
    ? Math.min(100, (selectedPatient.defaultConfig.maxPressure / HARDWARE_SENSOR_LIMITS.MAX_KPA) * 100)
    : 80;

  return (
    <div className="portal-shell">
      <header className="portal-header">
        <div className="portal-brand">
          <Activity size={20} color="#38bdf8" aria-hidden="true" />
          <span>KneeRehab Remote Portal</span>
        </div>

        <div className="portal-header-right">
          <span className={`p-badge ${streamConnected ? 'live' : 'warn'}`}>
            {streamConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
            {streamConnected ? 'Wi-Fi Stream Ready' : 'Reconnecting...'}
          </span>
          <span className="p-badge role">
            <UserCheck size={12} />
            {isDoctor ? 'Doctor' : 'Caregiver'} • {viewer?.label}
          </span>
          <button type="button" className="p-btn secondary" style={{ minHeight: '36px' }} onClick={handleLogout}>
            <LogOut size={14} aria-hidden="true" />
            Disconnect
          </button>
        </div>
      </header>

      <div className="portal-body">
        {/* Left Sidebar (Desktop) / Stacked Selector (Mobile) */}
        <aside className="portal-sidebar" aria-label="Shared household profiles">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: '14px' }}>Shared Members ({patients.length})</strong>
          </div>

          {patients.length === 0 ? (
            <div className="p-alert info">
              No profiles have Wi-Fi sharing enabled yet. Enable a member in Settings -&gt; Wi-Fi Sharing on the unit.
            </div>
          ) : (
            patients.map((p) => {
              const isSelected = p.id === selectedPatientId;
              const isPatientLive = telemetry.active && !telemetry.privateSession && Number(telemetry.patientDbId) === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`portal-patient-item ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedPatientId(p.id);
                    setLivePoints([]);
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <strong>{p.name}</strong>
                    {isPatientLive ? (
                      <span className="p-badge live">
                        <span className="live-dot" /> LIVE
                      </span>
                    ) : p.pendingConfig ? (
                      <span className="p-badge warn">Plan Queued</span>
                    ) : (
                      <span className="p-badge idle">{p.sessionsCount} runs</span>
                    )}
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569' }}>
                    {formatKneeLabel(p.affectedKnee)} • {p.defaultConfig.minPressure}–{p.defaultConfig.maxPressure} kPa
                  </div>
                </button>
              );
            })
          )}
        </aside>

        {/* Main Dashboard Workspace */}
        <main className="portal-main">
          {portalError && (
            <div className="p-alert err" role="alert">
              <AlertTriangle size={16} />
              <span>{portalError}</span>
            </div>
          )}

          {selectedPatient && (
            <>
              <nav className="portal-tabs" aria-label="Portal sections">
                <button
                  type="button"
                  className={`portal-tab-btn ${activeTab === 'live' ? 'active' : ''}`}
                  onClick={() => setActiveTab('live')}
                >
                  <Activity size={16} /> Live Monitor
                </button>
                <button
                  type="button"
                  className={`portal-tab-btn ${activeTab === 'reports' ? 'active' : ''}`}
                  onClick={() => setActiveTab('reports')}
                >
                  <History size={16} /> Reports ({sessions.length})
                </button>
                <button
                  type="button"
                  className={`portal-tab-btn ${activeTab === 'trends' ? 'active' : ''}`}
                  onClick={() => setActiveTab('trends')}
                >
                  <TrendingUp size={16} /> Trends
                </button>
                {isDoctor && (
                  <button
                    type="button"
                    className={`portal-tab-btn ${activeTab === 'plan' ? 'active' : ''}`}
                    onClick={() => setActiveTab('plan')}
                  >
                    <Sliders size={16} /> Edit Plan
                  </button>
                )}
              </nav>

              {/* LIVE MONITOR TAB */}
              {activeTab === 'live' && (
                <div className="p-live-grid">
                  <section className="p-card">
                    <div className="p-card-head">
                      <h2 className="p-card-title">
                        {selectedPatient.name} ({selectedPatient.patientCode})
                      </h2>
                      {liveMatch ? (
                        <span className="p-badge live">
                          <span className="live-dot" /> EXERCISING NOW
                        </span>
                      ) : telemetry.privateSession ? (
                        <span className="p-badge warn">Private Session Active on Unit</span>
                      ) : (
                        <span className="p-badge idle">Standby (Not Exercising)</span>
                      )}
                    </div>

                    {liveMatch ? (
                      <>
                        <div className={`p-banner ${isRestingLive ? 'rest' : liveColor}`}>
                          {liveColor === 'green' ? (
                            <CheckCircle2 size={24} />
                          ) : liveColor === 'red' ? (
                            <ArrowUp size={24} />
                          ) : liveColor === 'yellow' ? (
                            <ArrowDown size={24} />
                          ) : (
                            <WifiOff size={24} />
                          )}
                          <div>
                            <div style={{ fontSize: '15px', fontWeight: 800 }}>
                              {isRestingLive
                                ? `REST PERIOD — Next rep in ${telemetry.restRemainingSec}s`
                                : telemetry.status === 'PAUSED'
                                  ? 'WORKOUT PAUSED'
                                  : telemetry.feedbackLabel || 'ACTIVE'}
                            </div>
                            <div style={{ fontSize: '13px', fontWeight: 600 }}>
                              {isRestingLive ? 'Patient relaxing between holds.' : telemetry.instruction}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                          <div>
                            <span className="p-kpa-big">
                              {typeof telemetry.pressureKpa === 'number'
                                ? telemetry.pressureKpa.toFixed(1)
                                : '---'}
                            </span>
                            <span style={{ fontSize: '18px', fontWeight: 700, marginLeft: '4px', color: '#475569' }}>
                              kPa
                            </span>
                          </div>
                          {typeof telemetry.batteryPct === 'number' && (
                            <span className={`p-badge ${telemetry.batteryPct <= 20 ? 'warn' : 'idle'}`}>
                              <BatteryCharging size={14} /> Pad Battery {telemetry.batteryPct}%
                            </span>
                          )}
                        </div>

                        <div className="p-gauge-track">
                          <div
                            className="p-gauge-fill"
                            style={{
                              width: `${livePct}%`,
                              background:
                                liveColor === 'green'
                                  ? '#15803d'
                                  : liveColor === 'red'
                                    ? '#b91c1c'
                                    : liveColor === 'yellow'
                                      ? '#b45309'
                                      : '#475569',
                            }}
                          />
                          <div
                            className="p-gauge-zone"
                            style={{ left: `${minBandPct}%`, width: `${Math.max(3, maxBandPct - minBandPct)}%` }}
                          />
                        </div>

                        <PressureChart
                          dataPoints={livePoints}
                          minPressure={telemetry.minPressure ?? selectedPatient.defaultConfig.minPressure}
                          maxPressure={telemetry.maxPressure ?? selectedPatient.defaultConfig.maxPressure}
                          title="Live Cushion Force (kPa)"
                        />
                      </>
                    ) : (
                      <div style={{ padding: '18px 0', color: '#475569', fontSize: '14px' }}>
                        {telemetry.privateSession
                          ? 'Another household member with private settings is currently using the unit.'
                          : `${selectedPatient.name} is not currently in an active workout. When they start exercising, pressure & timer updates appear live here automatically.`}
                      </div>
                    )}
                  </section>

                  <section className="p-card">
                    <h3 className="p-card-title">Prescription &amp; Progress</h3>
                    <div className="p-kpi-grid">
                      <div className="p-kpi">
                        <div className="p-kpi-lbl">Hold Timer</div>
                        <div className="p-kpi-val">
                          {liveMatch
                            ? isRestingLive
                              ? `${telemetry.restRemainingSec}s rest`
                              : `${telemetry.holdRemainingSec}s`
                            : `${selectedPatient.defaultConfig.holdDurationSec}s`}
                        </div>
                      </div>
                      <div className="p-kpi">
                        <div className="p-kpi-lbl">Repetitions</div>
                        <div className="p-kpi-val">
                          {liveMatch
                            ? `${telemetry.completedReps}/${telemetry.totalReps}`
                            : `0/${selectedPatient.defaultConfig.repetitions}`}
                        </div>
                      </div>
                      <div className="p-kpi">
                        <div className="p-kpi-lbl">Target Zone</div>
                        <div className="p-kpi-val" style={{ fontSize: '16px' }}>
                          {selectedPatient.defaultConfig.minPressure}–{selectedPatient.defaultConfig.maxPressure} kPa
                        </div>
                      </div>
                      <div className="p-kpi">
                        <div className="p-kpi-lbl">Total Workouts</div>
                        <div className="p-kpi-val">{sessions.length}</div>
                      </div>
                    </div>
                    {selectedPatient.notes && (
                      <div className="p-alert info">Note: {selectedPatient.notes}</div>
                    )}
                    {selectedPatient.pendingConfig && (
                      <div className="p-alert info">
                        Queued update ({selectedPatient.pendingConfig.minPressure}–{selectedPatient.pendingConfig.maxPressure} kPa) awaiting next check-in on device.
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* REPORTS TAB */}
              {activeTab === 'reports' && (
                <section className="p-card">
                  <div className="p-card-head">
                    <h2 className="p-card-title">
                      {selectedSessionDetail
                        ? `Report #${selectedSessionDetail.id} — ${selectedSessionDetail.patientName}`
                        : `Workout Reports (${sessions.length})`}
                    </h2>
                    {selectedSessionDetail && (
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="p-btn secondary"
                          onClick={() => handleDownloadExport(selectedSessionDetail.id, 'html')}
                        >
                          <FileText size={14} /> Doctor Report
                        </button>
                        <button
                          type="button"
                          className="p-btn secondary"
                          onClick={() => handleDownloadExport(selectedSessionDetail.id, 'csv')}
                        >
                          <FileSpreadsheet size={14} /> CSV
                        </button>
                        <button
                          type="button"
                          className="p-btn secondary"
                          onClick={() => handleDownloadExport(selectedSessionDetail.id, 'json')}
                        >
                          <Download size={14} /> JSON
                        </button>
                        <button
                          type="button"
                          className="p-btn primary"
                          onClick={() => setSelectedSessionDetail(null)}
                        >
                          All Sessions
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedSessionDetail ? (
                    <>
                      <div className="p-kpi-grid cols-3">
                        <div className="p-kpi">
                          <div className="p-kpi-lbl">Reps Completed</div>
                          <div className="p-kpi-val">
                            {selectedSessionDetail.completedReps}/{selectedSessionDetail.totalRepsPrescribed}
                          </div>
                        </div>
                        <div className="p-kpi">
                          <div className="p-kpi-lbl">Time In Target</div>
                          <div className="p-kpi-val">{selectedSessionDetail.timeInTargetPct}%</div>
                        </div>
                        <div className="p-kpi">
                          <div className="p-kpi-lbl">Avg / Peak kPa</div>
                          <div className="p-kpi-val" style={{ fontSize: '16px' }}>
                            {selectedSessionDetail.avgPressure ?? '—'} / {selectedSessionDetail.maxPressure ?? '—'}
                          </div>
                        </div>
                      </div>

                      <PressureChart
                        dataPoints={detailChartPoints}
                        minPressure={selectedSessionDetail.prescribedMinPressure}
                        maxPressure={selectedSessionDetail.prescribedMaxPressure}
                        title="Recorded Cushion Pressure (kPa)"
                      />
                    </>
                  ) : sessions.length === 0 ? (
                    <p style={{ color: '#475569' }}>No workouts recorded yet for this member.</p>
                  ) : (
                    <div className="p-table-wrap">
                      <table className="p-table">
                        <thead>
                          <tr>
                            <th>Date &amp; Time</th>
                            <th>Reps</th>
                            <th>Avg / Max</th>
                            <th>In Target</th>
                            <th>Status</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {sessions.map((s) => (
                            <tr key={s.id}>
                              <td>{new Date(s.startedAt).toLocaleString()}</td>
                              <td>{s.completedReps}/{s.totalRepsPrescribed}</td>
                              <td>{s.avgPressure ?? '—'} / {s.maxPressure ?? '—'} kPa</td>
                              <td>{s.timeInTargetPct}%</td>
                              <td>
                                <span className={`p-badge ${s.completionStatus === 'completed' ? 'live' : 'warn'}`}>
                                  {s.completionStatus === 'completed' ? 'Completed' : 'Partial'}
                                </span>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="p-btn secondary"
                                  style={{ minHeight: '34px', padding: '0 10px' }}
                                  onClick={() => handleOpenSessionDetail(s.id)}
                                >
                                  Inspect
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* TRENDS TAB */}
              {activeTab === 'trends' && (
                <section className="p-card">
                  <h2 className="p-card-title">Recovery Progress &amp; Adherence</h2>
                  <div className="p-kpi-grid cols-3">
                    <div className="p-kpi">
                      <div className="p-kpi-lbl">Completed Workouts</div>
                      <div className="p-kpi-val">{trendStats.completed} / {trendStats.total}</div>
                    </div>
                    <div className="p-kpi">
                      <div className="p-kpi-lbl">Avg Target Accuracy</div>
                      <div className="p-kpi-val">{trendStats.total > 0 ? `${trendStats.avgTarget}%` : '—'}</div>
                    </div>
                    <div className="p-kpi">
                      <div className="p-kpi-lbl">Best Peak Pressure</div>
                      <div className="p-kpi-val">{trendStats.peakKpa > 0 ? `${trendStats.peakKpa} kPa` : '—'}</div>
                    </div>
                  </div>
                  <PressureChart
                    dataPoints={trendStats.chartPoints}
                    minPressure={selectedPatient.defaultConfig.minPressure}
                    maxPressure={selectedPatient.defaultConfig.maxPressure}
                    title="Average Session Pressure Trend (Last 14 Workouts)"
                  />
                </section>
              )}

              {/* DOCTOR REMOTE PLAN EDITOR (RBAC Protected) */}
              {activeTab === 'plan' && isDoctor && planDraft && (
                <section className="p-card">
                  <div className="p-card-head">
                    <h2 className="p-card-title">
                      <Sliders size={17} /> Remote Prescription Queue ({selectedPatient.name})
                    </h2>
                    <span className="p-badge warn">Applies safely when patient is idle</span>
                  </div>

                  <form onSubmit={handleDoctorSavePlan} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div className="p-form-grid">
                      <div>
                        <label style={{ fontSize: '12px', fontWeight: 700 }}>Min Pressure (1–38 kPa)</label>
                        <input
                          className="p-input"
                          type="number"
                          min={1}
                          max={38}
                          value={planDraft.minPressure}
                          onChange={(e) => setPlanDraft({ ...planDraft, minPressure: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '12px', fontWeight: 700 }}>Max Pressure (3–40 kPa)</label>
                        <input
                          className="p-input"
                          type="number"
                          min={3}
                          max={40}
                          value={planDraft.maxPressure}
                          onChange={(e) => setPlanDraft({ ...planDraft, maxPressure: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '12px', fontWeight: 700 }}>Hold Duration (s)</label>
                        <input
                          className="p-input"
                          type="number"
                          min={1}
                          max={120}
                          value={planDraft.holdDurationSec}
                          onChange={(e) => setPlanDraft({ ...planDraft, holdDurationSec: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '12px', fontWeight: 700 }}>Repetitions</label>
                        <input
                          className="p-input"
                          type="number"
                          min={1}
                          max={50}
                          value={planDraft.repetitions}
                          onChange={(e) => setPlanDraft({ ...planDraft, repetitions: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '12px', fontWeight: 700 }}>Rest Time (s)</label>
                        <input
                          className="p-input"
                          type="number"
                          min={0}
                          max={180}
                          value={planDraft.restDurationSec}
                          onChange={(e) => setPlanDraft({ ...planDraft, restDurationSec: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '12px', fontWeight: 700 }}>Session Limit (s)</label>
                        <input
                          className="p-input"
                          type="number"
                          min={10}
                          max={3600}
                          value={planDraft.sessionDurationSec}
                          onChange={(e) => setPlanDraft({ ...planDraft, sessionDurationSec: e.target.value })}
                        />
                      </div>
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '13px' }}>
                      <input
                        type="checkbox"
                        checked={planLocked}
                        onChange={(e) => setPlanLocked(e.target.checked)}
                        style={{ width: '18px', height: '18px' }}
                      />
                      <Lock size={14} /> Lock home target steppers on device (Doctor prescribed only)
                    </label>

                    <div>
                      <label style={{ fontSize: '12px', fontWeight: 700 }}>Clinician Notes</label>
                      <textarea
                        className="p-textarea"
                        rows={2}
                        value={planNotes}
                        onChange={(e) => setPlanNotes(e.target.value)}
                        placeholder="Guidance shown on patient Home tab..."
                      />
                    </div>

                    {planSaveErr && <div className="p-alert err">{planSaveErr}</div>}
                    {planSaveMsg && (
                      <div className="p-alert ok">
                        <CheckCircle2 size={16} />
                        <span>{planSaveMsg}</span>
                      </div>
                    )}

                    <button type="submit" className="p-btn primary">
                      <Save size={16} /> Queue Remote Prescription Update
                    </button>
                  </form>
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
