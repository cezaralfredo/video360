/**
 * Tabela de preços de referência (USD) usada para estimar custos por job.
 * Pode ser sobrescrita parcialmente via variável de ambiente VIDEO360_PRICING_JSON
 * (JSON com a mesma estrutura de DEFAULT_PRICING) sem alterar o código.
 */

const PRICING_VERSION = '2026-12';

const DEFAULT_PRICING = {
  llm: {
    defaultPerMillionInputUsd: 0.15,
    defaultPerMillionOutputUsd: 0.60,
    models: {
      'gpt-4o-mini': { input: 0.15, output: 0.60 },
      'gpt-4o': { input: 2.50, output: 10.00 },
      'gemini-2.0-flash': { input: 0.10, output: 0.40 },
      'gemini-1.5-flash': { input: 0.075, output: 0.30 },
      'claude-3-5-sonnet-latest': { input: 3.00, output: 15.00 },
      'claude-3-5-haiku-latest': { input: 0.80, output: 4.00 },
      'deepseek-chat': { input: 0.27, output: 1.10 },
      'deepseek-reasoner': { input: 0.55, output: 2.19 },
      'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
      'big-pickle': { input: 0, output: 0 },
      'nvidia/nemotron-3.5-lightning-30b-a3b': { input: 0.05, output: 0.20 }
    }
  },
  tts: {
    providers: {
      'edge-neural': { per1kCharsUsd: 0 },
      'google-tts': { per1kCharsUsd: 0 },
      'silence-fallback': { per1kCharsUsd: 0 },
      'openai-tts': { per1kCharsUsd: 0.015 },
      'elevenlabs': { per1kCharsUsd: 0.15 }
    },
    defaultPer1kCharsUsd: 0
  },
  render: {
    perMinuteUsd: 0
  }
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, override) {
  if (!isPlainObject(override)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (isPlainObject(v) && isPlainObject(out[k])) out[k] = deepMerge(out[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

function getPricingConfig() {
  let merged = DEFAULT_PRICING;
  const raw = process.env.VIDEO360_PRICING_JSON;
  if (raw) {
    try {
      merged = deepMerge(DEFAULT_PRICING, JSON.parse(raw));
    } catch (err) {
      console.warn(`⚠️ [Pricing] VIDEO360_PRICING_JSON inválido (${err.message}); usando tabela padrão.`);
    }
  }
  const renderedPerMinute = Number(process.env.VIDEO360_RENDER_USD_PER_MINUTE);
  if (Number.isFinite(renderedPerMinute) && renderedPerMinute >= 0 && merged.render.perMinuteUsd === 0) {
    merged = { ...merged, render: { ...merged.render, perMinuteUsd: renderedPerMinute } };
  }
  return {
    version: PRICING_VERSION,
    ...merged
  };
}

function resolveLlmRates(pricing, model) {
  const m = String(model || '').toLowerCase();
  const models = pricing?.llm?.models || {};
  let rates = null;
  if (m && models[m]) rates = models[m];
  if (!rates && m) {
    const key = Object.keys(models).find(k => m.includes(k.toLowerCase()));
    if (key) rates = models[key];
  }
  return {
    inputPerMillionUsd: Number(rates?.input ?? pricing?.llm?.defaultPerMillionInputUsd ?? 0) || 0,
    outputPerMillionUsd: Number(rates?.output ?? pricing?.llm?.defaultPerMillionOutputUsd ?? 0) || 0
  };
}

function resolveTtsRate(pricing, provider) {
  const key = normalizeTtsProvider(provider);
  const rates = pricing?.tts?.providers || {};
  const entry = rates[key];
  return Number(entry?.per1kCharsUsd ?? pricing?.tts?.defaultPer1kCharsUsd ?? 0) || 0;
}

function normalizeTtsProvider(provider) {
  const p = String(provider || '').toLowerCase().trim();
  if (!p) return 'unknown';
  if (p.startsWith('openai')) return 'openai-tts';
  if (p.startsWith('eleven')) return 'elevenlabs';
  if (p.startsWith('edge')) return 'edge-neural';
  if (p.startsWith('google')) return 'google-tts';
  if (p.includes('silence')) return 'silence-fallback';
  return p.split(' ')[0];
}

function roundUsd(value) {
  return Number((Number(value) || 0).toFixed(6));
}

module.exports = {
  PRICING_VERSION,
  DEFAULT_PRICING,
  getPricingConfig,
  resolveLlmRates,
  resolveTtsRate,
  normalizeTtsProvider,
  roundUsd
};
