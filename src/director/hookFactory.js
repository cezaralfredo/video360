const { callDirectorLlm } = require('./index');

/**
 * Fábrica A/B de Ganchos (Multi-Hook Agent — Video360 Studio v2.4)
 * Gera 3 variações de alta retenção para a Cena 1 (primeiros 3 segundos) mantendo
 * as cenas 2..N intactas, para testar qual gancho performa melhor em Reels/TikTok/Ads:
 * - Hook A: Curiosidade / Segredo
 * - Hook B: Alerta / Dor Urgente
 * - Hook C: Prova / Dado de Impacto
 */

function cleanText(s = '') {
  return String(s || '').replace(/[*#`_]/g, '').replace(/\s+/g, ' ').trim();
}

function buildFallbackHooks(blueprint = {}) {
  const title = cleanText(blueprint.projectTitle || blueprint.scenes?.[0]?.headline || 'Sua Estratégia Digital');
  const s0 = blueprint.scenes?.[0] || {};
  const baseQuery = s0.visualQuery || 'modern business technology dramatic studio lighting';

  return [
    {
      id: 'A',
      angle: 'Curiosidade / Segredo',
      badge: 'SEGREDO',
      headline: `O que quase ninguém conta sobre ${title.slice(0, 34)}`,
      narration: `Existe um detalhe pouco falado sobre ${title} que muda completamente o jogo nos primeiros resultados. Preste atenção nisso.`,
      visualQuery: `${baseQuery} mysterious cinematic spotlight`,
      cameraMotion: 'zoom-in',
      predictedRetention: 9.1,
      reason: 'Cria lacuna de curiosidade (curiosity gap) imediata nos 3 primeiros segundos.'
    },
    {
      id: 'B',
      angle: 'Alerta / Dor Urgente',
      badge: 'ALERTA',
      headline: `Pare de perder tempo e dinheiro com isso`,
      narration: `Se você ainda faz isso do jeito antigo, está deixando dinheiro e clientes na mesa todos os dias. Veja o erro que mais custa caro.`,
      visualQuery: 'stressed business owner looking at screen dramatic dark lighting',
      cameraMotion: 'zoom-out',
      predictedRetention: 8.9,
      reason: 'Ativa aversão à perda e interrompe o scroll de quem sofre com o problema.'
    },
    {
      id: 'C',
      angle: 'Prova / Dado Chocante',
      badge: 'PROVA REAL',
      headline: `3× mais resultado com uma única mudança`,
      narration: `Empresas que aplicam essa estrutura sobre ${title} multiplicam a velocidade de execução e convertem até três vezes mais rápido.`,
      visualQuery: 'futuristic analytics dashboard glowing upward growth neon studio',
      cameraMotion: 'pan-right',
      predictedRetention: 9.3,
      reason: 'Âncora numérica gera autoridade instantânea e alto salvamento.'
    }
  ];
}

async function generateAbHooks(blueprint = {}, llmOptions = {}) {
  const scenes = blueprint.scenes || [];
  const s0 = scenes[0] || {};
  const restSummary = scenes.slice(1).map((s, i) => `Cena ${i + 2}: ${s.headline} — ${s.narration}`).join('\n');

  const systemPrompt = `Você é um Especialista Sênior em Retenção de Vídeos Curtos (Reels, TikTok, Shorts e Tráfego Pago).
Sua tarefa é criar EXATAMENTE 3 variações A/B de altíssima retenção para a CENA 1 (os primeiros 3–5 segundos) do vídeo abaixo, mantendo coerência total com as cenas 2..N.

Os 3 ângulos obrigatórios:
- id "A": Curiosidade / Segredo (curiosity gap irresistível)
- id "B": Alerta / Dor Urgente (erro invisível que está custando dinheiro/tempo)
- id "C": Dado / Prova de Impacto (benefício concreto, número ou contraste forte)

Regras:
- "headline": máx 62 caracteres, sem emojis, impacto visual imediato.
- "narration": 12 a 22 palavras naturais em pt-BR (para ~4 a 6 segundos de fala rápida).
- "visualQuery": 4 a 8 palavras em INGLÊS para B-Roll cinematográfico.
- "predictedRetention": número entre 7.5 e 9.8.

Responda EXCLUSIVAMENTE em JSON válido:
{
  "hooks": [
    {
      "id": "A",
      "angle": "Curiosidade / Segredo",
      "badge": "SEGREDO",
      "headline": "...",
      "narration": "...",
      "visualQuery": "...",
      "cameraMotion": "zoom-in",
      "predictedRetention": 9.2,
      "reason": "Por que retém nos 3s iniciais"
    }
  ]
}`;

  const userPrompt = `PROJETO: ${blueprint.projectTitle || ''}
MARCA: ${blueprint.brand?.name || ''}
CENA 1 ATUAL:
- Headline: ${s0.headline || ''}
- Narração: ${s0.narration || ''}
CONTINUAÇÃO DO VÍDEO (Cenas 2..N):
${restSummary}`;

  const llmRes = await callDirectorLlm(systemPrompt, userPrompt, llmOptions);
  const rawHooks = llmRes?.parsed?.hooks;

  if (Array.isArray(rawHooks) && rawHooks.length >= 3) {
    const ids = ['A', 'B', 'C'];
    const hooks = rawHooks.slice(0, 3).map((h, i) => ({
      id: ids[i],
      angle: cleanText(h.angle || (i === 0 ? 'Curiosidade' : i === 1 ? 'Alerta / Dor' : 'Prova / Dado')),
      badge: cleanText(h.badge || `GANCHO ${ids[i]}`).toUpperCase().slice(0, 20),
      headline: cleanText(h.headline || s0.headline || blueprint.projectTitle).slice(0, 72),
      narration: cleanText(h.narration || s0.narration),
      visualQuery: cleanText(h.visualQuery || s0.visualQuery || 'modern cinematic business lighting'),
      cameraMotion: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(h.cameraMotion) ? h.cameraMotion : 'zoom-in',
      predictedRetention: Math.max(7.0, Math.min(9.9, Number(h.predictedRetention) || (9.0 + i * 0.1))),
      reason: cleanText(h.reason || 'Otimizado para retenção nos primeiros 3 segundos.')
    }));
    return { hooks, engine: llmRes.engine };
  }

  return { hooks: buildFallbackHooks(blueprint), engine: 'native-hook-factory' };
}

module.exports = {
  generateAbHooks
};
