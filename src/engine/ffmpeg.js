const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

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
 */
function runFfmpeg(args, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 240000; // 4 min máx. por etapa
  return new Promise((resolve, reject) => {
    const bin = getFfmpegPath();
    const spawnOpts = { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options };
    delete spawnOpts.timeoutMs;
    const child = spawn(bin, args, spawnOpts);

    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);

    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      if (stderr.length > 12000) stderr = stderr.slice(-8000);
    });

    child.on('error', err => {
      clearTimeout(timer);
      reject(new Error(`Falha ao iniciar FFmpeg (${bin}): ${err.message}`));
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) {
        return reject(new Error(`FFmpeg excedeu o tempo limite de ${Math.round(timeoutMs / 1000)}s.`));
      }
      if (code === 0) {
        resolve({ code, stderr });
      } else {
        const tail = stderr.split('\n').slice(-10).join('\n');
        reject(new Error(`FFmpeg saiu com código ${code}:\n${tail}`));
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
  checkFfmpegAvailable
};
