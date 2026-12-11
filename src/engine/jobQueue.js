const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const { renderVideoProject } = require('./renderer');
const { runAutoClipPipeline } = require('../media/autoClipper');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const OUTPUT_DIR = path.join(__dirname, '..', '..', 'output');
const STORE_PATH = path.join(DATA_DIR, 'projects.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const progressBus = new EventEmitter();
progressBus.setMaxListeners(100);

let isWorkerRunning = false;
const renderQueue = [];

function loadProjects() {
  try {
    if (!fs.existsSync(STORE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveProjects(projects) {
  const tmpPath = `${STORE_PATH}.tmp.${Date.now()}.${Math.random().toString(16).slice(2)}`;
  fs.writeFileSync(tmpPath, JSON.stringify(projects, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function createProjectRecord({ blueprint, sourceImageUrl = null, webhookUrl = null, social360PackageId = null, clientId = null }) {
  const id = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const project = {
    id,
    title: blueprint.projectTitle || 'Novo Vídeo',
    status: 'draft', // draft | queued | rendering | completed | error
    progress: { percent: 0, stage: 'draft', message: 'Blueprint pronto para revisão ou renderização.' },
    blueprint,
    blueprintHistory: [
      {
        version: 1,
        label: 'Versão inicial',
        savedAt: now,
        blueprint: cloneJson(blueprint)
      }
    ],
    historyCursor: 0,
    sourceImageUrl,
    webhookUrl,
    social360PackageId,
    clientId,
    chatHistory: [
      {
        role: 'director',
        text: blueprint.directorNotes || 'Roteiro de direção criado! Você pode me pedir ajustes por chat ou renderizar agora.',
        at: now
      }
    ],
    outputs: [],
    error: null,
    createdAt: now,
    updatedAt: now
  };

  const projects = loadProjects();
  projects.unshift(project);
  saveProjects(projects.slice(0, 200));
  return project;
}

function getProjectById(id) {
  return loadProjects().find(p => p.id === id) || null;
}

function listProjects(limit = 50) {
  return loadProjects().slice(0, limit);
}

function updateProject(id, updater) {
  const projects = loadProjects();
  const idx = projects.findIndex(p => p.id === id);
  if (idx === -1) return null;

  const updated = typeof updater === 'function' ? updater(projects[idx]) : { ...projects[idx], ...updater };
  updated.updatedAt = new Date().toISOString();
  projects[idx] = updated;
  saveProjects(projects);
  return updated;
}

/**
 * Registra uma nova versão no histórico de Undo/Redo do Blueprint (mantém até 20 versões).
 */
function appendBlueprintHistory(project, nextBlueprint, label = 'Edição no Blueprint') {
  const now = new Date().toISOString();
  let history = Array.isArray(project.blueprintHistory) ? [...project.blueprintHistory] : [];
  let cursor = typeof project.historyCursor === 'number' ? project.historyCursor : (history.length - 1);

  if (history.length === 0 && project.blueprint) {
    history.push({
      version: 1,
      label: 'Versão anterior',
      savedAt: project.createdAt || now,
      blueprint: cloneJson(project.blueprint)
    });
    cursor = 0;
  }

  // Se o usuário fez Undo e depois editou, descarta o ramo futuro (comportamento padrão de Undo/Redo)
  if (cursor >= 0 && cursor < history.length - 1) {
    history = history.slice(0, cursor + 1);
  }

  const nextVer = (history[history.length - 1]?.version || 0) + 1;
  history.push({
    version: nextVer,
    label: String(label || 'Edição').slice(0, 64),
    savedAt: now,
    blueprint: cloneJson(nextBlueprint)
  });

  if (history.length > 20) {
    history = history.slice(history.length - 20);
  }

  return {
    blueprintHistory: history,
    historyCursor: history.length - 1
  };
}

function undoProjectBlueprint(projectId) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const history = Array.isArray(project.blueprintHistory) ? project.blueprintHistory : [];
  const cursor = typeof project.historyCursor === 'number' ? project.historyCursor : (history.length - 1);
  if (history.length <= 1 || cursor <= 0) {
    throw new Error('Já está na primeira versão do Blueprint.');
  }
  const nextCursor = cursor - 1;
  const snap = history[nextCursor];
  return updateProject(projectId, p => ({
    ...p,
    title: snap.blueprint.projectTitle || p.title,
    blueprint: cloneJson(snap.blueprint),
    historyCursor: nextCursor
  }));
}

function redoProjectBlueprint(projectId) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const history = Array.isArray(project.blueprintHistory) ? project.blueprintHistory : [];
  const cursor = typeof project.historyCursor === 'number' ? project.historyCursor : (history.length - 1);
  if (cursor >= history.length - 1) {
    throw new Error('Já está na versão mais recente do Blueprint.');
  }
  const nextCursor = cursor + 1;
  const snap = history[nextCursor];
  return updateProject(projectId, p => ({
    ...p,
    title: snap.blueprint.projectTitle || p.title,
    blueprint: cloneJson(snap.blueprint),
    historyCursor: nextCursor
  }));
}

function restoreProjectVersion(projectId, targetIndex) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const history = Array.isArray(project.blueprintHistory) ? project.blueprintHistory : [];
  const idx = Number(targetIndex);
  if (Number.isNaN(idx) || idx < 0 || idx >= history.length) {
    throw new Error('Versão solicitada não existe no histórico.');
  }
  const snap = history[idx];
  return updateProject(projectId, p => ({
    ...p,
    title: snap.blueprint.projectTitle || p.title,
    blueprint: cloneJson(snap.blueprint),
    historyCursor: idx
  }));
}

function deleteProject(id) {
  const projects = loadProjects();
  const filtered = projects.filter(p => p.id !== id);
  if (filtered.length === projects.length) return false;
  saveProjects(filtered);
  const projDir = path.join(OUTPUT_DIR, id);
  if (fs.existsSync(projDir)) {
    try { fs.rmSync(projDir, { recursive: true, force: true }); } catch {}
  }
  return true;
}

function emitProjectEvent(projectId, eventName, payload) {
  progressBus.emit(`project:${projectId}`, { event: eventName, data: payload });
}

/**
 * Baixa imagem de referência (se veio do Social360 via URL) para usar na cena 1.
 */
async function downloadSourceImageIfNeeded(sourceImageUrl, projDir) {
  if (!sourceImageUrl || !sourceImageUrl.startsWith('http')) return null;
  try {
    const res = await fetch(sourceImageUrl);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500) return null;
    const dest = path.join(projDir, 'source_cover.jpg');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(dest, buf);
    return dest;
  } catch {
    return null;
  }
}

/**
 * Notifica webhook de retorno (ex: Social360) com os MP4s finalizados.
 */
async function notifyCompletionWebhook(project) {
  if (!project.webhookUrl || !project.webhookUrl.startsWith('http')) return;
  const baseUrl = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3002}`).replace(/\/+$/, '');
  const fullOutputs = (project.outputs || []).map(o => ({
    ...o,
    absoluteUrl: `${baseUrl}${o.url}`,
    absoluteThumbUrl: o.thumbUrl ? `${baseUrl}${o.thumbUrl}` : null
  }));
  const primary = fullOutputs.find(o => o.format === '9:16') || fullOutputs[0] || null;

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.SOCIAL360_API_TOKEN) {
      headers['Authorization'] = `Bearer ${process.env.SOCIAL360_API_TOKEN}`;
    }
    if (process.env.VIDEO360_API_KEY) {
      headers['X-Video360-Key'] = process.env.VIDEO360_API_KEY;
    }

    await fetch(project.webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event: 'video.rendered',
        projectId: project.id,
        social360PackageId: project.social360PackageId,
        clientId: project.clientId,
        title: project.title,
        primaryVideoUrl: primary?.absoluteUrl || null,
        outputs: fullOutputs,
        renderedAt: new Date().toISOString()
      })
    });
    console.log(`📡 [Webhook] Notificação enviada para ${project.webhookUrl}`);
  } catch (err) {
    console.warn(`⚠️ [Webhook] Falha ao notificar ${project.webhookUrl}: ${err.message}`);
  }
}

/**
 * Enfileira renderização assíncrona de um projeto.
 */
function enqueueRenderJob(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');

  updateProject(projectId, p => ({
    ...p,
    status: 'queued',
    error: null,
    progress: { percent: 3, stage: 'queued', message: 'Na fila de renderização...' }
  }));

  emitProjectEvent(projectId, 'progress', { percent: 3, stage: 'queued', message: 'Na fila de renderização...' });

  if (!renderQueue.some(j => j.projectId === projectId)) {
    renderQueue.push({ type: 'render', projectId, options });
  }
  processNextJob();
  return getProjectById(projectId);
}

/**
 * Enfileira processamento assíncrono de Auto-Clipping (OpusClip) de um vídeo longo.
 */
function enqueueAutoClipJob(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');

  updateProject(projectId, p => ({
    ...p,
    status: 'queued',
    error: null,
    progress: { percent: 4, stage: 'queued', message: '✂️ Vídeo na fila do Auto-Clipper (Whisper + Jev)...' }
  }));

  emitProjectEvent(projectId, 'progress', { percent: 4, stage: 'queued', message: '✂️ Vídeo na fila do Auto-Clipper...' });

  if (!renderQueue.some(j => j.projectId === projectId)) {
    renderQueue.push({ type: 'autoclip', projectId, options });
  }
  processNextJob();
  return getProjectById(projectId);
}

async function processNextJob() {
  if (isWorkerRunning || renderQueue.length === 0) return;
  isWorkerRunning = true;

  const job = renderQueue.shift();
  const { type = 'render', projectId, options = {} } = job;

  try {
    const project = getProjectById(projectId);
    if (!project) return;

    const projDir = path.join(OUTPUT_DIR, projectId);
    fs.mkdirSync(projDir, { recursive: true });

    if (type === 'autoclip') {
      updateProject(projectId, p => ({
        ...p,
        status: 'rendering',
        progress: { percent: 6, stage: 'starting', message: '✂️ Iniciando motor de Auto-Clipping (OpusClip)...' }
      }));

      const result = await runAutoClipPipeline({
        projectId,
        sourceVideoPath: options.sourceVideoPath,
        outputDir: projDir,
        maxClips: options.maxClips || 3,
        targetDurationSec: options.targetDurationSec || 35,
        formatId: options.formatId || '9:16',
        captionStyle: options.captionStyle || 'hormozi-bold',
        removeSilences: options.removeSilences !== false,
        brandName: options.brandName || project.blueprint?.brand?.name,
        brandHandle: options.brandHandle || project.blueprint?.brand?.handle,
        brandColors: options.brandColors || project.blueprint?.brand?.colors,
        onProgress: (prog) => {
          updateProject(projectId, p => ({ ...p, progress: prog }));
          emitProjectEvent(projectId, 'progress', prog);
        }
      });

      const finished = updateProject(projectId, p => ({
        ...p,
        status: 'completed',
        outputs: result.outputs,
        autoClipMeta: {
          transcriptProvider: result.transcriptProvider,
          clipsCount: result.clipsCount,
          clips: result.clipsMeta
        },
        progress: { percent: 100, stage: 'completed', message: `✂️ ${result.clipsCount} corte(s) viral(is) gerado(s)!` },
        error: null
      }));

      emitProjectEvent(projectId, 'done', { project: finished, quality: 'autoclip' });
      return;
    }

    updateProject(projectId, p => ({
      ...p,
      status: 'rendering',
      progress: { percent: 5, stage: 'starting', message: 'Iniciando motor de renderização...' }
    }));

    const sourceImagePath = options.sourceImagePath || await downloadSourceImageIfNeeded(project.sourceImageUrl, projDir);

    const quality = ['draft', 'hd720', 'final'].includes(options.quality) ? options.quality : 'final';
    const result = await renderVideoProject({
      projectId,
      blueprint: project.blueprint,
      outputDir: projDir,
      sourceImagePath,
      useAiVisuals: options.useAiVisuals !== false,
      quality,
      onProgress: (prog) => {
        updateProject(projectId, p => ({ ...p, progress: prog }));
        emitProjectEvent(projectId, 'progress', prog);
      }
    });

    const finished = updateProject(projectId, p => {
      let nextOutputs;
      if (quality === 'draft') {
        const finals = (p.outputs || []).filter(o => !o.isDraft);
        nextOutputs = [...result.outputs, ...finals];
      } else {
        nextOutputs = result.outputs;
      }
      const doneMsg = quality === 'draft'
        ? '⚡ Preview Rápido 480p pronto!'
        : (quality === 'hd720' ? '⚡ Render Rápido 720p HD concluído!' : '🚀 Renderização Full HD 1080p concluída!');
      return {
        ...p,
        status: 'completed',
        outputs: nextOutputs,
        totalDurationSec: result.totalDurationSec,
        progress: { percent: 100, stage: 'completed', message: doneMsg },
        error: null
      };
    });

    emitProjectEvent(projectId, 'done', { project: finished, quality });
    if (quality === 'final' || quality === 'hd720') {
      await notifyCompletionWebhook(finished);
    }
  } catch (err) {
    console.error(`❌ [Render Worker] Erro no projeto ${projectId}:`, err.message);
    const failed = updateProject(projectId, p => ({
      ...p,
      status: 'error',
      error: err.message,
      progress: { percent: 0, stage: 'error', message: err.message }
    }));
    emitProjectEvent(projectId, 'render_failed', { error: err.message, project: failed });
    emitProjectEvent(projectId, 'error', { error: err.message, project: failed });
  } finally {
    isWorkerRunning = false;
    if (renderQueue.length > 0) {
      setImmediate(processNextJob);
    }
  }
}

module.exports = {
  OUTPUT_DIR,
  progressBus,
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  deleteProject,
  enqueueRenderJob,
  enqueueAutoClipJob,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion
};
