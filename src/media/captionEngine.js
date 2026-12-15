const fs = require('fs');
const sharp = require('sharp');
const { STYLE_THEMES } = require('../contracts/designTokens');
const {
  splitNarrationIntoCaptionChunks,
  splitNarrationIntoKaraokeSteps
} = require('../contracts/captionTimeline');

/**
 * Motor de Overlays & Legendas Dinâmicas (SVG + Sharp -> PNG transparente)
 * - Consome tokens visuais e timeline unificados de `src/contracts/` (zero divergência com o Remotion Pro).
 * - Suporta todos os 8 Estilos Visuais e respeita `badge === ''` e `headline === ''`.
 * - Mantém `xml:space="preserve"` + `&#160;` para nunca colar palavras no librsvg.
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
  const sc = Math.min(width, height) / 1080;
  const s = (v) => Math.max(1, Math.round(v * sc));

  const theme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];
  const brandAccent = brandColors[2] || brandColors[0] || '#00D2FF';
  const cleanBrand = escapeXml((brandName || 'VIDEO360').toUpperCase());
  const cleanHandle = escapeXml(brandHandle || '');

  const showBadge = badge !== '' && badge !== null && (badge !== undefined ? String(badge).trim().length > 0 : true);
  const rawBadge = badge !== undefined ? String(badge).trim() : `CENA ${sceneIndex}`;
  const cleanBadge = escapeXml(rawBadge.toUpperCase());
  const padX = s(isLandscape ? 86 : 68);

  const badgeBg = theme.badgeBg || brandAccent;
  const badgeText = theme.badgeText || '#060A14';
  const isSerif = String(theme.headlineFont || '').includes('Playfair');
  const headFont = isSerif ? FONT_SERIF : FONT_SANS;
  const headColor = theme.headlineColor || '#FFFFFF';
  const headWeight = isSerif ? '700' : '900';

  const cleanHeadlineRaw = String(headline ?? '').trim();
  const maxChars = isLandscape ? 32 : 20;
  let headSize = s(isLandscape ? 54 : (height / sc >= 1600 ? 64 : 52));
  const headLines = cleanHeadlineRaw ? wrapFullText(cleanHeadlineRaw, maxChars) : [];
  if (headLines.length > 3) headSize = Math.round(headSize * 0.84);
  const headLineH = Math.round(headSize * 1.18);

  const progressW = width - padX * 2;
  const filledW = Math.round((progressW / Math.max(1, totalScenes)) * sceneIndex);
  const topBarY = safeTop;
  const badgeY = topBarY + s(52);
  const headStartY = showBadge ? (badgeY + s(94)) : (topBarY + s(86));

  const headSvg = headLines.map((line, i) => {
    const y = headStartY + i * headLineH;
    const align = theme.centered ? 'middle' : 'start';
    const xPos = align === 'middle' ? width / 2 : padX;
    const displayLine = theme.uppercase ? line.toUpperCase() : line;
    return `<text x="${xPos}" y="${y}" text-anchor="${align}" font-family="${headFont}" font-weight="${headWeight}" font-size="${headSize}" fill="${headColor}" letter-spacing="${(-0.8 * sc).toFixed(2)}" filter="url(#vShadow)">${escapeXml(displayLine)}</text>`;
  }).join('');

  const badgeW = Math.min(s(380), Math.max(s(140), Math.round(cleanBadge.length * s(14) + s(42))));
  const badgeX = theme.centered ? Math.round((width - badgeW) / 2) : padX;
  const progressColor = theme.accent || brandAccent;

  const badgeSvg = showBadge && cleanBadge
    ? `<rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="${s(40)}" rx="${s(20)}" fill="${badgeBg}" />
       <text x="${badgeX + badgeW / 2}" y="${badgeY + s(26)}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="800" font-size="${s(16)}" fill="${badgeText}" letter-spacing="${(1.8 * sc).toFixed(2)}">${cleanBadge}</text>`
    : '';

  const svg = Buffer.from(`
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="topScrim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#050811" stop-opacity="0.78" />
          <stop offset="38%" stop-color="#050811" stop-opacity="0.26" />
          <stop offset="68%" stop-color="#050811" stop-opacity="0.20" />
          <stop offset="100%" stop-color="#050811" stop-opacity="0.86" />
        </linearGradient>
        <filter id="vShadow" x="-12%" y="-12%" width="124%" height="124%">
          <feDropShadow dx="0" dy="${s(4)}" stdDeviation="${s(8)}" flood-color="#000000" flood-opacity="0.82" />
        </filter>
      </defs>

      <rect width="100%" height="100%" fill="url(#topScrim)" />

      <!-- Barra de progresso da história -->
      <rect x="${padX}" y="${topBarY - s(22)}" width="${progressW}" height="${s(6)}" rx="${s(3)}" fill="#FFFFFF" fill-opacity="0.22" />
      <rect x="${padX}" y="${topBarY - s(22)}" width="${filledW}" height="${s(6)}" rx="${s(3)}" fill="${progressColor}" />

      <!-- Marca + Contador -->
      ${hasLogo && brandLogoPosition === 'top-left' ? '' : `<text x="${padX}" y="${topBarY + s(14)}" font-family="${FONT_SANS}" font-weight="800" font-size="${s(20)}" fill="#FFFFFF" letter-spacing="${(2.2 * sc).toFixed(2)}" filter="url(#vShadow)">${cleanBrand}</text>`}
      ${hasLogo && brandLogoPosition === 'top-right' ? '' : `<text x="${width - padX}" y="${topBarY + s(14)}" text-anchor="end" font-family="${FONT_SANS}" font-weight="700" font-size="${s(18)}" fill="#E2E8F0" filter="url(#vShadow)">${String(sceneIndex).padStart(2, '0')} / ${String(totalScenes).padStart(2, '0')}</text>`}

      <!-- Badge da cena -->
      ${badgeSvg}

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

  const theme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];
  const accent = theme.accent || brandColors[2] || brandColors[0] || '#00D2FF';
  const maxChars = isLandscape ? 36 : 21;
  const fontSize = s(isLandscape ? 42 : (height / sc >= 1600 ? 52 : 44));
  const activeFontSize = Math.round(fontSize * 1.09);
  const lineH = Math.round(fontSize * 1.28);

  const pillFill = theme.captionBoxBg || 'rgba(7, 11, 22, 0.80)';
  const pillStroke = accent;
  const spokenFill = '#FFFFFF';
  const upcomingFill = 'rgba(226, 232, 240, 0.56)';
  const highlightFill = captionStyle === 'news-alert' ? '#FB7185' : accent;
  const isSerif = captionStyle === 'luxury-gold';
  const fontFam = isSerif ? FONT_SERIF : FONT_SANS;

  const wordList = Array.isArray(words) && words.length > 0
    ? words
    : String(text || '').trim().split(/\s+/).filter(Boolean);

  const upperMode = Boolean(theme.uppercase);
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
        const sep = pos < lineItems.length - 1 ? '&#160;' : '';
        const isActive = item.idx >= activeWordIdx && item.idx <= endActive;
        const isPast = item.idx < activeWordIdx;
        const fill = isActive ? highlightFill : (isPast ? spokenFill : upcomingFill);
        const fSize = isActive ? activeFontSize : fontSize;
        return `<tspan fill="${fill}" font-size="${fSize}">${escapeXml(item.word)}</tspan>${sep ? `<tspan fill="none" font-size="${fontSize}">${sep}</tspan>` : ''}`;
      }).join('');

      return `<text x="${width / 2}" y="${y}" text-anchor="middle" xml:space="preserve" font-family="${fontFam}" font-weight="900" font-size="${fontSize}" stroke="#000000" stroke-width="${strokeW}" stroke-linejoin="round" paint-order="stroke" filter="url(#capShadow)">${tspans}</text>`;
    }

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
