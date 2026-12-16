const { loadSettings } = require('../../config/settingsStore');

/**
 * Cliente Multi-Provedor LLM do Agente Diretor (Video360 Studio)
 * Suporta: Gemini, OpenAI, OpenRouter, OpenCode Zen, NVIDIA NIM, Anthropic, Groq, DeepSeek e Ollama.
 */

const DEFAULT_MODELS = {
  gemini: 'gemini-2.0-flash',
  openai: 'gpt-4o-mini',
  openrouter: 'openai/gpt-4o-mini',
  opencode: 'big-pickle',
  nvidia: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  groq: 'llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat',
  anthropic: 'claude-3-5-sonnet-latest',
  ollama: 'llama3.2'
};

const NVIDIA_EOL_ALIASES = new Set([
  'meta/llama-3.3-70b-instruct',
  'meta/llama-3.1-70b-instruct',
  'deepseek-ai/deepseek-r1',
  'qwen/qwen2.5-72b-instruct'
]);

const NVIDIA_FALLBACK_MODELS = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'qwen/qwen4-35b-a3b',
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3-ultra-550b-a55b',
  'google/gemma-3-12b-it'
];

function sanitizeProviderModel(provider, rawModel) {
  const m = String(rawModel || '').trim();
  if (provider === 'nvidia') {
    if (!m || NVIDIA_EOL_ALIASES.has(m.toLowerCase())) {
      return DEFAULT_MODELS.nvidia;
    }
  }
  return m;
}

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
      model: explicitModel || DEFAULT_MODELS.ollama,
      baseUrl: explicitBaseUrl || process.env.OLLAMA_BASE_URL || 'http://host.docker.internal:11434'
    };
  }

  if (provider === 'opencode') {
    const rawModel = (explicitModel || process.env.OPENCODE_MODEL || DEFAULT_MODELS.opencode).replace(/^opencode\//i, '');
    return {
      provider: 'opencode',
      apiKey: explicitKey || (process.env.OPENCODE_API_KEY || '').trim() || 'public',
      model: rawModel,
      baseUrl: explicitBaseUrl || process.env.OPENCODE_BASE_URL || 'https://opencode.ai/zen/v1'
    };
  }

  if (provider !== 'auto' && explicitKey) {
    return {
      provider,
      apiKey: explicitKey,
      model: sanitizeProviderModel(provider, explicitModel) || DEFAULT_MODELS[provider] || 'gpt-4o-mini',
      baseUrl: explicitBaseUrl
    };
  }

  if (provider === 'auto' && explicitKey) {
    if (explicitKey.startsWith('AIza')) return { provider: 'gemini', apiKey: explicitKey, model: explicitModel || DEFAULT_MODELS.gemini };
    if (explicitKey.startsWith('nvapi-')) return { provider: 'nvidia', apiKey: explicitKey, model: sanitizeProviderModel('nvidia', explicitModel) || DEFAULT_MODELS.nvidia };
    if (explicitKey.startsWith('sk-or-')) return { provider: 'openrouter', apiKey: explicitKey, model: explicitModel || DEFAULT_MODELS.openrouter };
    if (explicitKey.startsWith('sk-ant-')) return { provider: 'anthropic', apiKey: explicitKey, model: explicitModel || DEFAULT_MODELS.anthropic };
    if (explicitKey.startsWith('gsk_')) return { provider: 'groq', apiKey: explicitKey, model: explicitModel || DEFAULT_MODELS.groq };
    if (explicitKey.startsWith('sk-')) return { provider: 'openai', apiKey: explicitKey, model: explicitModel || DEFAULT_MODELS.openai };
  }

  const envMap = [
    { provider: 'gemini', key: process.env.GEMINI_API_KEY, model: DEFAULT_MODELS.gemini },
    { provider: 'openai', key: process.env.OPENAI_API_KEY, model: DEFAULT_MODELS.openai },
    { provider: 'openrouter', key: process.env.OPENROUTER_API_KEY, model: DEFAULT_MODELS.openrouter },
    { provider: 'opencode', key: process.env.OPENCODE_API_KEY, model: DEFAULT_MODELS.opencode },
    { provider: 'nvidia', key: process.env.NVIDIA_API_KEY, model: DEFAULT_MODELS.nvidia },
    { provider: 'groq', key: process.env.GROQ_API_KEY, model: DEFAULT_MODELS.groq },
    { provider: 'deepseek', key: process.env.DEEPSEEK_API_KEY, model: DEFAULT_MODELS.deepseek },
    { provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY, model: DEFAULT_MODELS.anthropic }
  ];

  if (provider !== 'auto') {
    const match = envMap.find(e => e.provider === provider && e.key);
    if (match) {
      return {
        provider: match.provider,
        apiKey: match.key.trim(),
        model: sanitizeProviderModel(match.provider, explicitModel) || match.model,
        baseUrl: explicitBaseUrl
      };
    }
  }

  const first = envMap.find(e => e.key && e.key.trim().length > 8);
  if (first) {
    return {
      provider: first.provider,
      apiKey: first.key.trim(),
      model: sanitizeProviderModel(first.provider, explicitModel) || first.model,
      baseUrl: explicitBaseUrl
    };
  }

  return null;
}

function extractBalancedJson(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Resposta do Diretor IA sem JSON válido.');
  }
  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
}

async function callDirectorLlm(systemPrompt, userPrompt, llmOptions = {}) {
  const creds = resolveLlmCredentials(llmOptions);
  if (!creds) return null;

  const { provider, apiKey, model, baseUrl } = creds;
  const timeoutMs = Number(llmOptions.timeoutMs) || 75000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  const { recordLlmCall } = require('../../engine/telemetry');

  const normalizeUsage = (raw, fallbackModel) => {
    const inputTokens = Number(raw?.inputTokens ?? raw?.input_tokens ?? raw?.promptTokenCount ?? raw?.prompt_eval_count ?? raw?.prompt_tokens ?? 0) || 0;
    const outputTokens = Number(raw?.outputTokens ?? raw?.output_tokens ?? raw?.candidatesTokenCount ?? raw?.eval_count ?? raw?.completion_tokens ?? 0) || 0;
    const totalTokens = Number(raw?.totalTokens ?? raw?.total_tokens ?? raw?.totalTokenCount ?? (inputTokens + outputTokens)) || (inputTokens + outputTokens);
    return { inputTokens, outputTokens, totalTokens, model: fallbackModel };
  };

  try {
    let rawText = '';
    let usage = normalizeUsage({}, model);
    let resolvedProviderModel = `${provider}/${model}`;
    let resolvedModel = model;

    if (provider === 'gemini') {
      const m = model || DEFAULT_MODELS.gemini;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.55, responseMimeType: 'application/json' }
        }),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const um = data?.usageMetadata || {};
      usage = normalizeUsage({ inputTokens: um.promptTokenCount, outputTokens: um.candidatesTokenCount, totalTokens: um.totalTokenCount }, m);
      resolvedModel = m;
      resolvedProviderModel = `${provider}/${m}`;
    } else if (provider === 'anthropic') {
      const m = model || DEFAULT_MODELS.anthropic;
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: m,
          max_tokens: 4096,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }]
        }),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Anthropic HTTP ${res.status}`);
      rawText = data?.content?.[0]?.text || '';
      const um = data?.usage || {};
      usage = normalizeUsage({ inputTokens: um.input_tokens, outputTokens: um.output_tokens }, m);
      resolvedModel = m;
      resolvedProviderModel = `${provider}/${m}`;
    } else if (provider === 'ollama') {
      const m = model || DEFAULT_MODELS.ollama;
      const cleanBase = (baseUrl || 'http://host.docker.internal:11434').replace(/\/+$/, '');
      const res = await fetch(`${cleanBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: m,
          stream: false,
          format: 'json',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        }),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Ollama HTTP ${res.status}`);
      rawText = data?.message?.content || '';
      const um = {
        prompt_eval_count: data?.prompt_eval_count,
        eval_count: data?.eval_count
      };
      usage = normalizeUsage(um, m);
      resolvedModel = m;
      resolvedProviderModel = `${provider}/${m}`;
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

      let activeModel = provider === 'opencode'
        ? (model || DEFAULT_MODELS.opencode).replace(/^opencode\//i, '')
        : (sanitizeProviderModel(provider, model) || DEFAULT_MODELS[provider] || 'gpt-4o-mini');

      const payload = {
        model: activeModel,
        temperature: 0.55,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      };

      const isFreeOpenRouter = provider === 'openrouter' && (String(activeModel).includes(':free') || activeModel === 'openrouter/free');
      if (provider !== 'opencode' && provider !== 'nvidia' && !isFreeOpenRouter) {
        payload.response_format = { type: 'json_object' };
      }
      if (provider === 'nvidia' && /qwen|nemotron|deepseek/i.test(activeModel)) {
        payload.chat_template_kwargs = { enable_thinking: false };
      }

      const headers = {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      };
      if (provider === 'openrouter') {
        headers['HTTP-Referer'] = process.env.BASE_URL || 'https://video360.anauedesign.com.br';
        headers['X-Title'] = 'Video360 Studio';
      }

      let res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal });
      let data = await res.json().catch(() => ({}));

      if (!res.ok && (res.status === 400 || res.status === 422) && (payload.response_format || payload.chat_template_kwargs)) {
        delete payload.response_format;
        delete payload.chat_template_kwargs;
        res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal });
        data = await res.json().catch(() => ({}));
      }

      // Auto-recuperação para modelos descontinuados (End of Life / 404) na NVIDIA NIM
      const errText = String(data?.error?.message || data?.detail || data?.message || '');
      if (!res.ok && provider === 'nvidia' && (res.status === 404 || /end of life|no longer available|not found/i.test(errText))) {
        for (const candidate of NVIDIA_FALLBACK_MODELS) {
          if (candidate === activeModel) continue;
          payload.model = candidate;
          res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal });
          data = await res.json().catch(() => ({}));
          if (res.ok) {
            activeModel = candidate;
            break;
          }
        }
      }

      if (!res.ok) {
        throw new Error(data?.error?.message || data?.detail || data?.message || `${provider} HTTP ${res.status}`);
      }
      rawText = data?.choices?.[0]?.message?.content || '';
      const um = data?.usage || {};
      usage = normalizeUsage({ inputTokens: um.prompt_tokens, outputTokens: um.completion_tokens, totalTokens: um.total_tokens }, activeModel);
      resolvedModel = activeModel;
      resolvedProviderModel = `${provider}/${activeModel}`;
      recordLlmCall({
        provider,
        model: activeModel,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        task: llmOptions.task || 'director',
        durationMs: Date.now() - startedAt
      });
      return { parsed: extractBalancedJson(rawText), engine: resolvedProviderModel, modelUsed: activeModel, usage };
    }

    recordLlmCall({
      provider,
      model: resolvedModel,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      task: llmOptions.task || 'director',
      durationMs: Date.now() - startedAt
    });
    return { parsed: extractBalancedJson(rawText), engine: resolvedProviderModel, modelUsed: resolvedModel, usage };
  } catch (err) {
    if (llmOptions.throwOnError) throw err;
    console.warn(`⚠️ [Agente Diretor] Falha ao consultar ${provider}: ${err.message}. Usando direção estruturada nativa.`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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
      { ...creds, throwOnError: true, timeoutMs: 20000 }
    );
    const ms = Date.now() - start;
    const activeModel = res?.modelUsed || creds.model;
    return {
      ok: true,
      provider: creds.provider,
      model: activeModel,
      latencyMs: ms,
      message: `Conectado com sucesso em ${creds.provider.toUpperCase()} (${activeModel}) — latência ${ms}ms!`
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
        headers: { 'User-Agent': 'Video360Studio/2.6 (+https://video360.anauedesign.com.br)' },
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
      }
    } catch {
      // ignora silenciosamente falhas de scrape externo
    } finally {
      clearTimeout(timer);
    }
  }
  return extracted.join('\n\n');
}

module.exports = {
  resolveLlmCredentials,
  callDirectorLlm,
  testDirectorLlmConnection,
  extractContextFromUrlsInBrief
};
