const fs = require('fs');
const sharp = require('sharp');
const { STYLE_THEMES } = require('../contracts/designTokens');
const {
  splitNarrationIntoCaptionChunks,
  splitNarrationIntoKaraokeSteps
} = require('../contracts/captionTimeline');
const {
  wrapHeadlineLines,
  wrapItemsBalanced,
  estimateTextWidth
} = require('../contracts/textLayout');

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
  return wrapHeadlineLines(text, maxChars);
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
  let headSize = s(isLandscape ? 54 : (height / sc >= 1600 ? 64 : 52));
  const headCharFactor = theme.uppercase ? 0.74 : 0.7;
  const maxChars = Math.max(
    14,
    Math.min(isLandscape ? 46 : 30, Math.floor((width - padX * 2) / (headSize * headCharFactor)))
  );
  const displayHeadline = theme.uppercase ? cleanHeadlineRaw.toUpperCase() : cleanHeadlineRaw;
  const headLines = displayHeadline ? wrapFullText(displayHeadline, maxChars) : [];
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
    return `<text x="${xPos}" y="${y}" text-anchor="${align}" font-family="${headFont}" font-weight="${headWeight}" font-size="${headSize}" fill="${headColor}" letter-spacing="${(-0.8 * sc).toFixed(2)}" filter="url(#vShadow)">${escapeXml(line)}</text>`;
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
  const maxChars = isLandscape ? 46 : 26;
  const fontSize = s(isLandscape ? 42 : (height / sc >= 1600 ? 52 : 44));
  const activeFontSize = Math.round(fontSize * 1.09);
  const lineH = Math.round(fontSize * 1.28);

  const isNoBox = Boolean(theme.noBox);
  const boxFill = theme.captionBoxBg || 'rgba(7, 11, 22, 0.80)';
  const boxStroke = accent;
  const spokenFill = theme.captionTextColor || (captionStyle === 'cinema-sub' ? '#FEF08A' : '#FFFFFF');
  const upcomingFill = isNoBox ? 'rgba(241, 245, 249, 0.78)' : 'rgba(226, 232, 240, 0.64)';
  const activePillBg = theme.activePillBg || accent;
  const activePillText = theme.activePillText || '#090D16';
  const blockFill = theme.captionTextColor || (captionStyle === 'cinema-sub' ? '#FEF08A' : '#FFFFFF');
  const isSerif = captionStyle === 'luxury-gold' || captionStyle === 'serif-float';
  const fontFam = isSerif ? FONT_SERIF : FONT_SANS;

  const wordList = Array.isArray(words) && words.length > 0
    ? words
    : String(text || '').trim().split(/\s+/).filter(Boolean);

  const upperMode = Boolean(theme.uppercase);
  const displayWords = wordList.map(w => (upperMode ? String(w).toUpperCase() : String(w)));
  const items = displayWords.map((word, idx) => ({ word, idx }));

  // Quebra balanceada idêntica à lógica do Remotion (sem palavras órfãs)
  const wrappedLines = wrapItemsBalanced(items, item => item.word, maxChars, {
    preferPunctuation: true,
    penalizeStopwords: true
  });

  const isKaraoke = activeWordIdx !== null && activeWordIdx !== undefined;
  const endActive = activeWordEndIdx !== null && activeWordEndIdx !== undefined ? activeWordEndIdx : activeWordIdx;
  const isActiveIdx = (idx) => isKaraoke && idx >= activeWordIdx && idx <= endActive;

  const gapW = Math.max(3, Math.round(fontSize * 0.36));
  const pillPadX = isNoBox ? 0 : Math.max(2, Math.round(fontSize * 0.3));
  const pillPadY = Math.max(1, Math.round(fontSize * 0.07));
  const strokeW = Math.max(2, Math.round(s(isNoBox ? 6 : 4)));

  const lineMetrics = wrappedLines.map((lineItems) => {
    const slots = lineItems.map((item) => {
      const active = isActiveIdx(item.idx);
      const fSize = active ? activeFontSize : fontSize;
      const textW = estimateTextWidth(item.word, fSize, isSerif);
      const slotW = textW + (active ? pillPadX * 2 : 0);
      return { item, active, fSize, slotW };
    });
    const totalW = slots.reduce((acc, sl) => acc + sl.slotW, 0) + gapW * Math.max(0, slots.length - 1);
    return { slots, totalW };
  });

  const maxLineWidth = Math.max(...lineMetrics.map(l => l.totalW), s(120));
  const blockH = wrappedLines.length * lineH + s(40);
  const boxBottom = height - safeBottom;
  const boxTop = boxBottom - blockH;
  const boxW = Math.min(width - s(64), Math.max(s(360), Math.ceil(maxLineWidth) + s(110)));
  const boxX = Math.round((width - boxW) / 2);

  const pillRects = [];
  const textNodes = [];

  lineMetrics.forEach((line, lineIdx) => {
    const y = boxTop + s(20) + Math.round(fontSize * 0.92) + lineIdx * lineH;
    let cursorX = (width - line.totalW) / 2;

    for (const slot of line.slots) {
      const centerX = cursorX + slot.slotW / 2;

      if (isKaraoke && slot.active && !isNoBox) {
        const pillTop = y - slot.fSize * 0.84 - pillPadY;
        const pillH = slot.fSize * 1.14 + pillPadY * 2;
        pillRects.push(`<rect x="${cursorX.toFixed(1)}" y="${pillTop.toFixed(1)}" width="${slot.slotW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="${s(12)}" fill="${activePillBg}" />`);
      }

      let fill = blockFill;
      if (isKaraoke) {
        if (slot.active) fill = activePillText;
        else if (slot.item.idx < activeWordIdx) fill = spokenFill;
        else fill = upcomingFill;
      }

      const isPillActive = isKaraoke && slot.active && !isNoBox;
      const strokeColor = theme.captionStrokeColor || '#000000';
      const strokeAttrs = isPillActive
        ? ''
        : `stroke="${strokeColor}" stroke-width="${strokeW}" stroke-linejoin="round" paint-order="stroke" filter="url(#capShadow)"`;

      textNodes.push(
        `<text x="${centerX.toFixed(1)}" y="${y}" text-anchor="middle" xml:space="preserve" font-family="${fontFam}" font-weight="900" font-size="${slot.fSize}" fill="${fill}" ${strokeAttrs}>${escapeXml(slot.item.word)}</text>`
      );

      cursorX += slot.slotW + gapW;
    }
  });

  const svg = Buffer.from(`
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="capShadow" x="-12%" y="-12%" width="124%" height="124%">
          <feDropShadow dx="0" dy="${s(4)}" stdDeviation="${s(8)}" flood-color="#000000" flood-opacity="0.92" />
        </filter>
      </defs>
      ${isNoBox ? '' : `<rect x="${boxX}" y="${boxTop}" width="${boxW}" height="${blockH}" rx="${s(24)}" fill="${boxFill}" stroke="${boxStroke}" stroke-opacity="0.45" stroke-width="${s(2)}" />`}
      ${pillRects.join('')}
      ${textNodes.join('')}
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
