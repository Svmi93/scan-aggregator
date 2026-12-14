import crypto from 'node:crypto';

const COOKIE_NAME = 'scan_agg_session';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 jours

function getConfiguredPassword() {
  return process.env.APP_PASSWORD?.trim() || '';
}

export function isAuthEnabled() {
  return getConfiguredPassword().length > 0;
}

function getSigningKey() {
  const explicit = process.env.AUTH_SECRET?.trim();
  if (explicit) return explicit;
  return crypto
    .createHash('sha256')
    .update(`scan-agg-secret::${getConfiguredPassword()}`)
    .digest('hex');
}

function signPayload(payload) {
  return crypto.createHmac('sha256', getSigningKey()).update(payload).digest('base64url');
}

export function verifyPassword(candidate) {
  const expected = getConfiguredPassword();
  if (!expected || typeof candidate !== 'string') return false;

  const hashA = crypto.createHash('sha256').update(candidate).digest();
  const hashB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function createSessionToken() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC;
  const payload = `v1.${exp}`;
  const sig = signPayload(payload);
  return `${payload}.${sig}`;
}

export function isValidSessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;

  const exp = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const payload = `${parts[0]}.${parts[1]}`;
  const expectedSig = signPayload(payload);

  const bufA = Buffer.from(parts[2]);
  const bufB = Buffer.from(expectedSig);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isRequestAuthenticated(req) {
  if (!isAuthEnabled()) return true;

  // 1. Cookie signé HttpOnly (utilisé automatiquement par fetch et <img> /api/proxy)
  const cookies = parseCookies(req.headers.cookie);
  if (isValidSessionToken(cookies[COOKIE_NAME])) {
    return true;
  }

  // 2. Optionnel : header X-App-Password (pratique pour le Userscript Tampermonkey en mode cloud)
  const headerPassword = req.headers['x-app-password'];
  if (typeof headerPassword === 'string' && verifyPassword(headerPassword)) {
    return true;
  }

  return false;
}

export function setSessionCookie(req, res) {
  const token = createSessionToken();
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

export function requireAuth(req, res, next) {
  if (!isAuthEnabled() || isRequestAuthenticated(req)) {
    return next();
  }
  return res.status(401).json({
    error: 'Authentification requise.',
    authRequired: true,
  });
}
