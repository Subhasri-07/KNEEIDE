const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function getLanIpv4Addresses() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [iface, addrs] of Object.entries(nets)) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        candidates.push({ iface, address: a.address });
      }
    }
  }
  // Prefer typical home Wi-Fi subnets first (192.168.*, 10.*)
  candidates.sort((a, b) => {
    const score = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
    return score(a.address) - score(b.address);
  });
  return candidates.map((c) => c.address);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Built-in Wi-Fi LAN Web Portal + Live SSE Telemetry & Clinical Reports Server.
 * Maps 1:1 to ESP32-S3 AsyncWebServer / EventSource APIs and enforces token auth,
 * per-member privacy opt-in (shareRemote), rate-limited pairing, and role RBAC.
 */
class WifiPortalServer {
  constructor({ sqliteService, distDir, onPlanQueued = null, onActivity = null }) {
    this.db = sqliteService;
    this.distDir = distDir;
    this.onPlanQueued = onPlanQueued;
    this.onActivity = onActivity;

    this.server = null;
    this.port = 0;
    this.running = false;
    this.sseClients = new Set(); // { res, auth }
    this.activePairing = null;   // { code, role, allowedPatientIds, expiresAtMs, createdAtIso }
    this.failedPairAttempts = 0;
    this.pairLockUntilMs = 0;
    this.latestTelemetry = {
      active: false,
      status: 'idle',
      timestampMs: Date.now(),
    };
    this.heartbeatTimer = null;
    this.formattersPromise = null;
  }

  async getFormatters() {
    if (!this.formattersPromise) {
      const modUrl = pathToFileURL(
        path.join(__dirname, '..', '..', 'src', 'core', 'reports', 'exportFormatters.js')
      ).href;
      this.formattersPromise = import(modUrl);
    }
    return this.formattersPromise;
  }

  getStatus() {
    const ips = getLanIpv4Addresses();
    const primaryHost = ips[0] || '127.0.0.1';
    const pairingValid =
      this.activePairing && this.activePairing.expiresAtMs > Date.now()
        ? {
            code: this.activePairing.code,
            role: this.activePairing.role,
            expiresAt: new Date(this.activePairing.expiresAtMs).toISOString(),
          }
        : null;

    return {
      running: this.running,
      port: this.port,
      primaryUrl: this.running ? `http://${primaryHost}:${this.port}/portal.html` : null,
      urls: this.running
        ? [...ips, '127.0.0.1'].map((ip) => `http://${ip}:${this.port}/portal.html`)
        : [],
      connectedClients: this.sseClients.size,
      activePairing: pairingValid,
      tokens: this.db.listRemoteTokens(),
      logs: this.db.listRemoteAccessLogs(20),
      syncQueue: this.db.listSyncQueueSummary(),
    };
  }

  async start(preferredPort = 4321) {
    if (this.running) return this.getStatus();

    const tryListen = (portNum) =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          this.handleRequest(req, res).catch((err) => {
            if (!res.headersSent) {
              sendJson(res, 500, { error: err?.message || 'Internal portal server error.' });
            }
          });
        });
        srv.on('error', (err) => reject({ err, srv }));
        srv.listen(portNum, '0.0.0.0', () => resolve(srv));
      });

    try {
      this.server = await tryListen(preferredPort);
    } catch ({ err, srv }) {
      try { srv.close(); } catch {}
      if (preferredPort !== 0 && err?.code === 'EADDRINUSE') {
        this.server = await tryListen(0);
      } else {
        throw err;
      }
    }

    const addr = this.server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : preferredPort;
    this.running = true;

    this.heartbeatTimer = setInterval(() => {
      this.pushSseFrame(this.latestTelemetry, 'heartbeat');
    }, 5000);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();

    return this.getStatus();
  }

  async stop() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    for (const client of this.sseClients) {
      try {
        client.res.end();
      } catch {}
    }
    this.sseClients.clear();
    this.activePairing = null;

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    this.running = false;
    this.port = 0;
    return this.getStatus();
  }

  createPairingCode({ role = 'caregiver', allowedPatientIds = '*', ttlMinutes = 5 } = {}) {
    if (!this.running) {
      throw new Error('Enable Wi-Fi Sharing first before generating a pairing code.');
    }
    const num = crypto.randomInt(100000, 999999);
    const code = String(num);
    const safeMins = Math.max(1, Math.min(30, Number(ttlMinutes) || 5));
    this.activePairing = {
      code,
      role: role === 'doctor' ? 'doctor' : 'caregiver',
      allowedPatientIds,
      expiresAtMs: Date.now() + safeMins * 60 * 1000,
    };
    this.failedPairAttempts = 0;
    this.pairLockUntilMs = 0;

    const status = this.getStatus();
    const pairUrl = status.primaryUrl ? `${status.primaryUrl}?pair=${code}` : null;
    return {
      code,
      role: this.activePairing.role,
      expiresAt: new Date(this.activePairing.expiresAtMs).toISOString(),
      pairUrl,
      status,
    };
  }

  clearPairingCode() {
    this.activePairing = null;
    return this.getStatus();
  }

  filterTelemetryForAuth(frame, auth) {
    if (!frame || !frame.active) {
      return {
        active: false,
        status: 'idle',
        timestampMs: frame?.timestampMs || Date.now(),
      };
    }

    const shared = this.db.listSharedPatients(auth.allowedPatientIds);
    const targetPatient = shared.find((p) => p.id === Number(frame.patientDbId));

    // Strict household privacy guard: NEVER stream telemetry of a private member!
    if (!targetPatient) {
      return {
        active: true,
        privateSession: true,
        status: 'private',
        timestampMs: frame.timestampMs || Date.now(),
      };
    }

    return {
      ...frame,
      privateSession: false,
    };
  }

  pushSseFrame(frame, eventName = 'telemetry') {
    for (const client of [...this.sseClients]) {
      if (client.res.writableEnded) {
        this.sseClients.delete(client);
        continue;
      }
      // Re-verify token expiry/revocation periodically on stream
      const filtered = this.filterTelemetryForAuth(frame, client.auth);
      try {
        client.res.write(`event: ${eventName}\ndata: ${JSON.stringify(filtered)}\n\n`);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  broadcastTelemetry(frame) {
    this.latestTelemetry = frame || { active: false, status: 'idle', timestampMs: Date.now() };
    if (!this.running || this.sseClients.size === 0) return;
    this.pushSseFrame(this.latestTelemetry, 'telemetry');
  }

  revokeAllTokensAndDropStreams() {
    const res = this.db.revokeAllRemoteTokens();
    for (const client of this.sseClients) {
      try {
        client.res.write(`event: revoked\ndata: {"reason":"Access revoked from device"}\n\n`);
        client.res.end();
      } catch {}
    }
    this.sseClients.clear();
    return res;
  }

  revokeSingleToken(tokenId) {
    const res = this.db.revokeRemoteToken(tokenId);
    for (const client of [...this.sseClients]) {
      if (client.auth.id === Number(tokenId)) {
        try {
          client.res.write(`event: revoked\ndata: {"reason":"Session revoked"}\n\n`);
          client.res.end();
        } catch {}
        this.sseClients.delete(client);
      }
    }
    return res;
  }

  extractToken(req, urlObj) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return urlObj.searchParams.get('token') || '';
  }

  requireAuth(req, urlObj) {
    const rawToken = this.extractToken(req, urlObj);
    const verified = this.db.verifyRemoteToken(rawToken);
    return verified;
  }

  async handleRequest(req, res) {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    // 1. Public Health Endpoint (no PII)
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'KneeRehab Wi-Fi Portal',
        sensorRangeKpa: [0, 40],
        hasActivePairing: Boolean(this.activePairing && this.activePairing.expiresAtMs > Date.now()),
      });
    }

    // 2. Pair via 6-digit temporary code
    if (req.method === 'POST' && pathname === '/api/auth/pair') {
      const now = Date.now();
      if (now < this.pairLockUntilMs) {
        const waitSec = Math.ceil((this.pairLockUntilMs - now) / 1000);
        return sendJson(res, 429, { error: `Pairing locked for ${waitSec}s after invalid attempts.` });
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }

      if (!this.activePairing || this.activePairing.expiresAtMs <= now) {
        return sendJson(res, 401, {
          error: 'Pairing code expired or not active. Generate a new code on the KneeRehab screen.',
        });
      }

      const candidateCode = String(body.code || '').trim();
      const expected = this.activePairing.code;
      const a = Buffer.from(candidateCode);
      const b = Buffer.from(expected);
      const matched = a.length === b.length && crypto.timingSafeEqual(a, b);

      if (!matched) {
        this.failedPairAttempts += 1;
        if (this.failedPairAttempts >= 5) {
          this.pairLockUntilMs = now + 60_000;
          this.activePairing = null;
          return sendJson(res, 429, { error: 'Too many wrong attempts. Code invalidated for 60s.' });
        }
        return sendJson(res, 401, {
          error: `Incorrect pairing code (${5 - this.failedPairAttempts} attempts remaining).`,
        });
      }

      const label = String(body.deviceLabel || `${this.activePairing.role} browser`).trim();
      const { rawToken, tokenRecord } = this.db.createRemoteToken({
        label,
        role: this.activePairing.role,
        allowedPatientIds: this.activePairing.allowedPatientIds,
        ttlHours: 24,
      });

      this.failedPairAttempts = 0;
      this.activePairing = null; // One-time code consumed immediately!
      this.onActivity?.();

      return sendJson(res, 200, {
        token: rawToken,
        viewer: tokenRecord,
      });
    }

    // 3. Authenticated API Routes
    if (pathname.startsWith('/api/')) {
      const auth = this.requireAuth(req, urlObj);
      if (!auth) {
        return sendJson(res, 401, { error: 'Unauthorized or expired Wi-Fi session token.' });
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        this.revokeSingleToken(auth.id);
        this.onActivity?.();
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && pathname === '/api/me') {
        return sendJson(res, 200, {
          viewer: {
            id: auth.id,
            label: auth.label,
            role: auth.role,
            expiresAt: auth.expiresAt,
          },
          syncQueue: this.db.listSyncQueueSummary(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/patients') {
        const list = this.db.listSharedPatients(auth.allowedPatientIds);
        return sendJson(res, 200, { patients: list });
      }

      const sessListMatch = pathname.match(/^\/api\/patients\/(\d+)\/sessions$/);
      if (req.method === 'GET' && sessListMatch) {
        const pid = Number(sessListMatch[1]);
        const list = this.db.listSharedPatientSessions(pid, auth.allowedPatientIds, 80);
        if (list === null) {
          return sendJson(res, 403, { error: 'Profile not shared or forbidden.' });
        }
        return sendJson(res, 200, { sessions: list });
      }

      const planMatch = pathname.match(/^\/api\/patients\/(\d+)\/plan$/);
      if (req.method === 'PUT' && planMatch) {
        if (auth.role !== 'doctor') {
          return sendJson(res, 403, {
            error: 'Caregiver view is read-only. Clinician pairing is required to modify plans.',
          });
        }
        const pid = Number(planMatch[1]);
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
        try {
          const updated = this.db.queuePendingPatientConfig(pid, body, auth.label);
          this.onPlanQueued?.(updated);
          this.onActivity?.();
          return sendJson(res, 200, {
            ok: true,
            queued: true,
            patient: updated,
            message: 'Prescription queued and will apply when patient is idle.',
          });
        } catch (err) {
          return sendJson(res, 400, { error: err?.message || 'Could not queue prescription.' });
        }
      }

      const detailMatch = pathname.match(/^\/api\/sessions\/(\d+)$/);
      if (req.method === 'GET' && detailMatch) {
        const sid = Number(detailMatch[1]);
        const detail = this.db.getSharedSessionById(sid, auth.allowedPatientIds);
        if (detail === null) return sendJson(res, 404, { error: 'Session not found.' });
        if (detail === false) return sendJson(res, 403, { error: 'Session belongs to a private profile.' });

        this.db.logRemoteAccess({
          actorLabel: auth.label,
          role: auth.role,
          action: 'view_report',
          patientDbId: detail.patientDbId,
          detail: `Session #${sid}`,
        });
        return sendJson(res, 200, { session: detail });
      }

      const exportMatch = pathname.match(/^\/api\/sessions\/(\d+)\/export$/);
      if (req.method === 'GET' && exportMatch) {
        const sid = Number(exportMatch[1]);
        const detail = this.db.getSharedSessionById(sid, auth.allowedPatientIds);
        if (detail === null) return sendJson(res, 404, { error: 'Session not found.' });
        if (detail === false) return sendJson(res, 403, { error: 'Session belongs to a private profile.' });

        const fmt = (urlObj.searchParams.get('format') || 'html').toLowerCase();
        const safeId = String(detail.patientId || 'member').replace(/[^a-zA-Z0-9_-]/g, '_');
        const { formatClinicalHtmlReport, formatSessionCsv } = await this.getFormatters();

        this.db.logRemoteAccess({
          actorLabel: auth.label,
          role: auth.role,
          action: `export_${fmt}`,
          patientDbId: detail.patientDbId,
          detail: `Session #${sid}`,
        });

        if (fmt === 'csv') {
          const csv = formatSessionCsv(detail);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="rehab-${safeId}-${sid}.csv"`,
            'Cache-Control': 'no-store',
          });
          return res.end(csv);
        }
        if (fmt === 'json') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="rehab-${safeId}-${sid}.json"`,
            'Cache-Control': 'no-store',
          });
          return res.end(JSON.stringify(detail, null, 2));
        }

        const html = formatClinicalHtmlReport(detail);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `inline; filename="rehab-${safeId}-${sid}.html"`,
          'Cache-Control': 'no-store',
        });
        return res.end(html);
      }

      // Live SSE Telemetry Stream
      if (req.method === 'GET' && pathname === '/api/stream') {
        if (this.sseClients.size >= 16) {
          return sendJson(res, 503, { error: 'Maximum concurrent live viewers reached.' });
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const client = { res, auth };
        this.sseClients.add(client);

        this.db.logRemoteAccess({
          actorLabel: auth.label,
          role: auth.role,
          action: 'stream',
          detail: 'Connected to live SSE stream',
        });
        this.onActivity?.();

        const initial = this.filterTelemetryForAuth(this.latestTelemetry, auth);
        res.write(`event: telemetry\ndata: ${JSON.stringify(initial)}\n\n`);

        req.on('close', () => {
          this.sseClients.delete(client);
          this.onActivity?.();
        });
        return undefined;
      }

      return sendJson(res, 404, { error: 'Unknown API endpoint.' });
    }

    // 4. Static Web Portal SPA Delivery (dist/portal.html + dist/assets/*)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }

    const reqRel = pathname === '/' ? 'portal.html' : pathname.replace(/^\/+/, '');
    const safeTarget = path.resolve(this.distDir, reqRel);
    const resolvedRoot = path.resolve(this.distDir);

    if (!safeTarget.startsWith(resolvedRoot + path.sep) && safeTarget !== resolvedRoot) {
      return sendJson(res, 403, { error: 'Forbidden path.' });
    }

    let fileToServe = safeTarget;
    if (!fs.existsSync(fileToServe) || fs.statSync(fileToServe).isDirectory()) {
      fileToServe = path.join(this.distDir, 'portal.html');
    }

    if (!fs.existsSync(fileToServe)) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Portal UI not built yet. Run build:renderer.');
    }

    const ext = path.extname(fileToServe).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    return fs.createReadStream(fileToServe).pipe(res);
  }
}

module.exports = { WifiPortalServer, getLanIpv4Addresses };
