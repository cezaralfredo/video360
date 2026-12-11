const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

const DEFAULT_SETTINGS = {
  llm: {
    provider: 'auto', // auto | gemini | openai | openrouter | opencode | nvidia | anthropic | groq | deepseek | ollama | none
    model: '',
    apiKey: '',
    baseUrl: ''
  },
  jev: {
    enabled: false,
    apiKey: '', // Opcional: herda automaticamente da LLM OpenRouter se preenchida
    model: 'typesafe/jev-1.14',
    endpoint: 'https://openrouter.ai/api/alpha/decisions',
    autoStyleDirection: true,
    hookQualityGate: true,
    brollCurator: true
  },
  media: {
    pexelsApiKey: '',
    pixabayApiKey: '',
    unsplashAccessKey: '',
    whisperApiKey: '', // Opcional: Groq (gsk_...) ou OpenAI (sk-...) para transcrição do Auto-Clipping
    aiVisualProvider: 'auto', // auto | nvidia-flux | nvidia-schnell | pollinations-flux | pollinations-turbo | google-imagen | openai-image | none
    useAiVisuals: true
  },
  tts: {
    provider: 'auto', // auto | edge-neural | google-free | openai | elevenlabs
    edgeVoice: 'pt-BR-AntonioNeural', // pt-BR-AntonioNeural | pt-BR-FranciscaNeural | pt-BR-ThalitaMultilingualNeural
    openaiApiKey: '',
    openaiVoice: 'onyx',
    elevenLabsApiKey: '',
    elevenLabsVoiceId: ''
  },
  integration: {
    social360Url: process.env.SOCIAL360_URL || 'https://social360.anauedesign.com.br',
    apiKey: ''
  },
  brandKit: {
    name: 'Anauê Design',
    handle: '@anauedesign',
    primaryColor: '#0052FF',
    accentColor: '#00D2FF',
    logoPath: '',
    logoPosition: 'top-left' // top-left | top-right
  },
  auth: {
    enabled: Boolean(process.env.ADMIN_PASSWORD),
    username: process.env.ADMIN_USER || 'admin',
    passwordHash: '',
    sessionSecret: ''
  }
};

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 10) return '••••••••';
  return `${s.slice(0, 5)}••••••${s.slice(-4)}`;
}

function isMaskedValue(val) {
  const s = String(val || '');
  return s.includes('••••') || s.includes('...');
}

function loadSettings() {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    }
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    return {
      llm: { ...DEFAULT_SETTINGS.llm, ...(raw.llm || {}) },
      jev: { ...DEFAULT_SETTINGS.jev, ...(raw.jev || {}) },
      media: { ...DEFAULT_SETTINGS.media, ...(raw.media || {}) },
      tts: { ...DEFAULT_SETTINGS.tts, ...(raw.tts || {}) },
      integration: { ...DEFAULT_SETTINGS.integration, ...(raw.integration || {}) },
      brandKit: { ...DEFAULT_SETTINGS.brandKit, ...(raw.brandKit || {}) },
      auth: { ...DEFAULT_SETTINGS.auth, ...(raw.auth || {}) }
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }
}

function getMaskedSettings() {
  const s = loadSettings();
  return {
    llm: {
      provider: s.llm.provider,
      model: s.llm.model,
      baseUrl: s.llm.baseUrl,
      apiKey: maskSecret(s.llm.apiKey),
      hasApiKey: Boolean(s.llm.apiKey)
    },
    jev: {
      enabled: Boolean(s.jev.enabled),
      apiKey: maskSecret(s.jev.apiKey),
      hasApiKey: Boolean(s.jev.apiKey || (s.llm.apiKey && (s.llm.provider === 'openrouter' || s.llm.apiKey.startsWith('sk-or-'))) || process.env.OPENROUTER_API_KEY),
      model: s.jev.model || 'typesafe/jev-1.14',
      endpoint: s.jev.endpoint || 'https://openrouter.ai/api/alpha/decisions',
      autoStyleDirection: s.jev.autoStyleDirection !== false,
      hookQualityGate: s.jev.hookQualityGate !== false,
      brollCurator: s.jev.brollCurator !== false
    },
    media: {
      pexelsApiKey: maskSecret(s.media.pexelsApiKey),
      hasPexelsKey: Boolean(s.media.pexelsApiKey || process.env.PEXELS_API_KEY),
      pixabayApiKey: maskSecret(s.media.pixabayApiKey),
      hasPixabayKey: Boolean(s.media.pixabayApiKey || process.env.PIXABAY_API_KEY),
      unsplashAccessKey: maskSecret(s.media.unsplashAccessKey),
      hasUnsplashKey: Boolean(s.media.unsplashAccessKey || process.env.UNSPLASH_ACCESS_KEY),
      whisperApiKey: maskSecret(s.media.whisperApiKey),
      hasWhisperKey: Boolean(s.media.whisperApiKey || process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY),
      aiVisualProvider: s.media.aiVisualProvider || (s.media.useAiVisuals === false ? 'none' : 'auto'),
      useAiVisuals: s.media.useAiVisuals !== false && s.media.aiVisualProvider !== 'none'
    },
    tts: {
      provider: s.tts.provider,
      edgeVoice: s.tts.edgeVoice || 'pt-BR-AntonioNeural',
      openaiApiKey: maskSecret(s.tts.openaiApiKey),
      hasOpenAiTtsKey: Boolean(s.tts.openaiApiKey || process.env.OPENAI_API_KEY),
      openaiVoice: s.tts.openaiVoice || 'onyx',
      elevenLabsApiKey: maskSecret(s.tts.elevenLabsApiKey),
      hasElevenLabsKey: Boolean(s.tts.elevenLabsApiKey || process.env.ELEVENLABS_API_KEY),
      elevenLabsVoiceId: s.tts.elevenLabsVoiceId || ''
    },
    integration: {
      social360Url: s.integration.social360Url,
      apiKey: maskSecret(s.integration.apiKey),
      hasApiKey: Boolean(s.integration.apiKey || process.env.VIDEO360_API_KEY)
    },
    brandKit: {
      name: s.brandKit.name || 'Anauê Design',
      handle: s.brandKit.handle || '@anauedesign',
      primaryColor: s.brandKit.primaryColor || '#0052FF',
      accentColor: s.brandKit.accentColor || '#00D2FF',
      hasLogo: Boolean(s.brandKit.logoPath && fs.existsSync(s.brandKit.logoPath)),
      logoUrl: (s.brandKit.logoPath && fs.existsSync(s.brandKit.logoPath)) ? '/api/brandkit/logo' : '',
      logoPosition: s.brandKit.logoPosition || 'top-left'
    },
    auth: {
      enabled: Boolean(s.auth.enabled || process.env.ADMIN_PASSWORD),
      username: s.auth.username || process.env.ADMIN_USER || 'admin',
      hasPassword: Boolean(s.auth.passwordHash || process.env.ADMIN_PASSWORD)
    }
  };
}

function saveSettings(incoming = {}) {
  const existing = loadSettings();
  const resolveSecret = (newVal, oldVal) => {
    if (newVal === undefined) return oldVal || '';
    const trimmed = String(newVal).trim();
    if (isMaskedValue(trimmed)) return oldVal || '';
    return trimmed;
  };

  const merged = {
    llm: {
      provider: (incoming.llm?.provider || existing.llm.provider || 'auto').trim().toLowerCase(),
      model: incoming.llm?.model !== undefined ? String(incoming.llm.model).trim() : existing.llm.model,
      baseUrl: incoming.llm?.baseUrl !== undefined ? String(incoming.llm.baseUrl).trim() : existing.llm.baseUrl,
      apiKey: resolveSecret(incoming.llm?.apiKey, existing.llm.apiKey)
    },
    jev: {
      enabled: incoming.jev?.enabled !== undefined ? Boolean(incoming.jev.enabled) : Boolean(existing.jev.enabled),
      apiKey: resolveSecret(incoming.jev?.apiKey, existing.jev.apiKey),
      model: incoming.jev?.model !== undefined ? (String(incoming.jev.model).trim() || 'typesafe/jev-1.14') : (existing.jev.model || 'typesafe/jev-1.14'),
      endpoint: incoming.jev?.endpoint !== undefined ? (String(incoming.jev.endpoint).trim() || 'https://openrouter.ai/api/alpha/decisions') : (existing.jev.endpoint || 'https://openrouter.ai/api/alpha/decisions'),
      autoStyleDirection: incoming.jev?.autoStyleDirection !== undefined ? Boolean(incoming.jev.autoStyleDirection) : existing.jev.autoStyleDirection !== false,
      hookQualityGate: incoming.jev?.hookQualityGate !== undefined ? Boolean(incoming.jev.hookQualityGate) : existing.jev.hookQualityGate !== false,
      brollCurator: incoming.jev?.brollCurator !== undefined ? Boolean(incoming.jev.brollCurator) : existing.jev.brollCurator !== false
    },
    media: {
      pexelsApiKey: resolveSecret(incoming.media?.pexelsApiKey, existing.media.pexelsApiKey),
      pixabayApiKey: resolveSecret(incoming.media?.pixabayApiKey, existing.media.pixabayApiKey),
      unsplashAccessKey: resolveSecret(incoming.media?.unsplashAccessKey, existing.media.unsplashAccessKey),
      whisperApiKey: resolveSecret(incoming.media?.whisperApiKey, existing.media.whisperApiKey),
      aiVisualProvider: incoming.media?.aiVisualProvider !== undefined ? String(incoming.media.aiVisualProvider).trim().toLowerCase() : (existing.media.aiVisualProvider || 'auto'),
      useAiVisuals: incoming.media?.aiVisualProvider !== undefined
        ? String(incoming.media.aiVisualProvider).trim().toLowerCase() !== 'none'
        : (incoming.media?.useAiVisuals !== undefined ? Boolean(incoming.media.useAiVisuals) : existing.media.useAiVisuals)
    },
    tts: {
      provider: (incoming.tts?.provider || existing.tts.provider || 'auto').trim().toLowerCase(),
      edgeVoice: (incoming.tts?.edgeVoice || existing.tts.edgeVoice || 'pt-BR-AntonioNeural').trim(),
      openaiApiKey: resolveSecret(incoming.tts?.openaiApiKey, existing.tts.openaiApiKey),
      openaiVoice: (incoming.tts?.openaiVoice || existing.tts.openaiVoice || 'onyx').trim(),
      elevenLabsApiKey: resolveSecret(incoming.tts?.elevenLabsApiKey, existing.tts.elevenLabsApiKey),
      elevenLabsVoiceId: incoming.tts?.elevenLabsVoiceId !== undefined ? String(incoming.tts.elevenLabsVoiceId).trim() : existing.tts.elevenLabsVoiceId
    },
    integration: {
      social360Url: incoming.integration?.social360Url !== undefined ? String(incoming.integration.social360Url).trim() : existing.integration.social360Url,
      apiKey: resolveSecret(incoming.integration?.apiKey, existing.integration.apiKey)
    },
    brandKit: {
      name: incoming.brandKit?.name !== undefined ? String(incoming.brandKit.name).trim() : existing.brandKit.name,
      handle: incoming.brandKit?.handle !== undefined ? String(incoming.brandKit.handle).trim() : existing.brandKit.handle,
      primaryColor: incoming.brandKit?.primaryColor !== undefined ? String(incoming.brandKit.primaryColor).trim() : existing.brandKit.primaryColor,
      accentColor: incoming.brandKit?.accentColor !== undefined ? String(incoming.brandKit.accentColor).trim() : existing.brandKit.accentColor,
      logoPath: incoming.brandKit?.logoPath !== undefined ? String(incoming.brandKit.logoPath).trim() : existing.brandKit.logoPath,
      logoPosition: incoming.brandKit?.logoPosition !== undefined ? String(incoming.brandKit.logoPosition).trim() : existing.brandKit.logoPosition
    },
    auth: {
      enabled: incoming.auth?.enabled !== undefined ? Boolean(incoming.auth.enabled) : Boolean(existing.auth.enabled),
      username: incoming.auth?.username !== undefined ? (String(incoming.auth.username).trim() || 'admin') : existing.auth.username,
      passwordHash: incoming.auth?.passwordHash !== undefined ? String(incoming.auth.passwordHash).trim() : existing.auth.passwordHash,
      sessionSecret: incoming.auth?.sessionSecret !== undefined ? String(incoming.auth.sessionSecret).trim() : existing.auth.sessionSecret
    },
    updatedAt: new Date().toISOString()
  };

  const tmpPath = `${SETTINGS_PATH}.tmp.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmpPath, SETTINGS_PATH);
  return merged;
}

module.exports = {
  loadSettings,
  getMaskedSettings,
  saveSettings,
  maskSecret,
  isMaskedValue
};
