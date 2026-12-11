const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { VIDEO_FORMATS } = require('../director');
const { runFfmpeg, getMediaDuration } = require('./ffmpeg');
const { renderFormatWithRemotion, checkRemotionAvailable } = require('./remotionRenderer');
const { generateSceneVoiceover } = require('../media/tts');
const { resolveSceneVisual } = require('../media/broll');
const { mixBackgroundMusicAndSfx } = require('../media/audioEngine');
const { loadSettings } = require('../config/settingsStore');
const {
  splitNarrationIntoCaptionChunks,
  splitNarrationIntoKaraokeSteps,
  renderSceneChromeOverlay,
  renderCaptionChunkOverlay
} = require('../media/captionEngine');

/**
 * Motor de Renderização Multi-Formato (Video360 Studio)
 * Compila um Video Blueprint em MP4 H.264/AAC nos formatos escolhidos (9:16, 16:9, 4:5, 1:1)
 * com Ken Burns suave / B-roll HD, locução neural sincronizada e legendas dinâmicas por tempo.
 */

/**
 * Converte o preset de Color Grading (LUT Cinema) em filtros reais do FFmpeg (eq + colorbalance)
 * para garantir que tanto o Preview 480p quanto o FFmpeg Clássico apliquem o grading escolhido!
 */
function buildColorGradeFfmpegFilter(colorGrade = 'auto', captionStyle = 'hormozi-bold') {
  const styleDefaultMap = {
    'hormozi-bold': 'teal-orange',
    'editorial-clean': 'editorial-moody',
    'news-alert': 'clean-corporate',
    'luxury-gold': 'luxury-warm',
    'viral-hook': 'teal-orange'
  };
  const key = (!colorGrade || colorGrade === 'auto') ? (styleDefaultMap[captionStyle] || 'teal-orange') : colorGrade;
  if (key === 'teal-orange') {
    return ',eq=contrast=1.14:saturation=1.22:brightness=0.01,colorbalance=rs=-0.08:gs=0.04:bs=0.10:rh=0.12:gh=0.03:bh=-0.10';
  }
  if (key === 'editorial-moody') {
    return ',eq=contrast=1.20:saturation=0.78:brightness=-0.05,colorbalance=rs=-0.06:gs=-0.02:bs=0.09';
  }
  if (key === 'clean-corporate') {
    return ',eq=contrast=1.08:saturation=1.08:brightness=0.03,colorbalance=bs=0.05';
  }
  if (key === 'luxury-warm') {
    return ',eq=contrast=1.12:saturation=1.06:brightness=-0.02,colorbalance=rs=0.10:gs=0.05:bs=-0.10:rh=0.10:gh=0.06:bh=-0.08';
  }
  return '';
}

function buildKenBurnsFilter(motion, width, height, fps, totalFrames) {
  const frames = Math.max(20, totalFrames);
  // A imagem já entra pré-dimensionada em 1.10x pelo Sharp (evita scale redundante no FFmpeg -> ~2x mais rápido!)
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
  // zoom-in padrão
  return `zoompan=z='min(1.10,1.0+0.0006*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
}

/**
 * Renderiza uma cena individual em um formato específico (com overlays + legendas temporizadas + áudio).
 */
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

  // 1. Overlay fixo da cena (barra de progresso + marca/logo PNG + badge + manchete)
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

  // 2. Legendas sincronizadas no tempo (Karaokê com Word Timestamps reais do Edge Neural TTS, ou Bloco, ou Sem Legenda)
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

  // 3. Monta comando FFmpeg com filter_complex encadeado (visual + color grading LUT + chrome + legendas temporizadas)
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

  // Input 1: áudio da cena
  inputs.push('-i', audioPath);
  // Input 2: chrome overlay
  inputs.push('-i', chromePath);
  // Inputs 3+: caption chunks
  for (const co of chunkOverlays) {
    inputs.push('-i', co.path);
  }

  // IMPORTANTE: [2:v] é um PNG estático de 1 frame — NUNCA usar shortest=1 aqui senão o vídeo trava no 1º frame!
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
 * Executa a renderização completa de um projeto Video360 em todos os formatos pedidos no Blueprint.
 */
async function renderVideoProject({
  projectId,
  blueprint,
  outputDir,
  sourceImagePath = null,
  useAiVisuals = true,
  quality = 'final', // 'final' (1080p Full HD) | 'hd720' (Rápido 720p estilo CapCut) | 'draft' (Preview Rápido 480p)
  onProgress = () => {}
}) {
  const isDraft = quality === 'draft';
  const is720 = quality === 'hd720';
  fs.mkdirSync(outputDir, { recursive: true });
  const workDir = path.join(outputDir, isDraft ? 'work_draft' : (is720 ? 'work_720' : 'work'));
  fs.mkdirSync(workDir, { recursive: true });

  const scenes = blueprint.scenes || [];
  if (scenes.length === 0) {
    throw new Error('O Video Blueprint não possui cenas para renderizar.');
  }

  let formats = (blueprint.formats || ['9:16']).filter(f => VIDEO_FORMATS[f]);
  if (formats.length === 0) formats.push('9:16');
  if (isDraft) formats = [formats[0]]; // Draft renderiza apenas o formato principal em alta velocidade

  onProgress({
    percent: 8,
    stage: 'preparing_media',
    message: isDraft
      ? `⚡ Preview Rápido 480p: preparando narração para ${scenes.length} cenas...`
      : (is720
        ? `⚡ Rápido 720p (CapCut): preparando narração neural e mídia otimizada para ${scenes.length} cenas...`
        : `Preparando narração neural e mídia Full HD para ${scenes.length} cenas...`)
  });

  // Etapa 1: Gerar áudios TTS + resolver visuais em lotes paralelos de 2 (2x mais rápido sem saturar APIs!)
  const preparedScenes = new Array(scenes.length);
  const batchSize = 2;
  let readyCount = 0;

  const primaryFormat = formats[0] || '9:16';
  const projectSeed = String(projectId || 'v360').split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 90000, 1000);

  for (let start = 0; start < scenes.length; start += batchSize) {
    const slice = scenes.slice(start, start + batchSize);
    await Promise.all(slice.map(async (scene, offset) => {
      const i = start + offset;
      const audioPath = path.join(workDir, `scene_${i + 1}_audio.mp3`);

      const [ttsRes, visualRes] = await Promise.all([
        generateSceneVoiceover(scene.narration, audioPath, {
          voiceProvider: blueprint.audio?.voiceProvider || 'auto',
          voice: blueprint.audio?.voice || 'pt-BR',
          speed: blueprint.audio?.speed || 1.0,
          fallbackDurationSec: scene.durationSec || 5
        }),
        resolveSceneVisual(scene, workDir, {
          brandColors: blueprint.brand?.colors,
          sourceImagePath,
          useAiVisuals: isDraft ? false : useAiVisuals,
          mediaStrategy: blueprint.mediaStrategy || 'smart',
          primaryFormat,
          colorGrade: blueprint.colorGrade || 'auto',
          captionStyle: blueprint.captionStyle || 'hormozi-bold',
          projectSeed,
          preferFastTiny: isDraft || is720,
          enableVisionCuration: !isDraft && blueprint.visionCuration !== false,
          wantSecondaryClip: !isDraft && blueprint.multiCut !== false && (scene.durationSec || 5) >= 4.6
        })
      ]);

      preparedScenes[i] = {
        scene,
        audioPath: ttsRes.audioPath,
        wordTimings: ttsRes.wordTimings || [],
        durationSec: ttsRes.durationSec,
        ttsProvider: ttsRes.provider,
        visual: visualRes,
        secondaryVisual: visualRes.secondaryVisual || null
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
  }

  const totalDurationSec = Number(preparedScenes.reduce((acc, s) => acc + s.durationSec, 0).toFixed(2));
  const renderedOutputs = [];

  // Etapa 2: Renderizar cada formato solicitado (9:16, 16:9, 4:5, 1:1)
  for (let fIdx = 0; fIdx < formats.length; fIdx++) {
    const fmtId = formats[fIdx];
    const baseSpec = VIDEO_FORMATS[fmtId];
    // Escala proporcional exata (números pares p/ H.264):
    // - draft (480p): 50% (ex: 540x960 @ 20fps)
    // - hd720 (720p CapCut): 2/3 (ex: 720x1280, 1280x720, 720x900, 720x720 @ 24fps) — 55% menos pixels!
    // - final (1080p Full HD): 100% (ex: 1080x1920)
    const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
    const scaleRatio = isDraft ? 0.5 : (is720 ? (2 / 3) : 1.0);
    const formatSpec = scaleRatio === 1.0
      ? {
          ...baseSpec,
          baseWidth: baseSpec.width,
          baseHeight: baseSpec.height,
          baseSafeTop: baseSpec.safeTop,
          baseSafeBottom: baseSpec.safeBottom
        }
      : {
          ...baseSpec,
          width: even(Math.round(baseSpec.width * scaleRatio)),
          height: even(Math.round(baseSpec.height * scaleRatio)),
          fps: isDraft ? 20 : (is720 ? 24 : baseSpec.fps),
          safeTop: Math.round(baseSpec.safeTop * scaleRatio),
          safeBottom: Math.round(baseSpec.safeBottom * scaleRatio),
          baseWidth: baseSpec.width,
          baseHeight: baseSpec.height,
          baseSafeTop: baseSpec.safeTop,
          baseSafeBottom: baseSpec.safeBottom
        };

    const fmtSlug = fmtId.replace(':', 'x');
    const sceneFiles = [];

    const rawMergedPath = path.join(workDir, `merged_${fmtSlug}.mp4`);
    const finalMp4Name = isDraft
      ? `preview_draft_${fmtSlug}.mp4`
      : (is720 ? `video_720p_${fmtSlug}.mp4` : `video_${fmtSlug}.mp4`);
    const finalMp4Path = path.join(outputDir, finalMp4Name);

    const wantsRemotion = !isDraft && (blueprint.renderEngine || 'remotion') === 'remotion' && checkRemotionAvailable().available;
    const transitionOffsets = [];
    let mergedDuration = totalDurationSec;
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

        const qualLabel = is720 ? '720p Rápido' : '1080p Full HD';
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

        mergedDuration = (await getMediaDuration(rawMergedPath)) || totalDurationSec;
        usedRemotion = true;
      } catch (remErr) {
        console.warn(`⚠️ [Remotion Pro] Falhou em ${fmtId} (${remErr.message}). Ativando fallback FFmpeg HD...`);
        transitionOffsets.length = 0;
      }
    }

    if (!usedRemotion) {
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
            ? `⚡ Preview 480p (${fmtId}) — Cena ${sIdx + 1}/${preparedScenes.length}...`
            : (is720
              ? `⚡ Rápido 720p (${fmtId}) — Cena ${sIdx + 1}/${preparedScenes.length}...`
              : `Renderizando ${fmtId} 1080p HD — Cena ${sIdx + 1}/${preparedScenes.length}...`)
        });
      }

      // Agora tanto o Preview 480p quanto o FFmpeg Clássico respeitam a transição escolhida no Estúdio!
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
    }

    // Calcula timestamps de micro-SFX "Pop" para cenas com cards gráficos (KPI, Checklist, Split, End-Card)
    const popOffsets = [];
    let sceneStartCursor = 0;
    for (let i = 0; i < preparedScenes.length; i++) {
      const ly = preparedScenes[i].scene?.layout || 'hero-broll';
      if (i > 0 && ['big-stat', 'bullet-checklist', 'split-compare', 'cta-endcard'].includes(ly)) {
        popOffsets.push(Number((sceneStartCursor + 0.16).toFixed(2)));
      }
      sceneStartCursor += preparedScenes[i].durationSec || 5;
    }

    // Mixagem final de Trilha Sonora (auto-ducking) + Micro-SFX + Masterização Broadcast (-14 LUFS)
    onProgress({
      percent: Math.min(96, 44 + Math.round(((fIdx + 0.92) / formats.length) * 50)),
      stage: 'mixing_audio',
      message: `Masterizando áudio (-14 LUFS), trilha e SFX em ${fmtId}...`
    });

    await mixBackgroundMusicAndSfx({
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
    });

    // Extrai thumbnail do primeiro segundo
    const thumbName = isDraft
      ? `thumb_draft_${fmtSlug}.jpg`
      : (is720 ? `thumb_720p_${fmtSlug}.jpg` : `thumb_${fmtSlug}.jpg`);
    const thumbPath = path.join(outputDir, thumbName);
    try {
      await runFfmpeg([
        '-y',
        '-i', finalMp4Path,
        '-ss', '00:00:00.50',
        '-vframes', '1',
        '-q:v', '3',
        thumbPath
      ]);
    } catch {}

    const stat = fs.statSync(finalMp4Path);
    renderedOutputs.push({
      format: fmtId,
      name: isDraft
        ? `⚡ Preview 480p (${fmtId})`
        : (is720 ? `⚡ HD 720p (${fmtId})` : formatSpec.name),
      isDraft,
      quality: isDraft ? 'draft' : (is720 ? 'hd720' : 'final'),
      renderEngine: usedRemotion ? 'remotion' : 'ffmpeg',
      width: formatSpec.width,
      height: formatSpec.height,
      fileName: finalMp4Name,
      url: `/api/projects/${projectId}/files/${finalMp4Name}`,
      thumbName: fs.existsSync(thumbPath) ? thumbName : null,
      thumbUrl: fs.existsSync(thumbPath) ? `/api/projects/${projectId}/files/${thumbName}` : null,
      sizeBytes: stat.size,
      sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
      durationSec: Number(mergedDuration.toFixed(2))
    });
  }

  // Limpa arquivos temporários de trabalho para economizar disco
  try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}

  onProgress({ percent: 100, stage: 'completed', message: `${renderedOutputs.length} formato(s) renderizado(s) com sucesso!` });

  return {
    projectId,
    totalDurationSec,
    scenesCount: preparedScenes.length,
    outputs: renderedOutputs,
    renderedAt: new Date().toISOString()
  };
}

module.exports = {
  renderVideoProject
};
