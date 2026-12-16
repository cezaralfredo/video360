const { getJobContext } = require('./runContext');
const {
  getPricingConfig,
  resolveLlmRates,
  resolveTtsRate,
  normalizeTtsProvider,
  roundUsd
} = require('../contracts/pricing');

/**
 * Coletor de telemetria por job (AsyncLocalStorage via runContext).
 * Instrumenta chamadas reais de LLM, TTS, motores de render e etapas de pipeline,
 * gerando métricas e custo estimado (USD) para persistência em job_metrics/manifest.
 */

function createEmptyCollector() {
  return {
    startedAtMs: Date.now(),
    llm: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      byModel: {}
    },
    tts: {
      calls: 0,
      characters: 0,
      requests: 0,
      byProvider: {}
    },
    stages: [],
    render: {
      engineCalls: [],
      remotionFrames: 0,
      remotionRenders: 0
    }
  };
}

function getOrCreateCollector() {
  const ctx = getJobContext();
  if (!ctx) return null;
  if (!ctx.telemetry) {
    ctx.telemetry = createEmptyCollector();
    if (ctx.startedAtMs) ctx.telemetry.startedAtMs = ctx.startedAtMs;
  }
  return ctx.telemetry;
}

function toNonNegativeInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function recordLlmCall({ provider = 'unknown', model = 'unknown', inputTokens = 0, outputTokens = 0, totalTokens = null, task = 'director', durationMs = 0 } = {}) {
  const c = getOrCreateCollector();
  if (!c) return;
  const inp = toNonNegativeInt(inputTokens);
  const out = toNonNegativeInt(outputTokens);
  const total = toNonNegativeInt(totalTokens) || (inp + out);
  const p = String(provider || 'unknown').toLowerCase();
  const m = String(model || 'unknown');
  const key = `${p}/${m}`;

  c.llm.calls += 1;
  c.llm.inputTokens += inp;
  c.llm.outputTokens += out;
  c.llm.totalTokens += total;

  if (!c.llm.byModel[key]) {
    c.llm.byModel[key] = {
      provider: p,
      model: m,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      durationMs: 0,
      tasks: {}
    };
  }
  const entry = c.llm.byModel[key];
  entry.calls += 1;
  entry.inputTokens += inp;
  entry.outputTokens += out;
  entry.totalTokens += total;
  entry.durationMs += toNonNegativeInt(durationMs);
  entry.tasks[task] = (entry.tasks[task] || 0) + 1;
}

function recordTtsCall({ provider = 'unknown', characters = 0, requests = 1, durationMs = 0, sceneIndex = null } = {}) {
  const c = getOrCreateCollector();
  if (!c) return;
  const chars = toNonNegativeInt(characters);
  const reqs = Math.max(1, toNonNegativeInt(requests) || 1);
  const providerKey = normalizeTtsProvider(provider);

  c.tts.calls += 1;
  c.tts.characters += chars;
  c.tts.requests += reqs;

  if (!c.tts.byProvider[providerKey]) {
    c.tts.byProvider[providerKey] = {
      provider: providerKey,
      calls: 0,
      characters: 0,
      requests: 0,
      durationMs: 0,
      scenes: []
    };
  }
  const entry = c.tts.byProvider[providerKey];
  entry.calls += 1;
  entry.characters += chars;
  entry.requests += reqs;
  entry.durationMs += toNonNegativeInt(durationMs);
  if (sceneIndex !== null && entry.scenes.length < 60) entry.scenes.push(sceneIndex);
}

function recordStage({ stage, category = 'pipeline', durationMs = 0, engine = null, format = null, quality = null, meta = null } = {}) {
  const c = getOrCreateCollector();
  if (!c) return;
  const entry = {
    stage: String(stage || 'stage'),
    category: String(category || 'pipeline'),
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0))
  };
  if (engine) entry.engine = engine;
  if (format) entry.format = format;
  if (quality) entry.quality = quality;
  if (meta && typeof meta === 'object') entry.meta = meta;
  c.stages.push(entry);
  if (c.stages.length > 200) c.stages = c.stages.slice(-200);
}

async function timeStage(stage, fn, options = {}) {
  const startedAt = Date.now();
  try {
    return await fn();
  } finally {
    recordStage({
      stage,
      category: options.category || 'pipeline',
      durationMs: Date.now() - startedAt,
      engine: options.engine || null,
      format: options.format || null,
      quality: options.quality || null,
      meta: options.meta || null
    });
  }
}

function recordRenderEngine({ engine = 'ffmpeg', format = null, quality = null, durationMs = 0, frames = 0, fps = null } = {}) {
  const c = getOrCreateCollector();
  if (!c) return;
  c.render.engineCalls.push({
    engine,
    format: format || null,
    quality: quality || null,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    frames: toNonNegativeInt(frames),
    fps: Number(fps) || null
  });
  if (engine === 'remotion') {
    c.render.remotionRenders += 1;
    c.render.remotionFrames += toNonNegativeInt(frames);
  }
}

function buildStageSummary(stages = []) {
  const byStage = {};
  for (const s of stages) {
    const key = s.stage || 'stage';
    if (!byStage[key]) byStage[key] = { stage: key, category: s.category || 'pipeline', durationMs: 0, count: 0 };
    byStage[key].durationMs += Number(s.durationMs) || 0;
    byStage[key].count += 1;
  }
  return Object.values(byStage).map(x => ({ ...x, durationMs: Math.round(x.durationMs) }));
}

function estimateCosts(collector, pricing = getPricingConfig()) {
  const breakdown = [];

  for (const [, entry] of Object.entries(collector.llm.byModel || {})) {
    const rates = resolveLlmRates(pricing, entry.model);
    if (entry.inputTokens > 0) {
      const costUsd = roundUsd((entry.inputTokens / 1_000_000) * rates.inputPerMillionUsd);
      breakdown.push({
        category: 'llm',
        provider: entry.provider,
        model: entry.model,
        quantity: entry.inputTokens,
        unit: 'tokens_input',
        unitPriceUsd: rates.inputPerMillionUsd,
        priceUnit: 'per_1M_tokens',
        costUsd
      });
    }
    if (entry.outputTokens > 0) {
      const costUsd = roundUsd((entry.outputTokens / 1_000_000) * rates.outputPerMillionUsd);
      breakdown.push({
        category: 'llm',
        provider: entry.provider,
        model: entry.model,
        quantity: entry.outputTokens,
        unit: 'tokens_output',
        unitPriceUsd: rates.outputPerMillionUsd,
        priceUnit: 'per_1M_tokens',
        costUsd
      });
    }
  }

  for (const [, entry] of Object.entries(collector.tts.byProvider || {})) {
    const per1k = resolveTtsRate(pricing, entry.provider);
    if (entry.characters > 0) {
      breakdown.push({
        category: 'tts',
        provider: entry.provider,
        quantity: entry.characters,
        unit: 'characters',
        unitPriceUsd: per1k,
        priceUnit: 'per_1K_chars',
        costUsd: roundUsd((entry.characters / 1000) * per1k)
      });
    }
  }

  const renderStageMs = collector.stages
    .filter(s => ['render', 'remotion', 'merge', 'mixing', 'thumbnail'].includes(s.category))
    .reduce((acc, s) => acc + (Number(s.durationMs) || 0), 0);
  const enginesUsed = [...new Set(collector.render.engineCalls.map(e => e.engine).filter(Boolean))];
  if (renderStageMs > 0 || enginesUsed.length > 0) {
    const minutes = Number((renderStageMs / 60000).toFixed(6));
    const rate = Number(pricing?.render?.perMinuteUsd) || 0;
    breakdown.push({
      category: 'render',
      provider: enginesUsed.length > 0 ? enginesUsed.join('+') : 'local',
      quantity: minutes,
      unit: 'minutes',
      unitPriceUsd: rate,
      priceUnit: 'per_minute',
      costUsd: roundUsd(minutes * rate)
    });
  }

  const estimatedTotal = roundUsd(breakdown.reduce((acc, item) => acc + (Number(item.costUsd) || 0), 0));
  return {
    currency: 'USD',
    estimatedTotal,
    breakdown,
    source: 'telemetry',
    tracked: true,
    pricingVersion: pricing.version,
    pricingNote: 'Valores estimados com tabela de referência (src/contracts/pricing.js ou VIDEO360_PRICING_JSON).',
    trackedAt: new Date().toISOString()
  };
}

function getTelemetrySnapshot(options = {}) {
  const ctx = options.context || getJobContext();
  const collector = options.collector || ctx?.telemetry || createEmptyCollector();
  const now = Date.now();
  const startedAtMs = Number(options.startedAtMs) || Number(collector.startedAtMs) || Number(ctx?.startedAtMs) || now;
  const finishedAtMs = Number(options.finishedAtMs) || now;
  const pricing = getPricingConfig();

  if (options.totalStageLabel) {
    collector.stages.push({
      stage: String(options.totalStageLabel),
      category: 'total',
      durationMs: Math.max(0, Math.round(finishedAtMs - startedAtMs))
    });
    if (collector.stages.length > 200) collector.stages = collector.stages.slice(-200);
  }

  const stages = collector.stages.map(s => ({ ...s }));
  const byStage = buildStageSummary(stages);
  const renderDurationMs = stages
    .filter(s => ['render', 'remotion', 'merge', 'mixing', 'thumbnail'].includes(s.category))
    .reduce((acc, s) => acc + (Number(s.durationMs) || 0), 0);
  const costs = estimateCosts(collector, pricing);

  const llm = {
    calls: collector.llm.calls,
    inputTokens: collector.llm.inputTokens,
    outputTokens: collector.llm.outputTokens,
    totalTokens: collector.llm.totalTokens,
    byModel: Object.values(collector.llm.byModel).map(m => ({ ...m }))
  };
  const tts = {
    calls: collector.tts.calls,
    characters: collector.tts.characters,
    requests: collector.tts.requests,
    byProvider: Object.values(collector.tts.byProvider).map(p => ({ ...p }))
  };
  const render = {
    durationMs: Math.round(renderDurationMs),
    durationSec: Number((renderDurationMs / 1000).toFixed(3)),
    enginesUsed: [...new Set(collector.render.engineCalls.map(e => e.engine).filter(Boolean))],
    engineCalls: collector.render.engineCalls.map(e => ({ ...e })),
    remotionRenders: collector.render.remotionRenders,
    remotionFrames: collector.render.remotionFrames
  };

  const summary = {
    durationMs: Math.max(0, Math.round(finishedAtMs - startedAtMs)),
    llmCalls: collector.llm.calls,
    llmInputTokens: collector.llm.inputTokens,
    llmOutputTokens: collector.llm.outputTokens,
    llmTotalTokens: collector.llm.totalTokens,
    ttsCalls: collector.tts.calls,
    ttsCharacters: collector.tts.characters,
    ttsRequests: collector.tts.requests,
    renderDurationMs: Math.round(renderDurationMs),
    enginesUsed: render.enginesUsed,
    estimatedCostUsd: costs.estimatedTotal,
    currency: costs.currency
  };

  return {
    jobId: options.jobId || ctx?.jobId || null,
    projectId: options.projectId || ctx?.projectId || null,
    jobType: options.jobType || ctx?.type || null,
    tracked: true,
    startedAt: new Date(startedAtMs).toISOString(),
    finishedAt: new Date(finishedAtMs).toISOString(),
    durationMs: Math.max(0, Math.round(finishedAtMs - startedAtMs)),
    timing: {
      totalMs: Math.max(0, Math.round(finishedAtMs - startedAtMs)),
      stages: byStage
    },
    summary,
    llm,
    tts,
    render,
    costs
  };
}

module.exports = {
  createEmptyCollector,
  getOrCreateCollector,
  recordLlmCall,
  recordTtsCall,
  recordStage,
  timeStage,
  recordRenderEngine,
  buildStageSummary,
  estimateCosts,
  getTelemetrySnapshot
};
