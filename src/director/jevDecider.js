const { loadSettings, isMaskedValue } = require('../config/settingsStore');

/**
 * Motor de Decisão System 1 — Jev via OpenRouter Decisions API
 * Endpoint oficial: POST https://openrouter.ai/api/alpha/decisions
 * Modelos: typesafe/jev-1.14, ~typesafe/jev-latest, typesafe/jev-1.13
 *
 * Atua em paralelo à LLM Diretora (System 2):
 *  1. Auditoria instantânea de gancho, retenção e CTA (score + noul)
 *  2. Direção automática de estilo visual e movimento de câmera (choice)
 *  3. Curadoria semântica de candidatos B-Roll do Pexels (choice)
 */

const DEFAULT_JEV_ENDPOINT = 'https://openrouter.ai/api/alpha/decisions';
const DEFAULT_JEV_MODEL = 'typesafe/jev-1.14';

function resolveJevConfig(overrides = {}) {
  const settings = loadSettings();
  const savedJev = settings.jev || {};
  const savedLlm = settings.llm || {};

  const enabled = overrides.enabled !== undefined ? Boolean(overrides.enabled) : Boolean(savedJev.enabled);
  const incomingKey = overrides.apiKey;
  let apiKey = '';

  if (incomingKey && !isMaskedValue(incomingKey)) {
    apiKey = String(incomingKey).trim();
  } else if (savedJev.apiKey) {
    apiKey = String(savedJev.apiKey).trim();
  } else if (savedLlm.apiKey && (savedLlm.provider === 'openrouter' || String(savedLlm.apiKey).startsWith('sk-or-'))) {
    // Herda automaticamente a chave do OpenRouter já salva na seção de LLM
    apiKey = String(savedLlm.apiKey).trim();
  } else if (process.env.OPENROUTER_API_KEY) {
    apiKey = String(process.env.OPENROUTER_API_KEY).trim();
  }

  return {
    enabled,
    apiKey,
    model: (overrides.model || savedJev.model || process.env.JEV_MODEL || DEFAULT_JEV_MODEL).trim(),
    endpoint: (overrides.endpoint || savedJev.endpoint || process.env.JEV_ENDPOINT || DEFAULT_JEV_ENDPOINT).trim(),
    autoStyleDirection: overrides.autoStyleDirection !== undefined ? Boolean(overrides.autoStyleDirection) : savedJev.autoStyleDirection !== false,
    hookQualityGate: overrides.hookQualityGate !== undefined ? Boolean(overrides.hookQualityGate) : savedJev.hookQualityGate !== false,
    brollCurator: overrides.brollCurator !== undefined ? Boolean(overrides.brollCurator) : savedJev.brollCurator !== false
  };
}

function isJevActive() {
  const cfg = resolveJevConfig();
  return Boolean(cfg.enabled && cfg.apiKey);
}

/**
 * Executa uma chamada tipada na OpenRouter Decisions API (choice / noul / score).
 */
async function callJevDecisions({ state, questions, overrides = {}, timeoutMs = 12000 }) {
  const cfg = resolveJevConfig(overrides);
  if (!cfg.apiKey) {
    throw new Error('Nenhuma OpenRouter API Key configurada para o Jev (configure no card Jev ou na LLM OpenRouter).');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();

  try {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.BASE_URL || 'https://video360.anauedesign.com.br',
        'X-Title': 'Video360 Studio'
      },
      body: JSON.stringify({
        model: cfg.model,
        state,
        questions
      }),
      signal: controller.signal
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `OpenRouter Decisions HTTP ${res.status}`;
      throw new Error(msg);
    }

    return {
      ok: true,
      model: data.model || cfg.model,
      latencyMs: Date.now() - start,
      answers: data.answers || {},
      usage: data.usage || null
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Avalia um Video Blueprint completo em uma única chamada paralela do Jev:
 * - Força do gancho (score 0..3 -> convertido para nota 0..10)
 * - Necessidade de polimento no gancho (noul 0..1)
 * - Força do CTA (score 0..3 -> nota 0..10)
 * - Estilo de legenda ideal (choice)
 * - Movimento de câmera de abertura ideal (choice)
 */
async function evaluateBlueprintWithJev(blueprint, brief = {}, overrides = {}) {
  const cfg = resolveJevConfig(overrides);
  if (!cfg.apiKey) return null;

  const scenes = blueprint?.scenes || [];
  const firstScene = scenes[0] || {};
  const lastScene = scenes[scenes.length - 1] || {};

  const statePayload = {
    video_title: blueprint.title || brief.title || '',
    brief_instruction: brief.instruction || '',
    brand: blueprint.brandName || '',
    formats: blueprint.formats || [],
    current_caption_style: blueprint.captionStyle || 'hormozi-bold',
    hook_scene: {
      headline: firstScene.headline || '',
      narration: firstScene.narration || '',
      duration_sec: firstScene.durationSec || 0
    },
    cta_scene: {
      headline: lastScene.headline || '',
      narration: lastScene.narration || ''
    },
    full_script_summary: scenes.map((s, i) => `Cena ${i + 1} (${s.role}): ${s.headline} — ${s.narration}`).join(' | ')
  };

  const questions = {
    hook_strength: {
      type: 'score',
      instructions: 'Avalie a força do gancho inicial (Cena 1) para prender atenção nos primeiros 3 segundos em redes sociais.',
      criteria: [
        'Fraco ou genérico, sem curiosidade ou promessa clara',
        'Mediano, informativo mas pouco impactante',
        'Forte, desperta interesse claro e direto ao ponto',
        'Viral, alto contraste, curiosidade imediata e promessa irresistível'
      ]
    },
    needs_hook_polish: {
      type: 'noul',
      instructions: 'A Cena 1 (gancho) precisa ser reescrita para aumentar a retenção nos primeiros 3 segundos?',
      criteria: {
        true: 'O gancho está lento, genérico, longo demais ou pouco provocativo e deve ser melhorado.',
        false: 'O gancho já está forte, direto e pronto para prender atenção.'
      }
    },
    cta_strength: {
      type: 'score',
      instructions: 'Avalie a clareza e o poder de conversão do CTA final (última cena).',
      criteria: [
        'Sem CTA claro ou desconectado do tema',
        'CTA genérico e passivo',
        'CTA claro com ação específica (salvar, comentar, compartilhar ou seguir)',
        'CTA altamente persuasivo, natural e conectado ao valor entregue no vídeo'
      ]
    },
    recommended_caption_style: {
      type: 'choice',
      instructions: 'Escolha o estilo visual de legenda mais adequado ao tom editorial deste vídeo.',
      criteria: {
        'hormozi-bold': 'Dinâmico, energético, dicas práticas, marketing, negócios ou conteúdo de alto CTR.',
        'editorial-clean': 'Corporativo, analítico, tecnologia B2B, estratégia executiva e tom sóbrio.',
        'news-alert': 'Notícia quente, tendência urgente, alerta de mercado ou novidade recente.',
        'luxury-gold': 'Sofisticado, alto padrão, branding premium, arquitetura, saúde estética ou luxo.',
        'viral-hook': 'Provocativo, pergunta forte, lista curiosa ou impacto rápido em Reels/TikTok.'
      }
    },
    opening_camera_motion: {
      type: 'choice',
      instructions: 'Escolha o melhor movimento de câmera para a cena de abertura (Cena 1).',
      criteria: {
        'zoom-in': 'Aproximação progressiva que gera urgência e foco no gancho.',
        'zoom-out': 'Revelação gradual que transmite amplitude e contexto editorial.',
        'pan-left': 'Movimento lateral dinâmico da direita para esquerda.',
        'pan-right': 'Movimento lateral suave de progressão da esquerda para direita.',
        'static': 'Estático sóbrio para foco total na tipografia.'
      }
    }
  };

  try {
    const result = await callJevDecisions({ state: statePayload, questions, overrides });
    const a = result.answers || {};

    const rawHookScore = typeof a.hook_strength?.score === 'number' ? a.hook_strength.score : 2.0;
    const rawCtaScore = typeof a.cta_strength?.score === 'number' ? a.cta_strength.score : 2.0;
    const hookScore10 = Math.round(Math.max(0, Math.min(10, (rawHookScore / 3) * 10)) * 10) / 10;
    const ctaScore10 = Math.round(Math.max(0, Math.min(10, (rawCtaScore / 3) * 10)) * 10) / 10;
    const polishProb = typeof a.needs_hook_polish?.noul === 'number' ? a.needs_hook_polish.noul : 0;
    const needsHookPolish = polishProb >= 0.58 || hookScore10 < 6.0;

    return {
      model: result.model,
      latencyMs: result.latencyMs,
      evaluatedAt: new Date().toISOString(),
      hookScore: hookScore10,
      ctaScore: ctaScore10,
      needsHookPolish,
      polishProbability: Math.round(polishProb * 100),
      recommendedCaptionStyle: a.recommended_caption_style?.choice || blueprint.captionStyle,
      styleConfidence: Math.round(((a.recommended_caption_style?.confidence || 0) * 100)),
      openingCameraMotion: a.opening_camera_motion?.choice || firstScene.cameraMotion || 'zoom-in',
      status: needsHookPolish ? 'needs_polish' : 'approved',
      usage: result.usage || null
    };
  } catch (err) {
    console.warn(`⚠️ [Jev Decider] Falha na auditoria do Blueprint: ${err.message}`);
    return null;
  }
}

/**
 * Curadoria inteligente de B-Roll: recebe múltiplos vídeos do Pexels e usa Jev (choice)
 * para escolher o candidato visualmente mais coerente com a cena.
 */
async function selectBestBrollWithJev(scene, videos = [], overrides = {}) {
  if (!Array.isArray(videos) || videos.length <= 1) return videos[0] || null;
  const cfg = resolveJevConfig(overrides);
  if (!cfg.enabled || !cfg.brollCurator || !cfg.apiKey) return videos[0];

  const pool = videos.slice(0, 6);
  const criteria = {};
  pool.forEach((v, i) => {
    const slug = String(v.url || v.pageURL || '')
      .replace(/^https?:\/\/[^/]+\/videos?\//i, '')
      .replace(/-\d+\/?$/, '')
      .replace(/-/g, ' ')
      .trim();
    const tags = v.tags ? `Tags: "${v.tags}" | ` : '';
    const author = v.user?.name || (typeof v.user === 'string' ? v.user : 'creator');
    const w = v.width || v.videos?.large?.width || v.videos?.medium?.width || 0;
    const h = v.height || v.videos?.large?.height || v.videos?.medium?.height || 0;
    criteria[`video_${i}`] = `${tags}Descrição: "${slug || 'clipe'}" | duração: ${v.duration || 0}s | resolução: ${w}x${h} | autor: ${author}`;
  });

  try {
    const result = await callJevDecisions({
      state: {
        scene_headline: scene.headline || '',
        scene_narration: scene.narration || '',
        visual_query: scene.visualQuery || ''
      },
      questions: {
        best_broll: {
          type: 'choice',
          instructions: 'Escolha qual dos vídeos B-Roll candidatos combina melhor semanticamente e visualmente com esta cena.',
          criteria
        }
      },
      overrides,
      timeoutMs: 8000
    });

    const pickKey = result.answers?.best_broll?.choice;
    const match = String(pickKey || '').match(/^video_(\d+)$/);
    if (match) {
      const idx = Number(match[1]);
      if (pool[idx]) {
        console.log(`⚡ [Jev B-Roll] Escolheu candidato #${idx + 1}/${pool.length} em ${result.latencyMs}ms (confiança ${Math.round((result.answers.best_broll.confidence || 0) * 100)}%)`);
        return pool[idx];
      }
    }
  } catch (err) {
    console.warn(`⚠️ [Jev B-Roll] Fallback para candidato #1: ${err.message}`);
  }
  return videos[0];
}

/**
 * Testa a conexão ao vivo com a OpenRouter Decisions API (Jev).
 */
async function testJevConnection(overrides = {}) {
  const cfg = resolveJevConfig({ ...overrides, enabled: true });
  if (!cfg.apiKey) {
    return {
      ok: false,
      error: 'Informe uma OpenRouter API Key (sk-or-...) no card do Jev ou configure OpenRouter como provedor LLM acima.'
    };
  }

  try {
    const result = await callJevDecisions({
      state: {
        headline: '3 erros silenciosos que fazem empresas perderem metade dos leads em 2026',
        narration: 'Se o seu time demora mais de cinco minutos para responder um lead, você está pagando caro para o concorrente fechar.'
      },
      questions: {
        hook_strength: {
          type: 'score',
          instructions: 'Avalie a força deste gancho de vídeo curto.',
          criteria: ['Fraco', 'Mediano', 'Forte', 'Viral']
        },
        style: {
          type: 'choice',
          instructions: 'Melhor estilo visual de legenda para este vídeo.',
          criteria: {
            'hormozi-bold': 'Impacto dinâmico de negócios',
            'editorial-clean': 'Corporativo sóbrio',
            'news-alert': 'Notícia urgente'
          }
        }
      },
      overrides: { ...overrides, enabled: true }
    });

    const stylePick = result.answers?.style?.choice || 'hormozi-bold';
    const rawScore = typeof result.answers?.hook_strength?.score === 'number' ? result.answers.hook_strength.score : 0;
    const score10 = Math.round((rawScore / 3) * 10 * 10) / 10;

    return {
      ok: true,
      model: result.model,
      latencyMs: result.latencyMs,
      sample: { style: stylePick, hookScore: score10 },
      message: `Jev (${result.model}) conectado via OpenRouter em ${result.latencyMs}ms! Teste: estilo "${stylePick}" · gancho ${score10}/10.`
    };
  } catch (err) {
    return {
      ok: false,
      model: cfg.model,
      error: `Falha ao conectar no Jev (${cfg.model}): ${err.message}`
    };
  }
}

module.exports = {
  resolveJevConfig,
  isJevActive,
  callJevDecisions,
  evaluateBlueprintWithJev,
  selectBestBrollWithJev,
  testJevConnection
};
