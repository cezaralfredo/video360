const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

const DEFAULT_SETTINGS = {
  llm: {
    provider: 'auto', // auto | gemini | openai | openrouter | anthropic | groq | deepseek | ollama | none
    model: '',
    apiKey: '',
    baseUrl: ''
  },
  media: {
    pexelsApiKey: '',
    pixabayApiKey: '',
    useAiVisuals: true
  },
  tts: {
    provider: 'auto', // auto | google-free | openai | elevenlabs
    openaiApiKey: '',
    openaiVoice: 'onyx',
    elevenLabsApiKey: '',
    elevenLabsVoiceId: ''
  },
  integration: {
    social360Url: process.env.SOCIAL360_URL || 'https://social360.anauedesign.com.br',
    apiKey: ''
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
      media: { ...DEFAULT_SETTINGS.media, ...(raw.media || {}) },
      tts: { ...DEFAULT_SETTINGS.tts, ...(raw.tts || {}) },
      integration: { ...DEFAULT_SETTINGS.integration, ...(raw.integration || {}) }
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
    media: {
      pexelsApiKey: maskSecret(s.media.pexelsApiKey),
      hasPexelsKey: Boolean(s.media.pexelsApiKey || process.env.PEXELS_API_KEY),
      pixabayApiKey: maskSecret(s.media.pixabayApiKey),
      useAiVisuals: s.media.useAiVisuals !== false
    },
    tts: {
      provider: s.tts.provider,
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
    media: {
      pexelsApiKey: resolveSecret(incoming.media?.pexelsApiKey, existing.media.pexelsApiKey),
      pixabayApiKey: resolveSecret(incoming.media?.pixabayApiKey, existing.media.pixabayApiKey),
      useAiVisuals: incoming.media?.useAiVisuals !== undefined ? Boolean(incoming.media.useAiVisuals) : existing.media.useAiVisuals
    },
    tts: {
      provider: (incoming.tts?.provider || existing.tts.provider || 'auto').trim().toLowerCase(),
      openaiApiKey: resolveSecret(incoming.tts?.openaiApiKey, existing.tts.openaiApiKey),
      openaiVoice: (incoming.tts?.openaiVoice || existing.tts.openaiVoice || 'onyx').trim(),
      elevenLabsApiKey: resolveSecret(incoming.tts?.elevenLabsApiKey, existing.tts.elevenLabsApiKey),
      elevenLabsVoiceId: incoming.tts?.elevenLabsVoiceId !== undefined ? String(incoming.tts.elevenLabsVoiceId).trim() : existing.tts.elevenLabsVoiceId
    },
    integration: {
      social360Url: incoming.integration?.social360Url !== undefined ? String(incoming.integration.social360Url).trim() : existing.integration.social360Url,
      apiKey: resolveSecret(incoming.integration?.apiKey, existing.integration.apiKey)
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
