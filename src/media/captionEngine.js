const sharp = require('sharp');

/**
 * Motor de Overlays & Legendas Dinâmicas (SVG + Sharp -> PNG transparente)
 * Alinhado aos estilos editoriais do Social360 com Google Fonts reais e Safe Zones
 * para os 4 formatos (9:16, 16:9, 4:5, 1:1).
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
 * Divide a narração de uma cena em 2 ou 3 blocos curtos de legenda sincronizados no tempo.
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
    return { text, start, end };
  });
}

/**
 * Gera PNG transparente do cabeçalho + manchete + barra de progresso da cena (fixo durante a cena).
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
  const fs = require('fs');
  const hasLogo = Boolean(brandLogoPath && fs.existsSync(brandLogoPath));
  const isLandscape = width > height;
  const accent = brandColors[2] || brandColors[0] || '#00D2FF';
  const cleanBrand = escapeXml((brandName || 'VIDEO360').toUpperCase());
  const cleanHandle = escapeXml(brandHandle || '');
  const cleanBadge = escapeXml((badge || `CENA ${sceneIndex}`).toUpperCase());
  const padX = isLandscape ? 86 : 68;

  // Cores específicas por estilo visual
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
  let headSize = isLandscape ? 54 : (height >= 1600 ? 64 : 52);
  const headLines = wrapFullText(headline, maxChars);
  if (headLines.length > 3) headSize = Math.round(headSize * 0.84);
  const headLineH = Math.round(headSize * 1.18);

  const progressW = width - padX * 2;
  const filledW = Math.round((progressW / Math.max(1, totalScenes)) * sceneIndex);
  const topBarY = safeTop;
  const badgeY = topBarY + 52;
  const headStartY = badgeY + 94;

  const headSvg = headLines.map((line, i) => {
    const y = headStartY + i * headLineH;
    const align = (captionStyle === 'viral-hook' || captionStyle === 'luxury-gold') ? 'middle' : 'start';
    const xPos = align === 'middle' ? width / 2 : padX;
    return `<text x="${xPos}" y="${y}" text-anchor="${align}" font-family="${headFont}" font-weight="${headWeight}" font-size="${headSize}" fill="${headColor}" letter-spacing="-0.8" filter="url(#vShadow)">${escapeXml(captionStyle === 'hormozi-bold' ? line.toUpperCase() : line)}</text>`;
  }).join('');

  const badgeW = Math.min(360, Math.max(150, cleanBadge.length * 14 + 42));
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
          <feDropShadow dx="0" dy="4" stdDeviation="8" flood-color="#000000" flood-opacity="0.82" />
        </filter>
      </defs>

      <!-- Scrim editorial superior e inferior (deixa o centro do vídeo vivo!) -->
      <rect width="100%" height="100%" fill="url(#topScrim)" />

      <!-- Barra de progresso da história no topo (dentro da Safe Zone) -->
      <rect x="${padX}" y="${topBarY - 22}" width="${progressW}" height="6" rx="3" fill="#FFFFFF" fill-opacity="0.22" />
      <rect x="${padX}" y="${topBarY - 22}" width="${filledW}" height="6" rx="3" fill="${badgeBg === 'rgba(243, 226, 155, 0.22)' ? '#F3E29B' : badgeBg}" />

      <!-- Marca + Contador -->
      ${hasLogo && brandLogoPosition === 'top-left' ? '' : `<text x="${padX}" y="${topBarY + 14}" font-family="${FONT_SANS}" font-weight="800" font-size="20" fill="#FFFFFF" letter-spacing="2.2" filter="url(#vShadow)">${cleanBrand}</text>`}
      ${hasLogo && brandLogoPosition === 'top-right' ? '' : `<text x="${width - padX}" y="${topBarY + 14}" text-anchor="end" font-family="${FONT_SANS}" font-weight="700" font-size="18" fill="#E2E8F0" filter="url(#vShadow)">${String(sceneIndex).padStart(2, '0')} / ${String(totalScenes).padStart(2, '0')}</text>`}

      <!-- Badge da cena -->
      <rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="40" rx="20" fill="${badgeBg}" />
      <text x="${badgeX + badgeW / 2}" y="${badgeY + 26}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="800" font-size="16" fill="${badgeText}" letter-spacing="1.8">${cleanBadge}</text>

      <!-- Manchete principal da cena -->
      ${headSvg}

      <!-- Assinatura discreta acima da Safe Zone inferior -->
      ${cleanHandle ? `<text x="${width / 2}" y="${height - Math.max(48, safeBottom - 110)}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="700" font-size="20" fill="#FFFFFF" fill-opacity="0.88" letter-spacing="1" filter="url(#vShadow)">${cleanHandle}</text>` : ''}
    </svg>
  `);

  if (hasLogo) {
    try {
      const maxLogoH = isLandscape ? 46 : 52;
      const maxLogoW = isLandscape ? 230 : 210;
      const logoResized = await sharp(brandLogoPath)
        .resize(maxLogoW, maxLogoH, { fit: 'inside', withoutEnlargement: false })
        .png()
        .toBuffer();
      const meta = await sharp(logoResized).metadata();
      const lw = meta.width || 120;
      const lh = meta.height || maxLogoH;
      const left = brandLogoPosition === 'top-right' ? Math.max(padX, width - padX - lw) : padX;
      const top = Math.max(8, Math.round(topBarY - 6));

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
 * Gera PNG transparente de um bloco de legenda sincronizada (estilo dinâmico na área segura inferior).
 */
async function renderCaptionChunkOverlay({
  width,
  height,
  safeBottom,
  text,
  brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
  captionStyle = 'hormozi-bold'
}) {
  const isLandscape = width > height;
  const accent = brandColors[2] || brandColors[0] || '#00D2FF';
  const maxChars = isLandscape ? 38 : 22;
  const lines = wrapFullText(text, maxChars).slice(0, 3);

  const fontSize = isLandscape ? 42 : (height >= 1600 ? 52 : 44);
  const lineH = Math.round(fontSize * 1.24);
  const blockH = lines.length * lineH + 40;
  const boxBottom = height - safeBottom;
  const boxTop = boxBottom - blockH;

  let pillFill = 'rgba(7, 11, 22, 0.78)';
  let pillStroke = accent;
  let txtFill = '#FFFFFF';
  let highlightFill = '#FACC15';
  let fontFam = FONT_SANS;

  if (captionStyle === 'hormozi-bold') {
    pillFill = 'rgba(0, 0, 0, 0.82)';
    pillStroke = '#FACC15';
    highlightFill = '#FACC15';
  } else if (captionStyle === 'luxury-gold') {
    pillFill = 'rgba(20, 16, 12, 0.78)';
    pillStroke = '#F3E29B';
    highlightFill = '#F3E29B';
    fontFam = FONT_SERIF;
  } else if (captionStyle === 'news-alert') {
    pillFill = 'rgba(15, 15, 18, 0.88)';
    pillStroke = '#E11D48';
    highlightFill = '#FB7185';
  }

  const maxLineLen = Math.max(...lines.map(l => l.length), 10);
  const boxW = Math.min(width - 96, Math.max(360, Math.round(maxLineLen * fontSize * 0.62) + 72));
  const boxX = Math.round((width - boxW) / 2);

  const linesSvg = lines.map((line, idx) => {
    const y = boxTop + 20 + Math.round(fontSize * 0.92) + idx * lineH;
    const display = captionStyle === 'hormozi-bold' ? line.toUpperCase() : line;
    const words = display.split(' ');
    const lastIdx = words.length - 1;
    // Destaca a palavra-chave final de cada bloco para efeito dinâmico estilo CapCut/Hormozi
    if (words.length >= 2) {
      const headPart = words.slice(0, lastIdx).join(' ');
      const popWord = words[lastIdx];
      return `
        <text x="${width / 2}" y="${y}" text-anchor="middle" font-family="${fontFam}" font-weight="900" font-size="${fontSize}" filter="url(#capShadow)">
          <tspan fill="${txtFill}">${escapeXml(headPart)} </tspan><tspan fill="${highlightFill}">${escapeXml(popWord)}</tspan>
        </text>
      `;
    }
    return `<text x="${width / 2}" y="${y}" text-anchor="middle" font-family="${fontFam}" font-weight="900" font-size="${fontSize}" fill="${highlightFill}" filter="url(#capShadow)">${escapeXml(display)}</text>`;
  }).join('');

  const svg = Buffer.from(`
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="capShadow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#000000" flood-opacity="0.9" />
        </filter>
      </defs>
      <rect x="${boxX}" y="${boxTop}" width="${boxW}" height="${blockH}" rx="20" fill="${pillFill}" stroke="${pillStroke}" stroke-opacity="0.7" stroke-width="2" />
      ${linesSvg}
    </svg>
  `);

  if (hasLogo) {
    try {
      const maxLogoH = isLandscape ? 46 : 52;
      const maxLogoW = isLandscape ? 230 : 210;
      const logoResized = await sharp(brandLogoPath)
        .resize(maxLogoW, maxLogoH, { fit: 'inside', withoutEnlargement: false })
        .png()
        .toBuffer();
      const meta = await sharp(logoResized).metadata();
      const lw = meta.width || 120;
      const lh = meta.height || maxLogoH;
      const left = brandLogoPosition === 'top-right' ? Math.max(padX, width - padX - lw) : padX;
      const top = Math.max(8, Math.round(topBarY - 6));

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

module.exports = {
  splitNarrationIntoCaptionChunks,
  renderSceneChromeOverlay,
  renderCaptionChunkOverlay
};
