const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { runFfmpeg } = require('../engine/ffmpeg');
const { loadSettings } = require('../config/settingsStore');
const { createBrandedBackdropImage } = require('./broll');

/**
 * Gerador de Capas / Thumbnails de Alto CTR (Video360 Studio v2.4)
 * Produz capas dedicadas profissionais em:
 * - 9:16 (1080x1920 — Capa de Reels/TikTok/Shorts com safe zone 1:1 para o grid do Instagram)
 * - 16:9 (1280x720 — Capa de YouTube/LinkedIn com tipografia editorial de alto impacto)
 */

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function distillCtrHeadline(rawTitle = '', fallback = 'DESCUBRA AGORA') {
  const clean = String(rawTitle || fallback)
    .replace(/[^\w\sÀ-ÿ?!%+×$-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = clean.split(' ').filter(Boolean);
  if (words.length <= 5) return words.join(' ').toUpperCase();
  return words.slice(0, 5).join(' ').toUpperCase();
}

function wrapWordsIntoLines(text = '', maxCharsPerLine = 14, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if ((cur.length + 1 + w.length) <= maxCharsPerLine) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

async function resolveBaseBackground(project, projDir) {
  const tmpFrame = path.join(projDir, `_thumb_base_${Date.now()}.jpg`);

  // 1. Tenta extrair frame do MP4 renderizado no instante seguro da thumbnail
  //    (fim de janela de legenda completa; fallback 0.9s para renders antigos)
  const outputs = project.outputs || [];
  const chosenOut = outputs.find(o => !o.isDraft && o.format === '16:9')
    || outputs.find(o => !o.isDraft)
    || outputs[0];
  if (chosenOut?.fileName) {
    const mp4Path = path.join(projDir, chosenOut.fileName);
    if (fs.existsSync(mp4Path)) {
      try {
        const safeTimeSec = Number(chosenOut.thumbTimeSec) > 0 ? Number(chosenOut.thumbTimeSec) : 0.9;
        await runFfmpeg(['-y', '-ss', safeTimeSec.toFixed(2), '-i', mp4Path, '-vframes', '1', '-q:v', '2', tmpFrame]);
        if (fs.existsSync(tmpFrame) && fs.statSync(tmpFrame).size > 5000) {
          return { path: tmpFrame, cleanup: true };
        }
      } catch {}
    }
  }

  // 2. Fallback: imagem de capa original ou mídia customizada da Cena 1
  const sourceCover = path.join(projDir, 'source_cover.jpg');
  if (fs.existsSync(sourceCover)) return { path: sourceCover, cleanup: false };
  const sc0Media = project.blueprint?.scenes?.[0]?.customMediaPath;
  if (sc0Media && fs.existsSync(sc0Media) && /\.(jpg|jpeg|png|webp)$/i.test(sc0Media)) {
    return { path: sc0Media, cleanup: false };
  }

  // 3. Fallback: estúdio branded na paleta do cliente
  await createBrandedBackdropImage(tmpFrame, project.blueprint?.brand?.colors || ['#0052FF', '#0A0E17', '#00D2FF'], 1);
  return { path: tmpFrame, cleanup: true };
}

async function renderSingleCtrThumbnail({
  baseBgPath,
  outPath,
  width,
  height,
  ctrTitle,
  badge,
  brandName,
  brandHandle,
  brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
  brandLogoPath = null,
  isVertical = false
}) {
  const primary = brandColors[0] || '#0052FF';
  const accent = brandColors[2] || '#FACC15';
  const lines = wrapWordsIntoLines(ctrTitle, isVertical ? 13 : 15, 3);
  const fontSize = isVertical
    ? (lines.length >= 3 ? 98 : 112)
    : (lines.length >= 3 ? 86 : 98);
  const lineHeight = Math.round(fontSize * 1.12);

  // Centro seguro: no 9:16 fica na faixa 1:1 central (y=680..1240) para não cortar no grid do Instagram!
  const blockH = lines.length * lineHeight;
  const startY = isVertical
    ? Math.round((height / 2) - (blockH / 2) + fontSize * 0.72)
    : Math.round((height / 2) - (blockH / 2) + fontSize * 0.85);
  const textX = isVertical ? Math.round(width / 2) : 84;
  const textAnchor = isVertical ? 'middle' : 'start';

  const badgeText = escapeXml(String(badge || 'EXCLUSIVO').toUpperCase().slice(0, 22));
  const badgeW = Math.max(210, badgeText.length * 18 + 56);
  const badgeX = isVertical ? Math.round((width - badgeW) / 2) : 84;
  const badgeY = startY - fontSize - 68;

  const linesSvg = lines.map((line, i) => {
    const isHighlight = i === lines.length - 1;
    const fill = isHighlight ? accent : '#FFFFFF';
    const y = startY + i * lineHeight;
    return `<text x="${textX}" y="${y}" text-anchor="${textAnchor}" xml:space="preserve" font-family="Montserrat, Liberation Sans, sans-serif" font-weight="900" font-size="${fontSize}" fill="${fill}" filter="url(#shadow)">${escapeXml(line)}</text>`;
  }).join('\n');

  const safeGridHint = isVertical
    ? `<rect x="54" y="${badgeY - 46}" width="${width - 108}" height="${blockH + 220}" rx="34" fill="rgba(5,8,20,0.44)" stroke="${accent}" stroke-opacity="0.45" stroke-width="3"/>`
    : `<rect x="56" y="${badgeY - 26}" width="10" height="${blockH + 140}" rx="5" fill="${accent}"/>`;

  const svg = Buffer.from(`
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="scrim" x1="0%" y1="0%" x2="${isVertical ? '0%' : '100%'}" y2="${isVertical ? '100%' : '0%'}">
          <stop offset="0%" stop-color="#050814" stop-opacity="${isVertical ? '0.82' : '0.92'}"/>
          <stop offset="50%" stop-color="#050814" stop-opacity="${isVertical ? '0.52' : '0.68'}"/>
          <stop offset="100%" stop-color="#050814" stop-opacity="${isVertical ? '0.88' : '0.28'}"/>
        </linearGradient>
        <radialGradient id="glow" cx="${isVertical ? '50%' : '20%'}" cy="50%" r="55%">
          <stop offset="0%" stop-color="${primary}" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="${primary}" stop-opacity="0"/>
        </radialGradient>
        <filter id="shadow" x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.88"/>
        </filter>
      </defs>

      <rect width="100%" height="100%" fill="url(#scrim)"/>
      <rect width="100%" height="100%" fill="url(#glow)"/>
      ${safeGridHint}

      <!-- Kicker Pill -->
      <rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="48" rx="24" fill="${accent}"/>
      <text x="${badgeX + badgeW / 2}" y="${badgeY + 32}" text-anchor="middle" xml:space="preserve" font-family="Montserrat, Liberation Sans, sans-serif" font-weight="900" font-size="22" letter-spacing="2" fill="#060A14">${badgeText}</text>

      <!-- Título Ultra-CTR -->
      ${linesSvg}

      <!-- Assinatura de Marca -->
      <text x="${textX}" y="${isVertical ? startY + blockH + 42 : height - 46}" text-anchor="${textAnchor}" xml:space="preserve" font-family="Montserrat, Liberation Sans, sans-serif" font-weight="800" font-size="26" letter-spacing="1.5" fill="#E2E8F0" filter="url(#shadow)">${escapeXml(brandName || 'VIDEO360')}&#160;·&#160;${escapeXml(brandHandle || '')}</text>

      <!-- Moldura de acento sutil -->
      <rect x="16" y="16" width="${width - 32}" height="${height - 32}" rx="20" fill="none" stroke="${accent}" stroke-opacity="0.32" stroke-width="3"/>
    </svg>
  `);

  const composites = [{ input: svg, top: 0, left: 0 }];

  // Se houver Logo PNG do Brand Kit, aplica com nitidez no topo
  if (brandLogoPath && fs.existsSync(brandLogoPath)) {
    try {
      const logoBuf = await sharp(brandLogoPath)
        .resize({ width: isVertical ? 260 : 220, height: isVertical ? 88 : 74, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      const logoMeta = await sharp(logoBuf).metadata();
      const logoLeft = isVertical ? Math.round((width - (logoMeta.width || 180)) / 2) : (width - (logoMeta.width || 180) - 56);
      const logoTop = isVertical ? 140 : 44;
      composites.push({ input: logoBuf, left: Math.max(20, logoLeft), top: logoTop });
    } catch {}
  }

  await sharp(baseBgPath)
    .resize(width, height, { fit: 'cover', position: 'center' })
    .modulate({ saturation: 1.15, brightness: 0.85 })
    .composite(composites)
    .jpeg({ quality: 92 })
    .toFile(outPath);

  return outPath;
}

async function generateCtrThumbnailsForProject(project, projDir, customTitle = '') {
  const bp = project.blueprint || {};
  const savedBk = loadSettings().brandKit || {};
  const brandLogoPath = bp.brand?.logoPath || savedBk.logoPath || null;
  const brandColors = bp.brand?.colors || [savedBk.primaryColor || '#0052FF', '#0A0E17', savedBk.accentColor || '#00D2FF'];
  const brandName = bp.brand?.name || savedBk.name || 'Anauê Design';
  const brandHandle = bp.brand?.handle || savedBk.handle || '@anauedesign';

  const rawTitle = customTitle || bp.scenes?.[0]?.headline || project.title || 'DESTAQUE';
  const ctrTitle = distillCtrHeadline(rawTitle);
  const badge = bp.scenes?.[0]?.badge || 'DESTAQUE';

  const base = await resolveBaseBackground(project, projDir);
  try {
    const file9x16 = `thumbnail_ctr_9x16.jpg`;
    const file16x9 = `thumbnail_ctr_16x9.jpg`;
    const path9x16 = path.join(projDir, file9x16);
    const path16x9 = path.join(projDir, file16x9);

    await Promise.all([
      renderSingleCtrThumbnail({
        baseBgPath: base.path,
        outPath: path9x16,
        width: 1080,
        height: 1920,
        ctrTitle,
        badge,
        brandName,
        brandHandle,
        brandColors,
        brandLogoPath,
        isVertical: true
      }),
      renderSingleCtrThumbnail({
        baseBgPath: base.path,
        outPath: path16x9,
        width: 1280,
        height: 720,
        ctrTitle,
        badge,
        brandName,
        brandHandle,
        brandColors,
        brandLogoPath,
        isVertical: false
      })
    ]);

    return {
      ctrTitle,
      cover9x16: {
        fileName: file9x16,
        url: `/api/projects/${project.id}/files/${file9x16}`,
        width: 1080,
        height: 1920
      },
      cover16x9: {
        fileName: file16x9,
        url: `/api/projects/${project.id}/files/${file16x9}`,
        width: 1280,
        height: 720
      },
      generatedAt: new Date().toISOString()
    };
  } finally {
    if (base.cleanup && fs.existsSync(base.path)) {
      try { fs.unlinkSync(base.path); } catch {}
    }
  }
}

module.exports = {
  generateCtrThumbnailsForProject,
  distillCtrHeadline
};
