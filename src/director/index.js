const { loadSettings } = require('../config/settingsStore');
const { resolveJevConfig, isJevActive, evaluateBlueprintWithJev } = require('./jevDecider');

/**
 * Agente Diretor de Vídeo IA (Video360 Studio)
 * Transforma briefings, artigos do Social360 ou instruções em linguagem natural
 * em um "Video Blueprint JSON" estruturado e editável por conversa.
 */

const VIDEO_FORMATS = {
  '9:16': {
    id: '9:16',
    name: 'Vertical 9:16 (Reels / TikTok / Shorts)',
    width: 1080,
    height: 1920,
    fps: 30,
    safeTop: 210,
    safeBottom: 340
  },
  '16:9': {
    id: '16:9',
    name: 'Horizontal 16:9 (YouTube / LinkedIn)',
    width: 1920,
    height: 1080,
    fps: 30,
    safeTop: 76,
    safeBottom: 110
  },
  '4:5': {
    id: '4:5',
    name: 'Retrato 4:5 (Feed Instagram / LinkedIn)',
    width: 1080,
    height: 1350,
    fps: 30,
    safeTop: 110,
    safeBottom: 165
  },
  '1:1': {
    id: '1:1',
    name: 'Quadrado 1:1 (Threads / X / Feed)',
    width: 1080,
    height: 1080,
    fps: 30,
    safeTop: 88,
    safeBottom: 130
  }
};

const CAPTION_STYLES = [
  { id: 'hormozi-bold', name: 'Hormozi Impact', icon: '🔥', desc: 'Montserrat Black com destaque vibrante de alto CTR' },
  { id: 'editorial-clean', name: 'Editorial Dark', icon: '🌑', desc: 'Faixa translúcida elegante com tipografia dual' },
  { id: 'news-alert', name: 'Breaking News', icon: '🚨', desc: 'Pílula jornalística + manchete de alto contraste' },
  { id: 'luxury-gold', name: 'Editorial Luxo', icon: '👑', desc: 'Playfair Display com destaque dourado champanhe' },
  { id: 'viral-hook', name: 'Gancho Viral', icon: '⚡', desc: 'Kicker fino + palavra-hero gigante centralizada' }
];

const CAMERA_MOTIONS = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'static'];

const SCENE_LAYOUTS = [
  { id: 'hero-broll', name: 'Hero B-Roll Cinemático', icon: '🎬', desc: 'Vídeo/Imagem full-bleed com tipografia cinética' },
  { id: 'big-stat', name: 'KPI / Número Gigante', icon: '📊', desc: 'Cartão glassmorphism com contador animado e barra de destaque' },
  { id: 'bullet-checklist', name: 'Checklist Passo a Passo', icon: '✅', desc: 'Tópicos entrando sincronizados com checkmarks spring' },
  { id: 'split-compare', name: 'Antes × Depois (Split)', icon: '⚡', desc: 'Comparação visual de alto contraste (Dor vs Solução)' },
  { id: 'quote-spotlight', name: 'Citação Editorial', icon: '💬', desc: 'Pausa visual elegante focada em frase de autoridade' },
  { id: 'cta-endcard', name: 'End-Card de Marca (CTA)', icon: '🚀', desc: 'Tela final comercial com logo, botão pulsante e @handle' }
];

const COLOR_GRADES = [
  { id: 'auto', name: 'Automático (pelo Estilo)', icon: '✨' },
  { id: 'teal-orange', name: 'Teal & Orange (Cinema)', icon: '🎬' },
  { id: 'editorial-moody', name: 'Editorial Dark Moody', icon: '🌑' },
  { id: 'clean-corporate', name: 'Clean Corporate HD', icon: '💼' },
  { id: 'luxury-warm', name: 'Luxury Warm Gold', icon: '👑' },
  { id: 'none', name: 'Natural (Sem LUT)', icon: '🚫' }
];

const MEDIA_STRATEGIES = [
  { id: 'smart', name: 'Inteligente (Vídeo → Foto Stock → IA 2.5D)', icon: '🤖' },
  { id: 'photo-ai-25d', name: 'Fotos Editoriais + IA Animadas 2.5D', icon: '📸' },
  { id: 'ai-only', name: 'Somente IA Visual Sob Medida (2.5D)', icon: '🎨' },
  { id: 'video-first', name: 'Priorizar Stock Vídeo HD', icon: '🎬' }
];

/**
 * Extrai automaticamente um KPI/número de impacto de um texto para popular `big-stat`.
 */
function extractMetricFromText(text = '') {
  const s = String(text || '');
  const m = s.match(/([+-]?\s?\d+(?:[.,]\d+)?\s?(?:%|×|(?:x|X|h|min|seg|mil|k|K|M)\b)|R\$\s?\d+(?:[.,]\d+)?|24\/7)/);
  if (!m) return null;
  const val = m[1].replace(/\s+/g, '').replace(/x$/i, '×');
  const numMatch = val.match(/\d+(?:[.,]\d+)?/);
  const num = numMatch ? parseFloat(numMatch[0].replace(',', '.')) : 78;
  const pct = val.includes('%') ? Math.max(15, Math.min(100, Math.round(num))) : 82;
  return { statValue: val, statProgress: pct };
}

/**
 * Quebra uma narração ou lista em 2-3 bullets curtos para o layout `bullet-checklist`.
 */
function deriveBulletsFromText(headline = '', narration = '') {
  const parts = String(narration || '')
    .split(/[.;!?•\n]+|,\s+(?=[a-zA-ZÀ-ÿ]{3,})/)
    .map(x => cleanText(x))
    .filter(x => x.length >= 10 && x.length <= 72);
  if (parts.length >= 2) return parts.slice(0, 3);
  const words = cleanText(narration || headline).split(/\s+/).filter(Boolean);
  if (words.length >= 9) {
    const step = Math.ceil(words.length / 3);
    return [
      words.slice(0, step).join(' '),
      words.slice(step, step * 2).join(' '),
      words.slice(step * 2).join(' ')
    ].filter(Boolean);
  }
  return [headline || 'Estratégia validada', 'Execução ágil e escalável', 'Resultado mensurável'];
}

/**
 * Normaliza layout e layoutData de cada cena, garantindo riqueza visual automática.
 */
function normalizeSceneLayout(rawScene, idx, totalScenes, role, headline, narration, brandName, brandHandle) {
  const validLayouts = SCENE_LAYOUTS.map(l => l.id);
  let layout = validLayouts.includes(rawScene.layout) ? rawScene.layout : null;
  const rawLd = (rawScene.layoutData && typeof rawScene.layoutData === 'object') ? rawScene.layoutData : {};

  // Escolha inteligente caso a LLM ou um projeto antigo não tenha definido layout
  if (!layout) {
    if (idx === 0 || role === 'hook') {
      layout = 'hero-broll';
    } else if (idx === totalScenes - 1 || role === 'cta') {
      layout = 'cta-endcard';
    } else {
      const metric = extractMetricFromText(`${headline} ${narration}`);
      if (metric) {
        layout = 'big-stat';
      } else if (totalScenes >= 4 && idx === 2) {
        layout = 'bullet-checklist';
      } else {
        layout = 'hero-broll';
      }
    }
  }

  const layoutData = {};
  if (layout === 'big-stat') {
    const autoMetric = extractMetricFromText(`${headline} ${narration}`);
    layoutData.statValue = cleanText(rawLd.statValue || autoMetric?.statValue || '+3×').slice(0, 14);
    layoutData.statLabel = cleanText(rawLd.statLabel || headline || 'Impacto Comprovado').slice(0, 62);
    layoutData.statProgress = Math.max(15, Math.min(100, Number(rawLd.statProgress) || autoMetric?.statProgress || 82));
  } else if (layout === 'bullet-checklist') {
    const rawBullets = Array.isArray(rawLd.bullets) ? rawLd.bullets.map(cleanText).filter(Boolean).slice(0, 4) : [];
    layoutData.bullets = rawBullets.length >= 2 ? rawBullets : deriveBulletsFromText(headline, narration);
  } else if (layout === 'split-compare') {
    layoutData.beforeLabel = cleanText(rawLd.beforeLabel || 'ANTES').toUpperCase().slice(0, 18);
    layoutData.beforeText = cleanText(rawLd.beforeText || 'Processos manuais lentos e inconsistentes').slice(0, 68);
    layoutData.afterLabel = cleanText(rawLd.afterLabel || 'DEPOIS').toUpperCase().slice(0, 18);
    layoutData.afterText = cleanText(rawLd.afterText || headline || 'Operação automatizada com alta escala').slice(0, 68);
  } else if (layout === 'quote-spotlight') {
    layoutData.quoteAuthor = cleanText(rawLd.quoteAuthor || brandName || 'Direção Editorial').slice(0, 42);
  } else if (layout === 'cta-endcard') {
    layoutData.ctaButton = cleanText(rawLd.ctaButton || 'Comece Agora').slice(0, 32);
    layoutData.ctaSub = cleanText(rawLd.ctaSub || `Siga ${brandHandle || '@anauedesign'} · Salve este vídeo`).slice(0, 56);
  }

  return { layout, layoutData };
}

function cleanText(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[#*_`]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Se o usuário colar uma ou mais URLs nas instruções do briefing (ex: uma página de serviço ou artigo),
 * busca o HTML real da página e extrai o texto principal limpo para o Agente Diretor usar como roteiro fiel.
 */
async function extractContextFromUrlsInBrief(text) {
  if (!text) return '';
  const urls = [...new Set(String(text).match(/https?:\/\/[^\s"'<>]+/gi) || [])].slice(0, 2);
  if (urls.length === 0) return '';

  const extracted = [];
  for (const rawUrl of urls) {
    const url = rawUrl.replace(/[.,;!?)]+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Video360Studio/1.6 (+https://video360.anauedesign.com.br)' },
        signal: controller.signal
      });
      if (!res.ok) continue;
      const ctype = res.headers.get('content-type') || '';
      if (!ctype.includes('text/html') && !ctype.includes('text/plain')) continue;
      const html = await res.text();
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
      const stripped = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<(header|footer|nav)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();

      if (stripped.length >= 60) {
        extracted.push(`FONTE WEB (${url})${pageTitle ? ` — ${pageTitle}` : ''}:\n${stripped.slice(0, 4200)}`);
        console.log(`🌐 [Agente Diretor] Conteúdo extraído de ${url} (${stripped.length} chars)`);
      }
    } catch (err) {
      console.warn(`⚠️ [Agente Diretor] Não foi possível ler URL ${url}: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return extracted.join('\n\n');
}

/**
 * Detecta o melhor provedor LLM disponível: opções diretas -> settings.json (UI) -> variáveis de ambiente.
 */
function resolveLlmCredentials(options = {}) {
  const saved = loadSettings().llm || {};
  const provider = (options.provider || saved.provider || 'auto').toLowerCase();
  const explicitKey = (options.apiKey || saved.apiKey || '').trim();
  const explicitModel = (options.model || saved.model || '').trim();
  const explicitBaseUrl = (options.baseUrl || saved.baseUrl || '').trim();

  if (provider === 'none') return null;

  if (provider === 'ollama') {
    return {
      provider: 'ollama',
      apiKey: explicitKey || 'ollama',
      model: explicitModel || 'llama3.2',
      baseUrl: explicitBaseUrl || process.env.OLLAMA_BASE_URL || 'http://host.docker.internal:11434'
    };
  }

  if (provider === 'opencode') {
    const rawModel = (explicitModel || process.env.OPENCODE_MODEL || 'big-pickle').replace(/^opencode\//i, '');
    return {
      provider: 'opencode',
      apiKey: explicitKey || (process.env.OPENCODE_API_KEY || '').trim() || 'public',
      model: rawModel,
      baseUrl: explicitBaseUrl || process.env.OPENCODE_BASE_URL || 'https://opencode.ai/zen/v1'
    };
  }

  const defaultModels = {
    gemini: 'gemini-2.0-flash',
    openai: 'gpt-4o-mini',
    openrouter: 'openai/gpt-4o-mini',
    opencode: 'big-pickle',
    nvidia: 'meta/llama-3.3-70b-instruct',
    groq: 'llama-3.3-70b-versatile',
    deepseek: 'deepseek-chat',
    anthropic: 'claude-3-5-sonnet-latest'
  };

  if (provider !== 'auto' && explicitKey) {
    return { provider, apiKey: explicitKey, model: explicitModel || defaultModels[provider] || 'gpt-4o-mini', baseUrl: explicitBaseUrl };
  }

  // Se provider === 'auto' e existe uma apiKey salva na UI, tenta detectar o provedor pelo prefixo da chave
  if (provider === 'auto' && explicitKey) {
    if (explicitKey.startsWith('AIza')) return { provider: 'gemini', apiKey: explicitKey, model: explicitModel || defaultModels.gemini };
    if (explicitKey.startsWith('nvapi-')) return { provider: 'nvidia', apiKey: explicitKey, model: explicitModel || defaultModels.nvidia };
    if (explicitKey.startsWith('sk-or-')) return { provider: 'openrouter', apiKey: explicitKey, model: explicitModel || defaultModels.openrouter };
    if (explicitKey.startsWith('sk-ant-')) return { provider: 'anthropic', apiKey: explicitKey, model: explicitModel || defaultModels.anthropic };
    if (explicitKey.startsWith('gsk_')) return { provider: 'groq', apiKey: explicitKey, model: explicitModel || defaultModels.groq };
    if (explicitKey.startsWith('sk-')) return { provider: 'openai', apiKey: explicitKey, model: explicitModel || defaultModels.openai };
  }

  const envMap = [
    { provider: 'gemini', key: process.env.GEMINI_API_KEY, model: defaultModels.gemini },
    { provider: 'openai', key: process.env.OPENAI_API_KEY, model: defaultModels.openai },
    { provider: 'openrouter', key: process.env.OPENROUTER_API_KEY, model: defaultModels.openrouter },
    { provider: 'opencode', key: process.env.OPENCODE_API_KEY, model: defaultModels.opencode },
    { provider: 'nvidia', key: process.env.NVIDIA_API_KEY, model: defaultModels.nvidia },
    { provider: 'groq', key: process.env.GROQ_API_KEY, model: defaultModels.groq },
    { provider: 'deepseek', key: process.env.DEEPSEEK_API_KEY, model: defaultModels.deepseek },
    { provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY, model: defaultModels.anthropic }
  ];

  if (provider !== 'auto') {
    const match = envMap.find(e => e.provider === provider && e.key);
    if (match) return { provider: match.provider, apiKey: match.key.trim(), model: explicitModel || match.model, baseUrl: explicitBaseUrl };
  }

  const first = envMap.find(e => e.key && e.key.trim().length > 8);
  if (first) return { provider: first.provider, apiKey: first.key.trim(), model: explicitModel || first.model, baseUrl: explicitBaseUrl };

  return null;
}

/**
 * Chama o LLM escolhido retornando JSON parseado.
 */
async function callDirectorLlm(systemPrompt, userPrompt, llmOptions = {}) {
  const creds = resolveLlmCredentials(llmOptions);
  if (!creds) return null;

  const { provider, apiKey, model, baseUrl } = creds;

  try {
    let rawText = '';

    if (provider === 'gemini') {
      const m = model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.55, responseMimeType: 'application/json' }
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: model || 'claude-3-5-sonnet-latest',
          max_tokens: 4096,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }]
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Anthropic HTTP ${res.status}`);
      rawText = data?.content?.[0]?.text || '';
    } else if (provider === 'ollama') {
      const cleanBase = (baseUrl || 'http://host.docker.internal:11434').replace(/\/+$/, '');
      const res = await fetch(`${cleanBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || 'llama3.2',
          stream: false,
          format: 'json',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Ollama HTTP ${res.status}`);
      rawText = data?.message?.content || '';
    } else {
      const endpoints = {
        openai: 'https://api.openai.com/v1/chat/completions',
        openrouter: 'https://openrouter.ai/api/v1/chat/completions',
        opencode: 'https://opencode.ai/zen/v1/chat/completions',
        nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
        groq: 'https://api.groq.com/openai/v1/chat/completions',
        deepseek: 'https://api.deepseek.com/chat/completions'
      };
      const cleanBase = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
      const url = cleanBase
        ? (cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`)
        : (endpoints[provider] || endpoints.openai);

      const finalModel = provider === 'opencode'
        ? (model || 'big-pickle').replace(/^opencode\//i, '')
        : (model || (provider === 'nvidia' ? 'meta/llama-3.3-70b-instruct' : 'gpt-4o-mini'));

      const payload = {
        model: finalModel,
        temperature: 0.55,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      };
      // OpenCode Zen, NVIDIA NIM e modelos :free da OpenRouter podem recusar response_format
      const isFreeOpenRouter = provider === 'openrouter' && (String(finalModel).includes(':free') || finalModel === 'openrouter/free');
      if (provider !== 'opencode' && provider !== 'nvidia' && !isFreeOpenRouter) {
        payload.response_format = { type: 'json_object' };
      }

      const headers = {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      };
      if (provider === 'openrouter') {
        headers['HTTP-Referer'] = process.env.BASE_URL || 'https://video360.anauedesign.com.br';
        headers['X-Title'] = 'Video360 Studio';
      }

      let res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
      let data = await res.json().catch(() => ({}));

      // Fallback automático: se o provedor recusou response_format com 400/422, tenta novamente sem ele
      if (!res.ok && (res.status === 400 || res.status === 422) && payload.response_format) {
        delete payload.response_format;
        res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
        data = await res.json().catch(() => ({}));
      }

      if (!res.ok) throw new Error(data?.error?.message || data?.detail || data?.message || `${provider} HTTP ${res.status}`);
      rawText = data?.choices?.[0]?.message?.content || '';
    }

    const cleanedRaw = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const jsonMatch = cleanedRaw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Resposta do Diretor IA sem JSON válido.');
    return { parsed: JSON.parse(jsonMatch[0]), engine: `${provider}/${model}` };
  } catch (err) {
    if (llmOptions.throwOnError) throw err;
    console.warn(`⚠️ [Agente Diretor] Falha ao consultar ${provider}: ${err.message}. Usando direção estruturada nativa.`);
    return null;
  }
}

/**
 * Testa a conexão ao vivo com o provedor LLM configurado.
 */
async function testDirectorLlmConnection(llmOptions = {}) {
  const creds = resolveLlmCredentials(llmOptions);
  if (!creds) {
    return {
      ok: false,
      error: 'Nenhuma API Key configurada para este provedor. Cole sua chave ou escolha "Motor Nativo (Sem IA)".'
    };
  }
  try {
    const start = Date.now();
    const res = await callDirectorLlm(
      'Responda apenas com JSON {"status":"ok","message":"pong"}',
      'Teste de conexão do Agente Diretor Video360.',
      { ...creds, throwOnError: true }
    );
    const ms = Date.now() - start;
    return {
      ok: true,
      provider: creds.provider,
      model: creds.model,
      latencyMs: ms,
      message: `Conectado com sucesso em ${creds.provider.toUpperCase()} (${creds.model}) — latência ${ms}ms!`
    };
  } catch (err) {
    return {
      ok: false,
      provider: creds.provider,
      model: creds.model,
      error: `Falha ao conectar em ${creds.provider.toUpperCase()} (${creds.model}): ${err.message}`
    };
  }
}

/**
 * Normaliza e garante que qualquer Video Blueprint esteja 100% válido e completo.
 */
function sanitizeBlueprint(raw = {}, fallbackMeta = {}) {
  const validFormatIds = Object.keys(VIDEO_FORMATS);
  const rawFormats = Array.isArray(raw.formats) ? raw.formats : (Array.isArray(fallbackMeta.formats) ? fallbackMeta.formats : ['9:16']);
  const formats = [...new Set(rawFormats.filter(f => validFormatIds.includes(f)))];
  if (formats.length === 0) formats.push('9:16');

  const validStyles = CAPTION_STYLES.map(s => s.id);
  const captionStyle = validStyles.includes(raw.captionStyle)
    ? raw.captionStyle
    : (validStyles.includes(fallbackMeta.captionStyle) ? fallbackMeta.captionStyle : 'hormozi-bold');

  const savedBrandKit = loadSettings().brandKit || {};
  const brandName = cleanText(raw.brand?.name || fallbackMeta.brandName || savedBrandKit.name || 'Anauê Design');
  const brandHandle = cleanText(raw.brand?.handle || fallbackMeta.brandHandle || savedBrandKit.handle || '@anauedesign');
  const brandColors = Array.isArray(raw.brand?.colors) && raw.brand.colors.length >= 2
    ? raw.brand.colors
    : (Array.isArray(fallbackMeta.brandColors) && fallbackMeta.brandColors.length >= 2
        ? fallbackMeta.brandColors
        : [savedBrandKit.primaryColor || '#0052FF', '#0A0E17', savedBrandKit.accentColor || '#00D2FF']);
  const brandLogoPath = raw.brand?.logoPath !== undefined ? raw.brand.logoPath : (fallbackMeta.brandLogoPath || savedBrandKit.logoPath || '');
  const brandLogoPosition = raw.brand?.logoPosition || fallbackMeta.brandLogoPosition || savedBrandKit.logoPosition || 'top-left';

  const validTransitions = ['fade', 'smoothleft', 'smoothright', 'wipeleft', 'dissolve', 'circleopen', 'zoom', 'cut'];
  const transition = validTransitions.includes(raw.transition)
    ? raw.transition
    : (validTransitions.includes(fallbackMeta.transition) ? fallbackMeta.transition : 'smoothleft');

  const validGrades = COLOR_GRADES.map(g => g.id);
  const colorGrade = validGrades.includes(raw.colorGrade)
    ? raw.colorGrade
    : (validGrades.includes(fallbackMeta.colorGrade) ? fallbackMeta.colorGrade : 'auto');

  const validMediaStrategies = MEDIA_STRATEGIES.map(m => m.id);
  const mediaStrategy = validMediaStrategies.includes(raw.mediaStrategy)
    ? raw.mediaStrategy
    : (validMediaStrategies.includes(fallbackMeta.mediaStrategy) ? fallbackMeta.mediaStrategy : 'smart');

  const validMoods = ['corporate-modern', 'tech-energetic', 'cinematic-epic', 'lofi-calm', 'none'];
  const musicMood = validMoods.includes(raw.audio?.musicMood)
    ? raw.audio.musicMood
    : (validMoods.includes(fallbackMeta.musicMood) ? fallbackMeta.musicMood : 'corporate-modern');

  const validCaptionModes = ['karaoke', 'block', 'none'];
  const captionMode = validCaptionModes.includes(raw.captionMode)
    ? raw.captionMode
    : (validCaptionModes.includes(fallbackMeta.captionMode) ? fallbackMeta.captionMode : 'karaoke');

  const targetDurationSec = Math.max(10, Math.min(300, Number(raw.targetDurationSec || fallbackMeta.targetDurationSec) || 30));
  const renderEngine = (raw.renderEngine === 'ffmpeg' || fallbackMeta.renderEngine === 'ffmpeg') ? 'ffmpeg' : 'remotion';

  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const validRawScenes = rawScenes.filter(s => s && typeof s === 'object');
  const scenes = validRawScenes
    .map((s, idx) => {
      const narration = cleanText(s.narration || s.speech || s.text || '');
      const headline = s.headline !== undefined ? cleanText(s.headline) : cleanText(s.caption || narration.slice(0, 62));
      const finalNarration = narration || headline || 'Cena em destaque.';
      const estimatedDuration = Math.max(2.5, Math.min(28, Number(s.durationSec) || Math.ceil((finalNarration.split(/\s+/).length / 2.5) + 0.8)));
      const role = s.role || (idx === 0 ? 'hook' : (idx === validRawScenes.length - 1 ? 'cta' : 'insight'));
      const { layout, layoutData } = normalizeSceneLayout(
        s,
        idx,
        validRawScenes.length,
        role,
        headline.slice(0, 88),
        finalNarration,
        brandName,
        brandHandle
      );
      return {
        id: idx + 1,
        role,
        layout,
        layoutData,
        badge: s.badge !== undefined ? cleanText(s.badge).toUpperCase().slice(0, 24) : (idx === 0 ? 'DESTAQUE' : `PONTO 0${idx}`),
        headline: headline.slice(0, 88),
        narration: finalNarration,
        visualQuery: cleanText(s.visualQuery || s.brollQuery || 'modern business technology studio lighting'),
        visualMode: s.visualMode || 'auto', // 'auto' | 'broll' | 'ai_image' | 'source_image' | 'user_upload'
        cameraMotion: CAMERA_MOTIONS.includes(s.cameraMotion) ? s.cameraMotion : CAMERA_MOTIONS[idx % 4],
        durationSec: estimatedDuration,
        customMediaPath: s.customMediaPath || null,
        customMediaType: s.customMediaType || null,
        customMediaName: s.customMediaName || null
      };
    })
    .filter(s => s.headline.length >= 1 || s.narration.length >= 1)
    .slice(0, 15);

  return {
    version: '1.2',
    projectTitle: cleanText(raw.projectTitle || fallbackMeta.title || 'Vídeo Estratégico'),
    brand: {
      name: brandName,
      handle: brandHandle,
      colors: brandColors,
      logoPath: brandLogoPath || '',
      logoPosition: brandLogoPosition
    },
    formats,
    captionStyle,
    captionMode,
    colorGrade,
    mediaStrategy,
    multiCut: raw.multiCut !== undefined ? Boolean(raw.multiCut) : (fallbackMeta.multiCut !== false),
    visionCuration: raw.visionCuration !== undefined ? Boolean(raw.visionCuration) : (fallbackMeta.visionCuration !== false),
    targetDurationSec,
    renderEngine,
    transition,
    pace: raw.pace || fallbackMeta.pace || 'dynamic',
    audio: {
      voiceProvider: raw.audio?.voiceProvider || fallbackMeta.voiceProvider || 'auto',
      voice: raw.audio?.voice || fallbackMeta.voice || 'pt-BR',
      speed: Math.max(0.8, Math.min(1.4, Number(raw.audio?.speed || fallbackMeta.speed) || 1.0)),
      musicMood,
      musicVolume: Math.max(0, Math.min(0.55, Number(raw.audio?.musicVolume ?? fallbackMeta.musicVolume ?? 0.24))),
      sfxEnabled: raw.audio?.sfxEnabled !== undefined ? Boolean(raw.audio.sfxEnabled) : (fallbackMeta.sfxEnabled !== false),
      customMusicPath: raw.audio?.customMusicPath || fallbackMeta.customMusicPath || null,
      customMusicName: raw.audio?.customMusicName || fallbackMeta.customMusicName || null
    },
    scenes,
    jevAudit: raw.jevAudit || null,
    directorNotes: cleanText(raw.directorNotes || 'Roteiro estruturado com gancho inicial, desenvolvimento objetivo e chamada para ação final.')
  };
}

/**
 * Diretor Estruturado Nativo (funciona mesmo sem chave LLM configurada).
 */
function buildFallbackBlueprint(brief = {}) {
  const title = cleanText(brief.title || brief.topic || brief.article?.title || 'Estratégia Digital de Alto Impacto');
  const desc = cleanText(brief.description || brief.article?.description || '');
  const brandName = cleanText(brief.brandName || 'Anauê Design');
  const brandHandle = cleanText(brief.brandHandle || '@anauedesign');

  const rawPoints = [];
  if (Array.isArray(brief.keyPoints)) rawPoints.push(...brief.keyPoints);
  if (Array.isArray(brief.article?.bulletPoints)) rawPoints.push(...brief.article.bulletPoints);
  if (Array.isArray(brief.article?.paragraphs)) rawPoints.push(...brief.article.paragraphs.slice(0, 4));
  if (brief.script) {
    const sentences = cleanText(brief.script).split(/(?<=[.!?])\s+/).filter(s => s.length > 20);
    rawPoints.push(...sentences);
  }

  const points = rawPoints
    .map(cleanText)
    .filter(p => p.length >= 22)
    .slice(0, 3);

  while (points.length < 3) {
    const defaults = [
      'A maioria das operações ainda desperdiça tempo em tarefas repetitivas que já podem ser automatizadas com precisão.',
      'Estruturar processos claros guiados por dados multiplica a consistência e reduz drasticamente o custo de aquisição.',
      'Quem antecipa esse movimento constrói autoridade real e se destaca com facilidade no mercado.'
    ];
    points.push(defaults[points.length]);
  }

  const scenes = [
    {
      id: 1,
      role: 'hook',
      badge: 'ATENÇÃO',
      headline: title.slice(0, 74),
      narration: `${title}. Veja agora os três pontos decisivos que você precisa dominar.`,
      visualQuery: 'cinematic modern office technology dramatic lighting',
      visualMode: 'auto',
      cameraMotion: 'zoom-in',
      durationSec: 5
    },
    {
      id: 2,
      role: 'insight',
      badge: '01 • DIAGNÓSTICO',
      headline: points[0].split(/[:.!?]/)[0].slice(0, 68),
      narration: points[0],
      visualQuery: 'business analytics strategy modern workspace',
      visualMode: 'auto',
      cameraMotion: 'pan-right',
      durationSec: 6
    },
    {
      id: 3,
      role: 'insight',
      badge: '02 • ESTRATÉGIA',
      headline: points[1].split(/[:.!?]/)[0].slice(0, 68),
      narration: points[1],
      visualQuery: 'creative team collaborating digital screen innovation',
      visualMode: 'auto',
      cameraMotion: 'zoom-out',
      durationSec: 6
    },
    {
      id: 4,
      role: 'insight',
      badge: '03 • RESULTADO',
      headline: points[2].split(/[:.!?]/)[0].slice(0, 68),
      narration: points[2],
      visualQuery: 'futuristic growth upward chart clean corporate studio',
      visualMode: 'auto',
      cameraMotion: 'pan-left',
      durationSec: 6
    },
    {
      id: 5,
      role: 'cta',
      badge: brandName.toUpperCase(),
      headline: `Salve e siga ${brandHandle}`,
      narration: desc
        ? `Gostou desse insight? Salve este vídeo e siga ${brandName} para mais estratégias práticas.`
        : `Salve este vídeo para aplicar depois e siga ${brandName} para mais análises estratégicas.`,
      visualQuery: 'minimalist dark studio brand spotlight',
      visualMode: 'auto',
      cameraMotion: 'zoom-in',
      durationSec: 4.5
    }
  ];

  return sanitizeBlueprint(
    {
      projectTitle: title,
      scenes,
      directorNotes: 'Blueprint montado pelo Diretor Estruturado Nativo com estrutura Gancho → 3 Insights → CTA.'
    },
    brief
  );
}

/**
 * Agente Diretor: cria o Video Blueprint completo a partir de um briefing ou pacote do Social360.
 */
async function directVideoBlueprint(brief = {}, llmOptions = {}) {
  const targetDur = Math.max(10, Math.min(300, Number(brief.targetDurationSec) || 30));
  const sceneCount = targetDur <= 18 ? 3
    : (targetDur <= 35 ? 5
      : (targetDur <= 55 ? 6
        : (targetDur <= 80 ? 7
          : (targetDur <= 110 ? 8
            : (targetDur <= 160 ? 10
              : (targetDur <= 220 ? 12 : 15))))));
  const avgSceneSec = Number((targetDur / sceneCount).toFixed(1));
  const targetWordsPerScene = Math.max(10, Math.round(avgSceneSec * 2.4));
  const minChars = Math.max(45, Math.round(targetWordsPerScene * 4.5));
  const maxChars = Math.max(95, Math.round(targetWordsPerScene * 7.2));

  // Lê automaticamente conteúdo real caso o usuário cole URLs nas instruções ou script
  const extractedWebContent = await extractContextFromUrlsInBrief(
    `${brief.instruction || ''} ${brief.script || ''} ${brief.sourceUrl || ''}`
  );

  const systemPrompt = `Você é um Diretor de Vídeo Sênior e Roteirista de Alta Retenção (Reels, TikTok, Shorts e LinkedIn/YouTube).
Sua missão é transformar o briefing abaixo em um Video Blueprint JSON impecável, com ritmo cinematográfico, gancho irresistível nos primeiros 3 segundos e narração natural em Português do Brasil (pt-BR).

REGRAS ESTRITAS:
- Se houver "extractedWebContent" (texto extraído de URL fornecida pelo usuário), use EXCLUSIVAMENTE os fatos, serviços e diferenciais reais dessa página como base principal do roteiro!
- DURAÇÃO TOTAL ALVO DO VÍDEO: aproximadamente ${targetDur} segundos (~${avgSceneSec}s por cena).
- Crie exatamente ${sceneCount} cenas (Cena 1: hook forte; Cenas intermediárias: insights claros e concretos; Cena ${sceneCount}: CTA engajador).
- Cada "headline" deve ser curta e impactante para leitura rápida na tela (máx 65 caracteres, sem markdown, frase completa).
- Cada "narration" deve ser natural para locução em voz alta (~${targetWordsPerScene} palavras, entre ${minChars} e ${maxChars} caracteres, sem emojis e sem links) para que a soma das cenas fique próxima de ${targetDur} segundos.
- Cada "visualQuery" deve ser em INGLÊS (4 a 8 palavras descrevendo uma cena física/cinematográfica para busca de B-Roll HD ou geração por IA, sem texto na imagem).
- "cameraMotion" deve ser um entre: "zoom-in", "zoom-out", "pan-left", "pan-right".
- ARQUÉTIPOS VISUAIS POR CENA ("layout" + "layoutData") — NÃO use o mesmo layout em todas as cenas! Varie como um editor sênior:
  * Cena 1 (hook): use "hero-broll".
  * Cenas intermediárias: alterne entre "hero-broll", "big-stat" (quando citar números/ganhos/métricas, com layoutData: { "statValue": "+3×", "statLabel": "Rótulo curto", "statProgress": 85 }), "bullet-checklist" (para passos ou benefícios, com layoutData: { "bullets": ["Item 1", "Item 2", "Item 3"] }), "split-compare" (para Antes vs Depois / Dor vs Solução, com layoutData: { "beforeLabel": "ANTES", "beforeText": "Dor curta", "afterLabel": "DEPOIS", "afterText": "Solução curta" }) e "quote-spotlight" (para frase de autoridade, com layoutData: { "quoteAuthor": "Nome/Marca" }).
  * Última cena (cta): use "cta-endcard" com layoutData: { "ctaButton": "Texto curto do botão", "ctaSub": "Ação complementar curta" }.
- Responda EXCLUSIVAMENTE com um objeto JSON válido seguindo o schema:
{
  "projectTitle": "Título do projeto",
  "formats": ["9:16"],
  "captionStyle": "hormozi-bold | editorial-clean | news-alert | luxury-gold | viral-hook",
  "colorGrade": "auto | teal-orange | editorial-moody | clean-corporate | luxury-warm",
  "transition": "smoothleft | fade | wipeleft | zoom | dissolve | circleopen",
  "pace": "fast | dynamic | calm",
  "audio": { "speed": 1.05, "musicMood": "corporate-modern", "musicVolume": 0.16 },
  "scenes": [
    {
      "role": "hook | insight | cta",
      "layout": "hero-broll | big-stat | bullet-checklist | split-compare | quote-spotlight | cta-endcard",
      "layoutData": {},
      "badge": "TAG CURTA",
      "headline": "Manchete na tela",
      "narration": "Texto falado pela locução",
      "visualQuery": "cinematic english visual scene description",
      "cameraMotion": "zoom-in",
      "durationSec": ${avgSceneSec}
    }
  ],
  "directorNotes": "Explicação breve das escolhas criativas do diretor."
}`;

  const userPrompt = JSON.stringify({
    title: brief.title || brief.article?.title || brief.topic || '',
    instruction: brief.instruction || brief.topic || '',
    extractedWebContent: extractedWebContent || undefined,
    description: brief.description || brief.article?.description || '',
    keyPoints: brief.keyPoints || brief.article?.bulletPoints || [],
    script: brief.script || '',
    brandName: brief.brandName || 'Anauê Design',
    brandHandle: brief.brandHandle || '@anauedesign',
    requestedFormats: brief.formats || ['9:16'],
    requestedCaptionStyle: brief.captionStyle || 'hormozi-bold',
    requestedCaptionMode: brief.captionMode || 'karaoke',
    requestedTransition: brief.transition || 'smoothleft',
    requestedColorGrade: brief.colorGrade || 'auto',
    requestedMusicMood: brief.musicMood || 'corporate-modern',
    requestedMediaStrategy: brief.mediaStrategy || 'smart',
    targetDurationSec: targetDur,
    targetScenesCount: sceneCount,
    goal: brief.goal || 'autoridade e retenção'
  }, null, 2);

  const llmResult = await callDirectorLlm(systemPrompt, userPrompt, llmOptions);
  let bp;
  if (llmResult?.parsed && Array.isArray(llmResult.parsed.scenes) && llmResult.parsed.scenes.length >= 3) {
    // Respeita SEMPRE as seleções explícitas do usuário no Briefing (a LLM nunca sobrescreve transição/LUT/trilha/formatos escolhidos!)
    const mergedFromUser = {
      ...llmResult.parsed,
      formats: Array.isArray(brief.formats) && brief.formats.length > 0 ? brief.formats : llmResult.parsed.formats,
      captionStyle: (brief.captionStyle && brief.captionStyle !== 'auto') ? brief.captionStyle : llmResult.parsed.captionStyle,
      captionMode: brief.captionMode || llmResult.parsed.captionMode,
      transition: brief.transition || llmResult.parsed.transition,
      colorGrade: (brief.colorGrade && brief.colorGrade !== 'auto') ? brief.colorGrade : (brief.colorGrade || llmResult.parsed.colorGrade),
      renderEngine: brief.renderEngine || llmResult.parsed.renderEngine,
      mediaStrategy: brief.mediaStrategy || llmResult.parsed.mediaStrategy,
      audio: {
        ...(llmResult.parsed.audio || {}),
        musicMood: brief.musicMood !== undefined ? brief.musicMood : llmResult.parsed.audio?.musicMood,
        sfxEnabled: brief.sfxEnabled !== undefined ? Boolean(brief.sfxEnabled) : llmResult.parsed.audio?.sfxEnabled
      }
    };
    bp = sanitizeBlueprint(mergedFromUser, brief);
    bp.directorEngine = llmResult.engine;
  } else {
    bp = buildFallbackBlueprint(brief);
    bp.directorEngine = 'native-director';
  }

  // Camada System 1 (Jev via OpenRouter Decisions API): auditoria de gancho, estilo e câmera
  if (isJevActive()) {
    const jevCfg = resolveJevConfig();
    const audit = await evaluateBlueprintWithJev(bp, brief);
    if (audit) {
      if (jevCfg.autoStyleDirection) {
        if ((!brief.captionStyle || brief.captionStyle === 'auto') && audit.recommendedCaptionStyle) {
          bp.captionStyle = audit.recommendedCaptionStyle;
        }
        if (bp.scenes?.[0] && audit.openingCameraMotion) {
          bp.scenes[0].cameraMotion = audit.openingCameraMotion;
        }
      }

      // Gate de qualidade de gancho: se gancho fraco e há LLM Diretora ativa, faz 1 rodada automática de polimento
      if (jevCfg.hookQualityGate && audit.needsHookPolish && bp.directorEngine !== 'native-director' && bp.scenes?.[0]) {
        const polishRes = await callDirectorLlm(
          'Você é um especialista em ganchos virais para vídeos curtos (3 primeiros segundos). Reescreva APENAS a Cena 1 para maximizar curiosidade, impacto e retenção. Responda exclusivamente em JSON: {"headline":"máx 65 chars","narration":"90 a 160 chars natural em pt-BR"}',
          `Título: ${bp.projectTitle}\nCena 1 atual:\nHeadline: ${bp.scenes[0].headline}\nNarração: ${bp.scenes[0].narration}`,
          llmOptions
        );
        if (polishRes?.parsed?.headline && polishRes?.parsed?.narration) {
          bp.scenes[0].headline = cleanText(polishRes.parsed.headline).slice(0, 75);
          bp.scenes[0].narration = cleanText(polishRes.parsed.narration);
          audit.autoPolished = true;
          audit.status = 'auto_polished';
        }
      }

      bp.jevAudit = audit;
      const polishNote = audit.autoPolished ? ' · Cena 1 otimizada automaticamente!' : '';
      bp.directorNotes = `${bp.directorNotes || ''} [⚡ Jev System 1 (${audit.latencyMs}ms): Gancho ${audit.hookScore}/10 · CTA ${audit.ctaScore}/10 · Estilo sugerido: ${audit.recommendedCaptionStyle}${polishNote}]`.trim();
    }
  }

  return bp;
}

/**
 * Chat Copiloto do Diretor: edita um Video Blueprint existente a partir de um comando em português.
 */
async function reviseVideoBlueprint(currentBlueprint, instruction, llmOptions = {}) {
  const cleanInstruction = cleanText(instruction);
  if (!cleanInstruction) {
    return { blueprint: currentBlueprint, reply: 'Nenhuma instrução informada.', engine: 'none' };
  }

  const systemPrompt = `Você é o Agente Diretor do Video360 Studio. O usuário quer editar um Video Blueprint JSON existente.
Aplique EXATAMENTE as alterações solicitadas pelo usuário mantendo a estrutura válida do JSON.
Formatos aceitos em "formats": "9:16", "16:9", "4:5", "1:1".
Estilos aceitos em "captionStyle": "hormozi-bold", "editorial-clean", "news-alert", "luxury-gold", "viral-hook".
Arquétipos visuais aceitos em cada cena ("layout"): "hero-broll", "big-stat", "bullet-checklist", "split-compare", "quote-spotlight", "cta-endcard" (com "layoutData" correspondente).
Color grading aceito em "colorGrade": "auto", "teal-orange", "editorial-moody", "clean-corporate", "luxury-warm", "none".
Transições aceitas em "transition": "fade", "smoothleft", "smoothright", "wipeleft", "dissolve", "circleopen", "zoom", "cut".
Movimentos aceitos em "cameraMotion": "zoom-in", "zoom-out", "pan-left", "pan-right", "static".

Responda EXCLUSIVAMENTE em JSON no formato:
{
  "directorReply": "Explicação curta e amigável em português do que você alterou no vídeo.",
  "blueprint": { ...objeto blueprint completo atualizado... }
}`;

  const userPrompt = `INSTRUÇÃO DO USUÁRIO:\n"${cleanInstruction}"\n\nBLUEPRINT ATUAL:\n${JSON.stringify(currentBlueprint, null, 2)}`;

  const llmResult = await callDirectorLlm(systemPrompt, userPrompt, llmOptions);
  if (llmResult?.parsed?.blueprint) {
    const updated = sanitizeBlueprint(llmResult.parsed.blueprint, {
      title: currentBlueprint.projectTitle,
      brandName: currentBlueprint.brand?.name,
      brandHandle: currentBlueprint.brand?.handle,
      brandColors: currentBlueprint.brand?.colors,
      formats: currentBlueprint.formats,
      captionStyle: currentBlueprint.captionStyle
    });
    updated.directorEngine = llmResult.engine;
    return {
      blueprint: updated,
      reply: llmResult.parsed.directorReply || 'Alterações aplicadas ao roteiro de direção!',
      engine: llmResult.engine
    };
  }

  // Fallback determinístico inteligente para comandos diretos sem LLM
  const updated = JSON.parse(JSON.stringify(currentBlueprint));
  const lower = cleanInstruction.toLowerCase();
  const changes = [];

  // Formatos
  const detectedFormats = [];
  if (lower.includes('9:16') || lower.includes('reels') || lower.includes('tiktok') || lower.includes('shorts') || lower.includes('vertical')) detectedFormats.push('9:16');
  if (lower.includes('16:9') || lower.includes('youtube') || lower.includes('horizontal')) detectedFormats.push('16:9');
  if (lower.includes('4:5') || lower.includes('feed')) detectedFormats.push('4:5');
  if (lower.includes('1:1') || lower.includes('quadrado')) detectedFormats.push('1:1');
  if (lower.includes('todos os formatos') || lower.includes('todos formatos')) {
    updated.formats = ['9:16', '16:9', '4:5', '1:1'];
    changes.push('ativados todos os 4 formatos (9:16, 16:9, 4:5, 1:1)');
  } else if (detectedFormats.length > 0) {
    if (lower.includes('adicion') || lower.includes('também') || lower.includes('tambem')) {
      updated.formats = [...new Set([...(updated.formats || []), ...detectedFormats])];
    } else {
      updated.formats = detectedFormats;
    }
    changes.push(`formatos atualizados para ${updated.formats.join(', ')}`);
  }

  // Estilos de legenda
  if (lower.includes('hormozi') || lower.includes('amarelo')) { updated.captionStyle = 'hormozi-bold'; changes.push('estilo Hormozi Impact'); }
  else if (lower.includes('luxo') || lower.includes('dourado') || lower.includes('serif')) { updated.captionStyle = 'luxury-gold'; changes.push('estilo Editorial Luxo'); }
  else if (lower.includes('news') || lower.includes('jornal') || lower.includes('vermelho')) { updated.captionStyle = 'news-alert'; changes.push('estilo Breaking News'); }
  else if (lower.includes('viral') || lower.includes('gancho')) { updated.captionStyle = 'viral-hook'; changes.push('estilo Gancho Viral'); }
  else if (lower.includes('editorial') || lower.includes('clean') || lower.includes('limpo')) { updated.captionStyle = 'editorial-clean'; changes.push('estilo Editorial Dark'); }

  // Velocidade / Ritmo
  if (lower.includes('mais rápido') || lower.includes('mais rapido') || lower.includes('dinâmico') || lower.includes('dinamico')) {
    updated.pace = 'fast';
    updated.audio.speed = 1.12;
    updated.scenes.forEach(s => { s.durationSec = Math.max(3, Number((s.durationSec * 0.85).toFixed(1))); });
    changes.push('ritmo acelerado e cortes mais curtos');
  } else if (lower.includes('mais lento') || lower.includes('calmo')) {
    updated.pace = 'calm';
    updated.audio.speed = 0.95;
    changes.push('ritmo mais calmo');
  }

  // Trilha sonora e transições no fallback determinístico
  if (lower.includes('sem música') || lower.includes('sem musica') || lower.includes('sem trilha')) { updated.audio.musicMood = 'none'; changes.push('trilha sonora desativada'); }
  else if (lower.includes('épico') || lower.includes('epico') || lower.includes('cinematogr')) { updated.audio.musicMood = 'cinematic-epic'; changes.push('trilha Cinematográfica Épica'); }
  else if (lower.includes('tech') || lower.includes('eletrôn') || lower.includes('eletron')) { updated.audio.musicMood = 'tech-energetic'; changes.push('trilha Tech Dinâmico'); }
  else if (lower.includes('lofi') || lower.includes('lo-fi') || lower.includes('calma')) { updated.audio.musicMood = 'lofi-calm'; changes.push('trilha Lo-Fi Editorial'); }

  if (lower.includes('corte seco')) { updated.transition = 'cut'; changes.push('transição Corte Seco'); }
  else if (lower.includes('wipe')) { updated.transition = 'wipeleft'; changes.push('transição Wipe Editorial'); }
  else if (lower.includes('desliz') || lower.includes('slide')) { updated.transition = 'smoothleft'; changes.push('transição Deslize Suave'); }
  else if (lower.includes('dissolve')) { updated.transition = 'dissolve'; changes.push('transição Dissolve'); }

  if (lower.includes('sem legenda') || lower.includes('tirar legenda') || lower.includes('remover legenda')) { updated.captionMode = 'none'; changes.push('legendas desativadas (sem legenda)'); }
  else if (lower.includes('karaok') || lower.includes('palavra por palavra')) { updated.captionMode = 'karaoke'; changes.push('legenda Karaokê palavra-por-palavra'); }
  else if (lower.includes('legenda em bloco') || lower.includes('bloco fixo')) { updated.captionMode = 'block'; changes.push('legenda em bloco clássico'); }

  // Remover cena específica (ex: "remova a cena 4")
  const rmMatch = lower.match(/(?:remov|exclu|cort|tir).*cena\s*(\d+)/);
  if (rmMatch && updated.scenes.length > 2) {
    const idx = parseInt(rmMatch[1], 10) - 1;
    if (idx >= 0 && idx < updated.scenes.length) {
      updated.scenes.splice(idx, 1);
      updated.scenes.forEach((s, i) => { s.id = i + 1; });
      changes.push(`cena ${rmMatch[1]} removida`);
    }
  }

  const finalBp = sanitizeBlueprint(updated, {});
  finalBp.directorNotes = changes.length > 0
    ? `Revisão aplicada: ${changes.join('; ')}.`
    : `Instrução registrada: "${cleanInstruction}". (Configure uma chave LLM no .env para reescrita criativa completa por chat.)`;

  return {
    blueprint: finalBp,
    reply: changes.length > 0
      ? `Pronto! Apliquei as seguintes mudanças no Blueprint: ${changes.join(', ')}. Clique em Renderizar para gerar o novo MP4.`
      : `Anotei sua instrução! Para reescrever roteiros livremente via chat, configure GEMINI_API_KEY ou OPENAI_API_KEY no .env (comandos de formato, estilo, ritmo e remoção de cenas funcionam mesmo sem chave!).`,
    engine: 'native-director'
  };
}

module.exports = {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  CAMERA_MOTIONS,
  SCENE_LAYOUTS,
  COLOR_GRADES,
  MEDIA_STRATEGIES,
  callDirectorLlm,
  directVideoBlueprint,
  reviseVideoBlueprint,
  sanitizeBlueprint,
  resolveLlmCredentials,
  testDirectorLlmConnection
};
