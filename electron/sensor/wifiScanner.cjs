const { execFile } = require('node:child_process');
const { getLanIpv4Addresses } = require('../server/wifiPortalServer.cjs');

function runCommand(cmd, args, timeoutMs = 4500) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve('');
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

/**
 * Inspect active host/device Wi-Fi status (used both on Windows dev laptop and Linux SBC).
 * Non-destructive read-only query.
 */
async function getHostWifiStatus() {
  const ips = getLanIpv4Addresses();
  const base = {
    connected: ips.length > 0,
    ssid: '',
    signalPct: null,
    ipAddress: ips[0] || '',
    allIps: ips,
  };

  if (process.platform === 'win32') {
    const out = await runCommand('netsh', ['wlan', 'show', 'interfaces']);
    if (out) {
      const stateMatch = out.match(/^\s*State\s*:\s*(.+)$/im);
      const ssidMatch = out.match(/^\s*SSID\s*:\s*(.+)$/im);
      const sigMatch = out.match(/^\s*Signal\s*:\s*(\d+)\s*%/im);
      const isUp = stateMatch ? stateMatch[1].trim().toLowerCase() === 'connected' : false;
      return {
        connected: isUp || ips.length > 0,
        ssid: ssidMatch ? ssidMatch[1].trim() : '',
        signalPct: sigMatch ? Number(sigMatch[1]) : null,
        ipAddress: ips[0] || '',
        allIps: ips,
      };
    }
  }
  return base;
}

/**
 * Scan nearby 2.4/5 GHz Wi-Fi SSIDs cleanly without shell interpolation.
 */
async function scanWifiNetworks() {
  if (process.platform !== 'win32') {
    return [];
  }
  const out = await runCommand('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], 5000);
  if (!out) return [];

  const networks = new Map();
  let currentSsid = '';
  let currentAuth = '';

  for (const rawLine of out.split(/\r?\n/)) {
    const line = rawLine.trim();
    const ssidMatch = line.match(/^SSID\s+\d+\s*:\s*(.*)$/i);
    if (ssidMatch) {
      currentSsid = ssidMatch[1].trim();
      currentAuth = '';
      if (currentSsid && !networks.has(currentSsid)) {
        networks.set(currentSsid, { ssid: currentSsid, signalPct: null, security: '' });
      }
      continue;
    }
    const authMatch = line.match(/^Authentication\s*:\s*(.+)$/i);
    if (authMatch && currentSsid) {
      currentAuth = authMatch[1].trim();
      const entry = networks.get(currentSsid);
      if (entry) entry.security = currentAuth;
      continue;
    }
    const sigMatch = line.match(/^Signal\s*:\s*(\d+)\s*%/i);
    if (sigMatch && currentSsid) {
      const sig = Number(sigMatch[1]);
      const entry = networks.get(currentSsid);
      if (entry && (entry.signalPct === null || sig > entry.signalPct)) {
        entry.signalPct = sig;
      }
    }
  }

  return [...networks.values()]
    .filter((n) => Boolean(n.ssid))
    .sort((a, b) => (b.signalPct ?? 0) - (a.signalPct ?? 0))
    .slice(0, 15);
}

module.exports = { getHostWifiStatus, scanWifiNetworks };
