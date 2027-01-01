/**
 * Persistent app settings, stored as JSON next to the server (config.json).
 * Unknown keys and wrong types are ignored so a damaged file falls back to
 * the defaults instead of stopping the server.
 */

const fs = require('fs');

const ALERT_DEFAULTS = Object.freeze({
  enabled: true, // watch the thresholds below
  notify: true, // show a Windows notification from the tray app
  cpu: 90, // CPU usage, percent
  ram: 85, // memory usage, percent
  gpuTemp: 85, // GPU temperature, degrees Celsius
  disk: 95, // disk space used, percent
});

// Allowed range for each alert threshold.
const ALERT_LIMITS = Object.freeze({
  cpu: [10, 100],
  ram: [10, 100],
  gpuTemp: [40, 120],
  disk: [10, 100],
});

const DEFAULTS = Object.freeze({ lanAccess: false, port: 3000, alerts: ALERT_DEFAULTS });

function isValidPort(value) {
  return Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/**
 * Check a change to the alert settings. Returns a message describing the
 * first problem, or null when every value given is acceptable.
 */
function validateAlerts(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return 'alerts must be an object.';
  for (const key of Object.keys(change)) {
    if (key === 'enabled' || key === 'notify') {
      if (typeof change[key] !== 'boolean') return `alerts.${key} must be true or false.`;
    } else if (ALERT_LIMITS[key]) {
      const [min, max] = ALERT_LIMITS[key];
      if (!Number.isInteger(change[key]) || change[key] < min || change[key] > max) {
        return `alerts.${key} must be a whole number from ${min} to ${max}.`;
      }
    } else {
      return `alerts.${key} is not a setting.`;
    }
  }
  return null;
}

function normaliseAlerts(raw) {
  const alerts = { ...ALERT_DEFAULTS };
  if (!raw || typeof raw !== 'object') return alerts;
  for (const key of Object.keys(ALERT_DEFAULTS)) {
    if (raw[key] !== undefined && validateAlerts({ [key]: raw[key] }) === null) alerts[key] = raw[key];
  }
  return alerts;
}

function normalise(raw) {
  const settings = { ...DEFAULTS, alerts: normaliseAlerts(raw && typeof raw === 'object' ? raw.alerts : null) };
  if (raw && typeof raw === 'object' && typeof raw.lanAccess === 'boolean') {
    settings.lanAccess = raw.lanAccess;
  }
  if (raw && typeof raw === 'object' && isValidPort(raw.port)) {
    settings.port = raw.port;
  }
  return settings;
}

function copy(settings) {
  return { ...settings, alerts: { ...settings.alerts } };
}

function createSettingsStore(filePath) {
  let current = normalise(null);

  return {
    load() {
      try {
        current = normalise(JSON.parse(fs.readFileSync(filePath, 'utf8')));
      } catch (err) {
        if (err.code !== 'ENOENT') {
          console.error(`[settings] Could not read ${filePath}, using defaults: ${err.message}`);
        }
        current = normalise(null);
      }
      return copy(current);
    },
    get() {
      return copy(current);
    },
    /** Merge a change, write it to disk, and return the new settings. */
    update(change) {
      const next = normalise({
        ...current,
        ...change,
        alerts: { ...current.alerts, ...(change && change.alerts) },
      });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
      fs.renameSync(tmp, filePath);
      current = next;
      return copy(current);
    },
  };
}

/**
 * Pick the address to listen on. A HOST environment variable always wins
 * and locks the setting; otherwise the saved LAN access choice decides.
 */
function resolveHost(envHost, settings) {
  if (envHost) return { host: envHost, locked: true };
  return { host: settings.lanAccess ? '0.0.0.0' : '127.0.0.1', locked: false };
}

/**
 * Pick the port to listen on. A valid PORT environment variable wins and
 * locks the setting; otherwise the saved port is used.
 */
function resolvePort(envPort, settings) {
  const fromEnv = Number(envPort);
  if (envPort && Number.isInteger(fromEnv) && fromEnv > 0 && fromEnv <= 65535) {
    return { port: fromEnv, locked: true };
  }
  return { port: settings.port, locked: false };
}

/** True when an address is only reachable from this machine. */
function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/** True for a socket address that belongs to this machine. */
function isLoopbackAddress(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** True when a Host header names this machine, which blocks DNS rebinding. */
function isLocalHostHeader(hostHeader) {
  if (!hostHeader) return false;
  const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

module.exports = {
  DEFAULTS,
  ALERT_DEFAULTS,
  ALERT_LIMITS,
  validateAlerts,
  createSettingsStore,
  isValidPort,
  resolveHost,
  resolvePort,
  isLoopbackHost,
  isLoopbackAddress,
  isLocalHostHeader,
};
