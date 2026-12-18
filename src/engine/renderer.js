const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const {
  VIDEO_FORMATS,
  resolveScaledFormatSpec,
  resolveColorGradeSpec
} = require('../contracts/designTokens');
const { runFfmpeg, getMediaDuration } = require('./ffmpeg');
const { renderFormatWithRemotion, checkRemotionAvailable } = require('./remotionRenderer');
const { generateSceneVoiceover } = require('../media/tts');
const { resolveSceneVisual, extractVisualPreviewJpeg } = require('../media/broll');
const { mixBackgroundMusicAndSfx } = require('../media/audioEngine');
const {
  loadSettings,
  normalizeAiVideoProvider,
  normalizeAiVideoMaxClips
} = require('../config/settingsStore');
const {
  splitNarrationIntoCaptionChunks,
  splitNarrationIntoKaraokeSteps,
  renderSceneChromeOverlay,
  renderCaptionChunkOverlay
} = require('../media/captionEngine');
const {
  buildWordTimeline,
  groupIntoCaptionWindows
} = require('../contracts/captionTimeline');
const { getJobContext, throwIfCancelled } = require('./runContext');
const { recordStage, recordRenderEngine, timeStage } = require('./telemetry');

function isCancellationError(err) {
  return err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT' || Boolean(getJobContext()?.signal?.aborted);
}

/**
 * Motor de Renderização Multi-Formato Unificado (Video360 Studio v2.6)
 * - Consome formatos, escalas e filtros de Color Grading diretamente de `src/contracts/designTokens`
 * - Conecta voz escolhida por projeto (`voice` + `voiceProvider` + `speed`) ao TTS neural
 * - Suporta Remotion Pro (24fps Motion Graphics 2.5D) e FFmpeg Clássico / Preview Rápido (540×960)
 */

function buildColorGradeFfmpegFilter(colorGrade = 'auto', captionStyle = 'hormozi-bold') {
  const spec = resolveColorGradeSpec(colorGrade, captionStyle);
  return spec?.ffmpegFilter || '';
}

function buildKenBurnsFilter(motion, width, height, fps, totalFrames) {
  const frames = Math.max(20, totalFrames);
  if (motion === 'zoom-out') {
    return `zoompan=z='max(1.0,1.10-0.0006*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  if (motion === 'pan-left') {
    return `zoompan=z='1.08':x='max(0,(iw-iw/zoom)*(1-on/${frames}))':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  if (motion === 'pan-right') {
    return `zoompan=z='1.08':x='min(iw-iw/zoom,(iw-iw/zoom)*(on/${frames}))':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  if (motion === 'static') {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps}`;
  }
  return `zoompan=z='min(1.10,1.0+0.0006*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
}

/**
 * Escolhe um instante seguro para a thumbnail do vídeo:
 * - dentro da 1ª cena, depois da entrada dos elementos e antes da transição para a 2ª cena;
 * - no fim de uma janela de legenda completa (frase inteira visível, sem legenda "quebrada").
 */
function resolveThumbnailTimestampSec(preparedScenes = [], blueprint = {}, quality = 'final') {
  const first = Array.isArray(preparedScenes) ? preparedScenes[0] : null;
  const scene = first?.scene || {};
  const sceneDur = Math.max(0.6, Number(first?.durationSec) || 5);
  // Entrada dos cards/manchetes leva ~0.6-0.9s; seguro começar após ~0.95s (ou 32% em cenas muito curtas)
  const minT = Math.min(0.95, Math.max(0.25, sceneDur * 0.32));
  // Reserva margem antes da transição para a cena 2 (xfade draft 0.30s / final 0.38s)
  const maxT = Math.max(minT, sceneDur - 0.65);
  const clampTime = (t) => Number(Math.min(maxT, Math.max(minT, t)).toFixed(2));

  const captionMode = blueprint?.captionMode || 'karaoke';
  if (captionMode === 'none') {
    return clampTime(Math.min(1.0, Math.max(minT, sceneDur * 0.4)));
  }

  if (captionMode === 'block') {
    const chunks = splitNarrationIntoCaptionChunks(scene.narration || '', sceneDur);
    for (const ch of chunks) {
      const t = Number(ch.end) - 0.08;
      if (t >= minT && t <= maxT) return clampTime(t);
    }
    const fallbackEnd = chunks[0]?.end ? Number(chunks[0].end) - 0.08 : sceneDur * 0.45;
    return clampTime(fallbackEnd);
  }

  const timedWords = buildWordTimeline(scene.narration || '', sceneDur, first?.wordTimings || []);
  const windows = groupIntoCaptionWindows(timedWords, 4);
  for (const win of windows) {
    // No fim da janela todas as palavras da frase já apareceram e a última está destacada
    const t = Number(win.end) - 0.08;
    if (t >= minT && t <= maxT) return clampTime(t);
  }
  const firstWindowEnd = windows[0]?.end ? Number(windows[0].end) - 0.08 : sceneDur * 0.45;
  return clampTime(firstWindowEnd);
}

async function renderSingleScene({
  scene,
  sceneIndex,
  totalScenes,
  formatSpec,
  visualAsset,
  audioPath,
  wordTimings = [],
  durationSec,
  blueprint,
  workDir,
  outSceneMp4,
  isDraft = false,
  is720 = false
}) {
  const { width, height, fps, safeTop, safeBottom } = formatSpec;
  const totalFrames = Math.max(20, Math.ceil(durationSec * fps));

  const savedBrandKit = loadSettings().brandKit || {};
  const brandLogoPath = blueprint.brand?.logoPath || savedBrandKit.logoPath || null;
  const brandLogoPosition = blueprint.brand?.logoPosition || savedBrandKit.logoPosition || 'top-left';

  const chromePath = path.join(workDir, `chrome_${formatSpec.id.replace(':', 'x')}_${sceneIndex}.png`);
  const chromeBuf = await renderSceneChromeOverlay({
    width,
    height,
    safeTop,
    safeBottom,
    sceneIndex,
    totalScenes,
    badge: scene.badge,
    headline: scene.headline,
    brandName: blueprint.brand?.name,
    brandHandle: blueprint.brand?.handle,
    brandColors: blueprint.brand?.colors,
    brandLogoPath,
    brandLogoPosition,
    captionStyle: blueprint.captionStyle
  });
  fs.writeFileSync(chromePath, chromeBuf);

  const noCaptions = blueprint.captionMode === 'none';
  const useKaraoke = !noCaptions && blueprint.captionMode !== 'block';
  const chunks = noCaptions
    ? []
    : (useKaraoke
      ? splitNarrationIntoKaraokeSteps(scene.narration, durationSec, wordTimings)
      : splitNarrationIntoCaptionChunks(scene.narration, durationSec));

  const chunkOverlays = [];
  for (let c = 0; c < chunks.length; c++) {
    const ch = chunks[c];
    const chPath = path.join(workDir, `cap_${formatSpec.id.replace(':', 'x')}_${sceneIndex}_${c}.png`);
    const chBuf = await renderCaptionChunkOverlay({
      width,
      height,
      safeBottom,
      text: ch.text,
      words: ch.words,
      activeWordIdx: ch.activeWordIdx,
      activeWordEndIdx: ch.activeWordEndIdx,
      brandColors: blueprint.brand?.colors,
      captionStyle: blueprint.captionStyle
    });
    fs.writeFileSync(chPath, chBuf);
    chunkOverlays.push({ path: chPath, start: ch.start, end: ch.end });
  }

  const gradeFilter = buildColorGradeFfmpegFilter(blueprint.colorGrade, blueprint.captionStyle);
  const inputs = [];
  let baseFilter = '';

  if (visualAsset.type === 'video') {
    inputs.push('-stream_loop', '-1', '-t', durationSec.toFixed(2), '-i', visualAsset.path);
    baseFilter = `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps},setsar=1${gradeFilter}[v0]`;
  } else {
    const scaleMult = isDraft ? 1.0 : 1.10;
    const preppedImg = path.join(workDir, `prep_${formatSpec.id.replace(':', 'x')}_${sceneIndex}.jpg`);
    await sharp(visualAsset.path)
      .resize(Math.round(width * scaleMult), Math.round(height * scaleMult), { fit: 'cover', position: 'center' })
      .jpeg({ quality: isDraft ? 76 : 88 })
      .toFile(preppedImg);

    if (isDraft) {
      inputs.push('-loop', '1', '-framerate', String(fps), '-t', durationSec.toFixed(2), '-i', preppedImg);
      baseFilter = `[0:v]fps=${fps},setsar=1${gradeFilter}[v0]`;
    } else {
      inputs.push('-loop', '1', '-t', durationSec.toFixed(2), '-i', preppedImg);
      const kb = buildKenBurnsFilter(scene.cameraMotion, width, height, fps, totalFrames);
      baseFilter = `[0:v]${kb},setsar=1${gradeFilter}[v0]`;
    }
  }

  inputs.push('-i', audioPath);
  inputs.push('-i', chromePath);
  for (const co of chunkOverlays) {
    inputs.push('-i', co.path);
  }

  // CRÍTICO: usar eof_action=repeat (nunca shortest=1 com PNGs de 1 frame!)
  const filterSteps = [baseFilter, `[v0][2:v]overlay=0:0:eof_action=repeat[v1]`];
  let lastLabel = 'v1';

  for (let i = 0; i < chunkOverlays.length; i++) {
    const inputIdx = 3 + i;
    const nextLabel = `v${i + 2}`;
    const { start, end } = chunkOverlays[i];
    filterSteps.push(
      `[${lastLabel}][${inputIdx}:v]overlay=0:0:eof_action=repeat:enable='between(t,${start},${end})'[${nextLabel}]`
    );
    lastLabel = nextLabel;
  }

  const args = [
    '-y',
    '-threads', '0',
    ...inputs,
    '-filter_complex', filterSteps.join(';'),
    '-map', `[${lastLabel}]`,
    '-map', '1:a',
    '-t', durationSec.toFixed(2),
    '-vsync', 'cfr',
    '-r', String(fps),
    '-c:v', 'libx264',
    '-preset', isDraft ? 'ultrafast' : (is720 ? 'superfast' : 'veryfast'),
    '-crf', isDraft ? '26' : (is720 ? '23' : '21'),
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', isDraft ? '128k' : (is720 ? '160k' : '192k'),
    '-ar', '48000',
    '-ac', '2',
    outSceneMp4
  ];

  await runFfmpeg(args);
  return outSceneMp4;
}

/**
 * Pré-normaliza imagem ou vídeo B-Roll uma única vez em `workDir` antes do loop multi-formato:
 * - Imagens grandes/PNGs viram JPEG dimensionado ao teto da qualidade (evita decode 3K/4K repetido nas abas Chromium).
 * - Vídeos B-Roll ganham GOP curto (-g 24), duração ajustada à fala (com loop se o clipe for curto) e sem trilha de áudio extra,
 *   acelerando drasticamente o seek frame-a-frame do <OffthreadVideo> do Remotion em 9:16, 16:9 e 4:5.
 */
async function optimizeVisualAssetForRender(visualAsset, workDir, tag, durationSec, quality = 'final') {
  if (!visualAsset || !visualAsset.path || !fs.existsSync(visualAsset.path)) return visualAsset;
  const isDraft = quality === 'draft';
  const is720 = quality === 'hd720';

  try {
    if (visualAsset.type === 'image') {
      const maxDim = isDraft ? 960 : (is720 ? 1360 : 1680);
      const outImg = path.join(workDir, `opt_${tag}.jpg`);
      await sharp(visualAsset.path)
        .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: isDraft ? 78 : 88, mozjpeg: true })
        .toFile(outImg);
      if (fs.existsSync(outImg) && fs.statSync(outImg).size > 1500) {
        return { ...visualAsset, path: outImg };
      }
    } else if (visualAsset.type === 'video') {
      const targetDur = Math.max(3, Math.min(35, Math.ceil((Number(durationSec) || 6) + 1.5)));
      const maxEdge = isDraft ? 854 : (is720 ? 1280 : 1920);
      const targetFps = isDraft ? 15 : 24;
      const outVid = path.join(workDir, `opt_${tag}.mp4`);
      await runFfmpeg([
        '-y',
        '-threads', '0',
        '-stream_loop', '-1',
        '-t', String(targetDur),
        '-i', visualAsset.path,
        '-an',
        '-vf', `scale='if(gt(iw,ih),min(${maxEdge},iw),-2)':'if(gt(iw,ih),-2,min(${maxEdge},ih))',fps=${targetFps},setsar=1`,
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', isDraft ? '26' : '22',
        '-g', String(targetFps),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        outVid
      ]);
      if (fs.existsSync(outVid) && fs.statSync(outVid).size > 8000) {
        return { ...visualAsset, path: outVid };
      }
    }
  } catch (err) {
    console.warn(`⚠️ [AssetOptimizer] Mantendo asset original em ${tag} (${err.message})`);
  }
  return visualAsset;
}

function resolveAiVideoPlan({ aiVideoProvider = null, aiVideoMaxClips = null } = {}) {
  const savedMedia = loadSettings().media || {};
  const provider = normalizeAiVideoProvider(aiVideoProvider ?? savedMedia.aiVideoProvider, 'auto');
  const configuredMax = normalizeAiVideoMaxClips(aiVideoMaxClips ?? savedMedia.aiVideoMaxClips, 1);
  return { provider, configuredMax, max: provider === 'none' ? 0 : configuredMax };
}

async function renderVideoProject({
  projectId,
  blueprint,
  outputDir,
  sourceImagePath = null,
  useAiVisuals = true,
  quality = 'final',
  aiVideoProvider = null,
  aiVideoMaxClips = null,
  aiVideoBudget = null,
  resumeSinceMs = null,
  onFormatCompleted = null,
  onProgress = () => {}
}) {
  const isDraft = quality === 'draft';
  const is720 = quality === 'hd720';
  const qualityLabel = isDraft ? 'draft' : (is720 ? 'hd720' : 'final');
  const aiVideoPlan = resolveAiVideoPlan({ aiVideoProvider, aiVideoMaxClips });
  const resolvedAiVideoProvider = aiVideoPlan.provider;
  const resolvedAiVideoMaxClips = aiVideoPlan.configuredMax;
  const sharedBudget = (aiVideoBudget && typeof aiVideoBudget === 'object')
    ? aiVideoBudget
    : null;
  const budget = sharedBudget || { used: 0, max: aiVideoPlan.max };
  if (!sharedBudget && budget.max > 0) {
    console.log(`🎬 [Vídeo IA] Orçamento do render: até ${budget.max} clipe(s) IA ≤5s (motor: ${resolvedAiVideoProvider}, ${qualityLabel})`);
  }
  const prepStartedAt = Date.now();
  throwIfCancelled();
  fs.mkdirSync(outputDir, { recursive: true });
  const workDir = path.join(outputDir, isDraft ? 'work_draft' : (is720 ? 'work_720' : 'work'));
  fs.mkdirSync(workDir, { recursive: true });

  const scenes = blueprint.scenes || [];
  if (scenes.length === 0) {
    throw new Error('O Video Blueprint não possui cenas para renderizar.');
  }

  let formats = (blueprint.formats || ['9:16']).filter(f => VIDEO_FORMATS[f]);
  if (formats.length === 0) formats.push('9:16');
  if (isDraft) formats = [formats[0]];

  onProgress({
    percent: 8,
    stage: 'preparing_media',
    message: isDraft
      ? `⚡ Preview Rápido: preparando narração para ${scenes.length} cenas...`
      : (is720
        ? `⚡ Rápido 720p (CapCut): preparando narração neural e mídia para ${scenes.length} cenas...`
        : `Preparando narração neural e mídia Full HD para ${scenes.length} cenas...`)
  });

  const preparedScenes = new Array(scenes.length);
  const usedAssetIds = new Set();
  const batchSize = 2;
  let readyCount = 0;

  const primaryFormat = formats[0] || '9:16';
  const projectSeed = String(projectId || 'v360')
    .split('')
    .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 90000, 1000);

  for (let start = 0; start < scenes.length; start += batchSize) {
    const slice = scenes.slice(start, start + batchSize);
    await Promise.all(slice.map(async (scene, offset) => {
      const i = start + offset;
      const audioPath = path.join(workDir, `scene_${i + 1}_audio.mp3`);

      const [ttsRes, visualRes] = await Promise.all([
        generateSceneVoiceover(scene.narration, audioPath, {
          voiceProvider: blueprint.audio?.voiceProvider || 'auto',
          voice: blueprint.audio?.voice || 'auto',
          speed: blueprint.audio?.speed || 1.04,
          fallbackDurationSec: scene.durationSec || 5
        }),
        resolveSceneVisual(scene, workDir, {
          brandColors: blueprint.brand?.colors,
          sourceImagePath,
          useAiVisuals,
          mediaStrategy: blueprint.mediaStrategy || 'smart',
          primaryFormat,
          colorGrade: blueprint.colorGrade || 'auto',
          captionStyle: blueprint.captionStyle || 'hormozi-bold',
          projectSeed,
          preferFastTiny: isDraft || is720,
          isDraft,
          enableVisionCuration: !isDraft && blueprint.visionCuration !== false,
          wantSecondaryClip: !isDraft && blueprint.multiCut !== false && (scene.durationSec || 5) >= 4.6,
          usedAssetIds,
          projectTitle: blueprint.projectTitle || '',
          aiVideoProvider: resolvedAiVideoProvider,
          aiVideoMaxClips: resolvedAiVideoMaxClips,
          aiVideoBudget: budget
        })
      ]);

      const previewJpgPath = path.join(outputDir, 'previews', `scene_${i + 1}.jpg`);
      await extractVisualPreviewJpeg(visualRes, previewJpgPath);

      const optPrimary = await optimizeVisualAssetForRender(visualRes, workDir, `s${i + 1}_a`, ttsRes.durationSec, quality);
      const optSecondary = visualRes.secondaryVisual
        ? await optimizeVisualAssetForRender(visualRes.secondaryVisual, workDir, `s${i + 1}_b`, Math.max(3, ttsRes.durationSec * 0.6), quality)
        : null;

      preparedScenes[i] = {
        scene,
        audioPath: ttsRes.audioPath,
        wordTimings: ttsRes.wordTimings || [],
        durationSec: ttsRes.durationSec,
        ttsProvider: ttsRes.provider,
        visual: optPrimary,
        secondaryVisual: optSecondary,
        hasPreview: fs.existsSync(previewJpgPath)
      };

      readyCount++;
      const pct = 10 + Math.round((readyCount / scenes.length) * 30);
      const mcTag = visualRes.secondaryVisual ? ' + Multi-Cut' : '';
      onProgress({
        percent: pct,
        stage: 'media_ready',
        message: `Cena ${readyCount}/${scenes.length} pronta (${ttsRes.durationSec.toFixed(1)}s · ${visualRes.source}${mcTag})...`
      });
    }));
    throwIfCancelled();
  }

  recordStage({
    stage: 'prepare_media',
    category: 'prep',
    durationMs: Date.now() - prepStartedAt,
    meta: { scenesCount: preparedScenes.length, qualities: qualityLabel }
  });

  // Soma das durações das cenas (estimativa antes das transições). A duração final real
  // é medida do arquivo renderizado (xfades/transições reduzem o total).
  const scenesDurationSec = Number(preparedScenes.reduce((acc, s) => acc + s.durationSec, 0).toFixed(2));
  const thumbnailTimestampSec = resolveThumbnailTimestampSec(preparedScenes, blueprint, quality);
  const renderedOutputs = [];

  // Timeline por cena (tempos de fala + wordTimings) usada por artefatos SRT/VTT e QA.
  let sceneCursor = 0;
  const sceneTimings = preparedScenes.map((ps, idx) => {
    const dur = Number((Number(ps.durationSec) || 5).toFixed(2));
    const startSec = Number(sceneCursor.toFixed(2));
    const endSec = Number((sceneCursor + dur).toFixed(2));
    sceneCursor += dur;
    const wordTimings = Array.isArray(ps.wordTimings)
      ? ps.wordTimings.map(w => ({
        word: String(w.word || ''),
        start: Number(Number(w.start || 0).toFixed(2)),
        end: Number(Number(w.end || 0).toFixed(2))
      }))
      : [];
    return {
      index: idx,
      sceneId: ps.scene?.id || idx + 1,
      startSec,
      endSec,
      durationSec: dur,
      ttsProvider: ps.ttsProvider || null,
      wordTimings
    };
  });

  for (let fIdx = 0; fIdx < formats.length; fIdx++) {
    throwIfCancelled();
    const fmtId = formats[fIdx];
    const formatSpec = resolveScaledFormatSpec(fmtId, quality);
    const fmtSlug = fmtId.replace(':', 'x');
    const sceneFiles = [];

    const rawMergedPath = path.join(workDir, `merged_${fmtSlug}.mp4`);
    const finalMp4Name = isDraft
      ? `preview_draft_${fmtSlug}.mp4`
      : (is720 ? `video_720p_${fmtSlug}.mp4` : `video_${fmtSlug}.mp4`);
    const finalMp4Path = path.join(outputDir, finalMp4Name);
    const thumbName = isDraft
      ? `thumb_draft_${fmtSlug}.jpg`
      : (is720 ? `thumb_720p_${fmtSlug}.jpg` : `thumb_${fmtSlug}.jpg`);
    const thumbPath = path.join(outputDir, thumbName);

    // Em retry do mesmo Blueprint, reaproveita formatos já concluídos na tentativa anterior!
    if (Number.isFinite(resumeSinceMs) && resumeSinceMs > 0 && fs.existsSync(finalMp4Path)) {
      try {
        const existingStat = fs.statSync(finalMp4Path);
        if (existingStat.size > 50000 && existingStat.mtimeMs >= resumeSinceMs) {
          const existingDur = await getMediaDuration(finalMp4Path);
          if (existingDur && existingDur > 1.5) {
            if (!fs.existsSync(thumbPath)) {
              try {
                await runFfmpeg(['-y', '-i', finalMp4Path, '-ss', thumbnailTimestampSec.toFixed(2), '-vframes', '1', '-q:v', '3', thumbPath]);
              } catch {}
            }
            const reusedItem = {
              format: fmtId,
              name: isDraft
                ? `⚡ Preview Rápido (${fmtId})`
                : (is720 ? `⚡ HD 720p (${fmtId})` : formatSpec.name),
              isDraft,
              quality: isDraft ? 'draft' : (is720 ? 'hd720' : 'final'),
              renderEngine: (blueprint.renderEngine || 'remotion') === 'remotion' ? 'remotion' : 'ffmpeg',
              width: formatSpec.width,
              height: formatSpec.height,
              fps: formatSpec.fps || (isDraft ? 15 : 24),
              fileName: finalMp4Name,
              url: `/api/projects/${projectId}/files/${finalMp4Name}`,
              thumbName: fs.existsSync(thumbPath) ? thumbName : null,
              thumbUrl: fs.existsSync(thumbPath) ? `/api/projects/${projectId}/files/${thumbName}` : null,
              thumbTimeSec: thumbnailTimestampSec,
              sizeBytes: existingStat.size,
              sizeMb: Number((existingStat.size / (1024 * 1024)).toFixed(2)),
              durationSec: Number(existingDur.toFixed(2)),
              reusedFromCheckpoint: true
            };
            renderedOutputs.push(reusedItem);
            if (typeof onFormatCompleted === 'function') {
              try { await onFormatCompleted(reusedItem, [...renderedOutputs]); } catch {}
            }
            onProgress({
              percent: 44 + Math.round(((fIdx + 1) / formats.length) * 50),
              stage: 'format_checkpoint',
              message: `♻️ Formato ${fmtId} reaproveitado do checkpoint (${reusedItem.sizeMb} MB) — avançando...`
            });
            continue;
          }
        }
      } catch {}
    }

    // Fonte única de verdade: o Preview Rápido (draft) também usa Remotion Pro quando disponível.
    // Se o Remotion falhar, o fallback FFmpeg clássico abaixo mantém o preview funcional.
    const wantsRemotion = (blueprint.renderEngine || 'remotion') === 'remotion' && checkRemotionAvailable().available;
    const transitionOffsets = [];
    let mergedDuration = scenesDurationSec;
    let usedRemotion = false;

    if (wantsRemotion) {
      try {
        const savedBrandKit = loadSettings().brandKit || {};
        const brandLogoPath = blueprint.brand?.logoPath || savedBrandKit.logoPath || null;
        const brandLogoPosition = blueprint.brand?.logoPosition || savedBrandKit.logoPosition || 'top-left';

        let accOff = 0;
        for (let i = 0; i < preparedScenes.length - 1; i++) {
          accOff += preparedScenes[i].durationSec;
          transitionOffsets.push(accOff);
        }

        const qualLabel = isDraft ? 'Preview Rápido' : (is720 ? '720p Rápido' : '1080p Full HD');
        const remotionStartedAt = Date.now();
        onProgress({
          percent: 44 + Math.round((fIdx / formats.length) * 46),
          stage: 'rendering_remotion',
          message: `✨ Remotion Pro (${fmtId} · ${qualLabel}): renderizando Motion Graphics...`
        });

        await renderFormatWithRemotion({
          preparedScenes,
          formatSpec,
          blueprint,
          quality,
          brandLogoPath,
          brandLogoPosition,
          outputMp4Path: rawMergedPath,
          onProgress: (frac) => {
            const overallFrac = (fIdx + frac) / formats.length;
            const pct = 44 + Math.round(overallFrac * 46);
            onProgress({
              percent: pct,
              stage: 'rendering_remotion',
              message: `✨ Remotion Pro (${fmtId} · ${qualLabel}) — ${Math.round(frac * 100)}%`
            });
          }
        });

        mergedDuration = (await getMediaDuration(rawMergedPath)) || scenesDurationSec;
        usedRemotion = true;
        const remotionDurationMs = Date.now() - remotionStartedAt;
        const remotionFps = formatSpec.fps || (isDraft ? 20 : 24);
        recordRenderEngine({
          engine: 'remotion',
          format: fmtId,
          quality: qualityLabel,
          durationMs: remotionDurationMs,
          frames: Math.round(mergedDuration * remotionFps),
          fps: remotionFps
        });
        recordStage({
          stage: `remotion:${fmtId}`,
          category: 'remotion',
          durationMs: remotionDurationMs,
          engine: 'remotion',
          format: fmtId,
          quality: qualityLabel
        });
      } catch (remErr) {
        if (isCancellationError(remErr)) throw remErr;
        console.warn(`⚠️ [Remotion Pro] Falhou em ${fmtId} (${remErr.message}). Ativando fallback FFmpeg HD...`);
        transitionOffsets.length = 0;
      }
    }

    if (!usedRemotion) {
      const ffmpegStartedAt = Date.now();
      for (let sIdx = 0; sIdx < preparedScenes.length; sIdx++) {
        const ps = preparedScenes[sIdx];
        const outSceneMp4 = path.join(workDir, `seg_${fmtSlug}_${sIdx + 1}.mp4`);

        await renderSingleScene({
          scene: ps.scene,
          sceneIndex: sIdx + 1,
          totalScenes: preparedScenes.length,
          formatSpec,
          visualAsset: ps.visual,
          audioPath: ps.audioPath,
          wordTimings: ps.wordTimings || [],
          durationSec: ps.durationSec,
          blueprint,
          workDir,
          outSceneMp4,
          isDraft,
          is720
        });

        sceneFiles.push(outSceneMp4);

        const overallFrac = (fIdx + (sIdx + 1) / preparedScenes.length) / formats.length;
        const pct = 42 + Math.round(overallFrac * 50);
        onProgress({
          percent: pct,
          stage: 'rendering',
          message: isDraft
            ? `⚡ Preview Rápido (${fmtId}) — Cena ${sIdx + 1}/${preparedScenes.length}...`
            : (is720
              ? `⚡ Rápido 720p (${fmtId}) — Cena ${sIdx + 1}/${preparedScenes.length}...`
              : `Renderizando ${fmtId} 1080p HD — Cena ${sIdx + 1}/${preparedScenes.length}...`)
        });
      }

      const rawTrans = blueprint.transition || 'smoothleft';
      const transitionStyle = rawTrans === 'zoom' ? 'zoomin' : rawTrans;
      const xfadeDur = isDraft ? 0.30 : 0.38;
      const segDurations = [];
      for (let si = 0; si < sceneFiles.length; si++) {
        const d = await getMediaDuration(sceneFiles[si]);
        segDurations.push(d || preparedScenes[si].durationSec || 5);
      }

      const canXfade = transitionStyle !== 'cut' && sceneFiles.length >= 2 && segDurations.every(d => d >= 1.2);
      mergedDuration = segDurations.reduce((a, b) => a + b, 0);

      if (canXfade) {
        try {
          const xfInputs = [];
          sceneFiles.forEach(fp => xfInputs.push('-i', fp));

          const vFilters = [];
          const aFilters = [];
          let prevV = '0:v';
          let prevA = '0:a';
          let accDur = segDurations[0];

          for (let i = 1; i < sceneFiles.length; i++) {
            const offset = Math.max(0.2, Number((accDur - xfadeDur).toFixed(3)));
            transitionOffsets.push(offset);
            const nextV = i === sceneFiles.length - 1 ? 'vout' : `xv${i}`;
            const nextA = i === sceneFiles.length - 1 ? 'aout' : `xa${i}`;

            vFilters.push(`[${prevV}][${i}:v]xfade=transition=${transitionStyle}:duration=${xfadeDur}:offset=${offset}[${nextV}]`);
            aFilters.push(`[${prevA}][${i}:a]acrossfade=d=${xfadeDur}:c1=tri:c2=tri[${nextA}]`);

            prevV = nextV;
            prevA = nextA;
            accDur = accDur + segDurations[i] - xfadeDur;
          }
          mergedDuration = accDur;

          await runFfmpeg([
            '-y',
            '-threads', '0',
            ...xfInputs,
            '-filter_complex', [...vFilters, ...aFilters].join(';'),
            '-map', '[vout]',
            '-map', '[aout]',
            '-c:v', 'libx264',
            '-preset', isDraft ? 'ultrafast' : (is720 ? 'superfast' : 'veryfast'),
            '-crf', isDraft ? '26' : (is720 ? '23' : '21'),
            '-pix_fmt', 'yuv420p',
            '-c:a', 'aac',
            '-b:a', '192k',
            '-ar', '48000',
            '-ac', '2',
            '-movflags', '+faststart',
            rawMergedPath
          ]);
        } catch (xfErr) {
          if (isCancellationError(xfErr)) throw xfErr;
          console.warn(`⚠️ [Renderer] xfade (${transitionStyle}) falhou (${xfErr.message}), usando concat direto.`);
          transitionOffsets.length = 0;
          let acc = 0;
          for (let i = 0; i < segDurations.length - 1; i++) {
            acc += segDurations[i];
            transitionOffsets.push(acc);
          }
          const concatListPath = path.join(workDir, `concat_${fmtSlug}.txt`);
          const concatText = sceneFiles.map(fp => `file '${fp.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
          fs.writeFileSync(concatListPath, concatText, 'utf8');
          await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', '-movflags', '+faststart', rawMergedPath]);
        }
      } else {
        let acc = 0;
        for (let i = 0; i < segDurations.length - 1; i++) {
          acc += segDurations[i];
          transitionOffsets.push(acc);
        }
        const concatListPath = path.join(workDir, `concat_${fmtSlug}.txt`);
        const concatText = sceneFiles.map(fp => `file '${fp.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
        fs.writeFileSync(concatListPath, concatText, 'utf8');
        await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', '-movflags', '+faststart', rawMergedPath]);
      }

      const ffmpegDurationMs = Date.now() - ffmpegStartedAt;
      const ffmpegFps = formatSpec.fps || (isDraft ? 20 : 24);
      recordRenderEngine({
        engine: 'ffmpeg',
        format: fmtId,
        quality: qualityLabel,
        durationMs: ffmpegDurationMs,
        frames: Math.round(mergedDuration * ffmpegFps),
        fps: ffmpegFps
      });
      recordStage({
        stage: `ffmpeg:${fmtId}`,
        category: 'render',
        durationMs: ffmpegDurationMs,
        engine: 'ffmpeg',
        format: fmtId,
        quality: qualityLabel
      });
    }

    const popLayouts = new Set([
    'big-stat', 'bullet-checklist', 'split-compare', 'timeline-steps', 'feature-spotlight', 'cta-endcard',
    'side-panel', 'bottom-sheet', 'corner-card', 'giant-number', 'poster-collage', 'ticker-band'
  ]);
    const popOffsets = [];
    let sceneStartCursor = 0;
    for (let i = 0; i < preparedScenes.length; i++) {
      const ly = preparedScenes[i].scene?.layout || 'hero-broll';
      if (i > 0 && popLayouts.has(ly)) {
        popOffsets.push(Number((sceneStartCursor + 0.16).toFixed(2)));
      }
      sceneStartCursor += preparedScenes[i].durationSec || 5;
    }

    onProgress({
      percent: Math.min(96, 44 + Math.round(((fIdx + 0.92) / formats.length) * 50)),
      stage: 'mixing_audio',
      message: `Masterizando áudio (-14 LUFS), trilha e SFX em ${fmtId}...`
    });

    await timeStage('mix_audio', () => mixBackgroundMusicAndSfx({
      inputVideoPath: rawMergedPath,
      outputVideoPath: finalMp4Path,
      durationSec: Number(mergedDuration.toFixed(2)),
      transitionOffsets,
      popOffsets,
      hookBoom: !isDraft,
      musicMood: blueprint.audio?.musicMood || 'corporate-modern',
      musicVolume: blueprint.audio?.musicVolume ?? 0.24,
      sfxEnabled: blueprint.audio?.sfxEnabled !== false,
      customMusicPath: blueprint.audio?.customMusicPath || null
    }), { category: 'mixing', format: fmtId, quality: qualityLabel });

    try {
      await timeStage('thumbnail', () => runFfmpeg([
        '-y',
        '-i', finalMp4Path,
        '-ss', thumbnailTimestampSec.toFixed(2),
        '-vframes', '1',
        '-q:v', '3',
        thumbPath
      ]), { category: 'thumbnail', format: fmtId, quality: qualityLabel });
    } catch {}

    // Mede a duração real do MP4 final (já com transições e mixagem de áudio)
    const measuredDurationSec = await getMediaDuration(finalMp4Path);
    const outputDurationSec = Number((measuredDurationSec || mergedDuration).toFixed(2));

    const stat = fs.statSync(finalMp4Path);
    const completedOutput = {
      format: fmtId,
      name: isDraft
        ? `⚡ Preview Rápido (${fmtId})`
        : (is720 ? `⚡ HD 720p (${fmtId})` : formatSpec.name),
      isDraft,
      quality: isDraft ? 'draft' : (is720 ? 'hd720' : 'final'),
      renderEngine: usedRemotion ? 'remotion' : 'ffmpeg',
      width: formatSpec.width,
      height: formatSpec.height,
      fps: formatSpec.fps || (isDraft ? 15 : 24),
      fileName: finalMp4Name,
      url: `/api/projects/${projectId}/files/${finalMp4Name}`,
      thumbName: fs.existsSync(thumbPath) ? thumbName : null,
      thumbUrl: fs.existsSync(thumbPath) ? `/api/projects/${projectId}/files/${thumbName}` : null,
      thumbTimeSec: thumbnailTimestampSec,
      sizeBytes: stat.size,
      sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
      durationSec: outputDurationSec
    };
    renderedOutputs.push(completedOutput);
    if (typeof onFormatCompleted === 'function') {
      try { await onFormatCompleted(completedOutput, [...renderedOutputs]); } catch {}
    }
  }

  const primaryOutput = renderedOutputs.find(o => o.format === formats[0]) || renderedOutputs[0];
  const totalDurationSec = primaryOutput ? primaryOutput.durationSec : scenesDurationSec;

  try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}

  onProgress({ percent: 100, stage: 'completed', message: `${renderedOutputs.length} formato(s) renderizado(s) com sucesso!` });

  const sceneMediaMeta = preparedScenes.map((ps, idx) => ({
    sceneIndex: idx,
    source: ps.visual?.source || null,
    type: ps.visual?.type || null,
    hasPreview: Boolean(ps.hasPreview)
  }));

  return {
    projectId,
    totalDurationSec,
    scenesDurationSec,
    scenesCount: preparedScenes.length,
    sceneMediaMeta,
    sceneTimings,
    outputs: renderedOutputs,
    renderedAt: new Date().toISOString()
  };
}

module.exports = {
  buildColorGradeFfmpegFilter,
  resolveThumbnailTimestampSec,
  resolveAiVideoPlan,
  renderVideoProject
};
