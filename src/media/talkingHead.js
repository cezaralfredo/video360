const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { runFfmpeg, getMediaDuration, getFfmpegBin } = require('../engine/ffmpeg');
const { loadSettings } = require('../config/settingsStore');
const { VIDEO_FORMATS, callDirectorLlm } = require('../director');
const { transcribeAudioWithWhisper } = require('./autoClipper');
const { resolveSceneVisual } = require('./broll');
const { mixBackgroundMusicAndSfx } = require('./audioEngine');
const {
  splitNarrationIntoKaraokeSteps,
  renderSceneChromeOverlay,
  renderCaptionChunkOverlay
} = require('./captionEngine');

/**
 * Modo "Talking Head + B-Roll IA" (Editor de Vídeo Gravado pelo Cliente — Video360 Studio v2.4)
 * Pipeline completo de pós-produção de agência em 1 upload:
 * 1. Normalização + Color Grading + Jump Cuts automáticos (remove silêncios > 0.65s via silencedetect)
 * 2. Transcrição Whisper com timestamps reais pós-corte
 * 3. Injeção Agêntica de B-Roll (Cutaways de ~3.2s por cima do apresentador mantendo a voz contínua!)
 * 4. Legendas Karaokê palavra-por-palavra + Brand Kit (Logo PNG / @handle)
 * 5. Trilha Sonora com Auto-Ducking + Masterização Broadcast (-14 LUFS)
 */

/**
 * Detecta intervalos de silêncio com FFmpeg silencedetect e retorna os trechos de fala válidos.
 */
function detectSpeechSegments(videoPath, totalDuration, noiseDb = -34, minSilenceSec = 0.65) {
  return new Promise((resolve) => {
    const bin = getFfmpegBin();
    const proc = spawn(bin, [
      '-i', videoPath,
      '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
      '-f', 'null',
      '-'
    ]);

    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('error', () => resolve([]));
    proc.on('close', () => {
      const silences = [];
      const lines = stderr.split(/\r?\n/);
      let curStart = null;
      for (const line of lines) {
        const sm = line.match(/silence_start:\s*([0-9.]+)/);
        if (sm) curStart = parseFloat(sm[1]);
        const em = line.match(/silence_end:\s*([0-9.]+)/);
        if (em && curStart !== null) {
          silences.push({ start: curStart, end: parseFloat(em[1]) });
          curStart = null;
        }
      }
      if (curStart !== null) silences.push({ start: curStart, end: totalDuration });
      if (silences.length === 0) return resolve([]);

      const speech = [];
      let cursor = 0;
      const pad = 0.12;
      for (const s of silences) {
        const segEnd = Math.min(totalDuration, s.start + pad);
        if (segEnd - cursor >= 0.45) {
          speech.push({ start: Math.max(0, cursor), end: segEnd });
        }
        cursor = Math.max(cursor, s.end - pad);
      }
      if (totalDuration - cursor >= 0.45) {
        speech.push({ start: Math.max(0, cursor), end: totalDuration });
      }
      // Só aplica jump cuts se realmente cortar >= 1.2s e não fragmentar demais
      const keptDur = speech.reduce((a, b) => a + (b.end - b.start), 0);
      if (speech.length < 2 || speech.length > 26 || (totalDuration - keptDur) < 1.2 || keptDur < 3) {
        return resolve([]);
      }
      resolve(speech);
    });
  });
}

/**
 * Pede ao Agente Diretor (ou heurística) 2 a 3 janelas ideais de Cutaway B-Roll baseadas na fala.
 */
async function planBrollCutaways(transcriptText, durationSec, title = '') {
  if (durationSec < 9) return [];
  const count = durationSec >= 38 ? 3 : 2;

  const fallbackPlan = () => {
    const cuts = [];
    const anchors = count === 3 ? [0.22, 0.52, 0.78] : [0.28, 0.66];
    const queries = [
      'modern business professionals working laptop office cinematic',
      'digital technology analytics growth screen futuristic',
      'creative team strategy success studio lighting'
    ];
    anchors.forEach((frac, i) => {
      const st = Number((durationSec * frac).toFixed(2));
      const dur = Number(Math.min(3.4, Math.max(2.4, durationSec - st - 1.5)).toFixed(2));
      if (dur >= 2.2) {
        cuts.push({
          id: i + 1,
          startSec: st,
          durationSec: dur,
          visualQuery: queries[i % queries.length]
        });
      }
    });
    return cuts;
  };

  if (!transcriptText || transcriptText.trim().length < 25) {
    return fallbackPlan();
  }

  try {
    const res = await callDirectorLlm(
      `Você é um Editor de Vídeo Sênior especialista em Talking Head (Reels/YouTube).
Analise a transcrição do apresentador e escolha exatamente ${count} momentos ideais para inserir B-Roll (cutaways visuais de 3 segundos por cima da imagem do apresentador, mantendo a voz dele falando por baixo).
Responda EXCLUSIVAMENTE em JSON:
{
  "cutaways": [
    { "startSec": 6.5, "durationSec": 3.2, "visualQuery": "english 4-7 words cinematic b-roll description" }
  ]
}
Regras: startSec deve ficar entre 2.5 e ${(durationSec - 4.5).toFixed(1)}, espaçados em pelo menos 6 segundos entre si.`,
      `TÍTULO: ${title}\nDURAÇÃO TOTAL: ${durationSec.toFixed(1)}s\nTRANSCRIÇÃO:\n${transcriptText.slice(0, 2600)}`
    );

    const raw = res?.parsed?.cutaways;
    if (Array.isArray(raw) && raw.length > 0) {
      const valid = [];
      for (const c of raw.slice(0, 3)) {
        const st = Number(c.startSec);
        const dur = Math.max(2.2, Math.min(4.0, Number(c.durationSec) || 3.2));
        if (!Number.isFinite(st) || st < 2.0 || st + dur > durationSec - 1.2) continue;
        if (valid.some(prev => Math.abs(prev.startSec - st) < 4.5)) continue;
        valid.push({
          id: valid.length + 1,
          startSec: Number(st.toFixed(2)),
          durationSec: Number(dur.toFixed(2)),
          visualQuery: String(c.visualQuery || 'modern business technology cinematic').trim()
        });
      }
      if (valid.length > 0) return valid;
    }
  } catch {}

  return fallbackPlan();
}

async function runTalkingHeadPipeline({
  projectId,
  sourceVideoPath,
  outputDir,
  title = 'Talking Head IA',
  formatId = '9:16',
  captionStyle = 'hormozi-bold',
  captionMode = 'karaoke',
  colorGrade = 'clean-corporate',
  musicMood = 'corporate-modern',
  removeSilences = true,
  injectBroll = true,
  brandName = 'Anauê Design',
  brandHandle = '@anauedesign',
  brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
  onProgress = () => {}
}) {
  fs.mkdirSync(outputDir, { recursive: true });
  const workDir = path.join(outputDir, 'work_talking_head');
  fs.mkdirSync(workDir, { recursive: true });

  const baseSpec = VIDEO_FORMATS[formatId] || VIDEO_FORMATS['9:16'];
  // Usa 720p ágil estilo CapCut (ex: 720x1280, 1280x720) para pós-produção super rápida e nítida
  const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
  const scaleRatio = 2 / 3;
  const width = even(Math.round(baseSpec.width * scaleRatio));
  const height = even(Math.round(baseSpec.height * scaleRatio));
  const safeTop = Math.round(baseSpec.safeTop * scaleRatio);
  const safeBottom = Math.round(baseSpec.safeBottom * scaleRatio);
  const fps = 24;

  const rawDuration = (await getMediaDuration(sourceVideoPath)) || 20;
  onProgress({ percent: 10, stage: 'analyzing', message: `🎙️ Analisando vídeo gravado (${rawDuration.toFixed(1)}s)...` });

  // 1. Jump Cuts automáticos (remoção de silêncios) + Color Grading + Enquadramento
  const gradeEqMap = {
    'teal-orange': ',eq=contrast=1.08:saturation=1.15',
    'editorial-moody': ',eq=contrast=1.12:saturation=0.88:brightness=-0.03',
    'clean-corporate': ',eq=contrast=1.05:saturation=1.06:brightness=0.02',
    'luxury-warm': ',eq=contrast=1.08:saturation=1.05',
    none: ''
  };
  const gradeFilter = gradeEqMap[colorGrade] ?? gradeEqMap['clean-corporate'];
  const baseVideoPath = path.join(workDir, 'th_base.mp4');

  let speechSegments = [];
  if (removeSilences && rawDuration >= 5) {
    onProgress({ percent: 18, stage: 'jump_cuts', message: '✂️ Detectando pausas e aplicando Jump Cuts automáticos...' });
    speechSegments = await detectSpeechSegments(sourceVideoPath, rawDuration);
  }

  if (speechSegments.length >= 2) {
    const vParts = [];
    const aParts = [];
    const concatIn = [];
    speechSegments.forEach((seg, i) => {
      vParts.push(`[0:v]trim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},setpts=PTS-STARTPTS[v${i}]`);
      aParts.push(`[0:a]atrim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},asetpts=PTS-STARTPTS[a${i}]`);
      concatIn.push(`[v${i}][a${i}]`);
    });
    const fc = [
      ...vParts,
      ...aParts,
      `${concatIn.join('')}concat=n=${speechSegments.length}:v=1:a=1[vc][ac]`,
      `[vc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps},setsar=1${gradeFilter}[vout]`
    ].join(';');

    await runFfmpeg([
      '-y', '-threads', '0',
      '-i', sourceVideoPath,
      '-filter_complex', fc,
      '-map', '[vout]',
      '-map', '[ac]',
      '-c:v', 'libx264', '-preset', 'superfast', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      baseVideoPath
    ]);
  } else {
    await runFfmpeg([
      '-y', '-threads', '0',
      '-i', sourceVideoPath,
      '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps},setsar=1${gradeFilter}`,
      '-c:v', 'libx264', '-preset', 'superfast', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      baseVideoPath
    ]);
  }

  const editedDuration = (await getMediaDuration(baseVideoPath)) || rawDuration;
  const savedSeconds = Math.max(0, Number((rawDuration - editedDuration).toFixed(1)));

  // 2. Transcrição Whisper do vídeo pós-Jump-Cuts
  let transcript = null;
  const audioMp3 = path.join(workDir, 'th_audio.mp3');
  try {
    onProgress({ percent: 34, stage: 'transcribing', message: `🗣️ Transcrevendo fala com Whisper (${savedSeconds > 0 ? `${savedSeconds}s de silêncio removidos` : `${editedDuration.toFixed(1)}s`})...` });
    await runFfmpeg(['-y', '-i', baseVideoPath, '-vn', '-ar', '16000', '-ac', '1', '-b:a', '48k', audioMp3]);
    transcript = await transcribeAudioWithWhisper(audioMp3);
  } catch (err) {
    console.warn(`⚠️ [TalkingHead] Whisper falhou (${err.message}), prosseguindo sem legendas transcritas.`);
  }

  // 3. Injeção Agêntica de B-Roll (Cutaways por cima do apresentador mantendo a voz contínua)
  const cutawayOverlays = [];
  if (injectBroll && editedDuration >= 9) {
    onProgress({ percent: 48, stage: 'planning_broll', message: '🎬 Agente Diretor escolhendo momentos para injetar B-Roll por cima...' });
    const plan = await planBrollCutaways(transcript?.text || '', editedDuration, title);

    for (let i = 0; i < plan.length; i++) {
      const cut = plan[i];
      try {
        const vis = await resolveSceneVisual(
          { id: 100 + i, headline: title, narration: cut.visualQuery, visualQuery: cut.visualQuery },
          workDir,
          { brandColors, useAiVisuals: true, preferFastTiny: true, enableVisionCuration: false, wantSecondaryClip: false, aiVideoMaxClips: 0 }
        );
        const prepClip = path.join(workDir, `cutaway_${i}.mp4`);
        if (vis.type === 'video') {
          await runFfmpeg([
            '-y', '-stream_loop', '-1', '-t', cut.durationSec.toFixed(2), '-i', vis.path,
            '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps},setsar=1${gradeFilter}`,
            '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p',
            prepClip
          ]);
        } else {
          await runFfmpeg([
            '-y', '-loop', '1', '-framerate', String(fps), '-t', cut.durationSec.toFixed(2), '-i', vis.path,
            '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps},setsar=1${gradeFilter}`,
            '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p',
            prepClip
          ]);
        }
        if (fs.existsSync(prepClip)) {
          cutawayOverlays.push({
            path: prepClip,
            start: cut.startSec,
            end: Number((cut.startSec + cut.durationSec).toFixed(2)),
            query: cut.visualQuery
          });
        }
      } catch (err) {
        console.warn(`⚠️ [TalkingHead] Cutaway ${i + 1} ignorado: ${err.message}`);
      }
    }
  }

  // 4. Chrome de Marca + Legendas Karaokê sincronizadas com os segmentos do Whisper
  onProgress({ percent: 66, stage: 'compositing', message: `✨ Aplicando ${cutawayOverlays.length} cutaway(s) B-Roll, Brand Kit e Legendas Karaokê...` });

  const savedBk = loadSettings().brandKit || {};
  const chromePath = path.join(workDir, 'th_chrome.png');
  const chromeBuf = await renderSceneChromeOverlay({
    width,
    height,
    safeTop,
    safeBottom,
    sceneIndex: 1,
    totalScenes: 1,
    badge: 'TALKING HEAD',
    headline: title.slice(0, 56),
    brandName,
    brandHandle,
    brandColors,
    brandLogoPath: savedBk.logoPath || null,
    brandLogoPosition: savedBk.logoPosition || 'top-left',
    captionStyle
  });
  fs.writeFileSync(chromePath, chromeBuf);

  const captionOverlays = [];
  if (captionMode !== 'none' && Array.isArray(transcript?.segments) && transcript.segments.length > 0) {
    // Gera passos karaokê limitando a ~70 overlays para manter filter_complex ultrarrápido
    for (let sIdx = 0; sIdx < transcript.segments.length && captionOverlays.length < 70; sIdx++) {
      const seg = transcript.segments[sIdx];
      const segText = String(seg.text || '').trim();
      const segStart = Math.max(0, Number(seg.start || 0));
      const segDur = Math.max(0.4, Number(seg.end || segStart + 1.5) - segStart);
      if (!segText) continue;

      const steps = splitNarrationIntoKaraokeSteps(segText, segDur);
      for (let k = 0; k < steps.length && captionOverlays.length < 70; k++) {
        const st = steps[k];
        const capPath = path.join(workDir, `th_cap_${sIdx}_${k}.png`);
        const capBuf = await renderCaptionChunkOverlay({
          width,
          height,
          safeBottom,
          text: st.text,
          words: st.words,
          activeWordIdx: captionMode === 'karaoke' ? st.activeWordIdx : -1,
          activeWordEndIdx: captionMode === 'karaoke' ? st.activeWordEndIdx : -1,
          brandColors,
          captionStyle
        });
        fs.writeFileSync(capPath, capBuf);
        captionOverlays.push({
          path: capPath,
          start: Number((segStart + Number(st.start)).toFixed(2)),
          end: Number((segStart + Number(st.end)).toFixed(2))
        });
      }
    }
  }

  // Monta filter_complex encadeado: [0:v] -> Cutaways B-Roll (itsoffset) -> Chrome (eof_action=repeat) -> Legendas
  const inputs = ['-i', baseVideoPath];
  const filterSteps = [];
  let lastLabel = '0:v';
  let inputCounter = 1;

  for (let i = 0; i < cutawayOverlays.length; i++) {
    const cw = cutawayOverlays[i];
    inputs.push('-itsoffset', cw.start.toFixed(2), '-i', cw.path);
    const nextLabel = `vcw${i}`;
    filterSteps.push(
      `[${lastLabel}][${inputCounter}:v]overlay=0:0:eof_action=pass:enable='between(t,${cw.start},${cw.end})'[${nextLabel}]`
    );
    lastLabel = nextLabel;
    inputCounter++;
  }

  inputs.push('-i', chromePath);
  const chromeIdx = inputCounter++;
  filterSteps.push(`[${lastLabel}][${chromeIdx}:v]overlay=0:0:eof_action=repeat[vchr]`);
  lastLabel = 'vchr';

  for (let i = 0; i < captionOverlays.length; i++) {
    const co = captionOverlays[i];
    inputs.push('-i', co.path);
    const nextLabel = `vcap${i}`;
    filterSteps.push(
      `[${lastLabel}][${inputCounter}:v]overlay=0:0:eof_action=repeat:enable='between(t,${co.start},${co.end})'[${nextLabel}]`
    );
    lastLabel = nextLabel;
    inputCounter++;
  }

  const rawMergedPath = path.join(workDir, 'th_composited.mp4');
  await runFfmpeg([
    '-y', '-threads', '0',
    ...inputs,
    '-filter_complex', filterSteps.join(';'),
    '-map', `[${lastLabel}]`,
    '-map', '0:a?',
    '-vsync', 'cfr',
    '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'superfast', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy',
    '-movflags', '+faststart',
    rawMergedPath
  ]);

  // 5. Mixagem final com Trilha Sonora (auto-ducking) + Masterização Broadcast (-14 LUFS)
  onProgress({ percent: 88, stage: 'mixing_audio', message: '🎚️ Masterizando voz (-14 LUFS), trilha com auto-ducking e SFX...' });
  const fmtSlug = formatId.replace(':', 'x');
  const outName = `talking_head_${fmtSlug}.mp4`;
  const outPath = path.join(outputDir, outName);

  await mixBackgroundMusicAndSfx({
    inputVideoPath: rawMergedPath,
    outputVideoPath: outPath,
    durationSec: Number(editedDuration.toFixed(2)),
    transitionOffsets: cutawayOverlays.map(c => c.start),
    popOffsets: [],
    hookBoom: true,
    musicMood,
    musicVolume: 0.13,
    sfxEnabled: true
  });

  const thumbName = `thumb_th_${fmtSlug}.jpg`;
  const thumbPath = path.join(outputDir, thumbName);
  try {
    await runFfmpeg(['-y', '-i', outPath, '-ss', '00:00:00.80', '-vframes', '1', '-q:v', '3', thumbPath]);
  } catch {}

  const stat = fs.statSync(outPath);
  const finalDur = (await getMediaDuration(outPath)) || editedDuration;

  try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}

  const outputs = [
    {
      format: `Talking Head (${formatId})`,
      name: `🎙️ Talking Head + B-Roll IA (${formatId})`,
      quality: 'hd720',
      renderEngine: 'talking-head-ia',
      width,
      height,
      fileName: outName,
      url: `/api/projects/${projectId}/files/${outName}`,
      thumbName: fs.existsSync(thumbPath) ? thumbName : null,
      thumbUrl: fs.existsSync(thumbPath) ? `/api/projects/${projectId}/files/${thumbName}` : null,
      sizeBytes: stat.size,
      sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
      durationSec: Number(finalDur.toFixed(2))
    }
  ];

  onProgress({ percent: 100, stage: 'completed', message: '🎙️ Talking Head + B-Roll IA finalizado!' });

  return {
    outputs,
    totalDurationSec: Number(finalDur.toFixed(2)),
    savedSeconds,
    cutawaysCount: cutawayOverlays.length,
    transcriptProvider: transcript?.provider || 'none',
    transcriptText: transcript?.text || ''
  };
}

module.exports = {
  runTalkingHeadPipeline
};
