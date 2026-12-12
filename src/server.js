require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  directVideoBlueprint,
  reviseVideoBlueprint,
  sanitizeBlueprint,
  resolveLlmCredentials,
  testDirectorLlmConnection
} = require('./director');
const { loadSettings, getMaskedSettings, saveSettings, isMaskedValue } = require('./config/settingsStore');
const { isJevActive, resolveJevConfig, evaluateBlueprintWithJev, testJevConnection } = require('./director/jevDecider');
const { runVisualQaAudit } = require('./director/visualQa');
const { generateAbHooks } = require('./director/hookFactory');
const { generateCtrThumbnailsForProject } = require('./media/thumbnailEngine');
const { MUSIC_MOODS, TRANSITION_STYLES } = require('./media/audioEngine');
const { resolveWhisperCredentials } = require('./media/autoClipper');
const { getStorageSummary, runStorageCleanup } = require('./engine/cleanup');
const { buildZipFromFiles } = require('./engine/zipBuilder');
const {
  hashPassword,
  verifySessionCookie,
  setSessionCookie,
  clearSessionCookie,
  isAuthActive,
  checkCredentials,
  requireAuthOrApiKey
} = require('./auth/authMiddleware');
const { checkFfmpegAvailable } = require('./engine/ffmpeg');
const { checkRemotionAvailable } = require('./engine/remotionRenderer');
const {
  OUTPUT_DIR,
  progressBus,
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  deleteProject,
  enqueueRenderJob,
  enqueueAutoClipJob,
  enqueueTalkingHeadJob,
  enqueueAbHooksRenderJob,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion,
  recoverStaleJobsOnStartup
} = require('./engine/jobQueue');
const { handleMcpJsonRpc } = require('./mcp/handler');

const app = express();
const PORT = Number(process.env.PORT) || 3002;
const API_KEY = (process.env.VIDEO360_API_KEY || '').trim();

app.set('trust proxy', 1);

// Headers de segurança HTTP
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Rate Limiter leve contra força bruta na rota de login
const loginAttempts = new Map();
const loginCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of loginAttempts.entries()) {
    if (now - rec.first > 15 * 60 * 1000) loginAttempts.delete(ip);
  }
}, 10 * 60 * 1000);
if (loginCleanupTimer.unref) loginCleanupTimer.unref();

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

function makeExtFilter(allowedExts, label) {
  return (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ext || allowedExts.includes(ext)) return cb(null, true);
    const err = new Error(`Formato "${ext}" não permitido para ${label}. Permitidos: ${allowedExts.join(', ')}`);
    err.status = 400;
    cb(err);
  };
}

// Diretórios de upload persistentes (dentro do volume /app/data)
const UPLOADS_DIR = path.join(__dirname, '..', 'data', 'uploads');
const BRANDKIT_DIR = path.join(UPLOADS_DIR, 'brandkit');
fs.mkdirSync(BRANDKIT_DIR, { recursive: true });

const uploadMedia = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const safeId = String(req.params.id || 'common').replace(/[^a-zA-Z0-9_-]/g, '') || 'common';
      const dir = path.join(UPLOADS_DIR, 'projects', safeId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
      cb(null, `upload_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`);
    }
  }),
  fileFilter: makeExtFilter(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.jpg', '.jpeg', '.png', '.webp', '.mp3', '.wav', '.m4a', '.ogg', '.aac'], 'mídia de cena/áudio'),
  limits: { fileSize: 120 * 1024 * 1024 } // 120 MB
});

const uploadLogo = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, BRANDKIT_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.png';
      cb(null, `brand_logo_${Date.now()}${ext}`);
    }
  }),
  fileFilter: makeExtFilter(['.png', '.jpg', '.jpeg', '.webp', '.svg'], 'logo da marca'),
  limits: { fileSize: 10 * 1024 * 1024 } // 10 MB
});

const uploadLongVideo = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(UPLOADS_DIR, 'autoclip');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.mp4';
      cb(null, `long_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`);
    }
  }),
  fileFilter: makeExtFilter(['.mp4', '.mov', '.webm', '.mkv', '.m4v'], 'vídeo'),
  limits: { fileSize: 300 * 1024 * 1024 } // 300 MB para vídeos longos (podcasts/lives)
});

function matchesHostOrigin(rawUrl, host) {
  if (!rawUrl || !host) return false;
  try {
    return new URL(rawUrl).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Autenticação de API: combina proteção de sessão do painel (quando ativada) + X-API-Key para chamadas externas.
 */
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

    const headerKey = (req.headers['x-api-key'] || '').trim() ||
      ((req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()) ||
      (req.query.apiKey || '').trim();

    if (headerKey === activeKey) return next();
    return res.status(401).json({ error: 'API Key inválida ou ausente (envie header X-API-Key).' });
  });
}

// ---------------------------------------------------------------------------
// 0. AUTENTICAÇÃO DO PAINEL (LOGIN / LOGOUT / CONFIGURAÇÃO DE SENHA)
// ---------------------------------------------------------------------------
app.get('/api/auth/status', (req, res) => {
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

app.post('/api/auth/login', loginRateLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!isAuthActive()) {
    return res.json({ ok: true, authenticated: true, message: 'Proteção por senha ainda não está ativada.' });
  }
  if (!checkCredentials(username, password)) {
    return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });
  }
  setSessionCookie(res, String(username || 'admin').trim(), req);
  res.json({ ok: true, authenticated: true, username: String(username || 'admin').trim() });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/auth/configure', requireApiKeyIfExternal, (req, res) => {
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

    // Mantém a sessão atual autenticada imediatamente para não derrubar quem acabou de salvar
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

// ---------------------------------------------------------------------------
// 1. HEALTH, METADADOS & CONFIGURAÇÕES (LLMs, MÍDIA, VOZ & MCP)
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  const ffmpeg = checkFfmpegAvailable();
  const remotion = checkRemotionAvailable();
  const activeLlm = resolveLlmCredentials();
  const saved = loadSettings();
  const jevCfg = resolveJevConfig();
  res.json({
    ok: ffmpeg.available,
    service: 'video360-studio',
    version: '2.5.2',
    uptimeSec: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    ffmpeg,
    remotion,
    capabilities: {
      directorLlm: activeLlm ? `${activeLlm.provider} (${activeLlm.model})` : 'native-structured',
      directorLlmActive: Boolean(activeLlm),
      remotionPro: remotion.available,
      jevActive: isJevActive(),
      jevModel: isJevActive() ? jevCfg.model : null,
      whisperReady: Boolean(resolveWhisperCredentials()),
      authActive: isAuthActive(),
      brandKitLogo: Boolean(saved.brandKit?.logoPath && fs.existsSync(saved.brandKit.logoPath)),
      pixabayBroll: Boolean(saved.media?.pixabayApiKey || process.env.PIXABAY_API_KEY),
      pexelsBroll: Boolean(saved.media?.pexelsApiKey || process.env.PEXELS_API_KEY),
      unsplashPhotos: Boolean(saved.media?.unsplashAccessKey || process.env.UNSPLASH_ACCESS_KEY),
      wikimediaPhotos: true,
      aiVisualProvider: saved.media?.aiVisualProvider || 'auto',
      premiumTts: Boolean(saved.tts?.elevenLabsApiKey || saved.tts?.openaiApiKey || process.env.ELEVENLABS_API_KEY || process.env.OPENAI_API_KEY),
      mcpEndpoint: '/mcp'
    }
  });
});

app.get('/api/settings', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, settings: getMaskedSettings() });
});

app.post('/api/settings', requireApiKeyIfExternal, (req, res) => {
  try {
    saveSettings(req.body || {});
    res.json({
      ok: true,
      settings: getMaskedSettings(),
      message: 'Configurações de LLMs, Mídia e Voz salvas com sucesso!'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-llm', requireApiKeyIfExternal, async (req, res) => {
  try {
    const saved = loadSettings().llm || {};
    const { provider, model, apiKey, baseUrl } = req.body || {};
    const realKey = (!apiKey || isMaskedValue(apiKey)) ? saved.apiKey : String(apiKey).trim();
    const result = await testDirectorLlmConnection({
      provider: provider || saved.provider || 'auto',
      model: model !== undefined ? String(model).trim() : saved.model,
      apiKey: realKey,
      baseUrl: baseUrl !== undefined ? String(baseUrl).trim() : saved.baseUrl
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-jev', requireApiKeyIfExternal, async (req, res) => {
  try {
    const { apiKey, model, endpoint } = req.body || {};
    const result = await testJevConnection({ apiKey, model, endpoint });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-pixabay', requireApiKeyIfExternal, async (req, res) => {
  try {
    const savedKey = loadSettings().media?.pixabayApiKey || process.env.PIXABAY_API_KEY || '';
    const incoming = req.body?.pixabayApiKey;
    const realKey = (!incoming || isMaskedValue(incoming)) ? savedKey : String(incoming).trim();
    if (!realKey) {
      return res.json({ ok: false, error: 'Informe sua Pixabay API Key (gratuita e instantânea em pixabay.com/api/docs) para testar.' });
    }
    const r = await fetch(`https://pixabay.com/api/videos/?key=${encodeURIComponent(realKey)}&q=technology&per_page=3`);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (r.ok && data) {
      return res.json({
        ok: true,
        message: `Pixabay B-Roll HD conectado! (${data.totalHits || data.total || 0} vídeos disponíveis para busca + curadoria Jev)`
      });
    }
    return res.json({ ok: false, error: `Pixabay retornou HTTP ${r.status}: ${text.slice(0, 120)}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-pexels', requireApiKeyIfExternal, async (req, res) => {
  try {
    const savedKey = loadSettings().media?.pexelsApiKey || process.env.PEXELS_API_KEY || '';
    const incoming = req.body?.pexelsApiKey;
    const realKey = (!incoming || isMaskedValue(incoming)) ? savedKey : String(incoming).trim();
    if (!realKey) {
      return res.json({ ok: false, error: 'Informe sua Pexels API Key (gratuita em pexels.com/api) para testar.' });
    }
    const r = await fetch('https://api.pexels.com/videos/search?query=technology&per_page=1', {
      headers: { 'Authorization': realKey }
    });
    const data = await r.json().catch(() => null);
    if (r.ok && data) {
      return res.json({
        ok: true,
        message: `Pexels B-Roll HD conectado! (${data.total_results || 0} vídeos disponíveis para busca)`
      });
    }
    return res.json({ ok: false, error: `Pexels retornou HTTP ${r.status}: ${data?.error || 'Chave inválida'}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-unsplash', requireApiKeyIfExternal, async (req, res) => {
  try {
    const savedKey = loadSettings().media?.unsplashAccessKey || process.env.UNSPLASH_ACCESS_KEY || '';
    const incoming = req.body?.unsplashAccessKey;
    const realKey = (!incoming || isMaskedValue(incoming)) ? savedKey : String(incoming).trim();
    if (!realKey) {
      return res.json({ ok: false, error: 'Informe sua Unsplash Access Key (gratuita em unsplash.com/developers) para testar.' });
    }
    const r = await fetch('https://api.unsplash.com/search/photos?query=technology&per_page=1', {
      headers: { 'Authorization': `Client-ID ${realKey}`, 'Accept-Version': 'v1' }
    });
    const data = await r.json().catch(() => null);
    if (r.ok && data) {
      return res.json({
        ok: true,
        message: `Unsplash Editorial HD conectado! (${data.total || 0} fotos editoriais disponíveis para animação 2.5D)`
      });
    }
    return res.json({ ok: false, error: `Unsplash retornou HTTP ${r.status}: ${data?.errors?.join(', ') || 'Access Key inválida'}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/config/options', (req, res) => {
  res.json({
    formats: Object.values(VIDEO_FORMATS),
    captionStyles: CAPTION_STYLES,
    musicMoods: MUSIC_MOODS,
    transitionStyles: TRANSITION_STYLES
  });
});

// Brand Kit: Upload / Servir / Remover Logo PNG da Marca
app.get('/api/brandkit/logo', (req, res) => {
  const logoPath = loadSettings().brandKit?.logoPath;
  if (!logoPath || !fs.existsSync(logoPath)) return res.status(404).end();
  res.sendFile(logoPath);
});

app.post('/api/brandkit/logo', requireApiKeyIfExternal, uploadLogo.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um arquivo PNG, JPG ou WebP.' });
  const prev = loadSettings().brandKit?.logoPath;
  if (prev && prev !== req.file.path && fs.existsSync(prev)) {
    try { fs.unlinkSync(prev); } catch {}
  }
  saveSettings({ brandKit: { logoPath: req.file.path } });
  res.json({ ok: true, logoUrl: `/api/brandkit/logo?t=${Date.now()}`, message: 'Logo PNG do Brand Kit atualizado!' });
});

app.delete('/api/brandkit/logo', requireApiKeyIfExternal, (req, res) => {
  const prev = loadSettings().brandKit?.logoPath;
  if (prev && fs.existsSync(prev)) {
    try { fs.unlinkSync(prev); } catch {}
  }
  saveSettings({ brandKit: { logoPath: '' } });
  res.json({ ok: true, message: 'Logo do Brand Kit removido.' });
});

// Importar lista de Clientes / Marcas diretamente do Social360 (rede Docker interna ou URL pública)
app.get('/api/social360/clients', requireApiKeyIfExternal, async (req, res) => {
  const savedUrl = (loadSettings().integration?.social360Url || process.env.SOCIAL360_URL || 'https://social360.anauedesign.com.br').replace(/\/+$/, '');
  const candidates = [
    `http://pub_rs:3001/api/internal/brand-clients`,
    `${savedUrl}/api/internal/brand-clients`,
    `http://pub_rs:3001/api/clients`
  ];
  const headers = {};
  const vKey = (loadSettings().integration?.apiKey || process.env.VIDEO360_API_KEY || '').trim();
  if (vKey) headers['X-Video360-Key'] = vKey;

  for (const url of candidates) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);
      const r = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(t);
      if (!r.ok) continue;
      const data = await r.json().catch(() => null);
      const list = Array.isArray(data) ? data : (Array.isArray(data?.clients) ? data.clients : []);
      if (list.length > 0) {
        const mapped = list.map(c => ({
          id: c.id || c.slug || c.name,
          name: c.name || c.brandName || c.id,
          handle: c.handle || c.instagramHandle || (c.social?.instagram ? `@${String(c.social.instagram).replace(/^@/, '')}` : ''),
          colors: Array.isArray(c.colors) && c.colors.length >= 2
            ? c.colors
            : [c.primaryColor || c.brandColors?.[0] || '#0052FF', '#0A0E17', c.accentColor || c.brandColors?.[1] || '#00D2FF']
        }));
        return res.json({ ok: true, source: url, clients: mapped });
      }
    } catch {}
  }

  res.json({ ok: false, clients: [], error: 'Não foi possível listar clientes do Social360 automaticamente.' });
});

// ---------------------------------------------------------------------------
// 2. PROJETOS & AGENTE DIRETOR
// ---------------------------------------------------------------------------
app.get('/api/projects', requireApiKeyIfExternal, (req, res) => {
  res.json({ projects: listProjects(Number(req.query.limit) || 50) });
});

app.get('/api/projects/:id', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
  res.json({ project });
});

// Criar projeto com o Agente Diretor (usado pela UI e pela integração do Social360)
app.post('/api/projects/direct', requireApiKeyIfExternal, async (req, res) => {
  try {
    const brief = req.body || {};
    const llmOptions = brief.llm || {};

    const blueprint = await directVideoBlueprint(brief, llmOptions);
    const project = createProjectRecord({
      blueprint,
      sourceImageUrl: brief.sourceImageUrl || null,
      webhookUrl: brief.webhookUrl || null,
      social360PackageId: brief.social360PackageId || null,
      clientId: brief.clientId || null
    });

    if (brief.autoRender) {
      const q = ['draft', 'hd720', 'final'].includes(brief.quality) ? brief.quality : 'hd720';
      enqueueRenderJob(project.id, {
        useAiVisuals: brief.useAiVisuals !== false,
        quality: q,
        autoHeal: Boolean(brief.autoHeal)
      });
    }

    res.status(201).json({
      ok: true,
      project: getProjectById(project.id)
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Chat Copiloto do Diretor: editar Blueprint por linguagem natural
app.post('/api/projects/:id/revise', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

    const { instruction, llm } = req.body || {};
    if (!instruction || !String(instruction).trim()) {
      return res.status(400).json({ error: 'Informe a instrução para o Agente Diretor.' });
    }

    const rev = await reviseVideoBlueprint(project.blueprint, instruction, llm || {});
    const now = new Date().toISOString();

    const updated = updateProject(project.id, p => {
      const hist = appendBlueprintHistory(p, rev.blueprint, `Chat: ${String(instruction).trim().slice(0, 40)}`);
      return {
        ...p,
        title: rev.blueprint.projectTitle || p.title,
        blueprint: rev.blueprint,
        ...hist,
        chatHistory: [
          ...(p.chatHistory || []),
          { role: 'user', text: String(instruction).trim(), at: now },
          { role: 'director', text: rev.reply, at: now }
        ]
      };
    });

    res.json({ ok: true, reply: rev.reply, engine: rev.engine, project: updated });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Edição manual direta do Blueprint (se o usuário ajustar textos/formatos nos campos da UI)
app.put('/api/projects/:id/blueprint', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

  const nextBp = sanitizeBlueprint(req.body?.blueprint || req.body, {
    title: project.title,
    brandName: project.blueprint?.brand?.name,
    brandHandle: project.blueprint?.brand?.handle,
    brandColors: project.blueprint?.brand?.colors
  });

  const updated = updateProject(project.id, p => {
    const hist = appendBlueprintHistory(p, nextBp, 'Edição manual no Estúdio');
    return {
      ...p,
      title: nextBp.projectTitle || p.title,
      blueprint: nextBp,
      ...hist
    };
  });

  res.json({ ok: true, project: updated });
});

// Versionamento do Blueprint: Undo / Redo / Restaurar Versão
app.post('/api/projects/:id/undo', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = undoProjectBlueprint(req.params.id);
    res.json({ ok: true, project, message: '↩️ Alteração desfeita!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/projects/:id/redo', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = redoProjectBlueprint(req.params.id);
    res.json({ ok: true, project, message: '↪️ Alteração refeita!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/projects/:id/restore-version', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = restoreProjectVersion(req.params.id, req.body?.index);
    res.json({ ok: true, project, message: '🕒 Versão restaurada com sucesso!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Auditoria sob demanda do Blueprint usando Jev (System 1 · OpenRouter Decisions API)
app.post('/api/projects/:id/jev-audit', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const jevCfg = resolveJevConfig();
    if (!jevCfg.apiKey) {
      return res.status(400).json({
        ok: false,
        error: 'Configure sua OpenRouter API Key em ⚙️ Configurações & LLMs (no card Jev ou na LLM OpenRouter) para auditar.'
      });
    }

    const audit = await evaluateBlueprintWithJev(project.blueprint, { title: project.title }, { enabled: true });
    if (!audit) {
      return res.status(502).json({ ok: false, error: 'Jev não retornou avaliação. Verifique sua chave OpenRouter e créditos.' });
    }

    const applyRecommended = Boolean(req.body?.applyRecommended);
    const updated = updateProject(project.id, p => {
      const nextBp = { ...(p.blueprint || {}), jevAudit: audit };
      if (applyRecommended && audit.recommendedCaptionStyle) {
        nextBp.captionStyle = audit.recommendedCaptionStyle;
      }
      if (applyRecommended && nextBp.scenes?.[0] && audit.openingCameraMotion) {
        nextBp.scenes[0].cameraMotion = audit.openingCameraMotion;
      }
      return { ...p, blueprint: nextBp };
    });

    res.json({ ok: true, audit, project: updated });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Upload de Mídia Própria (Vídeo MP4/MOV/WebM ou Foto JPG/PNG/WebP) para uma cena específica
app.post('/api/projects/:id/scenes/:sceneIndex/media', requireApiKeyIfExternal, uploadMedia.single('media'), (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
  if (!req.file) return res.status(400).json({ ok: false, error: 'Nenhum arquivo de mídia recebido.' });

  const idx = parseInt(req.params.sceneIndex, 10);
  const scenes = project.blueprint?.scenes || [];
  if (Number.isNaN(idx) || idx < 0 || idx >= scenes.length) {
    return res.status(400).json({ ok: false, error: 'Índice de cena inválido.' });
  }

  const isVideo = (req.file.mimetype || '').startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(req.file.originalname || '');
  const updated = updateProject(project.id, p => {
    const nextScenes = (p.blueprint?.scenes || []).map((sc, i) => {
      if (i !== idx) return sc;
      if (sc.customMediaPath && sc.customMediaPath !== req.file.path && fs.existsSync(sc.customMediaPath)) {
        try { fs.unlinkSync(sc.customMediaPath); } catch {}
      }
      return {
        ...sc,
        visualMode: 'user_upload',
        customMediaPath: req.file.path,
        customMediaType: isVideo ? 'video' : 'image',
        customMediaName: req.file.originalname || path.basename(req.file.path)
      };
    });
    return { ...p, blueprint: { ...p.blueprint, scenes: nextScenes } };
  });

  res.json({ ok: true, project: updated, message: `Mídia própria anexada à Cena ${idx + 1}!` });
});

app.delete('/api/projects/:id/scenes/:sceneIndex/media', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

  const idx = parseInt(req.params.sceneIndex, 10);
  const updated = updateProject(project.id, p => {
    const nextScenes = (p.blueprint?.scenes || []).map((sc, i) => {
      if (i !== idx) return sc;
      if (sc.customMediaPath && fs.existsSync(sc.customMediaPath)) {
        try { fs.unlinkSync(sc.customMediaPath); } catch {}
      }
      return { ...sc, visualMode: 'auto', customMediaPath: null, customMediaType: null, customMediaName: null };
    });
    return { ...p, blueprint: { ...p.blueprint, scenes: nextScenes } };
  });

  res.json({ ok: true, project: updated, message: `Mídia própria removida da Cena ${idx + 1}.` });
});

// Upload / Remoção de Trilha Sonora Customizada (MP3/WAV) para o projeto
app.post('/api/projects/:id/music', requireApiKeyIfExternal, uploadMedia.single('music'), (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
  if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um arquivo MP3 ou WAV.' });

  const updated = updateProject(project.id, p => {
    const prev = p.blueprint?.audio?.customMusicPath;
    if (prev && prev !== req.file.path && fs.existsSync(prev)) {
      try { fs.unlinkSync(prev); } catch {}
    }
    return {
      ...p,
      blueprint: {
        ...p.blueprint,
        audio: {
          ...(p.blueprint?.audio || {}),
          customMusicPath: req.file.path,
          customMusicName: req.file.originalname || path.basename(req.file.path)
        }
      }
    };
  });

  res.json({ ok: true, project: updated, message: 'Trilha sonora customizada anexada ao projeto!' });
});

app.delete('/api/projects/:id/music', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

  const updated = updateProject(project.id, p => {
    const prev = p.blueprint?.audio?.customMusicPath;
    if (prev && fs.existsSync(prev)) {
      try { fs.unlinkSync(prev); } catch {}
    }
    return {
      ...p,
      blueprint: {
        ...p.blueprint,
        audio: { ...(p.blueprint?.audio || {}), customMusicPath: null, customMusicName: null }
      }
    };
  });

  res.json({ ok: true, project: updated, message: 'Trilha customizada removida (voltando ao mood padrão).' });
});

// Disparar renderização assíncrona multi-formato (quality: 'draft' 480p | 'hd720' 720p rápido CapCut | 'final' 1080p Full HD)
app.post('/api/projects/:id/render', requireApiKeyIfExternal, (req, res) => {
  try {
    const q = req.body?.quality;
    const quality = ['draft', 'hd720', 'final'].includes(q) ? q : 'final';
    const project = enqueueRenderJob(req.params.id, {
      useAiVisuals: req.body?.useAiVisuals !== false,
      quality,
      autoHeal: Boolean(req.body?.autoHeal),
      minQaScore: Number(req.body?.minQaScore) || 8.0
    });
    res.json({ ok: true, quality, autoHeal: Boolean(req.body?.autoHeal), project });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Auto-Correção em 1 clique a partir do Auto-QA Visual (corrige Blueprint e re-renderiza com re-auditoria)
app.post('/api/projects/:id/auto-heal', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const qa = project.visualQa || {};
    const customPrompt = String(req.body?.fixPrompt || '').trim();
    const issuesText = (qa.issues || []).filter(Boolean).join('; ');
    const fixInstruction = customPrompt
      || [qa.recommendedFixPrompt || '', issuesText ? `Corrija os seguintes pontos: ${issuesText}` : ''].filter(Boolean).join('. ')
      || 'Otimize contraste, encurte manchetes longas para evitar corte nas bordas e melhore o visualQuery das cenas.';

    const rev = await reviseVideoBlueprint(project.blueprint, fixInstruction);
    if (!rev?.blueprint) {
      return res.status(500).json({ ok: false, error: 'Agente Diretor não conseguiu gerar correção para o Blueprint.' });
    }

    const now = new Date().toISOString();
    updateProject(project.id, p => {
      const hist = appendBlueprintHistory(p, rev.blueprint, `🤖 Auto-Correção QA`);
      return {
        ...p,
        title: rev.blueprint.projectTitle || p.title,
        blueprint: rev.blueprint,
        ...hist,
        chatHistory: [
          ...(p.chatHistory || []),
          { role: 'director', text: `🤖 [Auto-Correção 1-Clique] ${rev.reply}`, at: now }
        ]
      };
    });

    const lastOut = project.outputs?.[0];
    const requestedQ = req.body?.quality;
    const quality = ['hd720', 'final'].includes(requestedQ)
      ? requestedQ
      : (lastOut?.quality === 'final' ? 'final' : 'hd720');

    const queued = enqueueRenderJob(project.id, {
      useAiVisuals: true,
      quality,
      runPostQa: true,
      initialQaScore: qa.overallScore || null
    });

    res.json({ ok: true, quality, reply: rev.reply, project: queued });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2B. AUTO-CLIPPING (OPUSCLIP: VÍDEO LONGO -> CORTES VIRAIS WHISPER + JEV)
// ---------------------------------------------------------------------------
app.post('/api/autoclip', requireApiKeyIfExternal, uploadLongVideo.single('video'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um vídeo (MP4, MOV, WebM ou MKV).' });
    const bk = loadSettings().brandKit || {};
    const title = String(req.body?.title || path.parse(req.file.originalname || 'Auto-Clipping').name).trim();
    const formatId = req.body?.format || '9:16';
    const captionStyle = req.body?.captionStyle || 'hormozi-bold';
    const maxClips = Math.max(1, Math.min(5, Number(req.body?.maxClips) || 3));
    const targetDurationSec = Math.max(15, Math.min(60, Number(req.body?.targetDurationSec) || 35));
    const removeSilences = req.body?.removeSilences !== 'false' && req.body?.removeSilences !== false;

    const blueprint = sanitizeBlueprint({
      projectTitle: `✂️ ${title}`,
      formats: [formatId],
      captionStyle,
      brand: {
        name: req.body?.brandName || bk.name || 'Anauê Design',
        handle: req.body?.brandHandle || bk.handle || '@anauedesign',
        colors: [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF']
      },
      scenes: [
        {
          role: 'hook',
          badge: 'AUTO-CLIPPING',
          headline: title.slice(0, 72),
          narration: `Cortes automáticos gerados a partir de ${req.file.originalname}.`,
          visualQuery: 'podcast studio video'
        }
      ],
      directorNotes: `Modo Auto-Clipping (OpusClip): extraindo até ${maxClips} cortes de ~${targetDurationSec}s em ${formatId}.`
    });

    const project = createProjectRecord({ blueprint });
    const queued = enqueueAutoClipJob(project.id, {
      sourceVideoPath: req.file.path,
      maxClips,
      targetDurationSec,
      formatId,
      captionStyle,
      removeSilences,
      brandName: blueprint.brand.name,
      brandHandle: blueprint.brand.handle,
      brandColors: blueprint.brand.colors
    });

    res.status(201).json({ ok: true, project: queued });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2C. AUTO-QA VISUAL (STORYBOARD 2x2 + REVISÃO POR IA VISÃO)
// ---------------------------------------------------------------------------
app.post('/api/projects/:id/visual-qa', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const outputs = project.outputs || [];
    if (outputs.length === 0) {
      return res.status(400).json({ ok: false, error: 'Renderize o vídeo (Preview 480p ou Final HD) antes de rodar o Auto-QA Visual.' });
    }

    const requestedFile = req.body?.fileName;
    const chosen = outputs.find(o => o.fileName === requestedFile) || outputs.find(o => !o.isDraft) || outputs[0];
    const videoPath = path.join(OUTPUT_DIR, project.id, chosen.fileName);
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ ok: false, error: 'Arquivo MP4 não encontrado em disco.' });
    }

    const sbFile = `storyboard_${chosen.fileName.replace(/\.mp4$/i, '')}.jpg`;
    const sbPath = path.join(OUTPUT_DIR, project.id, sbFile);

    const qa = await runVisualQaAudit({
      videoPath,
      storyboardOutPath: sbPath,
      projectTitle: project.title
    });

    const qaRecord = {
      ...qa,
      fileName: chosen.fileName,
      storyboardUrl: `/api/projects/${project.id}/files/${sbFile}?t=${Date.now()}`
    };

    const updated = updateProject(project.id, p => ({ ...p, visualQa: qaRecord }));
    res.json({ ok: true, visualQa: qaRecord, project: updated });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2C-2. GERADOR DE CAPA / THUMBNAIL DE ALTO CTR (9:16 REELS + 16:9 YOUTUBE)
// ---------------------------------------------------------------------------
app.post('/api/projects/:id/thumbnail', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const projDir = path.join(OUTPUT_DIR, project.id);
    fs.mkdirSync(projDir, { recursive: true });

    const customTitle = String(req.body?.customTitle || '').trim();
    const ctrThumbnails = await generateCtrThumbnailsForProject(project, projDir, customTitle);
    const updated = updateProject(project.id, p => ({ ...p, ctrThumbnails }));

    res.json({ ok: true, ctrThumbnails, project: updated, message: '🖼️ Capas CTR 9:16 e 16:9 geradas com sucesso!' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2C-3. FÁBRICA A/B DE 3 GANCHOS (MULTI-HOOK AGENT)
// ---------------------------------------------------------------------------
app.post('/api/projects/:id/ab-hooks', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const { hooks, engine } = await generateAbHooks(project.blueprint);
    const updated = updateProject(project.id, p => ({ ...p, abHooks: hooks, abHooksEngine: engine }));

    res.json({ ok: true, abHooks: hooks, engine, project: updated, message: '🎯 3 Ganchos A/B criados pelo Multi-Hook Agent!' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/projects/:id/ab-hooks/apply', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const hookId = String(req.body?.hookId || '').toUpperCase();
    const hk = (project.abHooks || []).find(h => h.id === hookId);
    if (!hk) return res.status(400).json({ ok: false, error: 'Variação de gancho não encontrada.' });

    const nextBp = JSON.parse(JSON.stringify(project.blueprint));
    if (nextBp.scenes?.[0]) {
      nextBp.scenes[0] = {
        ...nextBp.scenes[0],
        badge: hk.badge || `GANCHO ${hk.id}`,
        headline: hk.headline,
        narration: hk.narration,
        visualQuery: hk.visualQuery || nextBp.scenes[0].visualQuery,
        cameraMotion: hk.cameraMotion || 'zoom-in'
      };
    }

    const updated = updateProject(project.id, p => {
      const hist = appendBlueprintHistory(p, nextBp, `🎯 Gancho ${hk.id} (${hk.angle})`);
      return { ...p, blueprint: nextBp, ...hist };
    });

    res.json({ ok: true, project: updated, message: `✓ Gancho ${hk.id} (${hk.angle}) aplicado na Cena 1!` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/projects/:id/ab-hooks/render', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
    if (!Array.isArray(project.abHooks) || project.abHooks.length === 0) {
      return res.status(400).json({ ok: false, error: 'Gere os 3 Ganchos A/B primeiro.' });
    }
    const quality = req.body?.quality === 'final' ? 'final' : 'hd720';
    const queued = enqueueAbHooksRenderJob(project.id, { quality });
    res.json({ ok: true, quality, project: queued });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2C-4. MODO TALKING HEAD + B-ROLL IA (EDITOR DE VÍDEO GRAVADO PELO CLIENTE)
// ---------------------------------------------------------------------------
app.post('/api/talking-head', requireApiKeyIfExternal, uploadLongVideo.single('video'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um vídeo gravado (MP4, MOV, WebM ou MKV).' });
    const bk = loadSettings().brandKit || {};
    const title = String(req.body?.title || path.parse(req.file.originalname || 'Talking Head').name).trim();
    const formatId = req.body?.format || '9:16';
    const captionStyle = req.body?.captionStyle || 'hormozi-bold';
    const captionMode = req.body?.captionMode || 'karaoke';
    const colorGrade = req.body?.colorGrade || 'clean-corporate';
    const musicMood = req.body?.musicMood || 'corporate-modern';
    const removeSilences = req.body?.removeSilences !== 'false' && req.body?.removeSilences !== false;
    const injectBroll = req.body?.injectBroll !== 'false' && req.body?.injectBroll !== false;

    const blueprint = sanitizeBlueprint({
      projectTitle: `🎙️ ${title}`,
      formats: [formatId],
      captionStyle,
      captionMode,
      colorGrade,
      audio: { musicMood },
      brand: {
        name: req.body?.brandName || bk.name || 'Anauê Design',
        handle: req.body?.brandHandle || bk.handle || '@anauedesign',
        colors: [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF']
      },
      scenes: [
        {
          role: 'hook',
          badge: 'TALKING HEAD',
          headline: title.slice(0, 72),
          narration: `Edição Talking Head + B-Roll IA a partir de ${req.file.originalname}.`,
          visualQuery: 'modern studio presenter'
        }
      ],
      directorNotes: `Modo Talking Head IA: Jump Cuts (${removeSilences ? 'ON' : 'OFF'}), B-Roll Cutaways (${injectBroll ? 'ON' : 'OFF'}), Legenda ${captionMode} e -14 LUFS.`
    });

    const project = createProjectRecord({ blueprint });
    const queued = enqueueTalkingHeadJob(project.id, {
      sourceVideoPath: req.file.path,
      title,
      formatId,
      captionStyle,
      captionMode,
      colorGrade,
      musicMood,
      removeSilences,
      injectBroll,
      brandName: blueprint.brand.name,
      brandHandle: blueprint.brand.handle,
      brandColors: blueprint.brand.colors
    });

    res.status(201).json({ ok: true, project: queued });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2D. ENVIO DIRETO DO MP4 FINALIZADO PARA O SOCIAL360 (REELS / TIKTOK / SHORTS)
// ---------------------------------------------------------------------------
app.post('/api/projects/:id/send-to-social360', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const outputs = (project.outputs || []).filter(o => !o.isDraft);
    const chosenList = outputs.length > 0 ? outputs : (project.outputs || []);
    if (chosenList.length === 0) {
      return res.status(400).json({ ok: false, error: 'Nenhum MP4 renderizado neste projeto para enviar ao Social360.' });
    }

    const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const internalBase = `http://video360_studio:${PORT}`;
    const fullOutputs = chosenList.map(o => ({
      ...o,
      absoluteUrl: `${baseUrl}${o.url}`,
      internalUrl: `${internalBase}${o.url}`,
      absoluteThumbUrl: o.thumbUrl ? `${baseUrl}${o.thumbUrl}` : null,
      internalThumbUrl: o.thumbUrl ? `${internalBase}${o.thumbUrl}` : null
    }));
    const primary = fullOutputs.find(o => o.format === '9:16') || fullOutputs[0];

    const savedUrl = (loadSettings().integration?.social360Url || process.env.SOCIAL360_URL || 'https://social360.anauedesign.com.br').replace(/\/+$/, '');
    const webhookTargets = [
      project.webhookUrl,
      'http://pub_rs:3001/api/video360/webhook',
      `${savedUrl}/api/video360/webhook`
    ].filter(Boolean);

    const payload = {
      event: 'video.rendered',
      projectId: project.id,
      social360PackageId: project.social360PackageId || null,
      clientId: project.clientId || null,
      title: project.title,
      primaryVideoUrl: primary.absoluteUrl,
      internalVideoUrl: primary.internalUrl,
      internalThumbUrl: primary.internalThumbUrl,
      blueprint: project.blueprint,
      outputs: fullOutputs,
      renderedAt: new Date().toISOString()
    };

    const reqHeaders = { 'Content-Type': 'application/json' };
    const vKey = (loadSettings().integration?.apiKey || process.env.VIDEO360_API_KEY || '').trim();
    if (vKey) reqHeaders['X-Video360-Key'] = vKey;

    let lastErr = '';
    for (const target of webhookTargets) {
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 15000);
        const r = await fetch(target, {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        clearTimeout(t);
        const rData = await r.json().catch(() => ({}));
        if (r.ok) {
          return res.json({
            ok: true,
            target,
            packageId: rData.packageId || null,
            primaryVideoUrl: primary.absoluteUrl,
            message: rData.message || `🚀 Vídeo enviado com sucesso para o Social360!`
          });
        }
        lastErr = `${target} retornou HTTP ${r.status}${rData?.error ? ` (${rData.error})` : ''}`;
      } catch (e) {
        lastErr = `${target}: ${e.message}`;
      }
    }

    res.status(502).json({
      ok: false,
      primaryVideoUrl: primary.absoluteUrl,
      error: `Não foi possível notificar o webhook do Social360 (${lastErr}). Você ainda pode copiar a URL do MP4: ${primary.absoluteUrl}`
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2E. GESTÃO DE DISCO & LIMPEZA AUTOMÁTICA
// ---------------------------------------------------------------------------
app.get('/api/system/storage', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, storage: getStorageSummary() });
});

app.post('/api/system/cleanup', requireApiKeyIfExternal, (req, res) => {
  try {
    const retentionDays = Math.max(1, Math.min(365, Number(req.body?.retentionDays) || 15));
    const cleanOrphanWorkOnly = Boolean(req.body?.cleanOrphanWorkOnly);
    const result = runStorageCleanup({ retentionDays, cleanOrphanWorkOnly });
    res.json({
      ok: true,
      ...result,
      message: `🧹 Limpeza concluída: ${result.removedDirs} pasta(s) removida(s), ${result.freedMb} MB liberados!`
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Limpeza automática silenciosa de pastas temporárias work* órfãs a cada 24h
setInterval(() => {
  try { runStorageCleanup({ cleanOrphanWorkOnly: true }); } catch {}
}, 24 * 60 * 60 * 1000).unref();

// Stream SSE de progresso de renderização em tempo real (com X-Accel-Buffering: no para Nginx Proxy Manager)
app.get('/api/projects/:id/events', requireApiKeyIfExternal, (req, res) => {
  const projectId = req.params.id;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  const current = getProjectById(projectId);
  if (current) {
    res.write(`event: progress\ndata: ${JSON.stringify(current.progress)}\n\n`);
    if (current.status === 'completed') {
      res.write(`event: done\ndata: ${JSON.stringify({ project: current })}\n\n`);
    } else if (current.status === 'error') {
      res.write(`event: render_failed\ndata: ${JSON.stringify({ error: current.error || 'Erro desconhecido no render.', project: current })}\n\n`);
    }
  }

  const handler = ({ event, data }) => {
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
  };

  const keepAlive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 12000);

  progressBus.on(`project:${projectId}`, handler);
  req.on('close', () => {
    clearInterval(keepAlive);
    progressBus.off(`project:${projectId}`, handler);
  });
});

// Download de TODOS os formatos renderizados do projeto em um único arquivo .ZIP (instantâneo)
app.get('/api/projects/:id/download-all.zip', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

  const allOutputs = project.outputs || [];
  const finals = allOutputs.filter(o => !o.isDraft);
  const chosen = finals.length > 0 ? finals : allOutputs;
  if (chosen.length === 0) {
    return res.status(400).json({ error: 'Nenhum vídeo renderizado neste projeto.' });
  }

  const projDir = path.join(OUTPUT_DIR, project.id);
  const entries = [];
  for (const o of chosen) {
    const mp4Path = path.join(projDir, path.basename(o.fileName));
    if (fs.existsSync(mp4Path)) entries.push({ name: path.basename(o.fileName), filePath: mp4Path });
    if (o.thumbName) {
      const thPath = path.join(projDir, path.basename(o.thumbName));
      if (fs.existsSync(thPath)) entries.push({ name: path.basename(o.thumbName), filePath: thPath });
    }
  }
  // Inclui também as Capas CTR (9:16 e 16:9) no pacote .zip se geradas
  if (project.ctrThumbnails?.cover9x16?.fileName) {
    const c9 = path.join(projDir, path.basename(project.ctrThumbnails.cover9x16.fileName));
    if (fs.existsSync(c9)) entries.push({ name: path.basename(c9), filePath: c9 });
  }
  if (project.ctrThumbnails?.cover16x9?.fileName) {
    const c16 = path.join(projDir, path.basename(project.ctrThumbnails.cover16x9.fileName));
    if (fs.existsSync(c16)) entries.push({ name: path.basename(c16), filePath: c16 });
  }
  if (entries.length === 0) {
    return res.status(404).json({ error: 'Arquivos MP4 não encontrados em disco.' });
  }

  const slug = String(project.title || 'video360').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'video360';
  const zipBuf = buildZipFromFiles(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-todos-formatos.zip"`);
  res.setHeader('Content-Length', zipBuf.length);
  res.send(zipBuf);
});

// Servir arquivos renderizados (MP4 com suporte a Range streaming + Thumbnails JPG — sem cache antigo após re-render!)
app.get('/api/projects/:id/files/:filename', (req, res) => {
  const safeId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeFile = path.basename(String(req.params.filename || ''));
  if (!safeId || !safeFile) {
    return res.status(400).json({ error: 'Parâmetros inválidos.' });
  }
  const resolvedOut = path.resolve(OUTPUT_DIR);
  const filePath = path.resolve(resolvedOut, safeId, safeFile);
  if (!filePath.startsWith(resolvedOut + path.sep)) {
    return res.status(403).json({ error: 'Acesso negado.' });
  }

  const ext = path.extname(safeFile).toLowerCase();
  const allowedMediaExts = new Set(['.mp4', '.mov', '.webm', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp3', '.wav', '.zip']);
  if (!allowedMediaExts.has(ext)) {
    return res.status(403).json({ error: 'Tipo de arquivo não permitido.' });
  }

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  if (ext === '.mp4') {
    const stat = fs.statSync(filePath);
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!m) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || start >= stat.size) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': (end - start) + 1,
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    return fs.createReadStream(filePath).pipe(res);
  }

  res.sendFile(filePath);
});

app.delete('/api/projects/:id', requireApiKeyIfExternal, (req, res) => {
  const ok = deleteProject(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Projeto não encontrado.' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 3. SERVIDOR MCP OVER HTTP (JSON-RPC 2.0)
// ---------------------------------------------------------------------------
app.post('/mcp', requireApiKeyIfExternal, async (req, res) => {
  const response = await handleMcpJsonRpc(req.body || {});
  res.json(response);
});

// Middleware Global de Erros (Multer, JSON malformado e exceções não tratadas -> JSON limpo)
app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ ok: false, error: 'Arquivo enviado excede o tamanho máximo permitido.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: 'JSON inválido no corpo da requisição.' });
  }
  console.error('[VIDEO360 GLOBAL ERROR]:', err?.message || err);
  if (!res.headersSent) {
    res.status(err?.status || 500).json({ ok: false, error: err?.message || 'Erro interno no servidor.' });
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[VIDEO360 UNHANDLED REJECTION]:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('[VIDEO360 UNCAUGHT EXCEPTION]:', err?.stack || err?.message || err);
});

// Recupera projetos presos em "rendering"/"queued" de reinicializações anteriores
recoverStaleJobsOnStartup();

app.listen(PORT, () => {
  const ff = checkFfmpegAvailable();
  console.log(`\n🎬 Video360 Studio rodando em http://localhost:${PORT}`);
  console.log(`   ├─ FFmpeg: ${ff.available ? ff.binary : 'NÃO ENCONTRADO'}`);
  console.log(`   ├─ API REST: /api/projects/direct | /api/projects/:id/revise | /api/projects/:id/render`);
  console.log(`   └─ MCP Endpoint: POST /mcp\n`);
});
