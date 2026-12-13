const fs = require('fs');
const path = require('path');

const CACHE_FILE = path.join(__dirname, '..', 'data', 'license_cache.json');
const GRACE_MS = 24 * 60 * 60 * 1000; // 24h offline grace for temporary office Wi-Fi drops
const CHECK_INTERVAL_MS = 30 * 60 * 1000; // Re-verify every 30 minutes

const state = {
  enabled: false,
  active: true,
  company: null,
  plan: null,
  seats: null,
  model: null,
  expiresAt: null,
  lastVerifiedAt: null,
  reason: null,
  message: null,
};

function getProxyUrl() {
  return String(process.env.LUMUS_PROXY_URL || '').trim().replace(/\/+$/, '');
}

function getLicenseKey() {
  return String(process.env.LUMUS_LICENSE_KEY || '').trim();
}

function isProxyEnabled() {
  return Boolean(getProxyUrl());
}

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function saveCache(obj) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(obj, null, 2));
  } catch {
    // ignore
  }
}

function markLicensePaused(message, reason = 'paused') {
  state.enabled = isProxyEnabled();
  state.active = false;
  state.reason = reason;
  state.message = message || 'Subscription paused. Please contact Lumus support (+91 9074713467).';
  saveCache({ ...state, cachedAt: Date.now() });
}

async function verifyLicenseNow() {
  const proxyUrl = getProxyUrl();
  const key = getLicenseKey();

  if (!proxyUrl) {
    state.enabled = false;
    state.active = true;
    state.reason = null;
    state.message = null;
    return getLicenseState();
  }

  state.enabled = true;
  if (!key) {
    markLicensePaused('Lumus license key missing. Contact Lumus support (+91 9074713467).', 'missing_key');
    return getLicenseState();
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(`${proxyUrl}/v1/license/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lumus-License-Key': key,
      },
      body: '{}',
      signal: controller.signal,
    });
    clearTimeout(timer);

    const data = await res.json().catch(() => ({}));
    if (res.status === 403 || data.active === false) {
      markLicensePaused(data.message || data.error, data.reason || 'paused');
      return getLicenseState();
    }
    if (res.ok && data.active) {
      state.active = true;
      state.company = data.company || null;
      state.plan = data.plan || null;
      state.seats = data.seats || null;
      state.model = data.model || null;
      state.expiresAt = data.expiresAt || null;
      state.lastVerifiedAt = new Date().toISOString();
      state.reason = null;
      state.message = null;
      saveCache({ ...state, cachedAt: Date.now() });
      return getLicenseState();
    }
  } catch {
    // Network / offline fallback: honor 24h grace window if previously verified active
    const cached = loadCache();
    if (cached && cached.active && cached.cachedAt && Date.now() - cached.cachedAt < GRACE_MS) {
      Object.assign(state, {
        active: true,
        company: cached.company,
        plan: cached.plan,
        seats: cached.seats,
        model: cached.model,
        expiresAt: cached.expiresAt,
        lastVerifiedAt: cached.lastVerifiedAt,
        reason: null,
        message: null,
      });
      return getLicenseState();
    }
    markLicensePaused(
      'Unable to verify Lumus license (offline > 24h). Connect to the internet or contact Lumus (+91 9074713467).',
      'offline_expired'
    );
  }
  return getLicenseState();
}

function getLicenseState() {
  return { ...state };
}

function startLicenseWatcher() {
  if (!isProxyEnabled()) return;
  verifyLicenseNow().catch(() => {});
  const timer = setInterval(() => {
    verifyLicenseNow().catch(() => {});
  }, CHECK_INTERVAL_MS);
  if (timer.unref) timer.unref();
}

function requireActiveLicense(_req, res, next) {
  if (!isProxyEnabled()) return next();
  if (!state.active) {
    return res.status(402).json({
      ok: false,
      licensePaused: true,
      reason: state.reason || 'paused',
      error: state.message || 'Subscription paused. Please contact Lumus support (+91 9074713467).',
    });
  }
  return next();
}

module.exports = {
  getProxyUrl,
  getLicenseKey,
  isProxyEnabled,
  getLicenseState,
  verifyLicenseNow,
  markLicensePaused,
  startLicenseWatcher,
  requireActiveLicense,
};
