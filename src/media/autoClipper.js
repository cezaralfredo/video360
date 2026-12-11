const fs = require('fs');
const path = require('path');
const { runFfmpeg, getMediaDuration } = require('../engine/ffmpeg');
const { loadSettings } = require('../config/settingsStore');
const { VIDEO_FORMATS } = require('../director');
const { isJevActive, callJevDecisions } = require('../director/jevDecider');
const {
  splitNarrationIntoKaraokeSteps,
  renderSceneChromeOverlay,
  renderCaptionChunkOverlay
} = require('./captionEngine');

/**
 * Motor Auto-Clipping (Estilo OpusClip + Jev System 1)
 * Converte vídeos longos (podcasts, entrevistas, aulas, lives) em múltiplos cortes verticais
 * com transcrição Whisper (Groq ou OpenAI), ranqueamento viral via Jev, remoção de silêncios
 * e legendas Karaokê sincronizadas.
 */

function resolveWhisperCredentials() {
  const s = loadSettings();
  const llm = s.llm || {};
  const tts = s.tts || {};

  // 1. Chave Groq (Whisper Large v3 Turbo — ultrarrápido e gratuito/barato)
  if (s.media?.whisperApiKey) {
    const k = s.media.whisperApiKey.trim();
    if (k.startsWith('gsk_')) {
      return { provider: 'groq', apiKey: k, url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo' };
    }
    return { provider: 'openai', apiKey: k, url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1' };
  }
  if (llm.apiKey && (llm.provider === 'groq' || llm.apiKey.startsWith('gsk_'))) {
    return { provider: 'groq', apiKey: llm.apiKey.trim(), url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo' };
  }
  if (process.env.GROQ_API_KEY) {
    return { provider: 'groq', apiKey: process.env.GROQ_API_KEY.trim(), url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo' };
  }
  if (tts.openaiApiKey) {
    return { provider: 'openai', apiKey: tts.openaiApiKey.trim(), url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1' };
  }
  if (llm.apiKey && (llm.provider === 'openai' || (llm.apiKey.startsWith('sk-') && !llm.apiKey.startsWith('sk-or-') && !llm.apiKey.startsWith('sk-ant-')))) {
    return { provider: 'openai', apiKey: llm.apiKey.trim(), url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1' };
  }
  if (process.env.OPENAI_API_KEY) {
    return { provider: 'openai', apiKey: process.env.OPENAI_API_KEY.trim(), url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1' };
  }
  return null;
}

/**
 * Transcreve o áudio extraído (16kHz mono MP3) usando Groq Whisper ou OpenAI Whisper.
 */
async function transcribeAudioWithWhisper(audioMp3Path) {
  const creds = resolveWhisperCredentials();
  if (!creds) return null;

  const buf = fs.readFileSync(audioMp3Path);
  const form = new FormData();
  const blob = new Blob([buf], { type: 'audio/mpeg' });
  form.append('file', blob, 'audio.mp3');
  form.append('model', creds.model);
  form.append('response_format', 'verbose_json');
  form.append('language', 'pt');
  form.append('timestamp_granularities[]', 'segment');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const res = await fetch(creds.url, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${creds.apiKey}` },
      body: form,
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Whisper HTTP ${res.status}`);
    }
    return {
      provider: creds.provider,
      model: creds.model,
      text: data.text || '',
      segments: Array.isArray(data.segments) ? data.segments : []
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Agrupa segmentos transcritos em janelas candidatas de corte (entre 18s e targetDurationSec + 10s).
 */
function buildCandidateClipsFromTranscript(segments, totalDuration, targetDurationSec = 35) {
  if (!Array.isArray(segments) || segments.length === 0) {
    // Fallback inteligente sem transcrição: divide o vídeo em fatias equilibradas
    const count = Math.max(1, Math.min(6, Math.floor(totalDuration / Math.max(15, targetDurationSec))));
    const step = totalDuration / count;
    const clips = [];
    for (let i = 0; i < count; i++) {
      const start = Number((i * step).toFixed(2));
      const dur = Math.min(targetDurationSec, Math.max(10, totalDuration - start));
      clips.push({
        index: i,
        start,
        end: Number((start + dur).toFixed(2)),
        durationSec: Number(dur.toFixed(2)),
        text: '',
        headline: `Corte Destaque #${i + 1}`,
        viralScore: 7.0
      });
    }
    return clips;
  }

  const candidates = [];
  let i = 0;
  while (i < segments.length) {
    const start = Number(segments[i].start || 0);
    let end = Number(segments[i].end || start + 5);
    const texts = [String(segments[i].text || '').trim()];
    let j = i + 1;

    while (j < segments.length && (Number(segments[j].end || end) - start) < targetDurationSec) {
      end = Number(segments[j].end || end);
      texts.push(String(segments[j].text || '').trim());
      j++;
    }

    const dur = end - start;
    if (dur >= 8) {
      const fullText = texts.join(' ').replace(/\s+/g, ' ').trim();
      const firstSentence = fullText.split(/[.!?]/)[0].trim();
      candidates.push({
        index: candidates.length,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        durationSec: Number(dur.toFixed(2)),
        text: fullText,
        headline: (firstSentence || fullText).slice(0, 62) || `Corte #${candidates.length + 1}`,
        viralScore: 7.0
      });
    }
    i = Math.max(i + 1, j);
  }

  return candidates;
}

/**
 * Pontua e ordena candidatos usando Jev System 1 (OpenRouter Decisions API) quando ativo.
 */
async function rankClipsWithJev(candidates, maxClips = 3) {
  if (candidates.length <= 1) return candidates.slice(0, maxClips);
  if (!isJevActive() || candidates.every(c => !c.text)) {
    return candidates.slice(0, maxClips);
  }

  const pool = candidates.slice(0, 10);
  const scored = [];

  for (const clip of pool) {
    try {
      const res = await callJevDecisions({
        state: {
          clip_duration_sec: clip.durationSec,
          transcript: clip.text.slice(0, 900)
        },
        questions: {
          viral_potential: {
            type: 'score',
            instructions: 'Avalie o potencial viral e de retenção deste corte de vídeo para Reels/TikTok/Shorts.',
            criteria: [
              'Baixo: fala desconexa, introdução lenta ou sem valor claro',
              'Mediano: informativo mas pouco envolvente',
              'Alto: insight claro, bom gancho e história fechada',
              'Viral: gancho muito forte, opinião marcante ou dica altamente compartilhável'
            ]
          },
          is_standalone: {
            type: 'noul',
            instructions: 'Este trecho faz sentido sozinho sem precisar de contexto anterior?',
            criteria: {
              true: 'Começa e termina com ideia clara e independente.',
              false: 'Depende de explicações anteriores para ser entendido.'
            }
          }
        },
        timeoutMs: 9000
      });

      const rawScore = typeof res.answers?.viral_potential?.score === 'number' ? res.answers.viral_potential.score : 1.8;
      const standalone = typeof res.answers?.is_standalone?.noul === 'number' ? res.answers.is_standalone.noul : 0.5;
      const viralScore = Math.round(((rawScore / 3) * 8 + standalone * 2) * 10) / 10;
      scored.push({ ...clip, viralScore, standalonePct: Math.round(standalone * 100), rankedBy: res.model });
    } catch {
      scored.push(clip);
    }
  }

  return scored
    .sort((a, b) => (b.viralScore || 0) - (a.viralScore || 0))
    .slice(0, maxClips);
}

/**
 * Executa o pipeline completo de Auto-Clipping para um vídeo longo enviado.
 */
async function runAutoClipPipeline({
  projectId,
  sourceVideoPath,
  outputDir,
  maxClips = 3,
  targetDurationSec = 35,
  formatId = '9:16',
  captionStyle = 'hormozi-bold',
  removeSilences = true,
  brandName = 'Anauê Design',
  brandHandle = '@anauedesign',
  brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
  onProgress = () => {}
}) {
  fs.mkdirSync(outputDir, { recursive: true });
  const workDir = path.join(outputDir, 'work_autoclip');
  fs.mkdirSync(workDir, { recursive: true });

  const formatSpec = VIDEO_FORMATS[formatId] || VIDEO_FORMATS['9:16'];
  const totalDuration = await getMediaDuration(sourceVideoPath);
  if (!totalDuration || totalDuration < 5) {
    throw new Error('Vídeo muito curto ou inválido para Auto-Clipping (mínimo 5 segundos).');
  }

  onProgress({ percent: 10, stage: 'extracting_audio', message: `Extraindo áudio do vídeo (${totalDuration.toFixed(0)}s) para transcrição...` });

  // 1. Extrair áudio mono leve 16kHz MP3 para Whisper
  const audioMp3 = path.join(workDir, 'source_audio.mp3');
  await runFfmpeg([
    '-y',
    '-i', sourceVideoPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-b:a', '48k',
    audioMp3
  ]);

  // 2. Transcrição Whisper (Groq ou OpenAI, se disponível)
  onProgress({ percent: 24, stage: 'transcribing', message: 'Transcrevendo áudio com timestamps (Whisper)...' });
  let transcript = null;
  try {
    transcript = await transcribeAudioWithWhisper(audioMp3);
  } catch (err) {
    console.warn(`⚠️ [AutoClip] Whisper indisponível (${err.message}). Seguindo com fatiamento inteligente.`);
  }

  // 3. Montar candidatos e ranquear com Jev System 1
  onProgress({ percent: 40, stage: 'ranking', message: 'Analisando melhores momentos virais com Jev System 1...' });
  const candidates = buildCandidateClipsFromTranscript(transcript?.segments || [], totalDuration, targetDurationSec);
  const selectedClips = await rankClipsWithJev(candidates, Math.max(1, Math.min(5, Number(maxClips) || 3)));

  const savedBrandKit = loadSettings().brandKit || {};
  const brandLogoPath = savedBrandKit.logoPath || null;
  const brandLogoPosition = savedBrandKit.logoPosition || 'top-left';
  const renderedOutputs = [];

  // 4. Cortar, re-enquadrar, remover silêncios e aplicar overlays + Karaokê em cada corte
  for (let i = 0; i < selectedClips.length; i++) {
    const clip = selectedClips[i];
    const clipNum = i + 1;
    const pct = 45 + Math.round((i / selectedClips.length) * 48);
    onProgress({
      percent: pct,
      stage: 'rendering_clip',
      message: `Renderizando Corte #${clipNum}/${selectedClips.length} (${clip.start}s–${clip.end}s · Nota ${clip.viralScore}/10)...`
    });

    const rawCutPath = path.join(workDir, `cut_raw_${clipNum}.mp4`);
    const cutDur = Math.max(5, clip.end - clip.start);

    // 4a. Recorta e opcionalmente comprime silêncios longos (>0.9s abaixo de -38dB)
    const cutArgs = [
      '-y',
      '-ss', clip.start.toFixed(2),
      '-t', cutDur.toFixed(2),
      '-i', sourceVideoPath,
      '-vf', `scale=${formatSpec.width}:${formatSpec.height}:force_original_aspect_ratio=increase,crop=${formatSpec.width}:${formatSpec.height},fps=30,setsar=1`,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2'
    ];
    if (removeSilences) {
      cutArgs.splice(cutArgs.indexOf('-c:a'), 0, '-af', 'silenceremove=stop_periods=-1:stop_duration=0.9:stop_threshold=-38dB');
    }
    cutArgs.push(rawCutPath);
    await runFfmpeg(cutArgs);

    const actualDur = (await getMediaDuration(rawCutPath)) || cutDur;

    // 4b. Overlay editorial superior (Logo PNG / Manchete do corte) + Karaokê
    const chromePath = path.join(workDir, `clip_chrome_${clipNum}.png`);
    const chromeBuf = await renderSceneChromeOverlay({
      width: formatSpec.width,
      height: formatSpec.height,
      safeTop: formatSpec.safeTop,
      safeBottom: formatSpec.safeBottom,
      sceneIndex: clipNum,
      totalScenes: selectedClips.length,
      badge: `CORTE #${clipNum} · ★ ${clip.viralScore}/10`,
      headline: clip.headline,
      brandName,
      brandHandle,
      brandColors,
      brandLogoPath,
      brandLogoPosition,
      captionStyle
    });
    fs.writeFileSync(chromePath, chromeBuf);

    const karaokeSteps = clip.text ? splitNarrationIntoKaraokeSteps(clip.text, actualDur) : [];
    const inputs = ['-i', rawCutPath, '-i', chromePath];
    const filters = [`[0:v][1:v]overlay=0:0:eof_action=repeat[v1]`];
    let lastLabel = 'v1';

    for (let c = 0; c < karaokeSteps.length; c++) {
      const st = karaokeSteps[c];
      const capPath = path.join(workDir, `clip_cap_${clipNum}_${c}.png`);
      const capBuf = await renderCaptionChunkOverlay({
        width: formatSpec.width,
        height: formatSpec.height,
        safeBottom: formatSpec.safeBottom,
        text: st.text,
        words: st.words,
        activeWordIdx: st.activeWordIdx,
        activeWordEndIdx: st.activeWordEndIdx,
        brandColors,
        captionStyle
      });
      fs.writeFileSync(capPath, capBuf);
      const inIdx = 2 + c;
      const nextLabel = `v${c + 2}`;
      inputs.push('-i', capPath);
      filters.push(`[${lastLabel}][${inIdx}:v]overlay=0:0:eof_action=repeat:enable='between(t,${st.start},${st.end})'[${nextLabel}]`);
      lastLabel = nextLabel;
    }

    const outName = `clip_${clipNum}_${formatId.replace(':', 'x')}.mp4`;
    const outPath = path.join(outputDir, outName);

    await runFfmpeg([
      '-y',
      ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', `[${lastLabel}]`,
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      outPath
    ]);

    const thumbName = `thumb_clip_${clipNum}.jpg`;
    const thumbPath = path.join(outputDir, thumbName);
    try {
      await runFfmpeg(['-y', '-i', outPath, '-ss', '00:00:00.50', '-vframes', '1', '-q:v', '3', thumbPath]);
    } catch {}

    const stat = fs.statSync(outPath);
    renderedOutputs.push({
      format: `Corte #${clipNum} (${formatId})`,
      clipNumber: clipNum,
      viralScore: clip.viralScore,
      headline: clip.headline,
      transcript: clip.text,
      startSec: clip.start,
      endSec: clip.end,
      name: `✂️ Corte #${clipNum} (★ ${clip.viralScore}/10)`,
      width: formatSpec.width,
      height: formatSpec.height,
      fileName: outName,
      url: `/api/projects/${projectId}/files/${outName}`,
      thumbName: fs.existsSync(thumbPath) ? thumbName : null,
      thumbUrl: fs.existsSync(thumbPath) ? `/api/projects/${projectId}/files/${thumbName}` : null,
      sizeBytes: stat.size,
      sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
      durationSec: Number(actualDur.toFixed(2))
    });
  }

  try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}

  onProgress({ percent: 100, stage: 'completed', message: `✂️ ${renderedOutputs.length} corte(s) viral(is) pronto(s)!` });

  return {
    transcriptProvider: transcript?.provider || 'ffmpeg-smart-slice',
    clipsCount: renderedOutputs.length,
    outputs: renderedOutputs,
    clipsMeta: selectedClips
  };
}

module.exports = {
  resolveWhisperCredentials,
  transcribeAudioWithWhisper,
  runAutoClipPipeline
};
