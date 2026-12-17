const fs = require('fs');
const express = require('express');
const {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  STYLE_THEMES,
  COLOR_GRADES,
  SCENE_LAYOUTS,
  CARD_THEMES,
  CARD_THEME_SPECS,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES,
  VOICE_CATALOG,
  BRIEFING_PRESETS
} = require('../../contracts/designTokens');
const {
  resolveLlmCredentials,
  testDirectorLlmConnection,
  VISUAL_ROTATION_SEQUENCE,
  pickNextVisualRotationSlot
} = require('../../director');
const { isJevActive, resolveJevConfig, testJevConnection } = require('../../director/jevDecider');
const {
  loadSettings,
  getMaskedSettings,
  saveSettings,
  isMaskedValue,
  normalizeAiVideoProvider,
  normalizeAiVideoMaxClips
} = require('../../config/settingsStore');
const { isAuthActive } = require('../../auth/authMiddleware');
const { checkFfmpegAvailable } = require('../../engine/ffmpeg');
const { checkRemotionAvailable } = require('../../engine/remotionRenderer');
const { getStorageSummary, runStorageCleanup } = require('../../engine/cleanup');
const { resolveWhisperCredentials } = require('../../media/autoClipper');
const { synthesizeVoicePreviewBuffer } = require('../../media/tts');
const { testAiImageGeneration } = require('../../media/broll');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const { uploadLogo } = require('../middlewares/uploads');
const { APP_VERSION } = require('../../contracts/version');

const router = express.Router();

const AI_VISUAL_PROVIDERS = Object.freeze([
  { id: 'auto', name: 'Automático (cascata inteligente de provedores)' },
  { id: 'nvidia-flux', name: 'NVIDIA NIM FLUX.2 Klein 4B + SD3 Medium' },
  { id: 'nvidia-schnell', name: 'NVIDIA NIM FLUX.2 Klein 4B + SDXL Turbo (4 steps)' },
  { id: 'openrouter-image', name: 'OpenRouter Multimodal Image (Gemini 3.1 Flash Image)' },
  { id: 'gemini-image', name: 'Google Gemini Native Image + Imagen 3' },
  { id: 'openai-image', name: 'OpenAI DALL-E 3' },
  { id: 'pollinations-flux', name: 'Pollinations FLUX (gratuito)' },
  { id: 'pollinations-turbo', name: 'Pollinations Turbo (gratuito)' },
  { id: 'none', name: 'Desativado' }
]);

const AI_VIDEO_PROVIDERS = Object.freeze([
  {
    id: 'auto',
    name: 'Automático (Seedance Mini → Grok Lite → Gemini Omni)',
    models: ['bytedance/seedance-2.0-mini', 'x-ai/grok-imagine-video-1.5-lite', 'google/gemini-omni-1.2-flash']
  },
  {
    id: 'seedance-mini',
    name: 'Seedance 2.0 Mini (480p draft / 720p final, sem watermark)',
    models: ['bytedance/seedance-2.0-mini']
  },
  {
    id: 'grok-lite',
    name: 'Grok Imagine Video 1.5 Lite',
    models: ['x-ai/grok-imagine-video-1.5-lite']
  },
  {
    id: 'gemini-omni',
    name: 'Gemini Omni 1.2 Flash',
    models: ['google/gemini-omni-1.2-flash']
  },
  {
    id: 'none',
    name: 'Desativado (sem vídeo IA pago)',
    models: []
  }
]);

const AI_VIDEO_MAX_CLIPS_RANGE = Object.freeze({ min: 0, max: 6, default: 1 });

function buildHealthPayload() {
  const ffmpeg = checkFfmpegAvailable();
  const remotion = checkRemotionAvailable();
  const activeLlm = resolveLlmCredentials();
  const saved = loadSettings();
  const jevCfg = resolveJevConfig();
  const aiVideoProvider = normalizeAiVideoProvider(saved.media?.aiVideoProvider, 'auto');
  const aiVideoMaxClips = normalizeAiVideoMaxClips(saved.media?.aiVideoMaxClips, 1);
  const hasOpenRouterKey = Boolean(
    (saved.llm?.apiKey && (saved.llm.provider === 'openrouter' || saved.llm.apiKey.startsWith('sk-or-')))
    || (saved.jev?.apiKey && saved.jev.apiKey.startsWith('sk-or-'))
    || process.env.OPENROUTER_API_KEY
  );

  return {
    ok: ffmpeg.available,
    service: 'video360-studio',
    version: APP_VERSION,
    storageEngine: 'sqlite-wal',
    uptimeSec: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    ffmpeg,
    remotion,
    capabilities: {
      directorLlm: activeLlm ? `${activeLlm.provider} (${activeLlm.model})` : 'native-smart-director',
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
      aiVideoProvider,
      aiVideoMaxClips,
      aiVideoReady: Boolean(aiVideoProvider !== 'none' && aiVideoMaxClips > 0 && hasOpenRouterKey),
      premiumTts: Boolean(saved.tts?.elevenLabsApiKey || saved.tts?.openaiApiKey || process.env.ELEVENLABS_API_KEY || process.env.OPENAI_API_KEY),
      captionStylesCount: CAPTION_STYLES.length,
      archetypesCount: SCENE_LAYOUTS.length,
      cardThemesCount: CARD_THEMES.filter(c => c.id !== 'auto').length,
      colorGradesCount: COLOR_GRADES.length,
      visualIdentitiesCount: VISUAL_ROTATION_SEQUENCE.length,
      mcpEndpoint: '/mcp'
    }
  };
}

function buildConfigOptions() {
  return {
    ok: true,
    version: APP_VERSION,
    formats: Object.values(VIDEO_FORMATS),
    captionStyles: CAPTION_STYLES,
    styleThemes: STYLE_THEMES,
    colorGrades: COLOR_GRADES.map(({ id, name, icon, cssFilter, cssTint }) => ({ id, name, icon, cssFilter, cssTint })),
    sceneLayouts: SCENE_LAYOUTS,
    cardThemes: CARD_THEMES,
    cardThemeSpecs: CARD_THEME_SPECS,
    cameraMotions: CAMERA_MOTIONS,
    transitionStyles: TRANSITION_STYLES,
    mediaStrategies: MEDIA_STRATEGIES,
    musicMoods: MUSIC_MOODS,
    captionModes: CAPTION_MODES,
    voices: VOICE_CATALOG,
    briefingPresets: BRIEFING_PRESETS,
    visualRotationSequence: VISUAL_ROTATION_SEQUENCE,
    nextVisualSlot: pickNextVisualRotationSlot(),
    aiVisualProviders: AI_VISUAL_PROVIDERS,
    aiVideoProviders: AI_VIDEO_PROVIDERS,
    aiVideoMaxClipsRange: AI_VIDEO_MAX_CLIPS_RANGE
  };
}

router.get('/health', (req, res) => {
  res.json(buildHealthPayload());
});

router.get('/config/options', (req, res) => {
  res.json(buildConfigOptions());
});

router.get('/settings', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, settings: getMaskedSettings() });
});

router.post('/settings', requireApiKeyIfExternal, (req, res) => {
  try {
    saveSettings(req.body || {});
    res.json({
      ok: true,
      settings: getMaskedSettings(),
      message: 'Configurações de LLMs, Mídia, Voz e Brand Kit salvas com sucesso!'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/settings/test-llm', requireApiKeyIfExternal, async (req, res) => {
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

router.post('/settings/test-jev', requireApiKeyIfExternal, async (req, res) => {
  try {
    const { apiKey, model, endpoint } = req.body || {};
    const result = await testJevConnection({ apiKey, model, endpoint });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/settings/test-pixabay', requireApiKeyIfExternal, async (req, res) => {
  try {
    const savedKey = loadSettings().media?.pixabayApiKey || process.env.PIXABAY_API_KEY || '';
    const incoming = req.body?.pixabayApiKey;
    const realKey = (!incoming || isMaskedValue(incoming)) ? savedKey : String(incoming).trim();
    if (!realKey) {
      return res.json({ ok: false, error: 'Informe sua Pixabay API Key (gratuita em pixabay.com/api/docs) para testar.' });
    }
    const r = await fetch(`https://pixabay.com/api/videos/?key=${encodeURIComponent(realKey)}&q=technology&per_page=3`);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (r.ok && data) {
      return res.json({
        ok: true,
        message: `Pixabay B-Roll HD conectado! (${data.totalHits || data.total || 0} vídeos disponíveis)`
      });
    }
    return res.json({ ok: false, error: `Pixabay retornou HTTP ${r.status}: ${text.slice(0, 120)}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/settings/test-pexels', requireApiKeyIfExternal, async (req, res) => {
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
        message: `Pexels B-Roll HD conectado! (${data.total_results || 0} vídeos disponíveis)`
      });
    }
    return res.json({ ok: false, error: `Pexels retornou HTTP ${r.status}: ${data?.error || 'Chave inválida'}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/settings/test-unsplash', requireApiKeyIfExternal, async (req, res) => {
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
        message: `Unsplash Editorial HD conectado! (${data.total || 0} fotos editoriais para animação 2.5D)`
      });
    }
    return res.json({ ok: false, error: `Unsplash retornou HTTP ${r.status}: ${data?.errors?.join(', ') || 'Access Key inválida'}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/settings/test-ai-image', requireApiKeyIfExternal, async (req, res) => {
  try {
    const provider = req.body?.provider || loadSettings().media?.aiVisualProvider || 'auto';
    const result = await testAiImageGeneration({ provider });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Preview instantâneo de Voz Neural (retorna áudio MP3 direto para reprodução no browser!)
router.post('/tts/preview', requireApiKeyIfExternal, async (req, res) => {
  try {
    const { text, voice, voiceProvider, speed } = req.body || {};
    const result = await synthesizeVoicePreviewBuffer(text, {
      voice: voice || 'auto',
      voiceProvider: voiceProvider || 'auto',
      speed: Number(speed) || 1.04
    });
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-TTS-Provider', encodeURIComponent(result.provider || 'tts'));
    res.send(result.buffer);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Brand Kit Logo
router.get('/brandkit/logo', (req, res) => {
  const logoPath = loadSettings().brandKit?.logoPath;
  if (!logoPath || !fs.existsSync(logoPath)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(logoPath);
});

router.post('/brandkit/logo', requireApiKeyIfExternal, uploadLogo.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um arquivo PNG, JPG ou WebP.' });
  const prev = loadSettings().brandKit?.logoPath;
  if (prev && prev !== req.file.path && fs.existsSync(prev)) {
    try { fs.unlinkSync(prev); } catch {}
  }
  saveSettings({ brandKit: { logoPath: req.file.path } });
  res.json({ ok: true, logoUrl: `/api/brandkit/logo?t=${Date.now()}`, message: 'Logo PNG do Brand Kit atualizado!' });
});

router.delete('/brandkit/logo', requireApiKeyIfExternal, (req, res) => {
  const prev = loadSettings().brandKit?.logoPath;
  if (prev && fs.existsSync(prev)) {
    try { fs.unlinkSync(prev); } catch {}
  }
  saveSettings({ brandKit: { logoPath: '' } });
  res.json({ ok: true, message: 'Logo do Brand Kit removido.' });
});

// Armazenamento & Limpeza
router.get('/system/storage', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, storage: getStorageSummary() });
});

router.post('/system/cleanup', requireApiKeyIfExternal, (req, res) => {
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

module.exports = {
  APP_VERSION,
  settingsRouter: router,
  buildHealthPayload,
  buildConfigOptions,
  AI_VISUAL_PROVIDERS,
  AI_VIDEO_PROVIDERS,
  AI_VIDEO_MAX_CLIPS_RANGE
};
