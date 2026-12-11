const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { loadSettings } = require('../config/settingsStore');
const { selectBestBrollWithJev } = require('../director/jevDecider');
const { callVisionCriticJson } = require('../director/visualQa');

/**
 * Buscador de Mídia Agêntico por Cena (Video360 Studio v2.3)
 * - Upload Próprio + Pixabay HD + Pexels HD + IA Visual + Branded
 * - Curadoria Visual com Visão (1x3 Contact Sheet -> Vision Critic escolhe o melhor ou aciona IA se nota < 7)
 * - Multi-Cut automático (Pacing CapCut ~3s): seleciona 2º clipe complementar para cenas >= 5s
 */

async function downloadBufferWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 1000 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Monta uma folha de contato 1xN numerada (1, 2, 3) com thumbnails dos clipes candidatos
 * e pede ao Crítico de Visão para ranquear aderência temática real (0..10).
 * Se nenhum atingir >= 7, sugere acionar geração por IA com prompt refinado!
 */
async function curateBrollCandidatesWithVision(scene, candidates = [], getThumbUrl) {
  const top = candidates.slice(0, 3);
  if (top.length === 0) return null;

  const tileW = 320;
  const tileH = 220;
  const loaded = [];

  await Promise.all(top.map(async (cand, idx) => {
    const tUrl = getThumbUrl(cand);
    if (!tUrl) return;
    const buf = await downloadBufferWithTimeout(tUrl, 5500);
    if (!buf) return;
    try {
      const badgeSvg = Buffer.from(
        `<svg width="46" height="46" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="4" width="38" height="38" rx="10" fill="#FACC15"/><text x="23" y="31" font-family="sans-serif" font-weight="900" font-size="24" text-anchor="middle" fill="#090D16">${idx + 1}</text></svg>`
      );
      const tile = await sharp(buf)
        .resize(tileW, tileH, { fit: 'cover', position: 'center' })
        .composite([{ input: badgeSvg, left: 10, top: 10 }])
        .jpeg({ quality: 78 })
        .toBuffer();
      loaded.push({ idx, tile, cand });
    } catch {}
  }));

  if (loaded.length === 0) return null;
  loaded.sort((a, b) => a.idx - b.idx);

  const totalW = tileW * loaded.length;
  const stripBuf = await sharp({
    create: { width: totalW, height: tileH, channels: 3, background: { r: 8, g: 12, b: 24 } }
  })
    .composite(loaded.map((item, pos) => ({ input: item.tile, left: pos * tileW, top: 0 })))
    .jpeg({ quality: 80 })
    .toBuffer();

  const prompt = `You are a Senior Video Director curating stock B-Roll for one scene.
Scene Headline: "${scene.headline || ''}"
Scene Narration: "${scene.narration || ''}"
Requested Visual: "${scene.visualQuery || ''}"

Look at the ${loaded.length} numbered video frames (left to right: ${loaded.map(x => x.idx + 1).join(', ')}).
Evaluate thematic relevance to the narration, visual quality, and absence of ugly text/watermarks.
Respond ONLY in valid JSON:
{
  "bestNumber": 1,
  "bestScore": 8,
  "secondNumber": 2,
  "useAiImage": false,
  "improvedAiPrompt": "concise cinematic English prompt if useAiImage is true, else empty"
}
Set "useAiImage": true if ALL frames score below 7.5/10 (generic, off-topic, cliché, or poor visual fit).`;

  try {
    const res = await callVisionCriticJson({
      imgBase64: stripBuf.toString('base64'),
      prompt,
      timeoutMs: 14000
    });
    const parsed = res?.parsed;
    if (!parsed) return null;

    const bestScore = Number(parsed.bestScore) || 7;
    const bestNum = Number(parsed.bestNumber) || (loaded[0].idx + 1);
    const secondNum = Number(parsed.secondNumber) || 0;
    const bestObj = loaded.find(x => x.idx + 1 === bestNum) || loaded[0];
    const secondObj = loaded.find(x => x.idx + 1 === secondNum && x.idx !== bestObj.idx)
      || loaded.find(x => x.idx !== bestObj.idx)
      || null;

    const rejectForAi = Boolean(parsed.useAiImage) || bestScore < 7.5;
    console.log(`👁️ [Curadoria B-Roll] Cena ${scene.id || 1}: #${bestObj.idx + 1} (★${bestScore}/10 · aiFallback=${rejectForAi})`);
    return {
      best: bestObj.cand,
      second: secondObj ? secondObj.cand : null,
      bestScore,
      useAiImage: rejectForAi,
      improvedAiPrompt: String(parsed.improvedAiPrompt || '').trim()
    };
  } catch (err) {
    console.warn(`⚠️ [Curadoria B-Roll] Visão indisponível na cena ${scene.id || 1} (${err.message}), usando fallback rápido.`);
    return null;
  }
}

async function fetchPixabayVideo(query, destPath, apiKey, scene = {}, options = {}) {
  const { preferFastTiny = false, enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const cleanQ = String(query || 'modern business technology').replace(/[^\w\sÀ-ÿ-]/g, ' ').replace(/\s+/g, ' ').trim();
  const shortQ = cleanQ.split(' ').slice(0, 2).join(' ') || 'business';
  const queriesToTry = [cleanQ.slice(0, 95)];
  if (shortQ !== cleanQ && shortQ.length >= 3) queriesToTry.push(shortQ);

  let hits = [];
  for (const q of queriesToTry) {
    const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&per_page=6&safesearch=true`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Pixabay HTTP ${res.status}`);
    const data = await res.json();
    if (Array.isArray(data?.hits) && data.hits.length > 0) {
      hits = data.hits;
      break;
    }
  }

  if (hits.length === 0) throw new Error('Nenhum vídeo Pixabay encontrado');

  const getPixabayThumb = (h) => h?.videos?.small?.thumbnail
    || h?.videos?.tiny?.thumbnail
    || h?.videos?.medium?.thumbnail
    || (h?.picture_id ? `https://i.vimeocdn.com/video/${h.picture_id}_640x360.jpg` : null);

  let chosen = null;
  let secondaryCand = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, hits, getPixabayThumb);
    if (curated) {
      if (curated.useAiImage) {
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore
        };
      }
      chosen = curated.best;
      secondaryCand = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) {
    chosen = (await selectBestBrollWithJev(scene, hits)) || hits[0];
  }
  if (!secondaryCand && hits.length >= 2) {
    secondaryCand = hits.find(h => h.id !== chosen.id) || null;
  }

  const pickUrl = (item) => {
    const vMap = item?.videos || {};
    return preferFastTiny
      ? (vMap.small?.url || vMap.tiny?.url || vMap.medium?.url || vMap.large?.url)
      : (vMap.large?.url || vMap.medium?.url || vMap.small?.url || vMap.tiny?.url);
  };

  const videoUrl = pickUrl(chosen);
  if (!videoUrl) throw new Error('Sem link MP4 no Pixabay');

  const dlRes = await fetch(videoUrl);
  if (!dlRes.ok) throw new Error(`Download Pixabay HTTP ${dlRes.status}`);
  fs.writeFileSync(destPath, Buffer.from(await dlRes.arrayBuffer()));

  // Multi-Cut automático: baixa 2º clipe complementar em paralelo/sequência se cena for longa
  let secondaryVisual = null;
  if (wantSecondaryClip && secondaryCand && secondaryDestPath) {
    const secUrl = pickUrl(secondaryCand);
    if (secUrl) {
      try {
        const secBuf = await downloadBufferWithTimeout(secUrl, 12000);
        if (secBuf && secBuf.length > 20000) {
          fs.writeFileSync(secondaryDestPath, secBuf);
          secondaryVisual = { type: 'video', path: secondaryDestPath, source: 'pixabay-multicut' };
        }
      } catch {}
    }
  }

  const srcTag = visionScore
    ? `pixabay-vision ★${visionScore}`
    : (preferFastTiny ? 'pixabay-preview' : 'pixabay-hd');
  return { type: 'video', path: destPath, source: srcTag, visionScore, secondaryVisual };
}

async function fetchPexelsVideo(query, orientation = 'portrait', destPath, apiKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${orientation}&per_page=6&size=medium`;
  const res = await fetch(url, {
    headers: { 'Authorization': apiKey }
  });
  if (!res.ok) throw new Error(`Pexels HTTP ${res.status}`);
  const data = await res.json();
  const videos = data?.videos || [];
  if (videos.length === 0) throw new Error('Nenhum vídeo Pexels encontrado');

  let chosen = null;
  let secondaryCand = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, videos, (v) => v?.image || v?.video_pictures?.[0]?.picture || null);
    if (curated) {
      if (curated.useAiImage) {
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore
        };
      }
      chosen = curated.best;
      secondaryCand = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) {
    chosen = (await selectBestBrollWithJev(scene, videos)) || videos[0];
  }
  if (!secondaryCand && videos.length >= 2) {
    secondaryCand = videos.find(v => v.id !== chosen.id) || null;
  }

  const pickLink = (item) => {
    const files = (item?.video_files || [])
      .filter(f => f.file_type === 'video/mp4' && f.link)
      .sort((a, b) => Math.abs((a.width || 1080) - 1080) - Math.abs((b.width || 1080) - 1080));
    return files[0]?.link || null;
  };

  const primaryLink = pickLink(chosen);
  if (!primaryLink) throw new Error('Sem link MP4 no Pexels');

  const dlRes = await fetch(primaryLink);
  if (!dlRes.ok) throw new Error(`Download Pexels HTTP ${dlRes.status}`);
  fs.writeFileSync(destPath, Buffer.from(await dlRes.arrayBuffer()));

  let secondaryVisual = null;
  if (wantSecondaryClip && secondaryCand && secondaryDestPath) {
    const secLink = pickLink(secondaryCand);
    if (secLink) {
      try {
        const secBuf = await downloadBufferWithTimeout(secLink, 12000);
        if (secBuf && secBuf.length > 20000) {
          fs.writeFileSync(secondaryDestPath, secBuf);
          secondaryVisual = { type: 'video', path: secondaryDestPath, source: 'pexels-multicut' };
        }
      } catch {}
    }
  }

  return {
    type: 'video',
    path: destPath,
    source: visionScore ? `pexels-vision ★${visionScore}` : 'pexels-hd',
    visionScore,
    secondaryVisual
  };
}

/**
 * Helper genérico para baixar, validar e salvar foto HD (com suporte a Multi-Cut de 2ª foto).
 */
async function saveStockPhotoWithOptionalSecondary({
  primaryUrl,
  secondaryUrl,
  destPath,
  secondaryDestPath,
  sourceTag,
  visionScore = null
}) {
  const buf = await downloadBufferWithTimeout(primaryUrl, 10000);
  if (!buf || buf.length < 5000) throw new Error('Foto stock vazia ou indisponível');
  await sharp(buf).jpeg({ quality: 91 }).toFile(destPath);

  let secondaryVisual = null;
  if (secondaryUrl && secondaryDestPath) {
    try {
      const secBuf = await downloadBufferWithTimeout(secondaryUrl, 9000);
      if (secBuf && secBuf.length > 5000) {
        await sharp(secBuf).jpeg({ quality: 90 }).toFile(secondaryDestPath);
        secondaryVisual = { type: 'image', path: secondaryDestPath, source: `${sourceTag}-multicut` };
      }
    } catch {}
  }

  return {
    type: 'image',
    path: destPath,
    source: visionScore ? `${sourceTag}-vision ★${visionScore}` : sourceTag,
    visionScore,
    secondaryVisual
  };
}

/**
 * Unsplash Editorial Photos API (grátis em unsplash.com/developers — fotos editoriais nível Canva/Apple).
 */
async function fetchUnsplashPhoto(query, destPath, accessKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const cleanQ = String(query || 'modern business technology').replace(/[^\w\sÀ-ÿ-]/g, ' ').replace(/\s+/g, ' ').trim();
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(cleanQ.slice(0, 90))}&per_page=6&content_filter=high`;
  const res = await fetch(url, {
    headers: { 'Authorization': `Client-ID ${accessKey}`, 'Accept-Version': 'v1' }
  });
  if (!res.ok) throw new Error(`Unsplash HTTP ${res.status}`);
  const data = await res.json();
  const photos = Array.isArray(data?.results) ? data.results.filter(p => p?.urls?.regular) : [];
  if (photos.length === 0) throw new Error('Nenhuma foto Unsplash encontrada');

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, photos, p => p?.urls?.small || p?.urls?.thumb);
    if (curated) {
      if (curated.useAiImage) {
        return { type: 'reject_for_ai', improvedAiPrompt: curated.improvedAiPrompt || query, visionScore: curated.bestScore };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = photos[0];
  if (!secondary && photos.length >= 2) secondary = photos.find(p => p.id !== chosen.id) || null;

  // Dispara trigger de download conforme diretriz oficial da API Unsplash (não bloqueante)
  if (chosen.links?.download_location) {
    fetch(chosen.links.download_location, { headers: { 'Authorization': `Client-ID ${accessKey}` } }).catch(() => {});
  }

  return await saveStockPhotoWithOptionalSecondary({
    primaryUrl: chosen.urls.regular || chosen.urls.full,
    secondaryUrl: wantSecondaryClip && secondary ? (secondary.urls.regular || secondary.urls.full) : null,
    destPath,
    secondaryDestPath,
    sourceTag: 'unsplash-2.5d',
    visionScore
  });
}

/**
 * Pixabay Photos API (usa a MESMA chave PIXABAY_API_KEY já configurada — milhões de fotos HD!).
 */
async function fetchPixabayPhoto(query, destPath, apiKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const cleanQ = String(query || 'modern business technology').replace(/[^\w\sÀ-ÿ-]/g, ' ').replace(/\s+/g, ' ').trim();
  const shortQ = cleanQ.split(' ').slice(0, 3).join(' ') || 'business';
  const queriesToTry = [cleanQ.slice(0, 90)];
  if (shortQ !== cleanQ && shortQ.length >= 3) queriesToTry.push(shortQ);

  let hits = [];
  for (const q of queriesToTry) {
    const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&image_type=photo&per_page=6&safesearch=true&min_width=900`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Pixabay Photos HTTP ${res.status}`);
    const data = await res.json();
    if (Array.isArray(data?.hits) && data.hits.length > 0) {
      hits = data.hits.filter(h => h.largeImageURL || h.webformatURL);
      if (hits.length > 0) break;
    }
  }
  if (hits.length === 0) throw new Error('Nenhuma foto Pixabay encontrada');

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, hits, h => h?.webformatURL || h?.previewURL);
    if (curated) {
      if (curated.useAiImage) {
        return { type: 'reject_for_ai', improvedAiPrompt: curated.improvedAiPrompt || query, visionScore: curated.bestScore };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = hits[0];
  if (!secondary && hits.length >= 2) secondary = hits.find(h => h.id !== chosen.id) || null;

  return await saveStockPhotoWithOptionalSecondary({
    primaryUrl: chosen.largeImageURL || chosen.webformatURL,
    secondaryUrl: wantSecondaryClip && secondary ? (secondary.largeImageURL || secondary.webformatURL) : null,
    destPath,
    secondaryDestPath,
    sourceTag: 'pixabay-photo-2.5d',
    visionScore
  });
}

/**
 * Pexels Photos API (usa a mesma chave PEXELS_API_KEY, se configurada).
 */
async function fetchPexelsPhoto(query, destPath, apiKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(String(query || 'business').slice(0, 90))}&per_page=6`;
  const res = await fetch(url, { headers: { 'Authorization': apiKey } });
  if (!res.ok) throw new Error(`Pexels Photos HTTP ${res.status}`);
  const data = await res.json();
  const photos = Array.isArray(data?.photos) ? data.photos.filter(p => p?.src?.large || p?.src?.large2x) : [];
  if (photos.length === 0) throw new Error('Nenhuma foto Pexels encontrada');

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, photos, p => p?.src?.medium || p?.src?.small);
    if (curated) {
      if (curated.useAiImage) {
        return { type: 'reject_for_ai', improvedAiPrompt: curated.improvedAiPrompt || query, visionScore: curated.bestScore };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = photos[0];
  if (!secondary && photos.length >= 2) secondary = photos.find(p => p.id !== chosen.id) || null;

  return await saveStockPhotoWithOptionalSecondary({
    primaryUrl: chosen.src.large2x || chosen.src.large,
    secondaryUrl: wantSecondaryClip && secondary ? (secondary.src.large2x || secondary.src.large) : null,
    destPath,
    secondaryDestPath,
    sourceTag: 'pexels-photo-2.5d',
    visionScore
  });
}

/**
 * Wikimedia Commons Photos API (100% gratuito, SEM chave de API — ideal para ciência, lugares reais, tecnologia e história).
 */
async function fetchWikimediaCommonsPhoto(query, destPath, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const cleanQ = String(query || 'technology').replace(/[^\w\sÀ-ÿ-]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ');
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(cleanQ + ' filetype:bitmap')}&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280&format=json`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Video360Studio/2.5 (https://video360.anauedesign.com.br)' }
  });
  if (!res.ok) throw new Error(`Wikimedia HTTP ${res.status}`);
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {});
  const candidates = pages
    .map(p => {
      const info = p?.imageinfo?.[0];
      if (!info) return null;
      const title = String(p.title || '');
      if (info.mime !== 'image/jpeg') return null;
      if ((info.width || 0) < 800 || (info.height || 0) < 500) return null;
      if (/logo|icon|map|chart|diagram|flag|coat_of_arms|signature/i.test(title)) return null;
      return { id: p.pageid, title, thumbUrl: info.thumburl || info.url, fullUrl: info.thumburl || info.url };
    })
    .filter(Boolean);

  if (candidates.length === 0) throw new Error('Nenhuma foto Wikimedia adequada');

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, candidates, c => c.thumbUrl);
    if (curated) {
      if (curated.useAiImage) {
        return { type: 'reject_for_ai', improvedAiPrompt: curated.improvedAiPrompt || query, visionScore: curated.bestScore };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = candidates[0];
  if (!secondary && candidates.length >= 2) secondary = candidates.find(c => c.id !== chosen.id) || null;

  return await saveStockPhotoWithOptionalSecondary({
    primaryUrl: chosen.fullUrl,
    secondaryUrl: wantSecondaryClip && secondary ? secondary.fullUrl : null,
    destPath,
    secondaryDestPath,
    sourceTag: 'wikimedia-2.5d',
    visionScore
  });
}

/**
 * Resolve dimensões nativas por formato de vídeo para evitar cortes indesejados em imagens IA.
 */
function resolveAiFormatDimensions(primaryFormat = '9:16') {
  if (primaryFormat === '16:9') {
    return { width: 1344, height: 768, aspect: '16:9', openaiSize: '1792x1024', framing: 'widescreen 16:9 cinematic composition' };
  }
  if (primaryFormat === '4:5') {
    return { width: 896, height: 1120, aspect: '3:4', openaiSize: '1024x1792', framing: 'vertical 4:5 editorial portrait composition' };
  }
  if (primaryFormat === '1:1') {
    return { width: 1024, height: 1024, aspect: '1:1', openaiSize: '1024x1024', framing: 'balanced square 1:1 composition' };
  }
  return { width: 768, height: 1344, aspect: '9:16', openaiSize: '1024x1792', framing: 'vertical 9:16 portrait composition with clean breathing room at top and bottom' };
}

/**
 * Direção de Arte Unificada pela LLM: injeta clima do Color Grading, harmonia da paleta da marca
 * e enquadramento nativo do formato para que todas as cenas geradas por IA pareçam da mesma campanha!
 */
function buildArtDirectorPrompt(query, artContext = {}) {
  const { primaryFormat = '9:16', colorGrade = 'auto', captionStyle = 'hormozi-bold', brandColors = [] } = artContext;
  const dims = resolveAiFormatDimensions(primaryFormat);
  const styleDefaultMap = {
    'hormozi-bold': 'teal-orange',
    'editorial-clean': 'editorial-moody',
    'news-alert': 'clean-corporate',
    'luxury-gold': 'luxury-warm',
    'viral-hook': 'teal-orange'
  };
  const grade = (!colorGrade || colorGrade === 'auto') ? (styleDefaultMap[captionStyle] || 'teal-orange') : colorGrade;
  const moodDirections = {
    'teal-orange': 'cinematic anamorphic teal shadows and warm amber highlights, dramatic rim lighting',
    'editorial-moody': 'dark moody editorial studio atmosphere, deep slate shadows, sleek high-contrast lighting',
    'clean-corporate': 'crisp modern architectural lighting, sleek executive aesthetic, ultra-sharp depth of field',
    'luxury-warm': 'warm golden-hour luxury editorial photography, refined champagne highlights, rich tactile textures',
    none: 'natural photorealistic studio lighting, authentic colors'
  };
  const moodStr = moodDirections[grade] || moodDirections['teal-orange'];
  const accentHint = brandColors?.[2] || brandColors?.[0] ? `, subtle ambient accent light harmony` : '';
  return `${query}, ${dims.framing}, ${moodStr}${accentHint}, shot on 35mm cinema lens, photorealistic editorial campaign photography, ultra-detailed 8k, zero text, no letters, no words, no numbers, no logos, no watermark`;
}

async function fetchNvidiaFluxImage(query, destPath, apiKey, variant = 'flux.1-dev', seed = 0, artContext = {}) {
  const isSchnell = variant === 'flux.1-schnell';
  const invokeUrl = isSchnell
    ? 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell'
    : 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev';

  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const prompt = buildArtDirectorPrompt(query, artContext);
  const body = isSchnell
    ? { prompt, width: dims.width, height: dims.height, seed: seed % 100000, steps: 4 }
    : { prompt, mode: 'base', cfg_scale: 3.5, width: dims.width, height: dims.height, seed: seed % 100000, steps: 28, samples: 1 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 34000);
  try {
    const res = await fetch(invokeUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.detail || data?.message || `NVIDIA Image HTTP ${res.status}`);
    const b64 = data?.artifacts?.[0]?.base64 || data?.image;
    if (!b64) throw new Error('NVIDIA NIM não retornou imagem base64');
    const buf = Buffer.from(b64, 'base64');
    await sharp(buf).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: `nvidia-${variant}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Geração Nativa de Imagem via OpenRouter Multimodal (ex: google/gemini-2.5-flash-image-preview).
 * Permite gerar imagens sob medida usando a mesma chave OpenRouter (sk-or-...) da LLM!
 */
async function fetchOpenRouterImage(query, destPath, apiKey, artContext = {}) {
  const prompt = buildArtDirectorPrompt(query, artContext);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.BASE_URL || 'https://video360.anauedesign.com.br',
        'X-Title': 'Video360 Studio'
      },
      body: JSON.stringify({
        model: 'google/gemini-2.5-flash-image-preview',
        modalities: ['image', 'text'],
        messages: [{ role: 'user', content: `Generate a high-resolution image with NO text or letters: ${prompt}` }]
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `OpenRouter Image HTTP ${res.status}`);

    const msg = data?.choices?.[0]?.message || {};
    let imgUrlOrData = msg.images?.[0]?.image_url?.url || msg.images?.[0]?.url || '';
    if (!imgUrlOrData && Array.isArray(msg.content)) {
      const imgPart = msg.content.find(c => c?.type === 'image_url' && c?.image_url?.url);
      if (imgPart) imgUrlOrData = imgPart.image_url.url;
    }
    if (!imgUrlOrData && typeof msg.content === 'string') {
      const m = msg.content.match(/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+/);
      if (m) imgUrlOrData = m[0];
    }
    if (!imgUrlOrData) throw new Error('OpenRouter não retornou imagem na resposta');

    let buf;
    if (imgUrlOrData.startsWith('data:image')) {
      const b64 = imgUrlOrData.split(',')[1];
      buf = Buffer.from(b64, 'base64');
    } else if (imgUrlOrData.startsWith('http')) {
      buf = await downloadBufferWithTimeout(imgUrlOrData, 15000);
    }
    if (!buf || buf.length < 5000) throw new Error('Imagem OpenRouter inválida');
    await sharp(buf).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: 'openrouter-llm-image' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Geração Nativa de Imagem via Google Gemini Multimodal (gemini-2.5-flash-image — funciona com chave Gemini padrão AIza...).
 */
async function fetchGeminiNativeImage(query, destPath, apiKey, artContext = {}) {
  const prompt = buildArtDirectorPrompt(query, artContext);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `Generate a photorealistic image with zero text: ${prompt}` }] }],
        generationConfig: { responseModalities: ['IMAGE'] }
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Gemini Image HTTP ${res.status}`);
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find(p => p?.inlineData?.data || p?.inline_data?.data);
    const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
    if (!b64) throw new Error('Gemini Native Image não retornou base64');
    await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: 'gemini-llm-image' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleImagen(query, destPath, apiKey, artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: buildArtDirectorPrompt(query, artContext) }],
        parameters: { sampleCount: 1, aspectRatio: dims.aspect }
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Imagen HTTP ${res.status}`);
    const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) throw new Error('Google Imagen 3 não retornou base64');
    await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: 'google-imagen-3' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenAiImage(query, destPath, apiKey, artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'dall-e-3',
        prompt: buildArtDirectorPrompt(query, artContext),
        n: 1,
        size: dims.openaiSize,
        response_format: 'b64_json'
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `OpenAI Image HTTP ${res.status}`);
    const b64 = data?.data?.[0]?.b64_json;
    if (!b64) throw new Error('OpenAI Image não retornou base64');
    await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: 'openai-dalle3' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPollinationsImage(query, destPath, seed = 101, model = 'flux', artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const prompt = buildArtDirectorPrompt(query, artContext);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${dims.width}&height=${dims.height}&seed=${seed}&nologo=true&model=${encodeURIComponent(model)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Pollinations (${model}) HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 6000) throw new Error('Imagem IA vazia');
    await sharp(buf).jpeg({ quality: 90 }).toFile(destPath);
    return { type: 'image', path: destPath, source: `ai-${model}` };
  } finally {
    clearTimeout(timer);
  }
}

function resolveInheritedImageKeys() {
  const s = loadSettings();
  const llm = s.llm || {};
  const jev = s.jev || {};
  const tts = s.tts || {};

  const nvidiaKey = (llm.apiKey && (llm.provider === 'nvidia' || llm.apiKey.startsWith('nvapi-')))
    ? llm.apiKey.trim()
    : (process.env.NVIDIA_API_KEY || '').trim();

  const geminiKey = (llm.apiKey && (llm.provider === 'gemini' || llm.apiKey.startsWith('AIza')))
    ? llm.apiKey.trim()
    : (process.env.GEMINI_API_KEY || '').trim();

  const openrouterKey = (llm.apiKey && (llm.provider === 'openrouter' || llm.apiKey.startsWith('sk-or-')))
    ? llm.apiKey.trim()
    : ((jev.apiKey && jev.apiKey.startsWith('sk-or-')) ? jev.apiKey.trim() : (process.env.OPENROUTER_API_KEY || '').trim());

  const openaiKey = tts.openaiApiKey
    || ((llm.apiKey && (llm.provider === 'openai' || (llm.apiKey.startsWith('sk-') && !llm.apiKey.startsWith('sk-or-') && !llm.apiKey.startsWith('sk-ant-')))) ? llm.apiKey.trim() : '')
    || (process.env.OPENAI_API_KEY || '').trim();

  return { nvidiaKey, geminiKey, openrouterKey, openaiKey };
}

/**
 * Executa a cascata de geração de imagem IA conforme o motor escolhido (com Direção de Arte e proporção nativa).
 */
async function generateAiSceneImageWithCascade(query, destPath, seed = 101, preferredProvider = 'auto', artContext = {}) {
  const keys = resolveInheritedImageKeys();
  const pref = (preferredProvider || 'auto').toLowerCase();
  if (pref === 'none') return null;

  const attempts = [];
  if (pref === 'nvidia-flux') {
    if (keys.nvidiaKey) attempts.push(() => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'flux.1-dev', seed, artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  } else if (pref === 'nvidia-schnell') {
    if (keys.nvidiaKey) attempts.push(() => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'flux.1-schnell', seed, artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
  } else if (pref === 'openrouter-image') {
    if (keys.openrouterKey) attempts.push(() => fetchOpenRouterImage(query, destPath, keys.openrouterKey, artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  } else if (pref === 'gemini-image' || pref === 'google-imagen') {
    if (keys.geminiKey) {
      attempts.push(() => fetchGeminiNativeImage(query, destPath, keys.geminiKey, artContext));
      attempts.push(() => fetchGoogleImagen(query, destPath, keys.geminiKey, artContext));
    }
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  } else if (pref === 'openai-image') {
    if (keys.openaiKey) attempts.push(() => fetchOpenAiImage(query, destPath, keys.openaiKey, artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  } else if (pref === 'pollinations-turbo') {
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  } else if (pref === 'pollinations-flux') {
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
  } else {
    // 'auto' — cascata inteligente: GPUs dedicadas/LLM Multimodal da chave ativa -> Pollinations Flux -> Turbo
    if (keys.nvidiaKey) attempts.push(() => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'flux.1-dev', seed, artContext));
    if (keys.geminiKey) {
      attempts.push(() => fetchGeminiNativeImage(query, destPath, keys.geminiKey, artContext));
      attempts.push(() => fetchGoogleImagen(query, destPath, keys.geminiKey, artContext));
    }
    if (keys.openrouterKey) attempts.push(() => fetchOpenRouterImage(query, destPath, keys.openrouterKey, artContext));
    if (keys.openaiKey) attempts.push(() => fetchOpenAiImage(query, destPath, keys.openaiKey, artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
  }

  let lastErr = null;
  for (const run of attempts) {
    try {
      return await run();
    } catch (err) {
      lastErr = err;
      console.warn(`⚠️ [IA Visual] Tentativa falhou (${err.message}). Tentando próximo motor na cascata...`);
    }
  }
  throw lastErr || new Error('Todos os motores de imagem IA falharam.');
}

async function createBrandedBackdropImage(destPath, colors = ['#0052FF', '#0A0E17', '#00D2FF'], sceneIdx = 1) {
  const c0 = colors[0] || '#0052FF';
  const c2 = colors[2] || colors[0] || '#00D2FF';
  const cx1 = 20 + ((sceneIdx * 19) % 65);
  const cy1 = 22 + ((sceneIdx * 17) % 55);
  const cx2 = 82 - ((sceneIdx * 13) % 55);
  const cy2 = 78 - ((sceneIdx * 15) % 45);

  const svg = Buffer.from(`
    <svg width="1440" height="1440" viewBox="0 0 1440 1440" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#050814" />
          <stop offset="50%" stop-color="#0B1328" />
          <stop offset="100%" stop-color="#0F1B38" />
        </linearGradient>
        <radialGradient id="g1" cx="${cx1}%" cy="${cy1}%" r="55%">
          <stop offset="0%" stop-color="${c2}" stop-opacity="0.45" />
          <stop offset="100%" stop-color="${c2}" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="g2" cx="${cx2}%" cy="${cy2}%" r="55%">
          <stop offset="0%" stop-color="${c0}" stop-opacity="0.42" />
          <stop offset="100%" stop-color="${c0}" stop-opacity="0" />
        </radialGradient>
        <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
          <circle cx="24" cy="24" r="1.4" fill="#ffffff" fill-opacity="0.07" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#bg)" />
      <rect width="100%" height="100%" fill="url(#grid)" />
      <rect width="100%" height="100%" fill="url(#g1)" />
      <rect width="100%" height="100%" fill="url(#g2)" />
      <line x1="0" y1="${340 + sceneIdx * 70}" x2="1440" y2="${520 + sceneIdx * 50}" stroke="${c2}" stroke-opacity="0.18" stroke-width="2" />
    </svg>
  `);

  await sharp(svg).jpeg({ quality: 92 }).toFile(destPath);
  return { type: 'image', path: destPath, source: 'branded-studio' };
}

/**
 * Resolve e baixa/gera a mídia visual de uma cena específica.
 */
async function resolveSceneVisual(scene, workDir, options = {}) {
  const savedMedia = loadSettings().media || {};
  const {
    brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
    sourceImagePath = null,
    useAiVisuals = savedMedia.useAiVisuals !== false,
    pixabayApiKey = savedMedia.pixabayApiKey || process.env.PIXABAY_API_KEY,
    pexelsApiKey = savedMedia.pexelsApiKey || process.env.PEXELS_API_KEY,
    unsplashAccessKey = savedMedia.unsplashAccessKey || process.env.UNSPLASH_ACCESS_KEY,
    mediaStrategy = 'smart', // 'smart' | 'photo-ai-25d' | 'ai-only' | 'video-first'
    primaryFormat = '9:16',
    colorGrade = 'auto',
    captionStyle = 'hormozi-bold',
    projectSeed = 4200,
    preferFastTiny = false,
    enableVisionCuration = false,
    wantSecondaryClip = false
  } = options;
  const artContext = { primaryFormat, colorGrade, captionStyle, brandColors };

  const idx = scene.id || 1;
  const imgDest = path.join(workDir, `scene_${idx}_visual.jpg`);
  const secImgDest = path.join(workDir, `scene_${idx}_visual_b.jpg`);
  const vidDest = path.join(workDir, `scene_${idx}_broll.mp4`);
  const secVidDest = path.join(workDir, `scene_${idx}_broll_b.mp4`);
  let aiQueryOverride = null;

  // 0. Mídia própria enviada pelo usuário para esta cena (prioridade absoluta!)
  if (scene.customMediaPath && fs.existsSync(scene.customMediaPath)) {
    const isVid = scene.customMediaType === 'video' || /\.(mp4|mov|webm|mkv)$/i.test(scene.customMediaPath);
    if (isVid) {
      fs.copyFileSync(scene.customMediaPath, vidDest);
      return { type: 'video', path: vidDest, source: 'user-upload-video' };
    }
    await sharp(scene.customMediaPath).jpeg({ quality: 92 }).toFile(imgDest);
    return { type: 'image', path: imgDest, source: 'user-upload-image' };
  }

  // 1. Se a cena 1 (hook) recebeu uma imagem de capa real do Social360 / usuário
  if (idx === 1 && sourceImagePath && fs.existsSync(sourceImagePath)) {
    fs.copyFileSync(sourceImagePath, imgDest);
    return { type: 'image', path: imgDest, source: 'source-cover' };
  }

  const query = scene.visualQuery || 'modern business technology';
  const sceneMode = scene.visualMode || 'auto';
  const skipVideos = mediaStrategy === 'photo-ai-25d' || mediaStrategy === 'ai-only' || sceneMode === 'ai_image' || sceneMode === 'stock_photo' || sceneMode === 'source_image';
  const skipPhotos = mediaStrategy === 'ai-only' || sceneMode === 'ai_image' || sceneMode === 'source_image';
  const videoVisionGate = enableVisionCuration && mediaStrategy !== 'video-first';

  // NÍVEL 1: Stock Vídeos HD (Pixabay Video -> Pexels Video) com Vision Relevance Gate
  if (!skipVideos) {
    let videoRejectedByVision = false;
    if (pixabayApiKey) {
      try {
        const pxRes = await fetchPixabayVideo(query, vidDest, pixabayApiKey, scene, {
          preferFastTiny,
          enableVisionCuration: videoVisionGate,
          wantSecondaryClip,
          secondaryDestPath: secVidDest
        });
        if (pxRes.type === 'reject_for_ai') {
          videoRejectedByVision = true;
          aiQueryOverride = pxRes.improvedAiPrompt;
          console.log(`📸 [Cascata Visual] Cena ${idx}: Vídeo Pixabay reprovado (★${pxRes.visionScore}/10) → buscando Foto Stock HD / IA 2.5D!`);
        } else {
          return pxRes;
        }
      } catch (err) {
        console.warn(`⚠️ [B-Roll] Pixabay Video falhou na cena ${idx} (${err.message}).`);
      }
    }

    if (!videoRejectedByVision && pexelsApiKey) {
      try {
        const peRes = await fetchPexelsVideo(query, 'portrait', vidDest, pexelsApiKey, scene, {
          enableVisionCuration: videoVisionGate,
          wantSecondaryClip,
          secondaryDestPath: secVidDest
        });
        if (peRes.type === 'reject_for_ai') {
          aiQueryOverride = peRes.improvedAiPrompt;
          console.log(`📸 [Cascata Visual] Cena ${idx}: Vídeo Pexels reprovado (★${peRes.visionScore}/10) → buscando Foto Stock HD / IA 2.5D!`);
        } else {
          return peRes;
        }
      } catch (err) {
        console.warn(`⚠️ [B-Roll] Pexels Video falhou na cena ${idx} (${err.message}).`);
      }
    }
  }

  // NÍVEL 2: Stock Fotos HD Editoriais + Animação 2.5D (Unsplash -> Pixabay Photos -> Pexels Photos)
  // Nota: Wikimedia entra apenas APÓS a IA Visual para nunca furar a fila da geração sob medida pela LLM!
  if (!skipPhotos) {
    const photoQuery = aiQueryOverride || query;
    const photoOpts = {
      enableVisionCuration,
      wantSecondaryClip,
      secondaryDestPath: secImgDest
    };

    const photoProviders = [];
    if (unsplashAccessKey) photoProviders.push({ name: 'Unsplash', run: () => fetchUnsplashPhoto(photoQuery, imgDest, unsplashAccessKey, scene, photoOpts) });
    if (pixabayApiKey) photoProviders.push({ name: 'Pixabay Photos', run: () => fetchPixabayPhoto(photoQuery, imgDest, pixabayApiKey, scene, photoOpts) });
    if (pexelsApiKey) photoProviders.push({ name: 'Pexels Photos', run: () => fetchPexelsPhoto(photoQuery, imgDest, pexelsApiKey, scene, photoOpts) });

    for (const prov of photoProviders) {
      try {
        const phRes = await prov.run();
        if (phRes.type === 'reject_for_ai') {
          aiQueryOverride = phRes.improvedAiPrompt || photoQuery;
          console.log(`🎨 [Cascata Visual] Cena ${idx}: Foto ${prov.name} reprovada (★${phRes.visionScore}/10 < 7.5) → gerando cena sob medida com IA Visual!`);
          break; // Pula direto para IA Visual sob medida dirigida pela LLM
        }
        return phRes;
      } catch (err) {
        console.warn(`⚠️ [Foto Stock] ${prov.name} falhou na cena ${idx} (${err.message}).`);
      }
    }
  }

  // NÍVEL 3: Imagem conceitual dirigida pela LLM + Animação 2.5D (NVIDIA FLUX / Gemini Image / OpenRouter Image / DALL-E 3 / Pollinations)
  const aiProvider = savedMedia.aiVisualProvider || (useAiVisuals ? 'auto' : 'none');
  if (useAiVisuals && aiProvider !== 'none' && sceneMode !== 'source_image') {
    try {
      const seed1 = (Number(projectSeed) || 4200) + idx * 73;
      const aiRes = await generateAiSceneImageWithCascade(
        aiQueryOverride || query,
        imgDest,
        seed1,
        aiProvider,
        artContext
      );
      if (aiRes) {
        aiRes.source = aiQueryOverride ? `${aiRes.source} (direção-llm 2.5D)` : `${aiRes.source} (2.5D)`;
        // Se estratégia for ai-only e cena longa (Multi-Cut), gera 2º ângulo complementar com mesmo seed de campanha!
        if (wantSecondaryClip && mediaStrategy === 'ai-only') {
          try {
            const secAi = await generateAiSceneImageWithCascade(
              `${aiQueryOverride || query}, alternative camera angle wide shot`,
              secImgDest,
              seed1 + 19,
              aiProvider,
              artContext
            );
            if (secAi) aiRes.secondaryVisual = { type: 'image', path: secImgDest, source: `${secAi.source}-multicut` };
          } catch {}
        }
      }
      return aiRes;
    } catch (err) {
      console.warn(`⚠️ [B-Roll] IA Visual falhou na cena ${idx} (${err.message}). Tentando fallback Wikimedia / Marca.`);
    }
  }

  // NÍVEL 3B: Fallback Stock Foto gratuito sem chave (Wikimedia Commons) caso IA Visual esteja desativada ou indisponível
  if (!skipPhotos) {
    try {
      const wmRes = await fetchWikimediaCommonsPhoto(aiQueryOverride || query, imgDest, scene, {
        enableVisionCuration: false,
        wantSecondaryClip,
        secondaryDestPath: secImgDest
      });
      if (wmRes && wmRes.type === 'image') return wmRes;
    } catch {}
  }

  // 4. Se existir sourceImagePath (ex: imagem do pacote Social360), reaproveita nas cenas se falhou download externo
  if (sourceImagePath && fs.existsSync(sourceImagePath)) {
    fs.copyFileSync(sourceImagePath, imgDest);
    return { type: 'image', path: imgDest, source: 'source-image' };
  }

  // 5. Fallback garantido offline: backdrop procedural da marca
  return await createBrandedBackdropImage(imgDest, brandColors, idx);
}

module.exports = {
  resolveSceneVisual,
  createBrandedBackdropImage
};
