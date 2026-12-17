const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { AppError } = require('../contracts/errors');
const { getJobContext, throwIfCancelled, cancellationError } = require('./runContext');
const { timeStage } = require('./telemetry');

/**
 * Motor de Renderização Cinematográfica Remotion Pro (Video360 Studio v2.6)
 * Renderiza o Video Blueprint em Motion Graphics React (24fps cinema / 20fps draft)
 * usando Chromium Headless com cache persistente de bundle Webpack e micro-servidor HTTP local para assets.
 * É a fonte única de verdade também para o Preview Rápido (draft), garantindo arquétipos,
 * 2.5D, legendas e transições idênticos ao render final.
 */

const REMOTION_ENTRY = path.join(__dirname, '..', 'remotion', 'index.js');
const BUNDLE_OUT_DIR = path.join(__dirname, '..', '..', 'data', 'remotion-bundle');
let cachedBundleLocation = null;
let cachedBundleMtime = 0;

function findChromeExecutable() {
  const candidates = [
    process.env.REMOTION_CHROME_EXECUTABLE,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getMaxMtimeRecursive(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let max = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    try {
      if (entry.isDirectory()) {
        const sub = getMaxMtimeRecursive(full);
        if (sub > max) max = sub;
      } else {
        const m = fs.statSync(full).mtimeMs;
        if (m > max) max = m;
      }
    } catch {}
  }
  return max;
}

function getLatestRemotionSourceMtime() {
  const remDir = path.join(__dirname, '..', 'remotion');
  const contractsDir = path.join(__dirname, '..', 'contracts');
  return Math.max(getMaxMtimeRecursive(remDir), getMaxMtimeRecursive(contractsDir));
}

async function getOrBuildRemotionBundle() {
  const latestMtime = getLatestRemotionSourceMtime();
  if (cachedBundleLocation && fs.existsSync(cachedBundleLocation) && cachedBundleMtime >= latestMtime) {
    return cachedBundleLocation;
  }

  const { bundle } = require('@remotion/bundler');
  // Limpa diretório de bundle anterior no volume persistente para nunca reutilizar chunks antigos após deploy
  try { fs.rmSync(BUNDLE_OUT_DIR, { recursive: true, force: true }); } catch {}
  fs.mkdirSync(BUNDLE_OUT_DIR, { recursive: true });
  console.log('📦 [Remotion] Compilando bundle React Motion Graphics (cacheado para próximos renders)...');

  const serveUrl = await bundle({
    entryPoint: REMOTION_ENTRY,
    outDir: BUNDLE_OUT_DIR,
    onProgress: () => {}
  });

  cachedBundleLocation = serveUrl;
  cachedBundleMtime = latestMtime;
  return serveUrl;
}

/**
 * Sobe um servidor HTTP efêmero local (127.0.0.1:0) com suporte a Range requests
 * para o Chromium do Remotion carregar vídeos B-Roll, imagens, áudio TTS e Logo PNG instantaneamente.
 */
function startTempAssetServer(assetMap) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const key = decodeURIComponent((req.url || '/').replace(/^\/+/, '').split('?')[0]);
      const filePath = assetMap.get(key);
      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end('Not found');
      }

      const ext = path.extname(filePath).toLowerCase();
      const mimeMap = {
        '.mp4': 'video/mp4',
        '.mov': 'video/quicktime',
        '.webm': 'video/webm',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp'
      };
      const contentType = mimeMap[ext] || 'application/octet-stream';
      const stat = fs.statSync(filePath);
      const range = req.headers.range;

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
        if (!m) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || start >= stat.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': (end - start) + 1,
          'Content-Type': contentType
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Content-Type': contentType
        });
        fs.createReadStream(filePath).pipe(res);
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

/**
 * Renderiza um formato completo (9:16, 16:9, 4:5 ou 1:1) usando Remotion Motion Graphics.
 * Aceita quality 'draft' (540x960 @20fps), 'hd720' (720x1280 @24fps) ou 'final' (1080x1920 @24fps).
 */
async function renderFormatWithRemotion({
  preparedScenes,
  formatSpec,
  blueprint,
  quality = 'final',
  brandLogoPath = null,
  brandLogoPosition = 'top-left',
  outputMp4Path,
  onProgress = () => {}
}) {
  const { selectComposition, renderMedia, makeCancelSignal, isUserCancelledRender } = require('@remotion/renderer');
  throwIfCancelled();
  const bundleLocation = await timeStage('remotion_bundle', () => getOrBuildRemotionBundle(), {
    category: 'remotion_sub'
  });
  throwIfCancelled();

  // Mapeia todos os arquivos locais das cenas para o micro-servidor HTTP efêmero
  const assetMap = new Map();
  const registerAsset = (alias, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) return null;
    assetMap.set(alias, filePath);
    return alias;
  };

  const logoAlias = registerAsset('brand_logo.png', brandLogoPath);
  const { server, baseUrl } = await startTempAssetServer(assetMap);
  const jobCtx = getJobContext();
  let cancelSignal;
  let cancelRemotion = null;
  let onJobAbort = null;

  try {
    const scenesProps = preparedScenes.map((ps, idx) => {
      const i = idx + 1;
      const audioExt = path.extname(ps.audioPath || '.mp3') || '.mp3';
      const visExt = path.extname(ps.visual?.path || '.jpg') || '.jpg';
      const audioKey = registerAsset(`audio_${i}${audioExt}`, ps.audioPath);
      const visKey = registerAsset(`visual_${i}${visExt}`, ps.visual?.path);
      const secExt = path.extname(ps.secondaryVisual?.path || '.mp4') || '.mp4';
      const secVisKey = ps.secondaryVisual?.path ? registerAsset(`visual_${i}_b${secExt}`, ps.secondaryVisual.path) : null;

      return {
        id: ps.scene.id || i,
        role: ps.scene.role,
        layout: ps.scene.layout || 'hero-broll',
        layoutData: ps.scene.layoutData || {},
        badge: ps.scene.badge,
        headline: ps.scene.headline,
        narration: ps.scene.narration,
        cameraMotion: ps.scene.cameraMotion || 'zoom-in',
        durationSec: ps.durationSec,
        wordTimings: ps.wordTimings || [],
        audioUrl: audioKey ? `${baseUrl}/${audioKey}` : null,
        visualUrl: visKey ? `${baseUrl}/${visKey}` : null,
        visualType: ps.visual?.type || 'image',
        secondaryVisualUrl: secVisKey ? `${baseUrl}/${secVisKey}` : null,
        secondaryVisualType: ps.secondaryVisual?.type || null
      };
    });

    const isDraft = quality === 'draft';
    const is720 = quality === 'hd720';
    const inputProps = {
      title: blueprint.projectTitle || 'Video360 Studio',
      isDraft,
      fps: formatSpec.fps || (isDraft ? 15 : 24),
      width: formatSpec.width,
      height: formatSpec.height,
      baseWidth: formatSpec.baseWidth || formatSpec.width,
      baseHeight: formatSpec.baseHeight || formatSpec.height,
      safeTop: formatSpec.baseSafeTop || formatSpec.safeTop,
      safeBottom: formatSpec.baseSafeBottom || formatSpec.safeBottom,
      captionStyle: blueprint.captionStyle || 'hormozi-bold',
      captionMode: blueprint.captionMode || 'karaoke',
      colorGrade: blueprint.colorGrade || 'auto',
      cardTheme: blueprint.cardTheme || 'auto',
      transition: blueprint.transition || 'smoothleft',
      brand: {
        name: blueprint.brand?.name || 'Anauê Design',
        handle: blueprint.brand?.handle || '@anauedesign',
        colors: blueprint.brand?.colors || ['#0052FF', '#0A0E17', '#00D2FF'],
        logoUrl: logoAlias ? `${baseUrl}/${logoAlias}` : null,
        logoPosition: brandLogoPosition
      },
      scenes: scenesProps
    };

    const browserExecutable = findChromeExecutable();
    const chromiumOptions = {
      disableWebSecurity: true,
      gl: process.platform === 'linux' ? 'swangle' : undefined
    };
    const concurrency = Math.max(2, Math.min(4, os.cpus().length - 1));

    if (jobCtx?.signal) {
      const c = makeCancelSignal();
      cancelSignal = c.cancelSignal;
      cancelRemotion = c.cancel;
      if (jobCtx.signal.aborted) {
        cancelRemotion();
        throwIfCancelled();
      }
      onJobAbort = () => { try { cancelRemotion(); } catch {} };
      jobCtx.signal.addEventListener('abort', onJobAbort, { once: true });
    }

    const composition = await selectComposition({
      serveUrl: bundleLocation,
      id: 'Video360Main',
      inputProps,
      browserExecutable: browserExecutable || undefined,
      chromiumOptions
    });
    throwIfCancelled();

    try {
      await timeStage('remotion_render_media', () => renderMedia({
        composition,
        serveUrl: bundleLocation,
        codec: 'h264',
        x264Preset: isDraft ? 'ultrafast' : (is720 ? 'superfast' : 'veryfast'),
        imageFormat: 'jpeg',
        jpegQuality: isDraft ? 72 : (is720 ? 84 : 88),
        pixelFormat: 'yuv420p',
        crf: isDraft ? 28 : (is720 ? 23 : 21),
        concurrency,
        offthreadVideoThreads: 2,
        outputLocation: outputMp4Path,
        inputProps,
        browserExecutable: browserExecutable || undefined,
        chromiumOptions,
        cancelSignal,
        onProgress: ({ progress }) => {
          onProgress(Math.max(0, Math.min(1, progress)));
        }
      }), { category: 'remotion_sub', engine: 'remotion', format: formatSpec.id || null, quality });
    } catch (renderErr) {
      if (jobCtx?.signal?.aborted || isUserCancelledRender?.(renderErr)) {
        throw cancellationError(jobCtx?.signal?.reason);
      }
      if (renderErr?.name === 'AppError') throw renderErr;
      throw new AppError('RENDER_FAILED', `Remotion Pro falhou: ${renderErr?.message || renderErr}`, {
        status: 500,
        retryable: true
      });
    }

    return outputMp4Path;
  } finally {
    if (onJobAbort && jobCtx?.signal) {
      try { jobCtx.signal.removeEventListener('abort', onJobAbort); } catch {}
    }
    try { server.close(); } catch {}
  }
}

function checkRemotionAvailable() {
  try {
    require.resolve('@remotion/renderer');
    require.resolve('@remotion/bundler');
    const chrome = findChromeExecutable();
    return { available: true, browserExecutable: chrome || 'auto-headless-shell' };
  } catch {
    return { available: false, browserExecutable: null };
  }
}

module.exports = {
  renderFormatWithRemotion,
  checkRemotionAvailable,
  findChromeExecutable
};
