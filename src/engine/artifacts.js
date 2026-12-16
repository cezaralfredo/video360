const fs = require('fs');
const path = require('path');
const { APP_VERSION, MANIFEST_SCHEMA_VERSION, EXPORT_SCHEMA_VERSION } = require('../contracts/version');
const { computeBlueprintChecksum, computeJsonChecksum, sha256Hex, sha256File } = require('../contracts/checksum');
const { sanitizeBlueprint } = require('../contracts/blueprint.schema');
const { buildWordTimeline, groupIntoCaptionWindows } = require('../contracts/captionTimeline');
const { loadSettings } = require('../config/settingsStore');
const { getProjectById, createProjectRecord } = require('../db/repositories/projectRepo');
const { listPersistentJobs } = require('../db/repositories/jobRepo');
const { checkFfmpegAvailable } = require('./ffmpeg');
const { checkRemotionAvailable } = require('./remotionRenderer');
const { estimateSceneDuration } = require('../director/validation');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'output');

function getProjectDir(projectId) {
  const safeId = String(projectId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(OUTPUT_DIR, safeId);
}

function slugify(title = 'video360') {
  return String(title || 'video360')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'video360';
}

/**
 * Normaliza a timeline por cena para tempo absoluto, aplicando escala proporcional
 * quando a duração real do MP4 (com xfades) difere da soma nominal das cenas.
 */
function resolveAbsoluteSceneTimings(project) {
  const bp = project?.blueprint || {};
  const scenes = Array.isArray(bp.scenes) ? bp.scenes : [];
  const speed = Number(bp.audio?.speed) > 0 ? Number(bp.audio.speed) : 1.04;
  const stored = Array.isArray(project?.sceneTimings) && project.sceneTimings.length > 0
    ? project.sceneTimings
    : null;

  const raw = [];
  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i] || {};
    const timing = stored ? (stored[i] || stored.find(t => Number(t.index) === i)) : null;
    const durationSec = timing && Number(timing.durationSec) > 0
      ? Number(timing.durationSec)
      : estimateSceneDuration(scene, speed);
    const startSec = timing && Number.isFinite(Number(timing.startSec)) ? Number(timing.startSec) : cursor;
    const endSec = timing && Number.isFinite(Number(timing.endSec)) ? Number(timing.endSec) : startSec + durationSec;
    let wordTimings = Array.isArray(timing?.wordTimings) && timing.wordTimings.length > 0
      ? timing.wordTimings
      : null;
    if (!wordTimings) {
      wordTimings = buildWordTimeline(scene.narration || scene.headline || '', durationSec, []);
    }
    raw.push({ index: i, sceneId: scene.id || i + 1, startSec, endSec, durationSec, wordTimings });
    cursor = Math.max(cursor, endSec);
  }

  const nominalTotal = raw.length > 0 ? raw[raw.length - 1].endSec : 0;
  const realTotal = Number(project?.totalDurationSec) || 0;
  const scale = realTotal > 0 && nominalTotal > 0 && Math.abs(realTotal - nominalTotal) > 0.08
    ? realTotal / nominalTotal
    : 1;

  return raw.map(t => ({
    ...t,
    startSec: Number((t.startSec * scale).toFixed(3)),
    endSec: Number((t.endSec * scale).toFixed(3)),
    durationSec: Number((t.durationSec * scale).toFixed(3)),
    wordTimings: t.wordTimings.map(w => ({
      word: w.word,
      start: Number((Number(w.start) * scale).toFixed(3)),
      end: Number((Number(w.end) * scale).toFixed(3))
    }))
  }));
}

/**
 * Constrói cues de legenda (SRT/VTT) a partir de sceneTimings + wordTimings,
 * com fallback determinístico via captionTimeline (mesma engine do vídeo).
 */
function buildSubtitleCues(project, options = {}) {
  const bp = project?.blueprint || {};
  const captionMode = options.captionMode || bp.captionMode || 'karaoke';
  const windowSize = captionMode === 'block' ? 6 : (options.windowSize ? Number(options.windowSize) : 4);
  const timings = resolveAbsoluteSceneTimings(project);
  const cues = [];
  const maxDuration = Number(project?.totalDurationSec) || 0;

  for (const t of timings) {
    const words = t.wordTimings || [];
    if (words.length === 0) continue;
    const windows = groupIntoCaptionWindows(words, windowSize);
    for (const win of windows) {
      const text = win.words.map(w => w.word).join(' ').trim();
      if (!text) continue;
      let startSec = t.startSec + Number(win.start || 0);
      let endSec = t.startSec + Number(win.end || 0);
      if (maxDuration > 0) {
        if (startSec >= maxDuration) continue;
        endSec = Math.min(endSec, maxDuration);
      }
      if (!(endSec > startSec)) endSec = startSec + 0.25;
      cues.push({
        index: cues.length + 1,
        sceneIndex: t.index + 1,
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        text
      });
    }
  }

  // Garante monotonicidade sem sobreposição entre cues
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (i > 0 && c.startSec < cues[i - 1].endSec) {
      c.startSec = cues[i - 1].endSec;
    }
    if (c.endSec <= c.startSec) c.endSec = Number((c.startSec + 0.2).toFixed(3));
  }
  return cues;
}

function formatSrtTimestamp(sec) {
  const totalMs = Math.max(0, Math.round(Number(sec || 0) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatVttTimestamp(sec) {
  return formatSrtTimestamp(sec).replace(',', '.');
}

function cuesToSrt(cues = []) {
  return cues.map((c, i) => {
    return `${i + 1}\n${formatSrtTimestamp(c.startSec)} --> ${formatSrtTimestamp(c.endSec)}\n${c.text}\n`;
  }).join('\n');
}

function cuesToVtt(cues = []) {
  const body = cues.map((c, i) => {
    return `${i + 1}\n${formatVttTimestamp(c.startSec)} --> ${formatVttTimestamp(c.endSec)}\n${c.text}\n`;
  }).join('\n');
  return `WEBVTT\n\n${body}`;
}

function buildSubtitles(project, format = 'srt') {
  const cues = buildSubtitleCues(project);
  return String(format).toLowerCase() === 'vtt' ? cuesToVtt(cues) : cuesToSrt(cues);
}

function normalizeCosts(costs) {
  if (costs && typeof costs === 'object' && !Array.isArray(costs) && (costs.source === 'telemetry' || costs.estimatedTotal !== undefined || Array.isArray(costs.breakdown))) {
    const out = {
      currency: costs.currency || 'USD',
      estimatedTotal: Number(costs.estimatedTotal) || 0,
      breakdown: Array.isArray(costs.breakdown) ? costs.breakdown : [],
      source: costs.source || 'telemetry',
      tracked: costs.tracked !== undefined ? Boolean(costs.tracked) : true
    };
    const passthrough = [
      'pricingVersion', 'pricingNote', 'jobsTracked', 'llmCalls', 'llmInputTokens',
      'llmOutputTokens', 'ttsCalls', 'ttsCharacters', 'renderDurationMs', 'updatedAt',
      'trackedAt', 'lastJobId', 'lastJobCostUsd', 'note'
    ];
    for (const key of passthrough) {
      if (costs[key] !== undefined && costs[key] !== null) out[key] = costs[key];
    }
    return out;
  }
  return {
    currency: 'USD',
    estimatedTotal: 0,
    breakdown: [],
    source: 'no_telemetry',
    tracked: false,
    note: 'Nenhum job com telemetria registrada ainda; execute um render para coletar tokens LLM, caracteres TTS e tempo de render.'
  };
}

function buildOutputArtifact(project, output) {
  const projDir = getProjectDir(project.id);
  const fileName = output?.fileName ? path.basename(output.fileName) : null;
  const filePath = fileName ? path.join(projDir, fileName) : null;
  const exists = Boolean(filePath && fs.existsSync(filePath));
  const stat = exists ? fs.statSync(filePath) : null;
  const thumbName = output?.thumbName ? path.basename(output.thumbName) : null;
  const thumbPath = thumbName ? path.join(projDir, thumbName) : null;
  const thumbExists = Boolean(thumbPath && fs.existsSync(thumbPath));

  return {
    type: 'video',
    format: output.format || null,
    quality: output.quality || (output.isDraft ? 'draft' : 'final'),
    isDraft: Boolean(output.isDraft),
    renderEngine: output.renderEngine || null,
    width: output.width ?? null,
    height: output.height ?? null,
    fps: output.fps ?? null,
    durationSec: output.durationSec ?? null,
    thumbTimeSec: output.thumbTimeSec ?? null,
    abVariant: output.abVariant || null,
    abAngle: output.abAngle || null,
    fileName,
    url: fileName ? `/api/projects/${project.id}/files/${encodeURIComponent(fileName)}` : null,
    exists,
    sizeBytes: stat ? stat.size : (output.sizeBytes ?? null),
    sha256: exists ? sha256File(filePath) : null,
    thumb: thumbName ? {
      fileName: thumbName,
      url: `/api/projects/${project.id}/files/${encodeURIComponent(thumbName)}`,
      exists: thumbExists,
      sizeBytes: thumbExists ? fs.statSync(thumbPath).size : null,
      sha256: thumbExists ? sha256File(thumbPath) : null
    } : null
  };
}

function buildProjectExport(project) {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      blueprint: JSON.parse(JSON.stringify(project.blueprint || {})),
      blueprintChecksum: computeBlueprintChecksum(project.blueprint || {}),
      meta: {
        sourceImageUrl: project.sourceImageUrl || null,
        webhookUrl: project.webhookUrl || null,
        social360PackageId: project.social360PackageId || null,
        clientId: project.clientId || null
      }
    }
  };
}

function listExtraArtifacts(project, projDir) {
  const extras = [];
  const add = (fileName, type) => {
    if (!fileName) return;
    const safe = path.basename(String(fileName));
    const full = path.join(projDir, safe);
    if (!fs.existsSync(full)) return;
    const stat = fs.statSync(full);
    extras.push({
      type,
      fileName: safe,
      url: `/api/projects/${project.id}/files/${encodeURIComponent(safe)}`,
      sizeBytes: stat.size,
      sha256: sha256File(full)
    });
  };
  add(project.ctrThumbnails?.cover9x16?.fileName, 'cover_ctr');
  add(project.ctrThumbnails?.cover16x9?.fileName, 'cover_ctr');
  if (project.visualQa?.storyboardUrl) {
    const m = String(project.visualQa.storyboardUrl).match(/\/files\/([^?]+)/);
    if (m) add(decodeURIComponent(m[1]), 'storyboard');
  }
  if (project.renderQa?.contactSheet?.fileName) add(project.renderQa.contactSheet.fileName, 'contact_sheet');
  return extras;
}

/**
 * Gera manifest.json legível por máquina com checksums SHA-256, versões de engine,
 * custos estruturados, outputs, legendas e histórico de jobs.
 * Escreve subtitles.srt/vtt, project.json e manifest.json no diretório do projeto.
 */
function ensureProjectArtifacts(projectOrId, options = {}) {
  const project = typeof projectOrId === 'string' ? getProjectById(projectOrId) : projectOrId;
  if (!project) {
    const { AppError } = require('../contracts/errors');
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectOrId}" não encontrado.`, { status: 404 });
  }
  const write = options.write !== false;
  const projDir = getProjectDir(project.id);
  if (write) fs.mkdirSync(projDir, { recursive: true });

  const cues = buildSubtitleCues(project);
  const srtText = cuesToSrt(cues);
  const vttText = cuesToVtt(cues);
  const srtPath = path.join(projDir, 'subtitles.srt');
  const vttPath = path.join(projDir, 'subtitles.vtt');
  const exportObj = buildProjectExport(project);
  const exportPath = path.join(projDir, 'project.json');
  if (write) {
    fs.writeFileSync(srtPath, srtText, 'utf8');
    fs.writeFileSync(vttPath, vttText, 'utf8');
    fs.writeFileSync(exportPath, JSON.stringify(exportObj, null, 2), 'utf8');
  }

  const outputs = (project.outputs || []).map(o => buildOutputArtifact(project, o));
  const subtitles = {
    cuesCount: cues.length,
    srt: {
      fileName: 'subtitles.srt',
      url: `/api/projects/${project.id}/files/subtitles.srt`,
      sizeBytes: Buffer.byteLength(srtText, 'utf8'),
      sha256: sha256Hex(srtText)
    },
    vtt: {
      fileName: 'subtitles.vtt',
      url: `/api/projects/${project.id}/files/subtitles.vtt`,
      sizeBytes: Buffer.byteLength(vttText, 'utf8'),
      sha256: sha256Hex(vttText)
    }
  };

  const { listJobMetrics } = require('../db/repositories/metricsRepo');
  const jobMetricsRows = listJobMetrics({ projectId: project.id, limit: 200 });
  const metricsByJob = new Map(jobMetricsRows.map(m => [m.jobId, m]));
  const jobs = listPersistentJobs({ projectId: project.id, limit: 20, includeEvents: false }).jobs.map(j => {
    const m = metricsByJob.get(j.id);
    return {
      id: j.id,
      type: j.type,
      status: j.status,
      priority: j.priority,
      attempts: j.attempts,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      durationMs: j.durationMs ?? null,
      errorCode: j.errorCode,
      retriedFrom: j.retriedFrom,
      metrics: m?.metrics?.summary || null,
      costUsd: m?.costs?.estimatedTotal ?? null
    };
  });

  const ffmpeg = checkFfmpegAvailable();
  const remotion = checkRemotionAvailable();

  const manifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    generatedAt: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      status: project.status,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      totalDurationSec: project.totalDurationSec ?? null,
      scenesCount: Array.isArray(project.blueprint?.scenes) ? project.blueprint.scenes.length : 0,
      formats: project.blueprint?.formats || [],
      checksums: {
        blueprint: computeBlueprintChecksum(project.blueprint || {}),
        projectContent: computeJsonChecksum({
          title: project.title,
          blueprint: project.blueprint || {},
          outputs: (project.outputs || []).map(o => ({
            fileName: o.fileName || null,
            format: o.format || null,
            quality: o.quality || null,
            isDraft: Boolean(o.isDraft)
          }))
        })
      }
    },
    engine: {
      app: APP_VERSION,
      node: process.version,
      platform: process.platform,
      ffmpeg: {
        available: ffmpeg.available,
        version: ffmpeg.version || null
      },
      remotion: {
        available: Boolean(remotion.available),
        version: remotion.version || null
      },
      renderEnginesUsed: [...new Set((project.outputs || []).map(o => o.renderEngine).filter(Boolean))]
    },
    outputs,
    subtitles,
    extras: listExtraArtifacts(project, projDir),
    exportArtifact: {
      fileName: 'project.json',
      url: `/api/projects/${project.id}/files/project.json`,
      schemaVersion: EXPORT_SCHEMA_VERSION,
      sha256: sha256Hex(JSON.stringify(exportObj, null, 2))
    },
    costs: normalizeCosts(project.costs),
    jobs,
    qa: project.renderQa || null,
    visualQa: project.visualQa ? {
      engine: project.visualQa.engine || null,
      overallScore: project.visualQa.overallScore ?? null,
      approved: project.visualQa.approved ?? null,
      issues: project.visualQa.issues || [],
      storyboardUrl: project.visualQa.storyboardUrl || null
    } : null,
    metadata: {
      clientId: project.clientId || null,
      social360PackageId: project.social360PackageId || null,
      webhookUrl: project.webhookUrl || null,
      lastJobId: project.lastJobId || null,
      sceneTimingsStored: Array.isArray(project.sceneTimings) && project.sceneTimings.length > 0
    }
  };

  const manifestJson = JSON.stringify(manifest, null, 2);
  const manifestPath = path.join(projDir, 'manifest.json');
  const manifestSha256 = sha256Hex(manifestJson);
  if (write) fs.writeFileSync(manifestPath, manifestJson, 'utf8');

  return {
    projectId: project.id,
    cues,
    subtitles,
    manifest,
    manifestSha256,
    manifestUrl: `/api/projects/${project.id}/files/manifest.json`,
    files: {
      subtitlesSrt: { fileName: 'subtitles.srt', path: srtPath, url: `/api/projects/${project.id}/files/subtitles.srt` },
      subtitlesVtt: { fileName: 'subtitles.vtt', path: vttPath, url: `/api/projects/${project.id}/files/subtitles.vtt` },
      manifest: { fileName: 'manifest.json', path: manifestPath, url: `/api/projects/${project.id}/files/manifest.json` },
      projectJson: { fileName: 'project.json', path: exportPath, url: `/api/projects/${project.id}/files/project.json` }
    }
  };
}

function buildProjectManifest(project, options = {}) {
  return ensureProjectArtifacts(project, { write: options.write !== false });
}

/**
 * Lista todos os artefatos do projeto em disco (vídeos, thumbs, capas, legendas, manifest, export).
 */
function listProjectArtifacts(projectOrId, options = {}) {
  const project = typeof projectOrId === 'string' ? getProjectById(projectOrId) : projectOrId;
  if (!project) {
    const { AppError } = require('../contracts/errors');
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectOrId}" não encontrado.`, { status: 404 });
  }
  const ensured = ensureProjectArtifacts(project, { write: options.write !== false });
  const projDir = getProjectDir(project.id);
  const files = Array.isArray(ensured.manifest.outputs)
    ? ensured.manifest.outputs.map(o => ({ ...o, type: 'video' }))
    : [];
  const extras = ensured.manifest.extras || [];
  const subtitles = [
    { type: 'subtitles', ...ensured.subtitles.srt },
    { type: 'subtitles', ...ensured.subtitles.vtt }
  ];
  const manifestFile = {
    type: 'manifest',
    fileName: 'manifest.json',
    url: ensured.manifestUrl,
    sha256: ensured.manifestSha256,
    sizeBytes: fs.existsSync(path.join(projDir, 'manifest.json')) ? fs.statSync(path.join(projDir, 'manifest.json')).size : null
  };
  const exportFile = {
    type: 'export',
    ...ensured.manifest.exportArtifact
  };
  return {
    projectId: project.id,
    artifacts: [...files, ...extras, ...subtitles, manifestFile, exportFile],
    subtitles: ensured.subtitles,
    manifestSha256: ensured.manifestSha256,
    manifestUrl: ensured.manifestUrl,
    exportedAt: new Date().toISOString()
  };
}

/**
 * Importa um projeto exportado (ou um Blueprint bruto) criando um novo registro local.
 * Caminhos de mídia inexistentes são limpos com aviso estruturado.
 */
function importProjectPayload(payload = {}, overrides = {}) {
  const { AppError } = require('../contracts/errors');
  if (!payload || typeof payload !== 'object') {
    throw new AppError('INVALID_ARGUMENTS', 'Payload de importação inválido.', { status: 400 });
  }
  const root = payload.project && typeof payload.project === 'object' ? payload.project : payload;
  const rawBpSource = root.blueprint && typeof root.blueprint === 'object'
    ? root.blueprint
    : (Array.isArray(root.scenes) ? root : null);
  if (!rawBpSource) {
    throw new AppError('INVALID_ARGUMENTS', 'Payload de importação deve conter "project.blueprint" (export) ou um Blueprint com "scenes".', {
      status: 400
    });
  }
  const rawBp = JSON.parse(JSON.stringify(rawBpSource));
  const warnings = [];
  const droppedMedia = [];
  if (Array.isArray(rawBp.scenes)) {
    rawBp.scenes = rawBp.scenes.map((sc, idx) => {
      if (sc?.customMediaPath && !fs.existsSync(sc.customMediaPath)) {
        droppedMedia.push({ sceneIndex: idx + 1, path: sc.customMediaPath, name: sc.customMediaName || null });
        return {
          ...sc,
          customMediaPath: null,
          customMediaType: null,
          customMediaName: null,
          visualMode: sc.visualMode === 'user_upload' ? 'auto' : (sc.visualMode || 'auto')
        };
      }
      return sc;
    });
  }
  if (rawBp.audio?.customMusicPath && !fs.existsSync(rawBp.audio.customMusicPath)) {
    droppedMedia.push({ field: 'audio.customMusicPath', path: rawBp.audio.customMusicPath });
    rawBp.audio.customMusicPath = null;
    rawBp.audio.customMusicName = null;
  }
  if (droppedMedia.length > 0) {
    warnings.push(`${droppedMedia.length} mídia(s) local(is) referenciada(s) não existem neste ambiente e foram removidas do Blueprint.`);
  }

  const bpForSanitize = { ...rawBp };
  if (overrides.title) bpForSanitize.projectTitle = overrides.title;
  if (!bpForSanitize.projectTitle && !overrides.title) bpForSanitize.projectTitle = root.title || 'Projeto Importado';

  const savedSettings = loadSettings();
  const sanitized = sanitizeBlueprint(bpForSanitize, { title: bpForSanitize.projectTitle }, savedSettings);
  if (rawBp.jevAudit && !sanitized.jevAudit) sanitized.jevAudit = rawBp.jevAudit;

  const metaSource = root.meta && typeof root.meta === 'object' ? root.meta : root;
  const created = createProjectRecord({
    blueprint: sanitized,
    sourceImageUrl: overrides.sourceImageUrl !== undefined ? overrides.sourceImageUrl : (metaSource.sourceImageUrl || null),
    webhookUrl: overrides.webhookUrl !== undefined ? overrides.webhookUrl : (metaSource.webhookUrl || null),
    social360PackageId: overrides.social360PackageId !== undefined ? overrides.social360PackageId : (metaSource.social360PackageId || null),
    clientId: overrides.clientId !== undefined ? overrides.clientId : (metaSource.clientId || null)
  });

  return {
    project: created,
    warnings,
    droppedMedia,
    sourceSchemaVersion: payload.schemaVersion || null
  };
}

module.exports = {
  OUTPUT_DIR,
  getProjectDir,
  slugify,
  resolveAbsoluteSceneTimings,
  buildSubtitleCues,
  formatSrtTimestamp,
  formatVttTimestamp,
  cuesToSrt,
  cuesToVtt,
  buildSubtitles,
  normalizeCosts,
  buildProjectExport,
  ensureProjectArtifacts,
  buildProjectManifest,
  listProjectArtifacts,
  importProjectPayload
};
