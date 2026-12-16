/**
 * Utilitários compartilhados de layout de texto (Headlines, Legendas e SVG/FFmpeg).
 * Usado tanto pelo Remotion Pro (React) quanto pelo Fallback FFmpeg (Sharp/SVG)
 * para garantir quebras de linha balanceadas, sem palavras órfãs e com preferência
 * por pontuação (vírgulas, dois-pontos, pontos finais).
 */

const PT_STOPWORDS = new Set([
  'e', 'ou', 'mas', 'que', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na',
  'nos', 'nas', 'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'para',
  'pra', 'com', 'por', 'pelo', 'pela', 'se', 'como', 'quando', 'porque',
  'entre', 'sem', 'ate', 'até', 'é', 'sao', 'são', 'ser', 'seu', 'sua',
  'seus', 'suas', 'the', 'of', 'and', 'to', 'in', 'for', 'a', 'an', 'on', 'with'
]);

const PUNCT_END_RE = /[.,;:!?…]["'”’)\]]*$/;

function normalizeToken(word) {
  return String(word || '')
    .toLowerCase()
    .replace(/[^a-zà-ÿ0-9]/gi, '');
}

function endsWithPunctuation(word) {
  return PUNCT_END_RE.test(String(word || ''));
}

function isStopword(word) {
  return PT_STOPWORDS.has(normalizeToken(word));
}

/**
 * Retorna o número mínimo de linhas necessário para acomodar os itens em `maxChars`.
 */
function computeGreedyLineCount(lengths, maxChars) {
  let lines = 0;
  let cur = 0;
  for (const len of lengths) {
    if (cur === 0) {
      cur = len;
      lines += 1;
    } else if (cur + 1 + len <= maxChars) {
      cur += 1 + len;
    } else {
      cur = len;
      lines += 1;
    }
  }
  return Math.max(1, lines);
}

/**
 * Particiona uma lista de itens (palavras) em linhas balanceadas.
 *
 * @param {Array<any>} items
 * @param {(item: any) => string} getText
 * @param {number} maxChars
 * @param {{ preferPunctuation?: boolean, penalizeStopwords?: boolean, maxLines?: number }} [options]
 * @returns {Array<Array<any>>}
 */
function wrapItemsBalanced(items, getText, maxChars, options = {}) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];

  const limit = Math.max(4, Math.floor(Number(maxChars) || 24));
  const { preferPunctuation = true, penalizeStopwords = true, maxLines = 0 } = options;
  const texts = list.map(it => String(getText(it) ?? ''));
  const lengths = texts.map(t => t.length);
  const n = list.length;
  let k = computeGreedyLineCount(lengths, limit);

  if (maxLines && k > maxLines) k = maxLines;

  if (n === 1 || k <= 1) return [list.slice()];
  if (k >= n) return list.map(it => [it]);

  const totalChars = lengths.reduce((a, b) => a + b, 0) + (n - k);
  const target = totalChars / k;

  const INF = 1e18;
  const dp = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(INF));
  const prev = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(-1));
  dp[0][0] = 0;

  for (let g = 1; g <= k; g++) {
    const minItems = g;
    const maxItems = n - (k - g);
    for (let i = minItems; i <= maxItems; i++) {
      let lineLen = 0;
      // j é o índice inicial da última linha (j..i-1)
      for (let j = i - 1; j >= g - 1; j--) {
        const wLen = lengths[j];
        if (j === i - 1) lineLen = wLen;
        else lineLen += 1 + wLen;

        const count = i - j;
        const singleWordTooWide = count === 1 && lineLen > limit;
        if (lineLen > limit && !singleWordTooWide) break;
        if (dp[g - 1][j] >= INF) continue;

        const avgCount = n / k;
        let cost = 0.55 * Math.pow(lineLen - target, 2)
          + 2.4 * Math.pow(count - avgCount, 2);

        // Evita linha órfã (uma única palavra curta) quando há mais itens
        if (count === 1 && n > 2) cost += 140;
        if (count === 1 && i === n && n > 2) cost += 260;

        if (g < k) {
          const lastWord = texts[i - 1];
          if (preferPunctuation && endsWithPunctuation(lastWord)) cost -= 10;
          if (penalizeStopwords && isStopword(lastWord) && lastWord.length <= 4) cost += 7;
        }

        if (dp[g - 1][j] + cost < dp[g][i]) {
          dp[g][i] = dp[g - 1][j] + cost;
          prev[g][i] = j;
        }
      }
    }
  }

  if (!Number.isFinite(dp[k][n]) || dp[k][n] >= INF) {
    // Fallback guloso caso o DP não encontre partição válida
    const out = [];
    let cur = [];
    let curLen = 0;
    list.forEach((it, idx) => {
      const len = lengths[idx];
      if (cur.length > 0 && curLen + 1 + len > limit) {
        out.push(cur);
        cur = [it];
        curLen = len;
      } else {
        cur.push(it);
        curLen = cur.length === 1 ? len : curLen + 1 + len;
      }
    });
    if (cur.length) out.push(cur);
    return out;
  }

  const lines = [];
  let i = n;
  for (let g = k; g >= 1; g--) {
    const j = prev[g][i];
    lines.push(list.slice(j, i));
    i = j;
  }
  lines.reverse();
  return lines;
}

/**
 * Quebra um texto corrido em linhas balanceadas (manchetes / títulos).
 * Respeita quebras explícitas (`\n`) e evita linhas órfãs.
 */
function wrapHeadlineLines(text, maxChars = 26, options = {}) {
  const raw = String(text ?? '').replace(/\r/g, '');
  if (!raw.trim()) return [];
  const paragraphs = raw.split('\n');
  const lines = [];
  for (const par of paragraphs) {
    const words = par.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    const wrapped = wrapItemsBalanced(words, w => w, maxChars, {
      preferPunctuation: options.preferPunctuation !== false,
      penalizeStopwords: options.penalizeStopwords !== false
    });
    for (const line of wrapped) lines.push(line.join(' '));
  }
  return lines;
}

function charWidthFactor(ch, isSerif = false) {
  if (ch === ' ') return 0.3;
  if (/[ilIíìîÍÌÎj!.,:;'’‘|]/.test(ch)) return 0.3;
  if (/[mwMW]/.test(ch)) return 0.9;
  if (/[A-ZÀ-Ý]/.test(ch)) return isSerif ? 0.66 : 0.72;
  if (/[0-9]/.test(ch)) return 0.62;
  return isSerif ? 0.54 : 0.6;
}

/**
 * Estimativa determinística de largura de texto para posicionamento manual em SVG
 * (pílula karaokê do fallback FFmpeg) e dimensionamento de caixas.
 */
function estimateTextWidth(text, fontSize, isSerif = false) {
  const str = String(text ?? '');
  let units = 0;
  for (const ch of str) units += charWidthFactor(ch, isSerif);
  // Calibração empírica contra o render real do librsvg (evita sobreposição de palavras)
  const calibration = isSerif ? 1.1 : 1.07;
  return units * calibration * (Number(fontSize) || 16);
}

module.exports = {
  wrapItemsBalanced,
  wrapHeadlineLines,
  estimateTextWidth,
  endsWithPunctuation,
  isStopword,
  normalizeToken
};
