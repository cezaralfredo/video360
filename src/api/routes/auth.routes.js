const express = require('express');
const { loadSettings, saveSettings } = require('../../config/settingsStore');
const {
  hashPassword,
  verifySessionCookie,
  setSessionCookie,
  clearSessionCookie,
  isAuthActive,
  checkCredentials
} = require('../../auth/authMiddleware');
const { loginRateLimiter, requireApiKeyIfExternal } = require('../middlewares/security');

const router = express.Router();

router.get('/auth/status', (req, res) => {
  const s = loadSettings();
  const active = isAuthActive();
  const session = verifySessionCookie(req);
  res.json({
    ok: true,
    authActive: active,
    authenticated: active ? Boolean(session) : true,
    username: session?.u || s.auth?.username || process.env.ADMIN_USER || 'admin',
    hasPassword: Boolean(s.auth?.passwordHash || process.env.ADMIN_PASSWORD)
  });
});

router.post('/auth/login', loginRateLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!isAuthActive()) {
    return res.json({ ok: true, authenticated: true, message: 'Proteção por senha ainda não está ativada.' });
  }
  if (!checkCredentials(username, password)) {
    return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });
  }
  const cleanUser = String(username || 'admin').trim();
  setSessionCookie(res, cleanUser, req);
  res.json({ ok: true, authenticated: true, username: cleanUser });
});

router.post('/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.post('/auth/configure', requireApiKeyIfExternal, (req, res) => {
  try {
    const { enabled, username, newPassword } = req.body || {};
    const existing = loadSettings().auth || {};
    const nextUser = String(username || existing.username || 'admin').trim() || 'admin';
    let nextHash = existing.passwordHash || '';

    if (newPassword && String(newPassword).trim().length > 0) {
      if (String(newPassword).trim().length < 4) {
        return res.status(400).json({ ok: false, error: 'A senha precisa ter pelo menos 4 caracteres.' });
      }
      nextHash = hashPassword(String(newPassword).trim());
    }

    const willEnable = enabled !== undefined ? Boolean(enabled) : Boolean(existing.enabled);
    if (willEnable && !nextHash && !process.env.ADMIN_PASSWORD) {
      return res.status(400).json({ ok: false, error: 'Defina uma senha para ativar a proteção de login do painel.' });
    }

    saveSettings({
      auth: {
        enabled: willEnable,
        username: nextUser,
        passwordHash: nextHash
      }
    });

    if (willEnable) {
      setSessionCookie(res, nextUser, req);
    }

    res.json({
      ok: true,
      authActive: isAuthActive(),
      username: nextUser,
      message: willEnable
        ? `🔐 Login do painel ativado para o usuário "${nextUser}"!`
        : 'Proteção de login desativada.'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
