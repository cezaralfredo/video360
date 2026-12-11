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
Set "useAiImage": true ONLY if ALL frames score below 7/10 (completely off-topic or poor quality).`;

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

    console.log(`👁️ [Curadoria B-Roll] Cena ${scene.id || 1}: #${bestObj.idx + 1} (★${bestScore}/10 · aiFallback=${Boolean(parsed.useAiImage || bestScore < 6.5)})`);
    return {
      best: bestObj.cand,
      second: secondObj ? secondObj.cand : null,
      bestScore,
      useAiImage: Boolean(parsed.useAiImage) || bestScore < 6.5,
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

function buildEditorialImagePrompt(query) {
  return `${query}, cinematic editorial photography, dramatic soft studio lighting, ultra-detailed 8k, no text, no letters, no logos, no watermark`;
}

async function fetchNvidiaFluxImage(query, destPath, apiKey, variant = 'flux.1-dev', seed = 0) {
  const isSchnell = variant === 'flux.1-schnell';
  const invokeUrl = isSchnell
    ? 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell'
    : 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev';

  const body = isSchnell
    ? { prompt: buildEditorialImagePrompt(query), width: 1024, height: 1024, seed: seed % 100000, steps: 4 }
    : { prompt: buildEditorialImagePrompt(query), mode: 'base', cfg_scale: 3.5, width: 1024, height: 1024, seed: seed % 100000, steps: 28, samples: 1 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 32000);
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

async function fetchGoogleImagen(query, destPath, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: buildEditorialImagePrompt(query) }],
        parameters: { sampleCount: 1, aspectRatio: '1:1' }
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

async function fetchOpenAiImage(query, destPath, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'dall-e-3',
        prompt: buildEditorialImagePrompt(query),
        n: 1,
        size: '1024x1024',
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

async function fetchPollinationsImage(query, destPath, seed = 101, model = 'flux') {
  const prompt = buildEditorialImagePrompt(query);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1280&height=1280&seed=${seed}&nologo=true&model=${encodeURIComponent(model)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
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
  const tts = s.tts || {};

  const nvidiaKey = (llm.apiKey && (llm.provider === 'nvidia' || llm.apiKey.startsWith('nvapi-')))
    ? llm.apiKey.trim()
    : (process.env.NVIDIA_API_KEY || '').trim();

  const geminiKey = (llm.apiKey && (llm.provider === 'gemini' || llm.apiKey.startsWith('AIza')))
    ? llm.apiKey.trim()
    : (process.env.GEMINI_API_KEY || '').trim();

  const openaiKey = tts.openaiApiKey
    || ((llm.apiKey && (llm.provider === 'openai' || (llm.apiKey.startsWith('sk-') && !llm.apiKey.startsWith('sk-or-') && !llm.apiKey.startsWith('sk-ant-')))) ? llm.apiKey.trim() : '')
    || (process.env.OPENAI_API_KEY || '').trim();

  return { nvidiaKey, geminiKey, openaiKey };
}

/**
 * Executa a cascata de geração de imagem IA conforme o motor escolhido (com fallback automático).
 */
async function generateAiSceneImageWithCascade(query, destPath, seed = 101, preferredProvider = 'auto') {
  const keys = resolveInheritedImageKeys();
  const pref = (preferredProvider || 'auto').toLowerCase();
  if (pref === 'none') return null;

  const attempts = [];
  if (pref === 'nvidia-flux') {
    if (keys.nvidiaKey) attempts.push(() => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'flux.1-dev', seed));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux'));
  } else if (pref === 'nvidia-schnell') {
    if (keys.nvidiaKey) attempts.push(() => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'flux.1-schnell', seed));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo'));
  } else if (pref === 'google-imagen') {
    if (keys.geminiKey) attempts.push(() => fetchGoogleImagen(query, destPath, keys.geminiKey));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux'));
  } else if (pref === 'openai-image') {
    if (keys.openaiKey) attempts.push(() => fetchOpenAiImage(query, destPath, keys.openaiKey));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux'));
  } else if (pref === 'pollinations-turbo') {
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo'));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux'));
  } else if (pref === 'pollinations-flux') {
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux'));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo'));
  } else {
    // 'auto' — cascata inteligente: usa GPUs dedicadas da chave ativa -> Pollinations Flux -> Pollinations Turbo
    if (keys.nvidiaKey) attempts.push(() => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'flux.1-dev', seed));
    if (keys.geminiKey) attempts.push(() => fetchGoogleImagen(query, destPath, keys.geminiKey));
    if (keys.openaiKey) attempts.push(() => fetchOpenAiImage(query, destPath, keys.openaiKey));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'flux'));
    attempts.push(() => fetchPollinationsImage(query, destPath, seed, 'turbo'));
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
    preferFastTiny = false,
    enableVisionCuration = false,
    wantSecondaryClip = false
  } = options;

  const idx = scene.id || 1;
  const imgDest = path.join(workDir, `scene_${idx}_visual.jpg`);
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

  // 2A. Pixabay HD Video B-Roll (com Curadoria por Visão + Multi-Cut automático!)
  if (pixabayApiKey && scene.visualMode !== 'ai_image' && scene.visualMode !== 'source_image') {
    try {
      const pxRes = await fetchPixabayVideo(scene.visualQuery || 'modern business technology', vidDest, pixabayApiKey, scene, {
        preferFastTiny,
        enableVisionCuration,
        wantSecondaryClip,
        secondaryDestPath: secVidDest
      });
      if (pxRes.type === 'reject_for_ai') {
        aiQueryOverride = pxRes.improvedAiPrompt;
        console.log(`🎨 [Curadoria Visão] Cena ${idx}: B-Roll reprovado (★${pxRes.visionScore}/10) -> gerando cena sob medida com IA Visual!`);
      } else {
        return pxRes;
      }
    } catch (err) {
      console.warn(`⚠️ [B-Roll] Pixabay falhou na cena ${idx} (${err.message}). Tentando próximo provedor...`);
    }
  }

  // 2B. Pexels HD Video B-Roll (secundário, se chave configurada e não rejeitado para IA)
  if (!aiQueryOverride && pexelsApiKey && scene.visualMode !== 'ai_image' && scene.visualMode !== 'source_image') {
    try {
      const peRes = await fetchPexelsVideo(scene.visualQuery || 'modern business technology', 'portrait', vidDest, pexelsApiKey, scene, {
        enableVisionCuration,
        wantSecondaryClip,
        secondaryDestPath: secVidDest
      });
      if (peRes.type === 'reject_for_ai') {
        aiQueryOverride = peRes.improvedAiPrompt;
      } else {
        return peRes;
      }
    } catch (err) {
      console.warn(`⚠️ [B-Roll] Pexels falhou na cena ${idx} (${err.message}). Tentando imagem IA...`);
    }
  }

  // 3. Imagem conceitual via IA Visual (cascata multi-motor: NVIDIA FLUX / Imagen 3 / OpenAI / Pollinations Flux & Turbo)
  const aiProvider = savedMedia.aiVisualProvider || (useAiVisuals ? 'auto' : 'none');
  if (useAiVisuals && aiProvider !== 'none' && scene.visualMode !== 'source_image') {
    try {
      const aiRes = await generateAiSceneImageWithCascade(
        aiQueryOverride || scene.visualQuery || 'modern business studio',
        imgDest,
        1000 + idx * 77 + Math.floor(Math.random() * 500),
        aiProvider
      );
      if (aiQueryOverride && aiRes) {
        aiRes.source = `${aiRes.source} (visão-ia)`;
      }
      return aiRes;
    } catch (err) {
      console.warn(`⚠️ [B-Roll] IA Visual falhou na cena ${idx} (${err.message}). Usando fundo cinematográfico da marca.`);
    }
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
