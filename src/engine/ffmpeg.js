const fs = require('fs');
const { spawn, spawnSync } = require('child_process');
const { AppError } = require('../contracts/errors');
const { getAbortSignal, trackChildProcess, cancellationError } = require('./runContext');

let cachedFfmpegPath = null;
let cachedFfprobePath = null;

/**
 * Resolve o binário do FFmpeg: prioriza FFmpeg nativo do sistema (Docker Linux)
 * e faz fallback automático para ffmpeg-static (desenvolvimento Windows/Mac).
 */
function getFfmpegPath() {
  if (cachedFfmpegPath) return cachedFfmpegPath;

  const sysCheck = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (sysCheck.status === 0) {
    cachedFfmpegPath = 'ffmpeg';
    return cachedFfmpegPath;
  }

  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath && fs.existsSync(staticPath)) {
      cachedFfmpegPath = staticPath;
      return cachedFfmpegPath;
    }
  } catch {}

  cachedFfmpegPath = 'ffmpeg';
  return cachedFfmpegPath;
}

/**
 * Resolve o binário do FFprobe (sistema -> ffprobe-static).
 */
function getFfprobePath() {
  if (cachedFfprobePath) return cachedFfprobePath;

  const sysCheck = spawnSync('ffprobe', ['-version'], { stdio: 'ignore' });
  if (sysCheck.status === 0) {
    cachedFfprobePath = 'ffprobe';
    return cachedFfprobePath;
  }

  try {
    const staticObj = require('ffprobe-static');
    const p = typeof staticObj === 'string' ? staticObj : staticObj?.path;
    if (p && fs.existsSync(p)) {
      cachedFfprobePath = p;
      return cachedFfprobePath;
    }
  } catch {}

  cachedFfprobePath = 'ffprobe';
  return cachedFfprobePath;
}

/**
 * Executa FFmpeg de forma assíncrona (não bloqueia o Event Loop do Node.js).
 * Suporta cancelamento via `options.signal` ou pelo contexto de job (AsyncLocalStorage)
 * e encerra o processo filho imediatamente em caso de cancelamento/timeout.
 */
function runFfmpeg(args, options = {}) {
  const opts = (typeof options === 'number') ? { timeoutMs: options } : (options || {});
  const timeoutMs = Number(opts.timeoutMs) || 240000; // 4 min máx. por etapa
  const ctxSignal = getAbortSignal();
  const signal = opts.signal || ctxSignal;
  const spawnOpts = { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...opts };
  delete spawnOpts.timeoutMs;
  delete spawnOpts.signal;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(cancellationError(signal.reason));
    }

    const bin = getFfmpegPath();
    let child;
    try {
      child = spawn(bin, args, spawnOpts);
    } catch (spawnErr) {
      return reject(new AppError('FFMPEG_FAILED', `Falha ao iniciar FFmpeg (${bin}): ${spawnErr.message}`, {
        status: 500,
        retryable: true
      }));
    }

    const disposeTracking = trackChildProcess(child);
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
      }
      try { disposeTracking(); } catch {}
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);

    const onAbort = () => {
      cancelled = true;
      try { child.kill('SIGKILL'); } catch {}
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      if (stderr.length > 12000) stderr = stderr.slice(-8000);
    });

    child.on('error', err => {
      finishReject(new AppError('FFMPEG_FAILED', `Falha ao iniciar FFmpeg (${bin}): ${err.message}`, {
        status: 500,
        retryable: true
      }));
    });
    child.on('close', code => {
      if (settled) return;
      if (cancelled) {
        return finishReject(cancellationError(signal?.reason));
      }
      if (timedOut) {
        return finishReject(new AppError('FFMPEG_TIMEOUT', `FFmpeg excedeu o tempo limite de ${Math.round(timeoutMs / 1000)}s.`, {
          status: 504,
          retryable: true
        }));
      }
      if (code === 0) {
        settled = true;
        cleanup();
        resolve({ code, stderr });
      } else {
        const tail = stderr.split('\n').slice(-10).join('\n');
        finishReject(new AppError('FFMPEG_FAILED', `FFmpeg saiu com código ${code}:\n${tail}`, {
          status: 500,
          retryable: true
        }));
      }
    });
  });
}

/**
 * Obtém duração exata (em segundos) de um arquivo de áudio ou vídeo via FFprobe.
 */
function probeDuration(filePath) {
  return new Promise((resolve) => {
    if (!filePath || !fs.existsSync(filePath)) return resolve(0);
    const bin = getFfprobePath();
    const child = spawn(bin, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

    let out = '';
    child.stdout.on('data', c => { out += c.toString(); });
    child.on('error', () => resolve(0));
    child.on('close', () => {
      const val = parseFloat(out.trim());
      resolve(Number.isFinite(val) && val > 0 ? val : 0);
    });
  });
}

function parseFraction(str) {
  if (!str) return 0;
  const parts = String(str).split('/');
  if (parts.length === 2) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return Number((a / b).toFixed(3));
    return 0;
  }
  const n = Number(str);
  return Number.isFinite(n) ? Number(n.toFixed(3)) : 0;
}

/**
 * Probe estruturado de mídia via FFprobe (formato, streams de vídeo/áudio, fps, bitrate).
 */
function probeMedia(filePath) {
  return new Promise((resolve, reject) => {
    if (!filePath || !fs.existsSync(filePath)) {
      return reject(new AppError('FILE_NOT_FOUND', `Arquivo de mídia não encontrado: ${filePath || '(vazio)'}`, {
        status: 404
      }));
    }
    const bin = getFfprobePath();
    const child = spawn(bin, [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', c => { out += c.toString(); });
    child.stderr.on('data', c => { err += c.toString(); });
    child.on('error', e => {
      reject(new AppError('FFPROBE_FAILED', `Falha ao iniciar FFprobe: ${e.message}`, { status: 500, retryable: true }));
    });
    child.on('close', code => {
      if (code !== 0) {
        return reject(new AppError('FFPROBE_FAILED', `FFprobe falhou (código ${code}): ${err.slice(-500)}`, {
          status: 500,
          retryable: true
        }));
      }
      try {
        const parsed = JSON.parse(out || '{}');
        const format = parsed.format || {};
        const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
        const vStream = streams.find(s => s.codec_type === 'video') || null;
        const aStream = streams.find(s => s.codec_type === 'audio') || null;
        const stat = fs.statSync(filePath);
        const durationSec = Number(format.duration) || Number(vStream?.duration) || Number(aStream?.duration) || 0;
        resolve({
          ok: true,
          path: filePath,
          fileName: filePath.split(/[\\/]/).pop(),
          sizeBytes: stat.size,
          durationSec: Number(durationSec.toFixed(3)),
          bitrate: Number(format.bit_rate) || null,
          formatName: format.format_name || null,
          formatLongName: format.format_long_name || null,
          tags: format.tags || {},
          hasVideo: Boolean(vStream),
          hasAudio: Boolean(aStream),
          video: vStream ? {
            codec: vStream.codec_name || null,
            codecLongName: vStream.codec_long_name || null,
            width: Number(vStream.width) || null,
            height: Number(vStream.height) || null,
            fps: parseFraction(vStream.avg_frame_rate) || parseFraction(vStream.r_frame_rate) || null,
            pixelFormat: vStream.pix_fmt || null,
            durationSec: Number(Number(vStream.duration || durationSec).toFixed(3)),
            bitrate: Number(vStream.bit_rate) || null,
            nbFrames: Number(vStream.nb_frames) || null
          } : null,
          audio: aStream ? {
            codec: aStream.codec_name || null,
            codecLongName: aStream.codec_long_name || null,
            sampleRate: Number(aStream.sample_rate) || null,
            channels: Number(aStream.channels) || null,
            channelLayout: aStream.channel_layout || null,
            bitrate: Number(aStream.bit_rate) || null,
            durationSec: Number(Number(aStream.duration || durationSec).toFixed(3))
          } : null,
          streamsCount: streams.length
        });
      } catch (parseErr) {
        reject(new AppError('FFPROBE_FAILED', `Não foi possível interpretar a saída do FFprobe: ${parseErr.message}`, {
          status: 500,
          retryable: true
        }));
      }
    });
  });
}

function parseLoudnormJson(stderr = '') {
  const text = String(stderr || '');
  const matches = [...text.matchAll(/\{[^{}]*"input_i"[\s\S]*?\}/g)];
  if (matches.length === 0) return null;
  const raw = matches[matches.length - 1][0];
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseSilenceSegments(stderr = '') {
  const text = String(stderr || '');
  const starts = [...text.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map(m => Number(m[1])).filter(Number.isFinite);
  const ends = [...text.matchAll(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g)]
    .map(m => ({ end: Number(m[1]), duration: Number(m[2]) }));
  const segments = [];
  for (let i = 0; i < Math.max(starts.length, ends.length); i++) {
    const start = starts[i] ?? null;
    const endInfo = ends[i] || null;
    if (start === null && !endInfo) continue;
    segments.push({
      startSec: start !== null ? Number(Math.max(0, start).toFixed(3)) : null,
      endSec: endInfo ? Number(endInfo.end.toFixed(3)) : null,
      durationSec: endInfo ? Number(endInfo.duration.toFixed(3)) : null
    });
  }
  return segments;
}

function parseBlackSegments(stderr = '') {
  const text = String(stderr || '');
  const out = [];
  for (const m of text.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) {
    out.push({
      startSec: Number(Number(m[1]).toFixed(3)),
      endSec: Number(Number(m[2]).toFixed(3)),
      durationSec: Number(Number(m[3]).toFixed(3))
    });
  }
  return out;
}

/**
 * Análise técnica fechada de um MP4: probe + loudness (-14 LUFS target) +
 * silencedetect + blackdetect. Retorna estrutura legível por máquina para QA.
 */
async function analyzeMediaQuality(filePath, options = {}) {
  const probe = await probeMedia(filePath);
  const checks = [];
  const warnings = [];
  const audio = {
    integratedLufs: null,
    truePeakDb: null,
    lra: null,
    thresholdDb: null,
    silenceSegments: [],
    silenceTotalSec: 0,
    targetLufs: -14,
    withinTarget: null
  };
  const video = { blackSegments: [], blackTotalSec: 0 };

  if (!probe.hasAudio) {
    checks.push({ id: 'audio_stream', status: 'warn', message: 'Arquivo sem trilha de áudio.' });
    warnings.push('Arquivo sem trilha de áudio.');
  }

  let stderr = '';
  let analysisError = null;
  try {
    const r = await runFfmpeg([
      '-hide_banner',
      '-nostats',
      '-i', filePath,
      ...(probe.hasVideo ? ['-vf', 'blackdetect=d=0.5:pix_th=0.10'] : []),
      ...(probe.hasAudio ? ['-af', 'loudnorm=print_format=json,silencedetect=noise=-45dB:d=0.8'] : []),
      '-f', 'null',
      process.platform === 'win32' ? 'NUL' : '/dev/null'
    ], { timeoutMs: options.timeoutMs || 180000 });
    stderr = r.stderr || '';
  } catch (err) {
    if (err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT') throw err;
    analysisError = err.message;
    warnings.push(`Análise profunda indisponível: ${err.message}`);
  }

  if (stderr) {
    const ln = parseLoudnormJson(stderr);
    if (ln) {
      const i = parseFloat(ln.input_i);
      const tp = parseFloat(ln.input_tp);
      const lra = parseFloat(ln.input_lra);
      const th = parseFloat(ln.input_thresh);
      if (Number.isFinite(i)) audio.integratedLufs = Number(i.toFixed(2));
      if (Number.isFinite(tp)) audio.truePeakDb = Number(tp.toFixed(2));
      if (Number.isFinite(lra)) audio.lra = Number(lra.toFixed(2));
      if (Number.isFinite(th)) audio.thresholdDb = Number(th.toFixed(2));
      if (audio.integratedLufs !== null) {
        audio.withinTarget = Math.abs(audio.integratedLufs - audio.targetLufs) <= 1.5;
      }
    }
    audio.silenceSegments = parseSilenceSegments(stderr);
    audio.silenceTotalSec = Number(audio.silenceSegments.reduce((acc, s) => acc + (s.durationSec || 0), 0).toFixed(2));
    video.blackSegments = parseBlackSegments(stderr);
    video.blackTotalSec = Number(video.blackSegments.reduce((acc, s) => acc + (s.durationSec || 0), 0).toFixed(2));
  }

  if (audio.integratedLufs !== null) {
    checks.push({
      id: 'audio_loudness',
      status: audio.withinTarget ? 'pass' : 'warn',
      message: audio.withinTarget
        ? `Loudness dentro da meta broadcast (${audio.integratedLufs} LUFS, alvo -14 LUFS).`
        : `Loudness fora da meta de -14 LUFS (medido ${audio.integratedLufs} LUFS).`,
      measured: audio.integratedLufs,
      target: audio.targetLufs
    });
    if (!audio.withinTarget) warnings.push(`Loudness ${audio.integratedLufs} LUFS fora da meta -14 LUFS.`);
  }
  if (audio.truePeakDb !== null && audio.truePeakDb > -0.5) {
    warnings.push(`True peak alto (${audio.truePeakDb} dBTP) — risco de clipping.`);
    checks.push({ id: 'audio_true_peak', status: 'warn', message: `True peak ${audio.truePeakDb} dBTP acima do recomendado (-1.5 dBTP).` });
  }
  if (audio.silenceTotalSec > 2.0) {
    warnings.push(`Silêncio detectado: ${audio.silenceTotalSec}s no total.`);
    checks.push({ id: 'audio_silence', status: 'warn', message: `${audio.silenceTotalSec}s de silêncio (> -45dB) detectados.`, segments: audio.silenceSegments.length });
  }
  if (video.blackSegments.length > 0) {
    warnings.push(`Frames pretos detectados: ${video.blackTotalSec}s no total.`);
    checks.push({ id: 'video_black_frames', status: 'warn', message: `${video.blackTotalSec}s de tela preta detectados.`, segments: video.blackSegments });
  }
  if (probe.hasVideo && probe.hasAudio) {
    checks.push({ id: 'av_streams', status: 'pass', message: `Vídeo ${probe.video.width}x${probe.video.height} @ ${probe.video.fps}fps + áudio ${probe.audio.codec} ${probe.audio.sampleRate}Hz.` });
  }
  if (analysisError) {
    checks.push({ id: 'deep_analysis', status: 'warn', message: `Análise profunda indisponível: ${analysisError}` });
  }

  return {
    ok: true,
    filePath,
    probe,
    audio,
    video,
    checks,
    warnings,
    analysisError
  };
}

/**
 * Verifica saúde do binário FFmpeg para o endpoint /api/health.
 */
function checkFfmpegAvailable() {
  const bin = getFfmpegPath();
  const res = spawnSync(bin, ['-version'], { encoding: 'utf8', windowsHide: true });
  return {
    available: res.status === 0,
    binary: bin,
    version: res.status === 0 ? (res.stdout || '').split('\n')[0] : null
  };
}

module.exports = {
  getFfmpegPath,
  getFfprobePath,
  runFfmpeg,
  probeDuration,
  getMediaDuration: probeDuration,
  probeMedia,
  analyzeMediaQuality,
  checkFfmpegAvailable
};
