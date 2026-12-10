const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');

let cachedMasterKey = null;

/**
 * Loads or generates a persistent 32-byte AES-256 master key stored in .env (chmod 600).
 */
function getMasterKey() {
  if (cachedMasterKey) return cachedMasterKey;

  let hex = (process.env.LUMUS_MASTER_KEY || '').trim();
  if (!hex || hex.length !== 64) {
    hex = crypto.randomBytes(32).toString('hex');
    process.env.LUMUS_MASTER_KEY = hex;
    try {
      const existing = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
      if (!existing.includes('LUMUS_MASTER_KEY=')) {
        const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
        fs.appendFileSync(ENV_PATH, `${prefix}LUMUS_MASTER_KEY=${hex}\n`, { mode: 0o600 });
        fs.chmodSync(ENV_PATH, 0o600);
      }
    } catch {
      // fallback to in-memory if filesystem read-only
    }
  }
  cachedMasterKey = Buffer.from(hex, 'hex');
  return cachedMasterKey;
}

/**
 * Encrypts sensitive strings (API keys, OAuth tokens, IMAP passwords) using AES-256-GCM.
 */
function encryptSecret(plaintext) {
  if (!plaintext) return '';
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

/**
 * Decrypts AES-256-GCM encrypted strings. Returns plaintext directly if unencrypted legacy value.
 */
function decryptSecret(ciphertext) {
  if (!ciphertext) return '';
  const str = String(ciphertext);
  if (!str.startsWith('enc:v1:')) return str;
  const parts = str.split(':');
  if (parts.length !== 5) return '';
  try {
    const key = getMasterKey();
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const enc = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const [, salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function maskSecret(val) {
  if (!val) return '';
  if (val === 'agy') return 'agy-cli';
  if (val === 'ollama') return 'local-ollama';
  if (val.length < 8) return '••••••••';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
}

/**
 * Security headers middleware (CSP, anti-clickjacking, nosniff, referrer policy).
 */
function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self';"
  );
  next();
}

/**
 * Simple in-memory rate limiter for auth endpoints (20 attempts per 15 min per IP).
 */
const rateBuckets = new Map();
function authRateLimit(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 25;

  let bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(ip, bucket);
  }
  bucket.count++;
  if (bucket.count > maxAttempts) {
    return res.status(429).json({ ok: false, error: 'Too many authentication attempts. Try again in 15 minutes.' });
  }
  next();
}

module.exports = {
  getMasterKey,
  encryptSecret,
  decryptSecret,
  hashPassword,
  verifyPassword,
  generateToken,
  parseCookies,
  maskSecret,
  securityHeaders,
  authRateLimit,
};
