const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { VIDEO_FORMATS } = require('../director');
const { runFfmpeg, getMediaDuration } = require('./ffmpeg');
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

function buildKenBurnsFilter(motion, width, height, fps, totalFrames) {
  const frames = Math.max(30, totalFrames);
  // Prepara imagem em alta resolução (1.15x) e aplica zoom/pan suave sem jitter
  if (motion === 'zoom-out') {
    return `scale=${Math.round(width * 1.18)}:${Math.round(height * 1.18)}:force_original_aspect_ratio=increase,crop=${Math.round(width * 1.18)}:${Math.round(height * 1.18)},zoompan=z='max(1.0,1.14-0.0009*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  if (motion === 'pan-left') {
    return `scale=${Math.round(width * 1.18)}:${Math.round(height * 1.18)}:force_original_aspect_ratio=increase,crop=${Math.round(width * 1.18)}:${Math.round(height * 1.18)},zoompan=z='1.10':x='max(0,(iw-iw/zoom)*(1-on/${frames}))':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  if (motion === 'pan-right') {
    return `scale=${Math.round(width * 1.18)}:${Math.round(height * 1.18)}:force_original_aspect_ratio=increase,crop=${Math.round(width * 1.18)}:${Math.round(height * 1.18)},zoompan=z='1.10':x='min(iw-iw/zoom,(iw-iw/zoom)*(on/${frames}))':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  if (motion === 'static') {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps}`;
  }
  // zoom-in padrão
  return `scale=${Math.round(width * 1.18)}:${Math.round(height * 1.18)}:force_original_aspect_ratio=increase,crop=${Math.round(width * 1.18)}:${Math.round(height * 1.18)},zoompan=z='min(1.14,1.0+0.0009*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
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
  durationSec,
  blueprint,
  workDir,
  outSceneMp4,
  isDraft = false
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

  // 2. Legendas sincronizadas no tempo (Karaokê no Final HD, Bloco leve no Draft/Block, ou Sem Legenda se 'none')
  const noCaptions = blueprint.captionMode === 'none';
  const useKaraoke = !noCaptions && !isDraft && blueprint.captionMode !== 'block';
  const chunks = noCaptions
    ? []
    : (useKaraoke
        ? splitNarrationIntoKaraokeSteps(scene.narration, durationSec)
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

  // 3. Monta comando FFmpeg com filter_complex encadeado (visual + chrome + legendas temporizadas)
  const inputs = [];
  let baseFilter = '';

  if (visualAsset.type === 'video') {
    inputs.push('-stream_loop', '-1', '-t', durationSec.toFixed(2), '-i', visualAsset.path);
    baseFilter = `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps},setsar=1[v0]`;
  } else {
    const scaleMult = isDraft ? 1.0 : 1.18;
    const preppedImg = path.join(workDir, `prep_${formatSpec.id.replace(':', 'x')}_${sceneIndex}.jpg`);
    await sharp(visualAsset.path)
      .resize(Math.round(width * scaleMult), Math.round(height * scaleMult), { fit: 'cover', position: 'center' })
      .jpeg({ quality: isDraft ? 78 : 90 })
      .toFile(preppedImg);

    inputs.push('-loop', '1', '-t', durationSec.toFixed(2), '-i', preppedImg);
    const kb = buildKenBurnsFilter(isDraft ? 'static' : scene.cameraMotion, width, height, fps, totalFrames);
    baseFilter = `[0:v]${kb},setsar=1[v0]`;
  }

  // Input 1: áudio da cena
  inputs.push('-i', audioPath);
  // Input 2: chrome overlay
  inputs.push('-i', chromePath);
  // Inputs 3+: caption chunks
  for (const co of chunkOverlays) {
    inputs.push('-i', co.path);
  }

  const filterSteps = [baseFilter, `[v0][2:v]overlay=0:0:shortest=1[v1]`];
  let lastLabel = 'v1';

  for (let i = 0; i < chunkOverlays.length; i++) {
    const inputIdx = 3 + i;
    const nextLabel = `v${i + 2}`;
    const { start, end } = chunkOverlays[i];
    filterSteps.push(
      `[${lastLabel}][${inputIdx}:v]overlay=0:0:enable='between(t,${start},${end})'[${nextLabel}]`
    );
    lastLabel = nextLabel;
  }

  const args = [
    '-y',
    ...inputs,
    '-filter_complex', filterSteps.join(';'),
    '-map', `[${lastLabel}]`,
    '-map', '1:a',
    '-t', durationSec.toFixed(2),
    '-r', String(fps),
    '-c:v', 'libx264',
    '-preset', isDraft ? 'ultrafast' : 'veryfast',
    '-crf', isDraft ? '28' : '22',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', isDraft ? '128k' : '192k',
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
  quality = 'final', // 'final' (1080p Full HD) | 'draft' (Preview Rápido 480p)
  onProgress = () => {}
}) {
  const isDraft = quality === 'draft';
  fs.mkdirSync(outputDir, { recursive: true });
  const workDir = path.join(outputDir, isDraft ? 'work_draft' : 'work');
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
      : `Preparando narração neural e mídia HD para ${scenes.length} cenas...`
  });

  // Etapa 1: Gerar áudios TTS + resolver visuais uma única vez (reaproveitados em todos os formatos!)
  const preparedScenes = [];
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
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
        pixabayApiKey: isDraft ? '' : undefined,
        pexelsApiKey: isDraft ? '' : undefined
      })
    ]);

    preparedScenes.push({
      scene,
      audioPath: ttsRes.audioPath,
      durationSec: ttsRes.durationSec,
      ttsProvider: ttsRes.provider,
      visual: visualRes
    });

    const pct = 10 + Math.round(((i + 1) / scenes.length) * 30);
    onProgress({
      percent: pct,
      stage: 'media_ready',
      message: `Cena ${i + 1}/${scenes.length} pronta (${ttsRes.durationSec.toFixed(1)}s · ${visualRes.source})...`
    });
  }

  const totalDurationSec = Number(preparedScenes.reduce((acc, s) => acc + s.durationSec, 0).toFixed(2));
  const renderedOutputs = [];

  // Etapa 2: Renderizar cada formato solicitado (9:16, 16:9, 4:5, 1:1)
  for (let fIdx = 0; fIdx < formats.length; fIdx++) {
    const fmtId = formats[fIdx];
    const baseSpec = VIDEO_FORMATS[fmtId];
    // No modo Preview Rápido 480p, reduz dimensões para 50% (números pares p/ H.264) e 20fps
    const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
    const formatSpec = isDraft
      ? {
          ...baseSpec,
          width: even(baseSpec.width * 0.5),
          height: even(baseSpec.height * 0.5),
          fps: 20,
          safeTop: Math.round(baseSpec.safeTop * 0.5),
          safeBottom: Math.round(baseSpec.safeBottom * 0.5)
        }
      : baseSpec;

    const fmtSlug = fmtId.replace(':', 'x');
    const sceneFiles = [];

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
        durationSec: ps.durationSec,
        blueprint,
        workDir,
        outSceneMp4,
        isDraft
      });

      sceneFiles.push(outSceneMp4);

      const overallFrac = (fIdx + (sIdx + 1) / preparedScenes.length) / formats.length;
      const pct = 42 + Math.round(overallFrac * 50);
      onProgress({
        percent: pct,
        stage: 'rendering',
        message: isDraft
          ? `⚡ Preview 480p (${fmtId}) — Cena ${sIdx + 1}/${preparedScenes.length}...`
          : `Renderizando ${fmtId} HD — Cena ${sIdx + 1}/${preparedScenes.length}...`
      });
    }

    // Junção cinematográfica com xfade (no Draft usa concat direto para velocidade máxima)
    const rawMergedPath = path.join(workDir, `merged_${fmtSlug}.mp4`);
    const finalMp4Name = isDraft ? `preview_draft_${fmtSlug}.mp4` : `video_${fmtSlug}.mp4`;
    const finalMp4Path = path.join(outputDir, finalMp4Name);

    const transitionStyle = isDraft ? 'cut' : (blueprint.transition || 'fade');
    const xfadeDur = 0.35;
    const segDurations = [];
    for (let si = 0; si < sceneFiles.length; si++) {
      const d = await getMediaDuration(sceneFiles[si]);
      segDurations.push(d || preparedScenes[si].durationSec || 5);
    }

    const canXfade = transitionStyle !== 'cut' && sceneFiles.length >= 2 && segDurations.every(d => d >= 1.2);
    const transitionOffsets = [];
    let mergedDuration = segDurations.reduce((a, b) => a + b, 0);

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
          ...xfInputs,
          '-filter_complex', [...vFilters, ...aFilters].join(';'),
          '-map', '[vout]',
          '-map', '[aout]',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '22',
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

    // Mixagem final de Trilha Sonora (auto-ducking) + SFX whoosh de transição
    onProgress({
      percent: Math.min(96, 44 + Math.round(((fIdx + 0.92) / formats.length) * 50)),
      stage: 'mixing_audio',
      message: `Mixando trilha sonora (${blueprint.audio?.musicMood || 'corporate-modern'}) e SFX em ${fmtId}...`
    });

    await mixBackgroundMusicAndSfx({
      inputVideoPath: rawMergedPath,
      outputVideoPath: finalMp4Path,
      durationSec: Number(mergedDuration.toFixed(2)),
      transitionOffsets,
      musicMood: blueprint.audio?.musicMood || 'corporate-modern',
      musicVolume: blueprint.audio?.musicVolume ?? 0.16,
      sfxEnabled: blueprint.audio?.sfxEnabled !== false,
      customMusicPath: blueprint.audio?.customMusicPath || null
    });

    // Extrai thumbnail do primeiro segundo
    const thumbName = isDraft ? `thumb_draft_${fmtSlug}.jpg` : `thumb_${fmtSlug}.jpg`;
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
      name: isDraft ? `⚡ Preview 480p (${fmtId})` : formatSpec.name,
      isDraft,
      quality: isDraft ? 'draft' : 'final',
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
