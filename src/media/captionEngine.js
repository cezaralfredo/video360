const fs = require('fs');
const sharp = require('sharp');

/**
 * Motor de Overlays & Legendas Dinâmicas (SVG + Sharp -> PNG transparente)
 * - Escala 100% proporcional (funciona tanto em 480p Draft quanto em 1080p Full HD)
 * - Suporta Brand Kit com Logo PNG transparente no topo
 * - Suporta Legenda Karaokê Palavra-por-Palavra (destaque progressivo sincronizado) e modo Bloco
 */

const FONT_SANS = "'Montserrat', 'Liberation Sans', 'DejaVu Sans', Arial, sans-serif";
const FONT_SERIF = "'Playfair Display', 'DejaVu Serif', Georgia, serif";

function escapeXml(unsafe) {
  if (unsafe === undefined || unsafe === null) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapFullText(text, maxChars = 24) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Divide a narração em blocos clássicos (usado no Preview Rápido 480p ou modo 'block').
 */
function splitNarrationIntoCaptionChunks(narration, durationSec) {
  const words = String(narration || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];

  const targetWordsPerChunk = words.length <= 8 ? words.length : Math.min(7, Math.ceil(words.length / Math.ceil(words.length / 6)));
  const rawChunks = [];
  for (let i = 0; i < words.length; i += targetWordsPerChunk) {
    rawChunks.push(words.slice(i, i + targetWordsPerChunk).join(' '));
  }

  const totalChars = rawChunks.reduce((acc, c) => acc + c.length, 0) || 1;
  let cursor = 0;
  return rawChunks.map((text, idx) => {
    const share = (text.length / totalChars) * durationSec;
    const start = Number(cursor.toFixed(2));
    const end = idx === rawChunks.length - 1
      ? Number(durationSec.toFixed(2))
      : Number((cursor + share).toFixed(2));
    cursor += share;
    return { text, start, end, words: text.split(' '), activeWordIdx: null };
  });
}

/**
 * Constrói passos de Legenda Karaokê usando os timestamps REAIS por palavra do Edge Neural TTS!
 */
function buildKaraokeStepsFromWordTimings(wordTimings, durationSec) {
  const valid = (Array.isArray(wordTimings) ? wordTimings : []).filter(w => w && w.word);
  if (valid.length === 0) return null;

  // Agrupa em janelas curtas de 4 palavras (ou 5 no final para não deixar 1 palavra órfã)
  const windows = [];
  let i = 0;
  while (i < valid.length) {
    let take = 4;
    if (valid.length - i === 5) take = 5;
    windows.push(valid.slice(i, i + take));
    i += take;
  }

  const stepStride = valid.length > 20 ? 2 : 1;
  const steps = [];

  for (const win of windows) {
    const winWords = win.map(x => x.word);
    for (let wIdx = 0; wIdx < win.length; wIdx += stepStride) {
      const endIdx = Math.min(win.length - 1, wIdx + stepStride - 1);
      const start = Math.max(0, Number(win[wIdx].start || 0));
      const nextWinItem = win[endIdx + 1];
      const rawEnd = nextWinItem ? Number(nextWinItem.start) : Number(win[endIdx].end || start + 0.3);
      const end = Math.min(durationSec, Math.max(start + 0.08, rawEnd));
      steps.push({
        text: winWords.join(' '),
        words: winWords,
        activeWordIdx: wIdx,
        activeWordEndIdx: endIdx,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2))
      });
    }
  }

  if (steps.length > 0) {
    steps[steps.length - 1].end = Number(durationSec.toFixed(2));
  }
  return steps;
}

/**
 * Divide a narração em passos de Legenda Karaokê Palavra-por-Palavra sincronizados por peso fonético + pontuação.
 * Agrupa em janelas visuais de 4 a 5 palavras (estilo Captions / OpusClip / Hormozi).
 */
function splitNarrationIntoKaraokeSteps(narration, durationSec, wordTimings = null) {
  if (Array.isArray(wordTimings) && wordTimings.length >= 2) {
    const exact = buildKaraokeStepsFromWordTimings(wordTimings, durationSec);
    if (exact && exact.length > 0) return exact;
  }
  const allWords = String(narration || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (allWords.length === 0) return [];

  // Peso fonético + pequenas pausas em pontuação
  const weights = allWords.map(w => {
    const cleanLen = Math.max(2, w.replace(/[^a-zA-Z0-9À-ÿ]/g, '').length);
    let pauseBonus = 0;
    if (/[,;:]$/.test(w)) pauseBonus = 2.2;
    else if (/[.!?]$/.test(w)) pauseBonus = 3.8;
    return cleanLen + pauseBonus;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  // Timings individuais de cada palavra
  let tCursor = 0;
  const timedWords = allWords.map((word, idx) => {
    const wDur = (weights[idx] / totalWeight) * durationSec;
    const start = tCursor;
    const end = idx === allWords.length - 1 ? durationSec : (tCursor + wDur);
    tCursor += wDur;
    return { word, start, end };
  });

  // Agrupa em janelas curtas de 4 palavras (ou 5 no final se sobrar 1 palavra solta)
  const windows = [];
  let i = 0;
  while (i < timedWords.length) {
    let take = 4;
    if (timedWords.length - i === 5) take = 5;
    windows.push(timedWords.slice(i, i + take));
    i += take;
  }

  // Se a cena for muito longa (> 18 palavras), avança de 2 em 2 palavras para manter o FFmpeg ultra-rápido
  const stepStride = allWords.length > 18 ? 2 : 1;
  const steps = [];

  for (const win of windows) {
    const winWords = win.map(x => x.word);
    for (let wIdx = 0; wIdx < win.length; wIdx += stepStride) {
      const endIdx = Math.min(win.length - 1, wIdx + stepStride - 1);
      steps.push({
        text: winWords.join(' '),
        words: winWords,
        activeWordIdx: wIdx,
        activeWordEndIdx: endIdx,
        start: Number(win[wIdx].start.toFixed(2)),
        end: Number(win[endIdx].end.toFixed(2))
      });
    }
  }

  if (steps.length > 0) {
    steps[steps.length - 1].end = Number(durationSec.toFixed(2));
  }
  return steps;
}

/**
 * Gera PNG transparente do cabeçalho + manchete + barra de progresso + Logo PNG do Brand Kit.
 */
async function renderSceneChromeOverlay({
  width,
  height,
  safeTop,
  safeBottom,
  sceneIndex,
  totalScenes,
  badge,
  headline,
  brandName,
  brandHandle,
  brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
  brandLogoPath = null,
  brandLogoPosition = 'top-left',
  captionStyle = 'hormozi-bold'
}) {
  const hasLogo = Boolean(brandLogoPath && fs.existsSync(brandLogoPath));
  const isLandscape = width > height;
  const sc = Math.min(width, height) / 1080; // 1.0 em 1080p, 0.5 em 540p draft
  const s = (v) => Math.max(1, Math.round(v * sc));

  const accent = brandColors[2] || brandColors[0] || '#00D2FF';
  const cleanBrand = escapeXml((brandName || 'VIDEO360').toUpperCase());
  const cleanHandle = escapeXml(brandHandle || '');
  const cleanBadge = escapeXml((badge || `CENA ${sceneIndex}`).toUpperCase());
  const padX = s(isLandscape ? 86 : 68);

  let badgeBg = accent;
  let badgeText = '#060A14';
  let headFont = FONT_SANS;
  let headColor = '#FFFFFF';
  let headWeight = '900';

  if (captionStyle === 'news-alert') {
    badgeBg = '#E11D48';
    badgeText = '#FFFFFF';
  } else if (captionStyle === 'luxury-gold') {
    badgeBg = 'rgba(243, 226, 155, 0.22)';
    badgeText = '#F3E29B';
    headFont = FONT_SERIF;
    headColor = '#FFF8DC';
    headWeight = '700';
  } else if (captionStyle === 'hormozi-bold') {
    badgeBg = '#FACC15';
    badgeText = '#090D16';
  }

  const maxChars = isLandscape ? 32 : 20;
  let headSize = s(isLandscape ? 54 : (height / sc >= 1600 ? 64 : 52));
  const headLines = wrapFullText(headline, maxChars);
  if (headLines.length > 3) headSize = Math.round(headSize * 0.84);
  const headLineH = Math.round(headSize * 1.18);

  const progressW = width - padX * 2;
  const filledW = Math.round((progressW / Math.max(1, totalScenes)) * sceneIndex);
  const topBarY = safeTop;
  const badgeY = topBarY + s(52);
  const headStartY = badgeY + s(94);

  const headSvg = headLines.map((line, i) => {
    const y = headStartY + i * headLineH;
    const align = (captionStyle === 'viral-hook' || captionStyle === 'luxury-gold') ? 'middle' : 'start';
    const xPos = align === 'middle' ? width / 2 : padX;
    return `<text x="${xPos}" y="${y}" text-anchor="${align}" font-family="${headFont}" font-weight="${headWeight}" font-size="${headSize}" fill="${headColor}" letter-spacing="${(-0.8 * sc).toFixed(2)}" filter="url(#vShadow)">${escapeXml(captionStyle === 'hormozi-bold' ? line.toUpperCase() : line)}</text>`;
  }).join('');

  const badgeW = Math.min(s(360), Math.max(s(150), Math.round(cleanBadge.length * s(14) + s(42))));
  const badgeX = (captionStyle === 'viral-hook' || captionStyle === 'luxury-gold')
    ? Math.round((width - badgeW) / 2)
    : padX;

  const svg = Buffer.from(`
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="topScrim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#050811" stop-opacity="0.78" />
          <stop offset="38%" stop-color="#050811" stop-opacity="0.28" />
          <stop offset="68%" stop-color="#050811" stop-opacity="0.22" />
          <stop offset="100%" stop-color="#050811" stop-opacity="0.86" />
        </linearGradient>
        <filter id="vShadow" x="-12%" y="-12%" width="124%" height="124%">
          <feDropShadow dx="0" dy="${s(4)}" stdDeviation="${s(8)}" flood-color="#000000" flood-opacity="0.82" />
        </filter>
      </defs>

      <rect width="100%" height="100%" fill="url(#topScrim)" />

      <!-- Barra de progresso da história -->
      <rect x="${padX}" y="${topBarY - s(22)}" width="${progressW}" height="${s(6)}" rx="${s(3)}" fill="#FFFFFF" fill-opacity="0.22" />
      <rect x="${padX}" y="${topBarY - s(22)}" width="${filledW}" height="${s(6)}" rx="${s(3)}" fill="${badgeBg === 'rgba(243, 226, 155, 0.22)' ? '#F3E29B' : badgeBg}" />

      <!-- Marca + Contador -->
      ${hasLogo && brandLogoPosition === 'top-left' ? '' : `<text x="${padX}" y="${topBarY + s(14)}" font-family="${FONT_SANS}" font-weight="800" font-size="${s(20)}" fill="#FFFFFF" letter-spacing="${(2.2 * sc).toFixed(2)}" filter="url(#vShadow)">${cleanBrand}</text>`}
      ${hasLogo && brandLogoPosition === 'top-right' ? '' : `<text x="${width - padX}" y="${topBarY + s(14)}" text-anchor="end" font-family="${FONT_SANS}" font-weight="700" font-size="${s(18)}" fill="#E2E8F0" filter="url(#vShadow)">${String(sceneIndex).padStart(2, '0')} / ${String(totalScenes).padStart(2, '0')}</text>`}

      <!-- Badge da cena -->
      <rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="${s(40)}" rx="${s(20)}" fill="${badgeBg}" />
      <text x="${badgeX + badgeW / 2}" y="${badgeY + s(26)}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="800" font-size="${s(16)}" fill="${badgeText}" letter-spacing="${(1.8 * sc).toFixed(2)}">${cleanBadge}</text>

      <!-- Manchete principal da cena -->
      ${headSvg}

      <!-- Assinatura discreta acima da Safe Zone inferior -->
      ${cleanHandle ? `<text x="${width / 2}" y="${height - Math.max(s(48), safeBottom - s(110))}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="700" font-size="${s(20)}" fill="#FFFFFF" fill-opacity="0.88" letter-spacing="${(1.0 * sc).toFixed(2)}" filter="url(#vShadow)">${cleanHandle}</text>` : ''}
    </svg>
  `);

  if (hasLogo) {
    try {
      const maxLogoH = s(isLandscape ? 46 : 52);
      const maxLogoW = s(isLandscape ? 230 : 210);
      const logoResized = await sharp(brandLogoPath)
        .resize(maxLogoW, maxLogoH, { fit: 'inside', withoutEnlargement: false })
        .png()
        .toBuffer();
      const meta = await sharp(logoResized).metadata();
      const lw = meta.width || s(120);
      const left = brandLogoPosition === 'top-right' ? Math.max(padX, width - padX - lw) : padX;
      const top = Math.max(4, Math.round(topBarY - s(6)));

      return sharp(svg)
        .composite([{ input: logoResized, left, top }])
        .png()
        .toBuffer();
    } catch (err) {
      console.warn(`⚠️ [BrandKit] Falha ao compor logo PNG: ${err.message}`);
    }
  }

  return sharp(svg).png().toBuffer();
}

/**
 * Quebra lista de palavras em linhas preservando o índice global de cada palavra (para o Karaokê).
 */
function wrapWordsWithIndices(words, maxChars = 22) {
  const lines = [];
  let curLine = [];
  let curLen = 0;

  words.forEach((word, idx) => {
    const addLen = curLine.length === 0 ? word.length : word.length + 1;
    if (curLine.length > 0 && curLen + addLen > maxChars) {
      lines.push(curLine);
      curLine = [{ word, idx }];
      curLen = word.length;
    } else {
      curLine.push({ word, idx });
      curLen += addLen;
    }
  });
  if (curLine.length > 0) lines.push(curLine);
  return lines.slice(0, 3);
}

/**
 * Gera PNG transparente de legenda sincronizada (Karaokê palavra-por-palavra ou bloco clássico).
 */
async function renderCaptionChunkOverlay({
  width,
  height,
  safeBottom,
  text,
  words = null,
  activeWordIdx = null,
  activeWordEndIdx = null,
  brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
  captionStyle = 'hormozi-bold'
}) {
  const isLandscape = width > height;
  const sc = Math.min(width, height) / 1080;
  const s = (v) => Math.max(1, Math.round(v * sc));

  const accent = brandColors[2] || brandColors[0] || '#00D2FF';
  const maxChars = isLandscape ? 36 : 21;
  const fontSize = s(isLandscape ? 42 : (height / sc >= 1600 ? 52 : 44));
  const activeFontSize = Math.round(fontSize * 1.09);
  const lineH = Math.round(fontSize * 1.28);

  let pillFill = 'rgba(7, 11, 22, 0.80)';
  let pillStroke = accent;
  let spokenFill = '#FFFFFF';
  let upcomingFill = 'rgba(226, 232, 240, 0.56)';
  let highlightFill = '#FACC15';
  let fontFam = FONT_SANS;

  if (captionStyle === 'hormozi-bold') {
    pillFill = 'rgba(0, 0, 0, 0.84)';
    pillStroke = '#FACC15';
    highlightFill = '#FACC15';
  } else if (captionStyle === 'luxury-gold') {
    pillFill = 'rgba(20, 16, 12, 0.80)';
    pillStroke = '#F3E29B';
    highlightFill = '#F3E29B';
    fontFam = FONT_SERIF;
  } else if (captionStyle === 'news-alert') {
    pillFill = 'rgba(15, 15, 18, 0.88)';
    pillStroke = '#E11D48';
    highlightFill = '#FB7185';
  } else if (captionStyle === 'viral-hook') {
    pillFill = 'rgba(6, 10, 24, 0.84)';
    pillStroke = '#38BDF8';
    highlightFill = '#38BDF8';
  } else {
    highlightFill = accent;
  }

  const wordList = Array.isArray(words) && words.length > 0
    ? words
    : String(text || '').trim().split(/\s+/).filter(Boolean);

  const upperMode = captionStyle === 'hormozi-bold' || captionStyle === 'viral-hook';
  const displayWords = wordList.map(w => (upperMode ? w.toUpperCase() : w));
  const wrappedLines = wrapWordsWithIndices(displayWords, maxChars);

  const blockH = wrappedLines.length * lineH + s(40);
  const boxBottom = height - safeBottom;
  const boxTop = boxBottom - blockH;

  const maxLineLen = Math.max(...wrappedLines.map(l => l.map(x => x.word).join(' ').length), 10);
  const boxW = Math.min(width - s(64), Math.max(s(400), Math.round(maxLineLen * fontSize * 0.78) + s(96)));
  const boxX = Math.round((width - boxW) / 2);

  const isKaraoke = activeWordIdx !== null && activeWordIdx !== undefined;
  const endActive = activeWordEndIdx !== null && activeWordEndIdx !== undefined ? activeWordEndIdx : activeWordIdx;

  const linesSvg = wrappedLines.map((lineItems, lineIdx) => {
    const y = boxTop + s(20) + Math.round(fontSize * 0.92) + lineIdx * lineH;
    const strokeW = Math.max(2, Math.round(s(4)));

    if (isKaraoke) {
      const tspans = lineItems.map((item, pos) => {
        // IMPORTANTE: librsvg ignora espaço normal no fim de <tspan>; &#160; garante espaçamento perfeito!
        const sep = pos < lineItems.length - 1 ? '&#160;' : '';
        const isActive = item.idx >= activeWordIdx && item.idx <= endActive;
        const isPast = item.idx < activeWordIdx;
        const fill = isActive ? highlightFill : (isPast ? spokenFill : upcomingFill);
        const fSize = isActive ? activeFontSize : fontSize;
        return `<tspan fill="${fill}" font-size="${fSize}">${escapeXml(item.word)}</tspan>${sep ? `<tspan fill="none" font-size="${fontSize}">${sep}</tspan>` : ''}`;
      }).join('');

      return `<text x="${width / 2}" y="${y}" text-anchor="middle" xml:space="preserve" font-family="${fontFam}" font-weight="900" font-size="${fontSize}" stroke="#000000" stroke-width="${strokeW}" stroke-linejoin="round" paint-order="stroke" filter="url(#capShadow)">${tspans}</text>`;
    }

    // Modo bloco clássico (destaca a última palavra com &#160; preservado)
    const lastPos = lineItems.length - 1;
    if (lineItems.length >= 2) {
      const headPart = lineItems.slice(0, lastPos).map(x => x.word).join(' ');
      const popWord = lineItems[lastPos].word;
      return `
        <text x="${width / 2}" y="${y}" text-anchor="middle" xml:space="preserve" font-family="${fontFam}" font-weight="900" font-size="${fontSize}" stroke="#000000" stroke-width="${strokeW}" stroke-linejoin="round" paint-order="stroke" filter="url(#capShadow)"><tspan fill="${spokenFill}">${escapeXml(headPart)}</tspan><tspan fill="none">&#160;</tspan><tspan fill="${highlightFill}">${escapeXml(popWord)}</tspan></text>
      `;
    }
    return `<text x="${width / 2}" y="${y}" text-anchor="middle" font-family="${fontFam}" font-weight="900" font-size="${fontSize}" fill="${highlightFill}" stroke="#000000" stroke-width="${strokeW}" stroke-linejoin="round" paint-order="stroke" filter="url(#capShadow)">${escapeXml(lineItems[0]?.word || '')}</text>`;
  }).join('');

  const svg = Buffer.from(`
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="capShadow" x="-12%" y="-12%" width="124%" height="124%">
          <feDropShadow dx="0" dy="${s(4)}" stdDeviation="${s(8)}" flood-color="#000000" flood-opacity="0.92" />
        </filter>
      </defs>
      <rect x="${boxX}" y="${boxTop}" width="${boxW}" height="${blockH}" rx="${s(24)}" fill="${pillFill}" stroke="${pillStroke}" stroke-opacity="0.45" stroke-width="${s(2)}" />
      ${linesSvg}
    </svg>
  `);

  return sharp(svg).png().toBuffer();
}

module.exports = {
  splitNarrationIntoCaptionChunks,
  splitNarrationIntoKaraokeSteps,
  renderSceneChromeOverlay,
  renderCaptionChunkOverlay
};
