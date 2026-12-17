const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../db');
const {
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  updateProjectProgressFast,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion,
  deleteProjectRecord
} = require('../db/repositories/projectRepo');
const {
  enqueuePersistentJob,
  claimNextQueuedJob,
  updatePersistentJobProgress,
  completePersistentJob,
  failPersistentJob,
  markPersistentJobCancelled,
  setPersistentJobCancelRequested,
  cancelQueuedPersistentJob,
  retryPersistentJob,
  getPersistentJob,
  listPersistentJobs,
  getRunningPersistentJobs,
  getActiveJobForProject,
  getJobCounts,
  recoverJobsOnStartup
} = require('../db/repositories/jobRepo');
const { AppError } = require('../contracts/errors');
const { saveJobMetrics, getProjectCostsSummary } = require('../db/repositories/metricsRepo');
const { getTelemetrySnapshot } = require('./telemetry');
const {
  createJobContext,
  runWithJobContext,
  throwIfCancelled,
  cancellationError,
  killContextChildren
} = require('./runContext');
const { progressBus, publishEvent, emitTransientProjectEvent } = require('./eventHub');
const { dispatchWebhookEvent } = require('./webhooks');
const { renderVideoProject, resolveAiVideoPlan } = require('./renderer');
const { runAutoClipPipeline } = require('../media/autoClipper');
const { runTalkingHeadPipeline } = require('../media/talkingHead');
const { generateCtrThumbnailsForProject } = require('../media/thumbnailEngine');
const { runVisualQaAudit } = require('../director/visualQa');
const { reviseVideoBlueprint } = require('../director');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'output');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

let isWorkerRunning = false;
let activeRuntime = null;

const DEFAULT_TIMEOUT_SEC_BY_TYPE = {
  render: 2400,
  ab_hooks: 5400,
  autoclip: 3600,
  talking_head: 3600
};

function resolveJobTimeoutSec(type, options = {}, project = null) {
  const fromOptions = Number(options?.timeoutSec);
  if (Number.isFinite(fromOptions) && fromOptions > 0) return Math.round(fromOptions);
  const fromEnv = Number(process.env.VIDEO360_JOB_TIMEOUT_SEC);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.round(fromEnv);

  if (type === 'render' && project?.blueprint) {
    const bp = project.blueprint;
    const quality = ['draft', 'hd720', 'final'].includes(options?.quality) ? options.quality : 'final';
    const formatsCount = quality === 'draft'
      ? 1
      : Math.max(1, Array.isArray(bp.formats) && bp.formats.length > 0 ? bp.formats.length : 1);
    const durSec = Math.max(30, Math.min(300, Number(bp.targetDurationSec) || 45));
    const perFormatBase = quality === 'draft' ? 900 : (quality === 'hd720' ? 1500 : 2100);
    const perFormatDurExtra = Math.round(durSec * (quality === 'draft' ? 6 : (quality === 'hd720' ? 14 : 20)));
    const rawSec = 300 + formatsCount * (perFormatBase + perFormatDurExtra);
    const healMult = (quality !== 'draft' && options?.autoHeal) ? 1.8 : 1.0;
    return Math.max(1800, Math.min(14400, Math.round(rawSec * healMult)));
  }

  return DEFAULT_TIMEOUT_SEC_BY_TYPE[type] || 2400;
}

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function emitProjectEvent(projectId, eventName, payload, meta = {}) {
  emitTransientProjectEvent(projectId, eventName, payload, meta);
}

function emitAndStoreProgress(projectId, prog) {
  updateProjectProgressFast(projectId, prog);
  emitProjectEvent(projectId, 'progress', prog);
}

/**
 * Persiste telemetria/custos reais do job em job_metrics e agrega em project.costs.
 * Deve ser chamada antes de gerar os artefatos (manifest.json) para refletir custos atualizados.
 */
function persistJobTelemetry({ jobContext, jobId, projectId, jobType, totalStageLabel = 'job_total' }) {
  try {
    const snapshot = getTelemetrySnapshot({
      context: jobContext,
      collector: jobContext?.telemetry || null,
      jobId,
      projectId,
      jobType,
      startedAtMs: jobContext?.startedAtMs,
      finishedAtMs: Date.now(),
      totalStageLabel
    });
    saveJobMetrics({ jobId, projectId, jobType, metrics: snapshot });

    let projectCosts = null;
    const project = getProjectById(projectId);
    if (project) {
      const { totals } = getProjectCostsSummary(projectId);
      projectCosts = {
        ...totals,
        source: 'telemetry',
        tracked: true,
        pricingVersion: snapshot.costs?.pricingVersion || null,
        lastJobId: jobId,
        lastJobCostUsd: snapshot.costs?.estimatedTotal ?? 0,
        updatedAt: new Date().toISOString()
      };
      updateProject(projectId, p => ({ ...p, costs: projectCosts }));
    }
    return {
      snapshot,
      summary: snapshot.summary,
      costs: snapshot.costs,
      projectCosts
    };
  } catch (err) {
    console.warn(`⚠️ [Telemetria] Falha ao persistir métricas do job ${jobId}: ${err.message}`);
    return null;
  }
}

/**
 * Status final de um job de render:
 * - Preview Rápido (draft) sem nenhum render final/HD existente => "preview_ready" (não "completed");
 * - Qualquer render final/HD (ou draft com finais já existentes) => "completed".
 */
function resolveRenderCompletionStatus(quality, outputs = []) {
  const hasFinalOutput = (outputs || []).some(o => o && !o.isDraft);
  if (quality === 'draft' && !hasFinalOutput) {
    return {
      status: 'preview_ready',
      message: '⚡ Preview Rápido pronto! Renderize em HD (720p/1080p) para finalizar.'
    };
  }
  if (quality === 'draft') {
    return { status: 'completed', message: '⚡ Preview Rápido pronto!' };
  }
  return {
    status: 'completed',
    message: quality === 'hd720'
      ? '⚡ Render Rápido 720p HD concluído!'
      : '🚀 Renderização Full HD 1080p concluída!'
  };
}

function recoverStaleJobsOnStartup() {
  try {
    const rec = recoverJobsOnStartup();
    if (rec.requeued > 0 || rec.failed > 0 || rec.cancelled > 0) {
      console.log(`♻️ [JobQueue SQLite] Recuperação concluída: ${rec.requeued} re-enfileirado(s), ${rec.failed} encerrado(s), ${rec.cancelled} cancelado(s).`);
    }
    if (rec.pendingCount > 0) {
      setImmediate(processNextJob);
    }
  } catch (err) {
    console.warn('[JobQueue SQLite] Falha ao recuperar fila na inicialização:', err.message);
  }
}

function deleteProject(id) {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const removed = deleteProjectRecord(id);
  if (!removed) return false;

  if (safeId) {
    const projDir = path.join(OUTPUT_DIR, safeId);
    if (fs.existsSync(projDir)) {
      try { fs.rmSync(projDir, { recursive: true, force: true }); } catch {}
    }
    const uploadDir = path.join(DATA_DIR, 'uploads', 'projects', safeId);
    if (fs.existsSync(uploadDir)) {
      try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch {}
    }
  }
  return true;
}

async function downloadSourceImageIfNeeded(sourceImageUrl, projDir) {
  if (!sourceImageUrl || !sourceImageUrl.startsWith('http')) return null;
  try {
    const res = await fetch(sourceImageUrl, { signal: AbortSignal.timeout(15000) });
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

async function notifyCompletionWebhook(project, meta = {}) {
  if (!project?.id) return [];
  const baseUrl = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3002}`).replace(/\/+$/, '');
  const fullOutputs = (project.outputs || []).map(o => ({
    ...o,
    absoluteUrl: `${baseUrl}${o.url}`,
    absoluteThumbUrl: o.thumbUrl ? `${baseUrl}${o.thumbUrl}` : null
  }));
  const primary = fullOutputs.find(o => o.format === '9:16') || fullOutputs[0] || null;
  const event = meta.event || (meta.quality === 'draft' || project.status === 'preview_ready'
    ? 'video.preview_ready'
    : 'video.rendered');

  try {
    const deliveries = await dispatchWebhookEvent({
      event,
      projectId: project.id,
      jobId: meta.jobId || null,
      legacyWebhookUrl: project.webhookUrl || null,
      legacySecret: project.webhookSecret || null,
      payload: {
        projectId: project.id,
        jobId: meta.jobId || null,
        quality: meta.quality || null,
        status: project.status,
        social360PackageId: project.social360PackageId,
        clientId: project.clientId,
        title: project.title,
        qaScore: meta.qaScore ?? project.renderQa?.overallScore ?? null,
        costs: meta.costs || project.costs || null,
        metrics: meta.metrics || null,
        primaryVideoUrl: primary?.absoluteUrl || null,
        outputs: fullOutputs,
        manifestUrl: `${baseUrl}/api/projects/${project.id}/manifest`,
        artifactsUrl: `${baseUrl}/api/projects/${project.id}/artifacts`,
        renderedAt: new Date().toISOString()
      }
    });
    if (deliveries.length > 0) {
      console.log(`📡 [Webhook] ${event}: ${deliveries.length} entrega(s) para projeto ${project.id} (${deliveries.map(d => d.status).join(', ')})`);
    }
    return deliveries;
  } catch (err) {
    console.warn(`⚠️ [Webhook] Falha ao despachar ${event} do projeto ${project.id}: ${err.message}`);
    return [];
  }
}

async function notifyFailureWebhook(project, meta = {}) {
  if (!project?.id) return [];
  const baseUrl = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3002}`).replace(/\/+$/, '');
  try {
    const deliveries = await dispatchWebhookEvent({
      event: 'video.render_failed',
      projectId: project.id,
      jobId: meta.jobId || null,
      legacyWebhookUrl: project.webhookUrl || null,
      legacySecret: project.webhookSecret || null,
      payload: {
        projectId: project.id,
        jobId: meta.jobId || null,
        quality: meta.quality || null,
        error: meta.error || project.error,
        errorCode: meta.errorCode || 'RENDER_FAILED',
        retryable: meta.retryable !== false,
        retryUrl: meta.jobId ? `${baseUrl}/api/jobs/${meta.jobId}/retry` : null,
        failedAt: new Date().toISOString()
      }
    });
    if (deliveries.length > 0) {
      console.log(`📡 [Webhook] video.render_failed: ${deliveries.length} entrega(s) para projeto ${project.id}`);
    }
    return deliveries;
  } catch (err) {
    console.warn(`⚠️ [Webhook] Falha ao despachar erro do projeto ${project.id}: ${err.message}`);
    return [];
  }
}

async function notifyCancelledWebhook(project, meta = {}) {
  if (!project?.id) return [];
  try {
    return await dispatchWebhookEvent({
      event: 'video.cancelled',
      projectId: project.id,
      jobId: meta.jobId || null,
      payload: {
        projectId: project.id,
        jobId: meta.jobId || null,
        quality: meta.quality || null,
        reason: meta.reason || 'user_cancel',
        message: meta.message || 'Render cancelado.',
        cancelledAt: new Date().toISOString()
      }
    });
  } catch (err) {
    console.warn(`⚠️ [Webhook] Falha ao despachar cancelamento do projeto ${project.id}: ${err.message}`);
    return [];
  }
}

function enqueueTypedJob(projectId, type, options = {}, queuedProgress) {
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
  }
  const {
    idempotencyKey,
    priority,
    maxAttempts,
    timeoutSec,
    ...jobOptions
  } = options || {};

  const enrichedJobOptions = {
    ...jobOptions,
    explicitTimeout: Number(timeoutSec) > 0,
    blueprintChecksum: project.blueprintChecksum || null
  };

  // Se o último job do mesmo projeto falhou por timeout/interrupção na mesma qualidade sem edição do Blueprint, permite retomar formatos já concluídos
  if (type === 'render' && !enrichedJobOptions.resumeSinceMs && project.lastJobId) {
    try {
      const prevJob = getPersistentJob(project.lastJobId, { includeEvents: false });
      const prevQual = prevJob?.options?.quality || 'final';
      const reqQual = enrichedJobOptions.quality || 'final';
      const sameBp = !prevJob?.options?.blueprintChecksum
        || !project.blueprintChecksum
        || prevJob.options.blueprintChecksum === project.blueprintChecksum;
      if (
        prevJob &&
        ['JOB_TIMEOUT', 'JOB_INTERRUPTED'].includes(prevJob.errorCode) &&
        prevQual === reqQual &&
        sameBp &&
        prevJob.startedAt
      ) {
        const prevStart = Date.parse(prevJob.startedAt);
        if (Number.isFinite(prevStart) && (Date.now() - prevStart) < 12 * 3600 * 1000) {
          enrichedJobOptions.resumeSinceMs = prevStart;
        }
      }
    } catch {}
  }

  const meta = {
    idempotencyKey: idempotencyKey || null,
    priority: Number(priority) || 0,
    maxAttempts: maxAttempts || 3,
    timeoutSec: Number(timeoutSec) > 0 ? Math.round(Number(timeoutSec)) : resolveJobTimeoutSec(type, options, project)
  };
  const rec = enqueuePersistentJob(projectId, type, enrichedJobOptions, meta);
  const activeJob = rec.job;
  const runningDedupe = rec.deduplicated && activeJob && activeJob.status === 'running';

  if (!runningDedupe) {
    const prog = queuedProgress || {
      percent: 3,
      stage: 'queued',
      message: 'Na fila de renderização...'
    };
    updateProject(projectId, p => ({
      ...p,
      status: 'queued',
      error: null,
      lastJobId: rec.id,
      progress: prog
    }));
    emitProjectEvent(projectId, 'progress', prog);
    publishEvent({
      projectId,
      jobId: rec.id,
      eventType: 'job.queued',
      payload: {
        jobId: rec.id,
        type,
        quality: jobOptions.quality || null,
        priority: meta.priority,
        timeoutSec: meta.timeoutSec
      }
    });
  }

  setImmediate(processNextJob);
  return {
    project: getProjectById(projectId),
    jobId: rec.id,
    job: activeJob,
    deduplicated: rec.deduplicated,
    dedupeReason: rec.reason
  };
}

function enqueueRenderJob(projectId, options = {}) {
  return enqueueTypedJob(projectId, 'render', options, {
    percent: 3,
    stage: 'queued',
    message: 'Na fila de renderização...'
  });
}

function enqueueAutoClipJob(projectId, options = {}) {
  return enqueueTypedJob(projectId, 'autoclip', options, {
    percent: 4,
    stage: 'queued',
    message: '✂️ Vídeo na fila do Auto-Clipper (Whisper + Jev)...'
  });
}

function enqueueTalkingHeadJob(projectId, options = {}) {
  return enqueueTypedJob(projectId, 'talking_head', options, {
    percent: 4,
    stage: 'queued',
    message: '🎙️ Talking Head na fila (Jump Cuts + B-Roll IA + Karaokê)...'
  });
}

function enqueueAbHooksRenderJob(projectId, options = {}) {
  return enqueueTypedJob(projectId, 'ab_hooks', options, {
    percent: 3,
    stage: 'queued',
    message: '🎯 Fábrica A/B na fila (3 variações de Gancho)...'
  });
}

function getJob(jobId) {
  return getPersistentJob(jobId, { includeEvents: true });
}

function getJobWithProject(jobId) {
  const job = getPersistentJob(jobId, { includeEvents: true });
  if (!job) return null;
  const project = getProjectById(job.projectId);
  return {
    job,
    project: project ? {
      id: project.id,
      title: project.title,
      status: project.status,
      progress: project.progress,
      lastJobId: project.lastJobId || null,
      error: project.error,
      updatedAt: project.updatedAt
    } : null
  };
}

function listJobs(filters = {}) {
  return listPersistentJobs(filters);
}

function getActiveJob() {
  if (activeRuntime) {
    const job = getPersistentJob(activeRuntime.jobId, { includeEvents: false });
    if (job) return job;
  }
  const running = getRunningPersistentJobs();
  return running[0] || null;
}

function cancelJob(jobId) {
  const job = getPersistentJob(jobId, { includeEvents: false });
  if (!job) {
    throw new AppError('JOB_NOT_FOUND', `Job "${jobId}" não encontrado.`, { status: 404 });
  }

  if (job.status === 'queued') {
    const ok = cancelQueuedPersistentJob(jobId);
    if (ok) {
      const prog = { percent: 0, stage: 'cancelled', message: 'Render cancelado antes do início.' };
      const project = updateProject(job.projectId, p => {
        if (!['queued', 'rendering'].includes(p.status)) return p;
        return { ...p, status: 'cancelled', error: null, progress: prog };
      });
      if (project) {
        emitProjectEvent(job.projectId, 'progress', prog);
        emitProjectEvent(job.projectId, 'cancelled', { jobId, reason: 'queued', project });
        publishEvent({
          projectId: job.projectId,
          jobId,
          eventType: 'job.cancelled',
          payload: { jobId, type: job.type, reason: 'queued', message: prog.message }
        });
        dispatchWebhookEvent({
          event: 'video.cancelled',
          projectId: job.projectId,
          jobId,
          payload: {
            projectId: job.projectId,
            jobId,
            quality: job.options?.quality || null,
            reason: 'queued',
            message: prog.message,
            cancelledAt: new Date().toISOString()
          }
        }).catch(() => {});
      }
      return {
        cancelled: true,
        cancelRequested: true,
        job: getPersistentJob(jobId),
        project
      };
    }
  }

  if (job.status === 'running') {
    setPersistentJobCancelRequested(jobId);
    if (activeRuntime && activeRuntime.jobId === jobId) {
      if (!activeRuntime.controller.signal.aborted) {
        activeRuntime.controller.abort(new AppError('JOB_CANCELLED', 'Job cancelado por solicitação.', {
          status: 409,
          retryable: true,
          hint: 'Use retry_job para reexecutar este job.'
        }));
      }
      killContextChildren(activeRuntime.context);
    }
    return {
      cancelled: true,
      cancelRequested: true,
      job: getPersistentJob(jobId),
      project: getProjectById(job.projectId)
    };
  }

  return {
    cancelled: false,
    cancelRequested: false,
    reason: `Job já está em estado final "${job.status}" e não pode ser cancelado.`,
    job: getPersistentJob(jobId),
    project: getProjectById(job.projectId)
  };
}

function retryJob(jobId, overrides = {}) {
  const original = getPersistentJob(jobId, { includeEvents: false });
  if (!original) {
    throw new AppError('JOB_NOT_FOUND', `Job "${jobId}" não encontrado.`, { status: 404 });
  }
  if (!['error', 'cancelled'].includes(original.status)) {
    throw new AppError('JOB_NOT_RETRYABLE', `Job "${jobId}" está com status "${original.status}" e não pode ser reexecutado.`, {
      status: 409,
      details: { status: original.status, jobId }
    });
  }
  const project = getProjectById(original.projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${original.projectId}" não encontrado.`, { status: 404 });
  }
  const active = getActiveJobForProject(original.projectId);
  if (active) {
    throw new AppError('JOB_ALREADY_ACTIVE', `Projeto já possui um job ativo (${active.id}). Aguarde ou cancele antes de reexecutar.`, {
      status: 409,
      details: { activeJobId: active.id }
    });
  }

  const scaledTimeoutSec = overrides.timeoutSec !== undefined && Number(overrides.timeoutSec) > 0
    ? Math.round(Number(overrides.timeoutSec))
    : Math.max(Number(original.timeoutSec) || 0, resolveJobTimeoutSec(original.type, original.options || {}, project));

  const nextOptions = {
    ...(original.options || {}),
    ...(overrides.options || {}),
    explicitTimeout: overrides.timeoutSec !== undefined && Number(overrides.timeoutSec) > 0
  };
  const origStartMs = Date.parse(original.startedAt || original.createdAt || '');
  const sameChecksum = !original.options?.blueprintChecksum
    || !project.blueprintChecksum
    || original.options.blueprintChecksum === project.blueprintChecksum;
  if (original.type === 'render' && sameChecksum && Number.isFinite(origStartMs) && !nextOptions.resumeSinceMs) {
    nextOptions.resumeSinceMs = origStartMs;
    nextOptions.blueprintChecksum = project.blueprintChecksum || null;
  }

  const rec = retryPersistentJob(jobId, {
    idempotencyKey: overrides.idempotencyKey || null,
    priority: overrides.priority,
    timeoutSec: scaledTimeoutSec,
    options: nextOptions
  });
  if (!rec) {
    throw new AppError('JOB_NOT_FOUND', `Job "${jobId}" não encontrado.`, { status: 404 });
  }

  const prog = {
    percent: 3,
    stage: 'queued',
    message: `Job reenfileirado (retry de ${jobId})...`
  };
  if (!rec.deduplicated) {
    updateProject(project.id, p => ({
      ...p,
      status: 'queued',
      error: null,
      lastJobId: rec.id,
      progress: prog
    }));
    emitProjectEvent(project.id, 'progress', prog);
    setImmediate(processNextJob);
  }

  return {
    project: getProjectById(project.id),
    jobId: rec.id,
    job: rec.job,
    retriedFrom: jobId,
    deduplicated: rec.deduplicated
  };
}

function summarizeOutputs(outputs = []) {
  return (outputs || []).map(o => ({
    format: o.format,
    quality: o.quality || (o.isDraft ? 'draft' : 'final'),
    isDraft: Boolean(o.isDraft),
    fileName: o.fileName || null,
    durationSec: o.durationSec ?? null,
    sizeBytes: o.sizeBytes ?? null,
    renderEngine: o.renderEngine || null
  }));
}

function runWatchdogOnce() {
  try {
    const running = getRunningPersistentJobs();
    const now = Date.now();
    for (const job of running) {
      const explicitOptTimeout = Boolean(job.options?.explicitTimeout) || Number(job.options?.timeoutSec) > 0;
      const projForTimeout = !explicitOptTimeout ? getProjectById(job.projectId) : null;
      const computedMin = !explicitOptTimeout ? resolveJobTimeoutSec(job.type, job.options || {}, projForTimeout) : 0;
      const timeoutSec = Math.max(
        Number(job.timeoutSec || 0) > 0 ? Number(job.timeoutSec) : resolveJobTimeoutSec(job.type, job.options || {}, projForTimeout),
        computedMin
      );
      const startedMs = Date.parse(job.startedAt || job.updatedAt || job.createdAt || '');
      if (!Number.isFinite(startedMs)) continue;
      const elapsedMs = now - startedMs;
      if (elapsedMs <= timeoutSec * 1000) continue;

      // Se o job está avançando frames ativamente (heartbeat < 180s) e não tem timeout explícito curto, concede margem até o hard-cap
      const isActivelyAdvancing = Boolean(
        !explicitOptTimeout &&
        activeRuntime &&
        activeRuntime.jobId === job.id &&
        activeRuntime.lastProgressAdvanceAt &&
        (now - activeRuntime.lastProgressAdvanceAt) < 180000
      );
      const hardCapMs = Math.min(18000, Math.round(timeoutSec * 1.75)) * 1000;
      if (isActivelyAdvancing && elapsedMs <= hardCapMs) {
        continue;
      }

      const message = `Job excedeu o tempo limite de ${timeoutSec}s (watchdog).`;
      if (activeRuntime && activeRuntime.jobId === job.id) {
        if (!activeRuntime.controller.signal.aborted) {
          activeRuntime.controller.abort(new AppError('JOB_TIMEOUT', message, {
            status: 504,
            retryable: true,
            hint: 'Aumente timeoutSec nas opções do job ou reduza a complexidade do render.'
          }));
        }
        killContextChildren(activeRuntime.context);
      } else {
        failPersistentJob(job.id, message, {
          code: 'JOB_TIMEOUT',
          retryable: true,
          hint: 'Use retry_job para reexecutar com timeout maior.'
        });
        const prog = { percent: 0, stage: 'error', message };
        const failed = updateProject(job.projectId, p => ({
          ...p,
          status: 'error',
          error: message,
          progress: prog
        }));
        if (failed) {
          emitProjectEvent(job.projectId, 'render_failed', { jobId: job.id, error: message, code: 'JOB_TIMEOUT', project: failed });
          emitProjectEvent(job.projectId, 'error', { error: message, project: failed });
        }
      }
    }
    return { checked: running.length };
  } catch (err) {
    console.warn('[JobQueue] Watchdog falhou:', err.message);
    return { checked: 0, error: err.message };
  }
}

const watchdogTimer = setInterval(() => {
  if (process.env.VIDEO360_DISABLE_WATCHDOG === '1') return;
  runWatchdogOnce();
}, 15000);
if (watchdogTimer.unref) watchdogTimer.unref();

async function processNextJob() {
  if (isWorkerRunning) return;
  const job = claimNextQueuedJob();
  if (!job) return;

  isWorkerRunning = true;
  const { id: jobId, type = 'render', projectId, options = {} } = job;
  const controller = new AbortController();
  const jobContext = createJobContext({
    jobId,
    projectId,
    type,
    signal: controller.signal,
    startedAtMs: Date.now()
  });
  activeRuntime = {
    jobId,
    controller,
    context: jobContext,
    startedAt: Date.now(),
    lastProgressAdvanceAt: Date.now(),
    lastProgressSig: '',
    type
  };
  publishEvent({
    projectId,
    jobId,
    eventType: 'job.started',
    payload: {
      jobId,
      type,
      attempt: Number(job.attempts) || 1,
      startedAt: new Date().toISOString()
    }
  });

  let lastProgressAt = 0;
  let lastProgressStage = '';
  const storeProgress = (prog) => {
    emitAndStoreProgress(projectId, prog);
    const now = Date.now();
    const sig = `${prog?.stage || ''}:${prog?.percent ?? ''}:${prog?.message || ''}`;
    if (activeRuntime && activeRuntime.jobId === jobId && sig !== activeRuntime.lastProgressSig) {
      activeRuntime.lastProgressSig = sig;
      activeRuntime.lastProgressAdvanceAt = now;
    }
    if (prog?.stage !== lastProgressStage || now - lastProgressAt >= 700) {
      lastProgressAt = now;
      lastProgressStage = prog?.stage || '';
      try { updatePersistentJobProgress(jobId, prog); } catch {}
    }
  };

  try {
    await runWithJobContext(jobContext, async () => {
      throwIfCancelled();
      const project = getProjectById(projectId);
      if (!project) {
        completePersistentJob(jobId, { skipped: true, reason: 'project_not_found' });
        publishEvent({
          projectId,
          jobId,
          eventType: 'job.completed',
          payload: { jobId, type, skipped: true, reason: 'project_not_found' }
        });
        return;
      }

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
          onProgress: (prog) => storeProgress(prog)
        });
        throwIfCancelled();

        const finished = updateProject(projectId, p => ({
          ...p,
          status: 'completed',
          outputs: result.outputs,
          lastJobId: jobId,
          autoClipMeta: {
            transcriptProvider: result.transcriptProvider,
            clipsCount: result.clipsCount,
            clips: result.clipsMeta
          },
          progress: { percent: 100, stage: 'completed', message: `✂️ ${result.clipsCount} corte(s) viral(is) gerado(s)!` },
          error: null
        }));

        let autoclipFinal = finished;
        const autoclipTel = persistJobTelemetry({ jobContext, jobId, projectId, jobType: type });
        try {
          const { ensureProjectArtifacts } = require('./artifacts');
          const latest = getProjectById(projectId) || finished;
          ensureProjectArtifacts(latest, { write: true });
          autoclipFinal = getProjectById(projectId) || latest;
        } catch (artErr) {
          console.warn(`⚠️ [Artefatos] Falha ao gerar manifest/legendas do autoclip (${artErr.message}).`);
        }
        completePersistentJob(jobId, {
          type,
          status: 'completed',
          outputs: summarizeOutputs(result.outputs),
          manifestUrl: `/api/projects/${projectId}/manifest`,
          artifactsUrl: `/api/projects/${projectId}/artifacts`,
          metrics: autoclipTel?.summary || null,
          costs: autoclipTel?.costs || null
        });
        const autoclipEventPayload = {
          jobId,
          type,
          status: 'completed',
          quality: 'autoclip',
          outputs: summarizeOutputs(result.outputs),
          manifestUrl: `/api/projects/${projectId}/manifest`,
          artifactsUrl: `/api/projects/${projectId}/artifacts`,
          metrics: autoclipTel?.summary || null,
          costs: autoclipTel?.costs || null
        };
        publishEvent({ projectId, jobId, eventType: 'job.completed', payload: autoclipEventPayload });
        emitProjectEvent(projectId, 'done', { project: autoclipFinal, quality: 'autoclip', jobId });
        await notifyCompletionWebhook(autoclipFinal, {
          jobId,
          quality: 'autoclip',
          event: 'video.rendered',
          costs: autoclipTel?.costs || null,
          metrics: autoclipTel?.summary || null
        });
        return;
      }

      if (type === 'talking_head') {
        updateProject(projectId, p => ({
          ...p,
          status: 'rendering',
          progress: { percent: 6, stage: 'starting', message: '🎙️ Iniciando pós-produção Talking Head + B-Roll IA...' }
        }));

        const result = await runTalkingHeadPipeline({
          projectId,
          sourceVideoPath: options.sourceVideoPath,
          outputDir: projDir,
          title: options.title || project.title,
          formatId: options.formatId || '9:16',
          captionStyle: options.captionStyle || 'hormozi-bold',
          captionMode: options.captionMode || 'karaoke',
          colorGrade: options.colorGrade || 'clean-corporate',
          musicMood: options.musicMood || 'corporate-modern',
          removeSilences: options.removeSilences !== false,
          injectBroll: options.injectBroll !== false,
          brandName: options.brandName || project.blueprint?.brand?.name,
          brandHandle: options.brandHandle || project.blueprint?.brand?.handle,
          brandColors: options.brandColors || project.blueprint?.brand?.colors,
          onProgress: (prog) => storeProgress(prog)
        });
        throwIfCancelled();

        let ctrThumbnails = null;
        try {
          const tmpProj = { ...project, outputs: result.outputs };
          ctrThumbnails = await generateCtrThumbnailsForProject(tmpProj, projDir);
        } catch {}
        throwIfCancelled();

        const finished = updateProject(projectId, p => ({
          ...p,
          status: 'completed',
          outputs: result.outputs,
          lastJobId: jobId,
          ctrThumbnails: ctrThumbnails || p.ctrThumbnails,
          totalDurationSec: result.totalDurationSec,
          talkingHeadMeta: {
            savedSeconds: result.savedSeconds,
            cutawaysCount: result.cutawaysCount,
            transcriptProvider: result.transcriptProvider
          },
          progress: {
            percent: 100,
            stage: 'completed',
            message: `🎙️ Talking Head pronto! (${result.cutawaysCount} cutaway(s) B-Roll${result.savedSeconds > 0 ? ` · ${result.savedSeconds}s de silêncio removidos` : ''})`
          },
          error: null
        }));

        let thFinal = finished;
        const thTel = persistJobTelemetry({ jobContext, jobId, projectId, jobType: type });
        try {
          const { ensureProjectArtifacts } = require('./artifacts');
          const latest = getProjectById(projectId) || finished;
          ensureProjectArtifacts(latest, { write: true });
          thFinal = getProjectById(projectId) || latest;
        } catch (artErr) {
          console.warn(`⚠️ [Artefatos] Falha ao gerar manifest/legendas do talking head (${artErr.message}).`);
        }
        completePersistentJob(jobId, {
          type,
          status: 'completed',
          outputs: summarizeOutputs(result.outputs),
          manifestUrl: `/api/projects/${projectId}/manifest`,
          artifactsUrl: `/api/projects/${projectId}/artifacts`,
          metrics: thTel?.summary || null,
          costs: thTel?.costs || null
        });
        publishEvent({
          projectId,
          jobId,
          eventType: 'job.completed',
          payload: {
            jobId,
            type,
            status: 'completed',
            quality: 'talking_head',
            outputs: summarizeOutputs(result.outputs),
            manifestUrl: `/api/projects/${projectId}/manifest`,
            artifactsUrl: `/api/projects/${projectId}/artifacts`,
            metrics: thTel?.summary || null,
            costs: thTel?.costs || null
          }
        });
        emitProjectEvent(projectId, 'done', { project: thFinal, quality: 'talking_head', jobId });
        await notifyCompletionWebhook(thFinal, {
          jobId,
          quality: 'talking_head',
          event: 'video.rendered',
          costs: thTel?.costs || null,
          metrics: thTel?.summary || null
        });
        return;
      }

      if (type === 'ab_hooks') {
        const hooks = Array.isArray(project.abHooks) ? project.abHooks.slice(0, 3) : [];
        if (hooks.length === 0) throw new AppError('PROJECT_NOT_READY', 'Gere os 3 ganchos A/B antes de renderizar o lote.', { status: 400 });

        const quality = options.quality === 'final' ? 'final' : 'hd720';
        const primaryFmt = (project.blueprint?.formats || ['9:16'])[0] || '9:16';
        const fmtSlug = primaryFmt.replace(':', 'x');
        const abAiVideoPlan = resolveAiVideoPlan({
          aiVideoProvider: options.aiVideoProvider,
          aiVideoMaxClips: options.aiVideoMaxClips
        });
        const abAiVideoBudget = { used: 0, max: abAiVideoPlan.max };
        if (abAiVideoBudget.max > 0) {
          console.log(`🎬 [Vídeo IA] Orçamento do lote A/B: até ${abAiVideoBudget.max} clipe(s) IA ≤5s (motor: ${abAiVideoPlan.provider}, ${quality === 'final' ? 'final' : 'hd720'})`);
        }
        const sourceImagePath = options.sourceImagePath || await downloadSourceImageIfNeeded(project.sourceImageUrl, projDir);
        throwIfCancelled();
        const abOutputs = [];

        updateProject(projectId, p => ({
          ...p,
          status: 'rendering',
          progress: { percent: 5, stage: 'ab_hooks', message: `🎯 Fábrica A/B: preparando 3 variações (${primaryFmt} · ${quality === 'final' ? '1080p' : '720p'})...` }
        }));

        for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
          throwIfCancelled();
          const hk = hooks[hIdx];
          const variantBp = cloneJson(project.blueprint);
          variantBp.formats = [primaryFmt];
          if (variantBp.scenes?.[0]) {
            variantBp.scenes[0] = {
              ...variantBp.scenes[0],
              badge: hk.badge || `GANCHO ${hk.id}`,
              headline: hk.headline,
              narration: hk.narration,
              visualQuery: hk.visualQuery || variantBp.scenes[0].visualQuery,
              cameraMotion: hk.cameraMotion || 'zoom-in'
            };
          }

          const subDir = path.join(projDir, `ab_tmp_${hk.id}`);
          fs.mkdirSync(subDir, { recursive: true });

          const resV = await renderVideoProject({
            projectId,
            blueprint: variantBp,
            outputDir: subDir,
            sourceImagePath,
            useAiVisuals: true,
            quality,
            aiVideoProvider: abAiVideoPlan.provider,
            aiVideoMaxClips: abAiVideoPlan.configuredMax,
            aiVideoBudget: abAiVideoBudget,
            onProgress: (prog) => {
              const overall = Math.min(98, Math.round(((hIdx + (prog.percent || 0) / 100) / hooks.length) * 95));
              storeProgress({
                percent: overall,
                stage: 'ab_hooks',
                message: `🎯 Gancho ${hk.id} (${hIdx + 1}/${hooks.length} · ${hk.angle}): ${prog.message}`
              });
            }
          });
          throwIfCancelled();

          const vOut = resV.outputs?.[0];
          if (vOut) {
            const finalName = `ab_hook_${hk.id}_${fmtSlug}.mp4`;
            const finalDest = path.join(projDir, finalName);
            fs.renameSync(path.join(subDir, vOut.fileName), finalDest);

            let finalThumbName = null;
            if (vOut.thumbName && fs.existsSync(path.join(subDir, vOut.thumbName))) {
              finalThumbName = `thumb_ab_${hk.id}_${fmtSlug}.jpg`;
              fs.renameSync(path.join(subDir, vOut.thumbName), path.join(projDir, finalThumbName));
            }

            abOutputs.push({
              ...vOut,
              format: `Hook ${hk.id} (${primaryFmt})`,
              abVariant: hk.id,
              abAngle: hk.angle,
              name: `🎯 Gancho ${hk.id} — ${hk.angle}`,
              fileName: finalName,
              url: `/api/projects/${projectId}/files/${finalName}`,
              thumbName: finalThumbName,
              thumbUrl: finalThumbName ? `/api/projects/${projectId}/files/${finalThumbName}` : null
            });
          }
          try { fs.rmSync(subDir, { recursive: true, force: true }); } catch {}
        }

        const finished = updateProject(projectId, p => ({
          ...p,
          status: 'completed',
          lastJobId: jobId,
          outputs: [...abOutputs, ...(p.outputs || []).filter(o => !o.abVariant && !o.isDraft)],
          progress: { percent: 100, stage: 'completed', message: `🎯 ${abOutputs.length} vídeos A/B (Ganchos A, B e C) renderizados!` },
          error: null
        }));

        let abFinal = finished;
        const abTel = persistJobTelemetry({ jobContext, jobId, projectId, jobType: type });
        try {
          const { ensureProjectArtifacts } = require('./artifacts');
          const latest = getProjectById(projectId) || finished;
          ensureProjectArtifacts(latest, { write: true });
          abFinal = getProjectById(projectId) || latest;
        } catch (artErr) {
          console.warn(`⚠️ [Artefatos] Falha ao gerar manifest/legendas do lote A/B (${artErr.message}).`);
        }
        completePersistentJob(jobId, {
          type,
          status: 'completed',
          outputs: summarizeOutputs(abOutputs),
          manifestUrl: `/api/projects/${projectId}/manifest`,
          artifactsUrl: `/api/projects/${projectId}/artifacts`,
          metrics: abTel?.summary || null,
          costs: abTel?.costs || null
        });
        publishEvent({
          projectId,
          jobId,
          eventType: 'job.completed',
          payload: {
            jobId,
            type,
            status: 'completed',
            quality: 'ab_hooks',
            outputs: summarizeOutputs(abOutputs),
            manifestUrl: `/api/projects/${projectId}/manifest`,
            artifactsUrl: `/api/projects/${projectId}/artifacts`,
            metrics: abTel?.summary || null,
            costs: abTel?.costs || null
          }
        });
        emitProjectEvent(projectId, 'done', { project: abFinal, quality: 'ab_hooks', jobId });
        await notifyCompletionWebhook(abFinal, {
          jobId,
          quality: 'ab_hooks',
          event: 'video.rendered',
          costs: abTel?.costs || null,
          metrics: abTel?.summary || null
        });
        return;
      }

      // Job padrão: 'render'
      updateProject(projectId, p => ({
        ...p,
        status: 'rendering',
        progress: { percent: 5, stage: 'starting', message: 'Iniciando motor de renderização...' }
      }));

      const sourceImagePath = options.sourceImagePath || await downloadSourceImageIfNeeded(project.sourceImageUrl, projDir);
      throwIfCancelled();
      const quality = ['draft', 'hd720', 'final'].includes(options.quality) ? options.quality : 'final';
      const wantAutoHeal = quality !== 'draft' && Boolean(options.autoHeal);
      const wantPostQa = quality !== 'draft' && (wantAutoHeal || Boolean(options.runPostQa));
      const minQaScore = Math.max(5, Math.min(9.5, Number(options.minQaScore) || 8.0));
      const jobAiVideoPlan = resolveAiVideoPlan({
        aiVideoProvider: options.aiVideoProvider,
        aiVideoMaxClips: options.aiVideoMaxClips
      });
      const jobAiVideoBudget = { used: 0, max: jobAiVideoPlan.max };
      const jobQualityLabel = quality === 'draft' ? 'draft' : (quality === 'hd720' ? 'hd720' : 'final');
      if (jobAiVideoBudget.max > 0) {
        console.log(`🎬 [Vídeo IA] Orçamento do render: até ${jobAiVideoBudget.max} clipe(s) IA ≤5s (motor: ${jobAiVideoPlan.provider}, ${jobQualityLabel})`);
      }

      let activeBlueprint = project.blueprint;
      const resumeSinceMs = Number(options.resumeSinceMs) > 0 ? Number(options.resumeSinceMs) : null;
      let result = await renderVideoProject({
        projectId,
        blueprint: activeBlueprint,
        outputDir: projDir,
        sourceImagePath,
        useAiVisuals: options.useAiVisuals !== false,
        quality,
        aiVideoProvider: jobAiVideoPlan.provider,
        aiVideoMaxClips: jobAiVideoPlan.configuredMax,
        aiVideoBudget: jobAiVideoBudget,
        resumeSinceMs,
        onFormatCompleted: async (_completedItem, partialOutputs) => {
          try {
            updateProject(projectId, p => {
              const keepOthers = (p.outputs || []).filter(
                o => !partialOutputs.some(po => po.fileName === o.fileName)
                  && (quality === 'draft' ? !o.isDraft : o.isDraft)
              );
              return {
                ...p,
                outputs: [...partialOutputs, ...keepOthers]
              };
            });
          } catch {}
        },
        onProgress: (prog) => {
          const scaledPct = wantPostQa ? Math.min(86, Math.round((prog.percent || 0) * 0.86)) : prog.percent;
          storeProgress({ ...prog, percent: scaledPct });
        }
      });
      throwIfCancelled();

      let visualQaResult = null;
      if (wantPostQa && Array.isArray(result.outputs) && result.outputs.length > 0) {
        const primaryOut = result.outputs.find(o => o.format === '9:16') || result.outputs[0];
        const primaryMp4Path = path.join(projDir, primaryOut.fileName);

        if (fs.existsSync(primaryMp4Path)) {
          storeProgress({
            percent: 89,
            stage: 'visual_qa',
            message: wantAutoHeal
              ? `🤖 Piloto Automático: auditando qualidade visual (meta ★ ${minQaScore}/10)...`
              : '👁️ Atualizando Auto-QA Visual pós-correção...'
          });

          const sbName = `storyboard_qa_${Date.now()}.jpg`;
          const sbPath = path.join(projDir, sbName);
          const qa = await runVisualQaAudit({
            videoPath: primaryMp4Path,
            storyboardOutPath: sbPath,
            projectTitle: project.title
          });
          throwIfCancelled();

          visualQaResult = {
            ...qa,
            fileName: primaryOut.fileName,
            storyboardUrl: `/api/projects/${projectId}/files/${sbName}`,
            autoHeal: options.initialQaScore
              ? { status: 'healed', initialScore: options.initialQaScore, finalScore: qa.overallScore }
              : { status: 'approved_first_pass', initialScore: qa.overallScore, finalScore: qa.overallScore }
          };

          const isRealVision = !String(qa.engine || '').startsWith('storyboard-');
          const needsHeal = wantAutoHeal && isRealVision && (qa.overallScore < minQaScore || qa.approved === false);

          if (needsHeal) {
            const initialScore = qa.overallScore;
            const issuesText = (qa.issues || []).filter(Boolean).join('; ');
            const fixInstruction = [
              qa.recommendedFixPrompt || '',
              issuesText ? `Corrija os seguintes pontos do QA Visual: ${issuesText}` : ''
            ].filter(Boolean).join('. ') || 'Melhore contraste, encurte manchetes longas para evitar corte nas bordas e melhore a aderência visual das cenas.';

            const healProg = {
              percent: 91,
              stage: 'auto_healing',
              message: `🤖 Auto-QA deu ★ ${initialScore}/10 — Agente Diretor corrigindo Blueprint e re-renderizando...`
            };
            updateProject(projectId, p => ({ ...p, visualQa: visualQaResult, progress: healProg }));
            emitProjectEvent(projectId, 'progress', healProg);

            try {
              const rev = await reviseVideoBlueprint(activeBlueprint, fixInstruction);
              throwIfCancelled();
              if (rev?.blueprint) {
                activeBlueprint = rev.blueprint;
                const nowIso = new Date().toISOString();
                updateProject(projectId, p => {
                  const hist = appendBlueprintHistory(p, activeBlueprint, `🤖 Auto-Correção QA (★${initialScore})`);
                  return {
                    ...p,
                    title: activeBlueprint.projectTitle || p.title,
                    blueprint: activeBlueprint,
                    ...hist,
                    chatHistory: [
                      ...(p.chatHistory || []),
                      { role: 'director', text: `🤖 [Piloto Automático · Auto-QA ★${initialScore}/10] Detectei pontos de melhoria e apliquei correção automática: ${rev.reply}`, at: nowIso }
                    ]
                  };
                });

                result = await renderVideoProject({
                  projectId,
                  blueprint: activeBlueprint,
                  outputDir: projDir,
                  sourceImagePath,
                  useAiVisuals: options.useAiVisuals !== false,
                  quality,
                  aiVideoProvider: jobAiVideoPlan.provider,
                  aiVideoMaxClips: jobAiVideoPlan.configuredMax,
                  aiVideoBudget: jobAiVideoBudget,
                  onProgress: (prog) => {
                    const pct2 = Math.min(95, 50 + Math.round((prog.percent || 0) * 0.45));
                    storeProgress({ ...prog, percent: pct2, message: `🤖 [Auto-Correção] ${prog.message}` });
                  }
                });
                throwIfCancelled();

                const healedOut = result.outputs.find(o => o.format === '9:16') || result.outputs[0];
                const healedMp4 = healedOut ? path.join(projDir, healedOut.fileName) : null;
                if (healedMp4 && fs.existsSync(healedMp4)) {
                  const sb2Name = `storyboard_qa_healed_${Date.now()}.jpg`;
                  const sb2Path = path.join(projDir, sb2Name);
                  const qa2 = await runVisualQaAudit({
                    videoPath: healedMp4,
                    storyboardOutPath: sb2Path,
                    projectTitle: activeBlueprint.projectTitle || project.title
                  });
                  throwIfCancelled();
                  visualQaResult = {
                    ...qa2,
                    fileName: healedOut.fileName,
                    storyboardUrl: `/api/projects/${projectId}/files/${sb2Name}`,
                    autoHeal: {
                      status: 'healed',
                      initialScore,
                      finalScore: qa2.overallScore,
                      fixApplied: rev.reply
                    }
                  };
                }
              }
            } catch (healErr) {
              if (healErr?.code === 'JOB_CANCELLED' || healErr?.code === 'JOB_TIMEOUT') throw healErr;
              console.warn(`⚠️ [Self-Healing QA] Falha na auto-correção (${healErr.message}), mantendo 1º render.`);
              visualQaResult.autoHeal = { status: 'heal_skipped', initialScore, finalScore: initialScore, error: healErr.message };
            }
          }
        }
      }

      throwIfCancelled();
      const finished = updateProject(projectId, p => {
        let nextOutputs;
        if (quality === 'draft') {
          const finals = (p.outputs || []).filter(o => !o.isDraft);
          nextOutputs = [...result.outputs, ...finals];
        } else {
          nextOutputs = result.outputs;
        }
        const ah = visualQaResult?.autoHeal;
        const completion = resolveRenderCompletionStatus(quality, nextOutputs);
        let doneMsg = completion.message;
        if (ah?.status === 'healed') {
          doneMsg = `🤖 Auto-Correção concluída! QA Visual: ★${ah.initialScore} → ★${ah.finalScore}/10`;
        } else if (wantAutoHeal && visualQaResult) {
          doneMsg = `🤖 Piloto Automático aprovou (★${visualQaResult.overallScore}/10)!`;
        }
        return {
          ...p,
          status: completion.status,
          lastJobId: jobId,
          outputs: nextOutputs,
          sceneMediaMeta: result.sceneMediaMeta || p.sceneMediaMeta || null,
          sceneTimings: result.sceneTimings || p.sceneTimings || null,
          visualQa: visualQaResult || p.visualQa,
          totalDurationSec: result.totalDurationSec,
          progress: { percent: 100, stage: 'completed', message: doneMsg },
          error: null
        };
      });

      // Pós-QA determinístico (FFprobe, loudness, silence, blackdetect, contact sheet) + artefatos legíveis por máquina
      let finalProject = finished;
      let postQa = null;
      try {
        const { runProjectQa } = require('./qa');
        postQa = await runProjectQa({ projectId, save: true, runVisualQa: false });
        throwIfCancelled();
      } catch (qaErr) {
        if (qaErr?.code === 'JOB_CANCELLED' || qaErr?.code === 'JOB_TIMEOUT') throw qaErr;
        console.warn(`⚠️ [Pós-QA] Falha ao executar QA determinístico (${qaErr.message}), mantendo o render.`);
      }
      let artifacts = null;
      const renderTel = persistJobTelemetry({ jobContext, jobId, projectId, jobType: type });
      try {
        const { ensureProjectArtifacts } = require('./artifacts');
        const latest = getProjectById(projectId) || finalProject;
        artifacts = ensureProjectArtifacts(latest, { write: true });
        finalProject = getProjectById(projectId) || latest;
        throwIfCancelled();
      } catch (artErr) {
        if (artErr?.code === 'JOB_CANCELLED' || artErr?.code === 'JOB_TIMEOUT') throw artErr;
        console.warn(`⚠️ [Artefatos] Falha ao gerar manifest/legendas (${artErr.message}).`);
      }

      const renderResultStatus = finished?.status || 'completed';
      const renderQaScore = postQa?.overallScore ?? postQa?.score ?? null;
      const renderManifestUrl = artifacts?.manifestUrl || `/api/projects/${projectId}/manifest`;
      completePersistentJob(jobId, {
        type,
        status: renderResultStatus,
        quality,
        totalDurationSec: result.totalDurationSec,
        scenesCount: result.scenesCount,
        outputs: summarizeOutputs(result.outputs),
        autoHealed: visualQaResult?.autoHeal?.status === 'healed',
        qaScore: renderQaScore,
        qaApproved: postQa?.approved ?? null,
        manifestUrl: renderManifestUrl,
        artifactsUrl: `/api/projects/${projectId}/artifacts`,
        metrics: renderTel?.summary || null,
        costs: renderTel?.costs || null
      });
      const renderEvent = (quality === 'draft' || renderResultStatus === 'preview_ready')
        ? 'video.preview_ready'
        : 'video.rendered';
      publishEvent({
        projectId,
        jobId,
        eventType: 'job.completed',
        payload: {
          jobId,
          type,
          status: renderResultStatus,
          quality,
          event: renderEvent,
          outputs: summarizeOutputs(result.outputs),
          autoHealed: visualQaResult?.autoHeal?.status === 'healed',
          qaScore: renderQaScore,
          qaApproved: postQa?.approved ?? null,
          manifestUrl: renderManifestUrl,
          artifactsUrl: `/api/projects/${projectId}/artifacts`,
          metrics: renderTel?.summary || null,
          costs: renderTel?.costs || null
        }
      });
      emitProjectEvent(projectId, 'done', { project: finalProject, quality, jobId, autoHealed: visualQaResult?.autoHeal?.status === 'healed' });
      await notifyCompletionWebhook(finalProject, {
        jobId,
        quality,
        status: renderResultStatus,
        event: renderEvent,
        qaScore: renderQaScore,
        costs: renderTel?.costs || null,
        metrics: renderTel?.summary || null
      });
    });
  } catch (err) {
    const isTimeout = err?.code === 'JOB_TIMEOUT' || controller.signal.reason?.code === 'JOB_TIMEOUT';
    const isCancelled = !isTimeout && (err?.code === 'JOB_CANCELLED' || controller.signal.aborted);
    const failedQuality = options.quality || null;
    persistJobTelemetry({ jobContext, jobId, projectId, jobType: type, totalStageLabel: null });

    if (isCancelled) {
      const cancelErr = err?.code === 'JOB_CANCELLED' ? err : cancellationError(controller.signal.reason);
      markPersistentJobCancelled(jobId, cancelErr.message);
      const prog = { percent: 0, stage: 'cancelled', message: cancelErr.message };
      const cancelledProject = updateProject(projectId, p => ({
        ...p,
        status: 'cancelled',
        error: null,
        progress: prog
      }));
      emitProjectEvent(projectId, 'progress', prog);
      emitProjectEvent(projectId, 'cancelled', { jobId, reason: 'user_cancel', message: cancelErr.message, project: cancelledProject });
      publishEvent({
        projectId,
        jobId,
        eventType: 'job.cancelled',
        payload: { jobId, type, quality: failedQuality, reason: 'user_cancel', message: cancelErr.message }
      });
      await notifyCancelledWebhook(cancelledProject || { id: projectId }, {
        jobId,
        quality: failedQuality,
        reason: 'user_cancel',
        message: cancelErr.message
      });
    } else if (isTimeout) {
      const timeoutErr = err?.code === 'JOB_TIMEOUT' ? err : cancellationError(controller.signal.reason);
      failPersistentJob(jobId, timeoutErr.message, {
        code: 'JOB_TIMEOUT',
        retryable: true,
        hint: 'Use retry_job com timeoutSec maior para reexecutar.'
      });
      const prog = { percent: 0, stage: 'error', message: timeoutErr.message };
      const failed = updateProject(projectId, p => ({
        ...p,
        status: 'error',
        error: timeoutErr.message,
        progress: prog
      }));
      emitProjectEvent(projectId, 'render_failed', { jobId, error: timeoutErr.message, code: 'JOB_TIMEOUT', project: failed });
      emitProjectEvent(projectId, 'error', { error: timeoutErr.message, project: failed });
      publishEvent({
        projectId,
        jobId,
        eventType: 'job.failed',
        payload: {
          jobId,
          type,
          quality: failedQuality,
          error: timeoutErr.message,
          errorCode: 'JOB_TIMEOUT',
          retryable: true,
          timeout: true
        }
      });
      await notifyFailureWebhook(failed, {
        jobId,
        quality: failedQuality,
        error: timeoutErr.message,
        errorCode: 'JOB_TIMEOUT',
        retryable: true
      });
    } else {
      console.error(`❌ [Render Worker] Erro no projeto ${projectId}:`, err.message);
      const errCode = err?.code || 'RENDER_FAILED';
      failPersistentJob(jobId, err.message, {
        code: errCode,
        retryable: err?.retryable !== false,
        hint: err?.hint || null,
        details: err?.details || null
      });
      const failed = updateProject(projectId, p => ({
        ...p,
        status: 'error',
        error: err.message,
        progress: { percent: 0, stage: 'error', message: err.message }
      }));
      emitProjectEvent(projectId, 'render_failed', { jobId, error: err.message, code: errCode, project: failed });
      emitProjectEvent(projectId, 'error', { error: err.message, project: failed });
      publishEvent({
        projectId,
        jobId,
        eventType: 'job.failed',
        payload: {
          jobId,
          type,
          quality: failedQuality,
          error: err.message,
          errorCode: errCode,
          retryable: err?.retryable !== false,
          timeout: false
        }
      });
      await notifyFailureWebhook(failed, {
        jobId,
        quality: failedQuality,
        error: err.message,
        errorCode: errCode,
        retryable: err?.retryable !== false
      });
    }
  } finally {
    activeRuntime = null;
    isWorkerRunning = false;
    setImmediate(processNextJob);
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
  enqueueTalkingHeadJob,
  enqueueAbHooksRenderJob,
  cancelJob,
  retryJob,
  getJob,
  getJobWithProject,
  listJobs,
  getActiveJob,
  getJobCounts,
  runWatchdogOnce,
  resolveJobTimeoutSec,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion,
  recoverStaleJobsOnStartup,
  resolveRenderCompletionStatus
};
