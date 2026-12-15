const { loadSettings } = require('../../config/settingsStore');
const { verifySessionCookie, requireAuthOrApiKey } = require('../../auth/authMiddleware');

const API_KEY = (process.env.VIDEO360_API_KEY || '').trim();

const loginAttempts = new Map();
const loginCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of loginAttempts.entries()) {
    if (now - rec.first > 15 * 60 * 1000) loginAttempts.delete(ip);
  }
}, 10 * 60 * 1000);
if (loginCleanupTimer.unref) loginCleanupTimer.unref();

function securityHeadersMiddleware(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

function loginRateLimiter(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const rec = loginAttempts.get(ip) || { count: 0, first: now };
  if (now - rec.first > windowMs) {
    rec.count = 1;
    rec.first = now;
  } else {
    rec.count++;
  }
  loginAttempts.set(ip, rec);
  if (rec.count > 10) {
    return res.status(429).json({ ok: false, error: 'Muitas tentativas de login. Aguarde 15 minutos.' });
  }
  next();
}

function matchesHostOrigin(rawUrl, host) {
  if (!rawUrl || !host) return false;
  try {
    return new URL(rawUrl).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
}

function requireApiKeyIfExternal(req, res, next) {
  return requireAuthOrApiKey(req, res, () => {
    const savedKey = (loadSettings().integration?.apiKey || '').trim();
    const activeKey = savedKey || API_KEY;
    if (!activeKey || activeKey === 'troque-por-uma-chave-forte-aqui') return next();

    const origin = req.headers.origin || '';
    const host = req.get('host') || '';
    const referer = req.headers.referer || '';
    const isSameOriginUi = matchesHostOrigin(origin, host) || matchesHostOrigin(referer, host);
    if (isSameOriginUi || verifySessionCookie(req)) return next();

    const headerKey = (req.headers['x-api-key'] || '').trim()
      || ((req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim())
      || (req.query.apiKey || '').trim();

    if (headerKey === activeKey) return next();
    return res.status(401).json({ error: 'API Key inválida ou ausente (envie header X-API-Key).' });
  });
}

module.exports = {
  securityHeadersMiddleware,
  loginRateLimiter,
  requireApiKeyIfExternal
};
