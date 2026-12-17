/**
 * Utilitários de contraste WCAG 2.1 para gradientes da marca.
 * Escolhe a cor de texto (escura ou clara) e, se necessário, ajusta os stops do gradiente
 * (clareando ou escurecendo) até que TODO o gradiente — stops e interpolações — atenda ao alvo (4.5:1).
 * Compatível com CommonJS (Node) e Webpack/ESM (Remotion Bundler).
 */

function clampChannel(v) {
  return Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
}

function parseColor(input) {
  if (!input) return null;
  const str = String(input).trim();
  const hex = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16)
      };
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  }
  const rgb = str.match(/^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/i);
  if (rgb) {
    return { r: clampChannel(rgb[1]), g: clampChannel(rgb[2]), b: clampChannel(rgb[3]) };
  }
  return null;
}

function toHex({ r, g, b }) {
  const h = (n) => clampChannel(n).toString(16).padStart(2, '0').toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mixColors(colorA, colorB, amount = 0.5) {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  if (!a || !b) return toHex(a || b || { r: 0, g: 0, b: 0 });
  const t = Math.max(0, Math.min(1, Number(amount) || 0));
  return toHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t
  });
}

function channelToLinear(c255) {
  const c = c255 / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(color) {
  const c = (color && typeof color === 'object' && Number.isFinite(color.r) && Number.isFinite(color.g) && Number.isFinite(color.b))
    ? color
    : parseColor(color);
  if (!c) return 0;
  return (
    0.2126 * channelToLinear(c.r) +
    0.7152 * channelToLinear(c.g) +
    0.0722 * channelToLinear(c.b)
  );
}

function contrastRatio(colorA, colorB) {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  if (!a || !b) return 0;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Amostra os stops e interpolações lineares entre eles (sRGB, como o CSS faz em hex).
 */
function sampleGradient(stops = [], stepsPerPair = 6) {
  const valid = (Array.isArray(stops) ? stops : [stops]).map(parseColor).filter(Boolean).map(toHex);
  if (valid.length === 0) return [];
  if (valid.length === 1) return [{ color: valid[0], kind: 'stop', index: 0, contrast: 0 }];
  const samples = [];
  valid.forEach((color, index) => {
    samples.push({ color, kind: 'stop', index, left: index, right: index });
  });
  for (let i = 0; i < valid.length - 1; i++) {
    for (let s = 1; s < stepsPerPair; s++) {
      const t = s / stepsPerPair;
      const color = mixColors(valid[i], valid[i + 1], t);
      samples.push({ color, kind: 'between', left: i, right: i + 1 });
    }
  }
  return samples;
}

function minGradientContrast(textColor, stops = [], stepsPerPair = 6) {
  const samples = sampleGradient(stops, stepsPerPair);
  if (samples.length === 0) return { contrast: 0, worstColor: null };
  let worst = Infinity;
  let worstColor = null;
  for (const sample of samples) {
    const ratio = contrastRatio(textColor, sample.color);
    if (ratio < worst) {
      worst = ratio;
      worstColor = sample.color;
    }
  }
  return { contrast: worst, worstColor };
}

function adjustGradientForText(rawStops = [], textColor = '#050814', target = 4.5) {
  const stops = (Array.isArray(rawStops) ? rawStops : [rawStops]).map(parseColor).filter(Boolean).map(toHex);
  if (stops.length === 0) return stops;
  const textIsDark = relativeLuminance(textColor) < 0.4;
  // Texto escuro exige fundo claro (mistura com branco); texto claro exige fundo escuro (mistura com preto).
  const adjustColor = textIsDark ? '#FFFFFF' : '#000000';

  let adjusted = stops.map((color) => {
    if (contrastRatio(textColor, color) >= target) return color;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      const mixed = mixColors(color, adjustColor, mid);
      if (contrastRatio(textColor, mixed) >= target) hi = mid;
      else lo = mid;
    }
    return mixColors(color, adjustColor, Math.min(1, hi + 0.01));
  });

  // Garante também os pontos interpolados entre stops (pode haver vale de luminância no meio).
  for (let pass = 0; pass < 40; pass++) {
    const samples = sampleGradient(adjusted, 8);
    let worst = null;
    for (const sample of samples) {
      const ratio = contrastRatio(textColor, sample.color);
      if (ratio < target && (!worst || ratio < worst.ratio)) {
        worst = { ...sample, ratio };
      }
    }
    if (!worst) break;
    adjusted = adjusted.map((color, idx) => {
      const affects = worst.kind === 'stop'
        ? idx === worst.index
        : (idx === worst.left || idx === worst.right);
      return affects ? mixColors(color, adjustColor, 0.08) : color;
    });
  }
  return adjusted;
}

function colorShiftAmount(originalStops, adjustedStops) {
  let total = 0;
  for (let i = 0; i < Math.min(originalStops.length, adjustedStops.length); i++) {
    const a = parseColor(originalStops[i]);
    const b = parseColor(adjustedStops[i]);
    if (!a || !b) continue;
    total += Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
  }
  return total;
}

/**
 * Resolve um gradiente CSS legível:
 * - Mantém as cores originais e escolhe texto escuro/claro se algum já passar em 4.5:1 em todo o gradiente.
 * - Caso contrário, testa ajustar clareando para texto escuro e escurecendo para texto claro,
 *   e escolhe o ajuste de menor desvio cromático.
 *
 * @param {string[]} rawStops Cores dos stops (hex ou rgb).
 * @param {object} [options] { angle='135deg', targetContrast=4.5, darkText='#050814', lightText='#FFFFFF', stepsPerPair=6 }
 * @returns {{ background:string, textColor:string, stops:string[], originalStops:string[], minContrast:number, adjusted:boolean, targetContrast:number }}
 */
function resolveAccessibleGradient(rawStops = [], options = {}) {
  const target = Number(options.targetContrast || options.target || 4.5);
  const angle = options.angle || '135deg';
  const darkText = options.darkText || '#050814';
  const lightText = options.lightText || '#FFFFFF';
  const stepsPerPair = Number(options.stepsPerPair || 6);

  let stops = (Array.isArray(rawStops) ? rawStops : [rawStops]).map(parseColor).filter(Boolean).map(toHex);
  if (stops.length === 0) stops = ['#0052FF'];
  if (stops.length === 1) stops = [stops[0], stops[0]];

  const textCandidates = [darkText, lightText];
  let chosen = null;

  // 1) Caminho ideal: nenhuma alteração de cor, apenas escolha do texto que passa.
  for (const fg of textCandidates) {
    const { contrast } = minGradientContrast(fg, stops, stepsPerPair);
    if (contrast >= target && (!chosen || contrast > chosen.minContrast + 0.001)) {
      chosen = { textColor: fg, stops, minContrast: contrast, adjusted: false };
    }
  }

  // 2) Nenhum texto passa sem ajuste: testa ambos os caminhos e escolhe o de menor alteração cromática.
  if (!chosen) {
    const alternatives = textCandidates.map((fg) => {
      const adjustedStops = adjustGradientForText(stops, fg, target);
      const { contrast } = minGradientContrast(fg, adjustedStops, stepsPerPair);
      return {
        textColor: fg,
        stops: adjustedStops,
        minContrast: contrast,
        adjusted: true,
        shift: colorShiftAmount(stops, adjustedStops)
      };
    });
    const passing = alternatives.filter(x => x.minContrast >= target - 0.02);
    const pool = passing.length > 0 ? passing : alternatives;
    pool.sort((a, b) => (b.minContrast >= target ? 1 : 0) - (a.minContrast >= target ? 1 : 0) || (a.shift - b.shift) || (b.minContrast - a.minContrast));
    chosen = pool[0];
    delete chosen.shift;
  }

  return {
    background: `linear-gradient(${angle}, ${chosen.stops.join(', ')})`,
    textColor: chosen.textColor,
    stops: chosen.stops,
    originalStops: stops,
    minContrast: Math.round(chosen.minContrast * 100) / 100,
    adjusted: chosen.adjusted,
    targetContrast: target
  };
}

module.exports = {
  parseColor,
  toHex,
  mixColors,
  relativeLuminance,
  contrastRatio,
  sampleGradient,
  minGradientContrast,
  adjustGradientForText,
  resolveAccessibleGradient
};
