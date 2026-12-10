const crypto = require('crypto');
const { loadSettings, saveSettings } = require('../config/settingsStore');

/**
 * Autenticação leve e segura para o painel Video360 Studio:
 * - Senha com hash scrypt + salt aleatório (zero texto plano)
 * - Cookie HttpOnly assinado com HMAC-SHA256 (v360_session)
 * - Mantém compatibilidade total com chamadas internas do Social360 (rede Docker) e X-API-Key/MCP
 */

const COOKIE_NAME = 'v360_session';
const SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 dias

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function getOrCreateSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const s = loadSettings();
  if (s.auth?.sessionSecret && s.auth.sessionSecret.length >= 32) {
    return s.auth.sessionSecret;
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  saveSettings({ auth: { sessionSecret: fresh } });
  return fresh;
}

function signSession(username) {
  const secret = getOrCreateSessionSecret();
  const payload = Buffer.from(JSON.stringify({
    u: username,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  header.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      map[k] = v;
    }
  });
  return map;
}

function verifySessionCookie(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token || !token.includes('.')) return null;

  const [payload, sig] = token.split('.');
  const secret = getOrCreateSessionSecret();
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

function setSessionCookie(res, username, req) {
  const token = signSession(username);
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SEC}`
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function isAuthActive() {
  const s = loadSettings();
  const hasPass = Boolean(s.auth?.passwordHash || process.env.ADMIN_PASSWORD);
  return Boolean((s.auth?.enabled || process.env.ADMIN_PASSWORD) && hasPass);
}

function checkCredentials(username, password) {
  const s = loadSettings();
  const expectedUser = (s.auth?.username || process.env.ADMIN_USER || 'admin').trim();
  if (String(username || '').trim().toLowerCase() !== expectedUser.toLowerCase()) return false;

  if (s.auth?.passwordHash) {
    return verifyPassword(password, s.auth.passwordHash);
  }
  if (process.env.ADMIN_PASSWORD) {
    return String(password || '') === String(process.env.ADMIN_PASSWORD);
  }
  return false;
}

/**
 * Detecta se a chamada veio da rede interna Docker (ex: container Social360 pub_rs -> video360_studio:3002)
 * sem passar pelo proxy público HTTPS.
 */
function isInternalServiceCall(req) {
  const host = (req.get('host') || '').toLowerCase();
  const hasPublicProxy = Boolean(req.headers['x-forwarded-host'] || req.headers['cf-connecting-ip']);
  if (hasPublicProxy) return false;
  return host.startsWith('video360_studio') || host.startsWith('localhost') || host.startsWith('127.0.0.1');
}

function hasValidApiKey(req) {
  const savedKey = (loadSettings().integration?.apiKey || '').trim();
  const envKey = (process.env.VIDEO360_API_KEY || '').trim();
  const activeKey = savedKey || envKey;
  if (!activeKey || activeKey === 'troque-por-uma-chave-forte-aqui') return false;

  const headerKey = (req.headers['x-api-key'] || '').trim() ||
    ((req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()) ||
    (req.query.apiKey || '').trim();
  return headerKey === activeKey;
}

/**
 * Middleware de proteção para rotas da API administrativa e projetos.
 */
function requireAuthOrApiKey(req, res, next) {
  // 1. Se autenticação de painel não foi ativada ainda, cai apenas na verificação de X-API-Key para externos
  if (!isAuthActive()) return next();

  // 2. Sessão de navegador autenticada via cookie HttpOnly
  const session = verifySessionCookie(req);
  if (session) {
    req.authUser = session.u;
    return next();
  }

  // 3. Chamada autenticada por X-API-Key (MCP / automação externa)
  if (hasValidApiKey(req)) return next();

  // 4. Ponte interna Docker (Social360 pub_rs -> video360_studio:3002) sem proxy público
  if (isInternalServiceCall(req)) return next();

  return res.status(401).json({
    ok: false,
    authRequired: true,
    error: 'Autenticação necessária. Faça login no Video360 Studio.'
  });
}

module.exports = {
  hashPassword,
  verifyPassword,
  verifySessionCookie,
  setSessionCookie,
  clearSessionCookie,
  isAuthActive,
  checkCredentials,
  requireAuthOrApiKey,
  hasValidApiKey,
  isInternalServiceCall
};
