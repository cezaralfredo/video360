/**
 * Algoritmo Único de Timeline de Palavras e Legendas Karaokê / Blocos.
 * Usado tanto pelo Remotion Pro (React) quanto pelo Motor FFmpeg/SVG (Sharp).
 *
 * Regras de agrupamento (v2.7):
 * - Nunca atravessa fim de frase (. ! ? …)
 * - Janelas balanceadas (evita janela órfã de 1 palavra)
 * - Prefere quebrar após pontuação (, ; :) e evita terminar janela em conectivos
 * - Janelas contínuas no tempo (sem "buracos" que exibem a legenda errada)
 */

const { isStopword } = require('./textLayout');

const SENTENCE_END_RE = /[.!?…]["'”’)\]]*$/;

function buildWordTimeline(narration, durationSec, wordTimings) {
  const safeDur = Math.max(0.5, Number(durationSec) || 4);

  if (Array.isArray(wordTimings) && wordTimings.length >= 2) {
    const cleaned = wordTimings
      .map((w, idx) => {
        const next = wordTimings[idx + 1];
        const start = Math.max(0, Number(w?.start || 0));
        const fallbackEnd = Math.min(safeDur, Math.max(start + 0.14, Number(w?.end || safeDur)));
        const end = next
          ? Math.min(safeDur, Math.max(start + 0.05, Number(next.start)))
          : fallbackEnd;
        return { word: String(w?.word || '').trim(), start, end };
      })
      .filter(x => x.word);

    if (cleaned.length >= 2) return cleaned;
  }

  const words = String(narration || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];

  const weights = words.map(w => {
    const base = Math.max(2, w.replace(/[^a-zA-Z0-9À-ÿ]/g, '').length);
    if (/[.!?]$/.test(w)) return base + 3.8;
    if (/[,;:]$/.test(w)) return base + 2.1;
    return base;
  });

  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;

  return words.map((word, idx) => {
    const dur = (weights[idx] / totalWeight) * safeDur;
    const start = cursor;
    const end = idx === words.length - 1 ? safeDur : cursor + dur;
    cursor += dur;
    return { word, start, end };
  });
}

function splitIntoSentences(timedWords) {
  const sentences = [];
  let current = [];
  for (const item of timedWords) {
    current.push(item);
    if (SENTENCE_END_RE.test(item.word)) {
      sentences.push(current);
      current = [];
    }
  }
  if (current.length > 0) sentences.push(current);
  return sentences;
}

/**
 * Particiona as palavras de UMA frase em janelas balanceadas de até `windowSize` palavras.
 */
function partitionSentenceIntoWindows(sentence, windowSize = 4) {
  const n = sentence.length;
  const maxWords = Math.max(1, Number(windowSize) || 4);
  if (n === 0) return [];
  if (n <= maxWords) return [sentence.slice()];

  const k = Math.ceil(n / maxWords);
  const lengths = sentence.map(w => String(w.word || '').length);
  const totalChars = lengths.reduce((a, b) => a + b, 0) + (n - k);
  const targetLen = totalChars / k;
  const targetCount = n / k;

  const INF = 1e18;
  const dp = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(INF));
  const prev = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(-1));
  dp[0][0] = 0;

  for (let g = 1; g <= k; g++) {
    const minItems = g;
    const maxItems = n - (k - g);
    for (let i = minItems; i <= maxItems; i++) {
      let lineLen = 0;
      // j..i-1 forma a janela atual
      for (let j = i - 1; j >= g - 1 && i - j <= maxWords; j--) {
        lineLen = j === i - 1 ? lengths[j] : lineLen + 1 + lengths[j];
        if (dp[g - 1][j] >= INF) continue;

        const count = i - j;
        let cost = 0.34 * Math.pow(lineLen - targetLen, 2)
          + 1.8 * Math.pow(count - targetCount, 2);

        if (count === 1 && n > 2) cost += 90;
        if (count === 1 && i === n && n > 2) cost += 140;

        if (g < k) {
          const lastWord = sentence[i - 1].word;
          // Prefere quebrar depois de vírgula / dois-pontos / ponto-e-vírgula
          if (/[,;:]$/.test(lastWord)) cost -= 20;
          if (isStopword(lastWord)) cost += 10;
          // Evita quebrar entre número e unidade/porcentagem
          const nextWord = sentence[i]?.word || '';
          if (/^%/.test(nextWord)) cost += 20;
        }

        if (dp[g - 1][j] + cost < dp[g][i]) {
          dp[g][i] = dp[g - 1][j] + cost;
          prev[g][i] = j;
        }
      }
    }
  }

  if (!Number.isFinite(dp[k][n]) || dp[k][n] >= INF) {
    // Fallback guloso (nunca deve ocorrer, mas mantém robustez)
    const out = [];
    let i = 0;
    while (i < n) {
      const remaining = n - i;
      const take = remaining <= maxWords ? remaining : Math.min(maxWords, Math.max(2, Math.ceil(remaining / 2)));
      out.push(sentence.slice(i, i + take));
      i += take;
    }
    return out;
  }

  const windows = [];
  let i = n;
  for (let g = k; g >= 1; g--) {
    const j = prev[g][i];
    windows.push(sentence.slice(j, i));
    i = j;
  }
  windows.reverse();
  return windows;
}

function groupIntoCaptionWindows(timedWords, windowSize = 4) {
  if (!Array.isArray(timedWords) || timedWords.length === 0) return [];

  const sentences = splitIntoSentences(timedWords);
  const rawWindows = [];
  for (const sentence of sentences) {
    const parts = partitionSentenceIntoWindows(sentence, windowSize);
    for (const part of parts) rawWindows.push(part);
  }

  const windows = rawWindows.map((words, idx) => {
    const next = rawWindows[idx + 1];
    const first = words[0];
    const last = words[words.length - 1];
    const start = Math.max(0, Number(first?.start || 0));
    // Mantém a janela visível até o início da próxima (evita buracos / legenda errada)
    const naturalEnd = Number(last?.end || start + 0.25);
    const nextStart = next ? Math.max(0, Number(next[0]?.start || naturalEnd)) : null;
    const end = nextStart !== null && nextStart > naturalEnd ? nextStart : naturalEnd;
    return {
      words,
      start,
      end
    };
  });

  return windows;
}

function splitNarrationIntoKaraokeSteps(narration, durationSec, wordTimings = null) {
  const safeDur = Math.max(0.5, Number(durationSec) || 4);
  const timedWords = buildWordTimeline(narration, safeDur, wordTimings);
  if (timedWords.length === 0) return [];

  const windows = groupIntoCaptionWindows(timedWords, 4);
  const steps = [];

  for (let wIdx = 0; wIdx < windows.length; wIdx++) {
    const win = windows[wIdx];
    const winWords = win.words.map(x => x.word);
    for (let i = 0; i < win.words.length; i++) {
      const start = Math.max(0, Number(win.words[i].start || 0));
      const nextItem = win.words[i + 1];
      let rawEnd;
      if (nextItem) {
        rawEnd = Number(nextItem.start);
      } else if (wIdx < windows.length - 1) {
        rawEnd = Number(windows[wIdx + 1].start);
      } else {
        rawEnd = Number(win.words[i].end || safeDur);
      }
      const clampedEnd = Math.min(safeDur, Math.max(start + 0.08, rawEnd));
      // Evita sobreposição de overlays no frame exato de fronteira (between inclui ambos os extremos).
      // O recuo de 0.01s sobrevive ao arredondamento para 2 casas usado no enable do FFmpeg.
      const end = Math.max(start + 0.05, clampedEnd - 0.01);

      steps.push({
        text: winWords.join(' '),
        words: winWords,
        activeWordIdx: i,
        activeWordEndIdx: i,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2))
      });
    }
  }

  if (steps.length > 0) {
    steps[steps.length - 1].end = Number(safeDur.toFixed(2));
  }
  return steps;
}

/**
 * Modo bloco: frases viram blocos maiores (até 6 palavras), sem atravessar frases.
 */
function splitNarrationIntoCaptionChunks(narration, durationSec) {
  const safeDur = Math.max(0.5, Number(durationSec) || 4);
  const timedWords = buildWordTimeline(narration, safeDur, null);
  if (timedWords.length === 0) return [];

  const windows = groupIntoCaptionWindows(timedWords, 6);
  return windows.map((win, idx) => {
    const text = win.words.map(w => w.word).join(' ');
    return {
      text,
      start: Number(win.start.toFixed(2)),
      end: Number((idx === windows.length - 1 ? safeDur : win.end).toFixed(2)),
      words: win.words.map(w => w.word),
      activeWordIdx: null,
      activeWordEndIdx: null
    };
  });
}

module.exports = {
  buildWordTimeline,
  groupIntoCaptionWindows,
  splitNarrationIntoKaraokeSteps,
  splitNarrationIntoCaptionChunks,
  // Exports auxiliares para testes
  splitIntoSentences,
  partitionSentenceIntoWindows
};
