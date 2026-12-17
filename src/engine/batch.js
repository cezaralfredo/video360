const crypto = require('crypto');
const { AppError } = require('../contracts/errors');
const { getProjectById } = require('../db/repositories/projectRepo');
const { getLatestBatchReportEvent, listBatchReports } = require('../db/repositories/eventsRepo');
const { publishEvent } = require('./eventHub');
const {
  enqueueRenderJob
} = require('./jobQueue');
const { editProjectBlueprint } = require('./editing');
const { runProjectQa } = require('./qa');
const { applyLibraryItem } = require('./library');
const { dispatchWebhookEvent } = require('./webhooks');

const VALID_BATCH_OPERATIONS = ['render', 'edit', 'qa', 'apply_library'];
const MAX_BATCH_ITEMS = 50;

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function normalizeItems(input = {}) {
  let rawItems = [];
  if (Array.isArray(input.items)) {
    rawItems = input.items;
  } else if (Array.isArray(input.projectIds)) {
    rawItems = input.projectIds.map(p => (typeof p === 'string' ? { projectId: p } : p));
  } else {
    throw new AppError('INVALID_ARGUMENTS', 'Lote exige "items" (lista de objetos com projectId) ou "projectIds".', {
      status: 400,
      details: { allowedOperations: VALID_BATCH_OPERATIONS }
    });
  }
  if (rawItems.length === 0) {
    throw new AppError('INVALID_ARGUMENTS', 'O lote precisa conter ao menos 1 item.', { status: 400 });
  }
  if (rawItems.length > MAX_BATCH_ITEMS) {
    throw new AppError('INVALID_ARGUMENTS', `O lote suporta no máximo ${MAX_BATCH_ITEMS} itens por execução.`, {
      status: 400,
      details: { itemsCount: rawItems.length, maxItems: MAX_BATCH_ITEMS }
    });
  }
  return rawItems.map((item, index) => {
    if (typeof item === 'string') return { index, projectId: item };
    if (!isPlainObject(item)) {
      throw new AppError('INVALID_ARGUMENTS', `items[${index}] deve ser um objeto (ou string projectId).`, {
        status: 400,
        details: { index }
      });
    }
    return { ...item, index };
  });
}

function errorPayload(err) {
  const status = Number(err?.status) || 500;
  const out = {
    code: err?.code || 'BATCH_ITEM_FAILED',
    message: err?.message || String(err),
    status,
    retryable: err?.retryable !== undefined ? Boolean(err.retryable) : status >= 500
  };
  if (err?.hint) out.hint = err.hint;
  if (err?.details) out.details = err.details;
  return out;
}

async function executeBatchItem({ operation, projectId, item, shared, batchId, index }) {
  const merged = { ...shared, ...item };
  const dryRun = Boolean(merged.dryRun || merged.dry_run);

  if (operation === 'render') {
    if (!getProjectById(projectId)) {
      throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404, details: { projectId } });
    }
    const quality = ['draft', 'hd720', 'final'].includes(merged.quality) ? merged.quality : 'hd720';
    const derivedIdem = item.idempotencyKey
      || (shared.idempotencyKey ? `${shared.idempotencyKey}:${index}` : null);
    const queued = enqueueRenderJob(projectId, {
      quality,
      useAiVisuals: merged.useAiVisuals !== false,
      aiVideoProvider: merged.aiVideoProvider,
      aiVideoMaxClips: merged.aiVideoMaxClips,
      autoHeal: Boolean(merged.autoHeal),
      runPostQa: Boolean(merged.runPostQa),
      minQaScore: merged.minQaScore !== undefined ? Number(merged.minQaScore) : undefined,
      priority: merged.priority !== undefined ? Number(merged.priority) : 0,
      maxAttempts: merged.maxAttempts,
      timeoutSec: merged.timeoutSec,
      idempotencyKey: derivedIdem
    });
    return {
      status: queued.job?.status || 'queued',
      jobId: queued.jobId,
      jobType: 'render',
      quality,
      deduplicated: Boolean(queued.deduplicated),
      dedupeReason: queued.dedupeReason || null
    };
  }

  if (operation === 'edit') {
    const operations = Array.isArray(item.operations) ? item.operations : (Array.isArray(shared.operations) ? shared.operations : null);
    if (!operations || operations.length === 0) {
      throw new AppError('INVALID_ARGUMENTS', 'Item de edição em lote exige "operations" (ou options.operations).', {
        status: 400,
        details: { index, projectId }
      });
    }
    const result = editProjectBlueprint({
      projectId,
      operations,
      dryRun,
      validateOnly: Boolean(merged.validateOnly),
      expectedChecksum: item.expectedChecksum || item.expected_checksum || null,
      expectedUpdatedAt: item.expectedUpdatedAt || item.expected_updated_at || null,
      label: item.label || shared.label || `Lote ${batchId} [${index + 1}]`,
      includeBlueprint: merged.includeBlueprint === true
    });
    if (result.valid === false) {
      throw new AppError('BLUEPRINT_VALIDATION_FAILED', `Item ${projectId}: Blueprint inválido (${result.validation?.errors?.length || 0} erro(s)).`, {
        status: 422,
        retryable: false,
        details: {
          projectId,
          errors: result.validation?.errors || [],
          changesCount: result.changesCount || 0
        }
      });
    }
    return {
      status: dryRun ? 'validated' : (result.applied ? 'applied' : 'unchanged'),
      applied: Boolean(result.applied),
      changed: Boolean(result.changed),
      dryRun,
      changesCount: Number(result.changesCount) || 0,
      checksumBefore: result.checksumBefore || null,
      checksumAfter: result.checksumAfter || null,
      appliedOperations: result.appliedOperations || []
    };
  }

  if (operation === 'qa') {
    if (!getProjectById(projectId)) {
      throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404, details: { projectId } });
    }
    const qa = await runProjectQa({
      projectId,
      fileName: merged.fileName || null,
      runVisualQa: Boolean(merged.runVisualQa),
      keyframes: Boolean(merged.keyframes),
      save: merged.save !== false,
      timeoutMs: Number(merged.timeoutMs) || 180000
    });
    const score = qa?.overallScore ?? qa?.score ?? null;
    return {
      status: 'completed',
      qaScore: score,
      approved: qa?.approved ?? null,
      qa
    };
  }

  if (operation === 'apply_library') {
    const itemId = item.itemId || item.libraryItemId || shared.itemId || shared.libraryItemId;
    if (!itemId) {
      throw new AppError('INVALID_ARGUMENTS', 'Item de apply_library exige "itemId" (ou options.itemId).', {
        status: 400,
        details: { index, projectId }
      });
    }
    const applied = applyLibraryItem({
      itemId,
      projectId,
      version: item.version !== undefined ? item.version : shared.version,
      dryRun,
      expectedChecksum: item.expectedChecksum || null,
      expectedUpdatedAt: item.expectedUpdatedAt || null,
      sceneIndex: item.sceneIndex !== undefined ? item.sceneIndex : shared.sceneIndex,
      sceneId: item.sceneId !== undefined ? item.sceneId : shared.sceneId,
      variables: item.variables || shared.variables || null,
      includeBlueprint: merged.includeBlueprint === true
    });
    if (applied.valid === false) {
      throw new AppError('BLUEPRINT_VALIDATION_FAILED', `Item ${projectId}: aplicação do item de biblioteca resultou em Blueprint inválido.`, {
        status: 422,
        retryable: false,
        details: { projectId, itemId, validation: applied.validation }
      });
    }
    return {
      status: dryRun ? 'validated' : (applied.applied ? 'applied' : 'unchanged'),
      itemId: applied.itemId,
      itemKind: applied.kind,
      itemVersion: applied.version,
      applied: applied.applied,
      changed: applied.changed,
      dryRun,
      changesCount: applied.changesCount,
      checksumBefore: applied.checksumBefore,
      checksumAfter: applied.checksumAfter
    };
  }

  throw new AppError('INVALID_ARGUMENTS', `Operação de lote não suportada: "${operation}".`, {
    status: 400,
    details: { operation, validOperations: VALID_BATCH_OPERATIONS }
  });
}

async function runBatchOperations(input = {}) {
  const operation = String(input.operation || input.op || '').trim().toLowerCase();
  if (!VALID_BATCH_OPERATIONS.includes(operation)) {
    throw new AppError('INVALID_ARGUMENTS', `Operação de lote inválida: "${operation || '(vazia)'}".`, {
      status: 400,
      details: { operation: operation || null, validOperations: VALID_BATCH_OPERATIONS }
    });
  }
  const items = normalizeItems(input);
  const shared = isPlainObject(input.options) ? input.options : {};
  const stopOnError = Boolean(input.stopOnError || shared.stopOnError);
  const batchId = input.batchId
    ? String(input.batchId).slice(0, 120)
    : `batch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();

  publishEvent({
    batchId,
    eventType: 'batch.started',
    payload: {
      batchId,
      operation,
      itemsCount: items.length,
      stopOnError,
      startedAt,
      projectIds: items.map(it => it.projectId || null)
    }
  });

  const results = [];
  let succeeded = 0;
  let failed = 0;
  let stopped = false;

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const projectId = raw.projectId || raw.id || null;
    if (stopped) {
      results.push({
        index: i,
        projectId,
        ok: false,
        skipped: true,
        error: {
          code: 'BATCH_STOPPED',
          message: 'Item não executado porque stopOnError foi acionado por falha anterior.',
          status: 409,
          retryable: true
        }
      });
      continue;
    }
    try {
      if (!projectId) {
        throw new AppError('INVALID_ARGUMENTS', `items[${i}] sem "projectId".`, { status: 400, details: { index: i } });
      }
      const result = await executeBatchItem({ operation, projectId, item: raw, shared, batchId, index: i });
      succeeded++;
      const entry = { index: i, projectId, ok: true, ...result };
      results.push(entry);
      publishEvent({
        projectId,
        jobId: result.jobId || null,
        batchId,
        eventType: 'batch.item.completed',
        payload: {
          batchId,
          index: i,
          operation,
          projectId,
          ok: true,
          status: result.status || null,
          jobId: result.jobId || null,
          qaScore: result.qaScore ?? null,
          changesCount: result.changesCount ?? null
        }
      });
    } catch (err) {
      failed++;
      const error = errorPayload(err);
      results.push({ index: i, projectId, ok: false, error });
      publishEvent({
        projectId,
        batchId,
        eventType: 'batch.item.failed',
        payload: {
          batchId,
          index: i,
          operation,
          projectId,
          error
        }
      });
      if (stopOnError) stopped = true;
    }
  }

  const finishedMs = Date.now();
  const summary = {
    total: items.length,
    succeeded,
    failed,
    skipped: results.filter(r => r.skipped).length,
    processed: succeeded + failed,
    deduplicated: results.filter(r => r.ok && r.deduplicated).length,
    allSucceeded: failed === 0 && results.every(r => !r.skipped),
    partialSuccess: succeeded > 0 && failed > 0
  };
  const report = {
    ok: true,
    batchId,
    operation,
    stopOnError,
    startedAt,
    finishedAt: new Date(finishedMs).toISOString(),
    durationMs: finishedMs - startedMs,
    summary,
    items: results
  };

  publishEvent({ batchId, eventType: 'batch.completed', payload: report });

  const deliverable = results
    .filter(r => r.ok && r.projectId)
    .map(r => ({ projectId: r.projectId, jobId: r.jobId || null }));
  const firstProject = deliverable[0]?.projectId || results[0]?.projectId || null;
  try {
    const deliveries = await dispatchWebhookEvent({
      event: 'batch.completed',
      payload: {
        batchId,
        operation,
        summary,
        items: results.map(r => ({
          index: r.index,
          projectId: r.projectId,
          ok: r.ok,
          skipped: Boolean(r.skipped),
          status: r.status || null,
          jobId: r.jobId || null,
          errorCode: r.error?.code || null
        })),
        completedAt: report.finishedAt,
        reportUrl: `/api/batches/${batchId}`
      },
      projectId: null,
      batchId,
      immediate: true
    });
    if (deliveries.length > 0) {
      report.webhookDeliveries = deliveries.map(d => ({ id: d.id, status: d.status, webhookId: d.webhookId }));
    }
  } catch (err) {
    console.warn(`⚠️ [Lote ${batchId}] Falha ao despachar webhook batch.completed: ${err.message}`);
  }

  return report;
}

function getBatchReport(batchId) {
  const ev = getLatestBatchReportEvent(batchId);
  if (!ev) {
    throw new AppError('BATCH_NOT_FOUND', `Lote "${batchId}" não encontrado.`, {
      status: 404,
      details: { batchId }
    });
  }
  return {
    ...(ev.payload || {}),
    eventId: ev.id,
    createdAt: ev.createdAt
  };
}

function listBatches({ limit = 20 } = {}) {
  const rows = listBatchReports({ limit });
  const items = rows.map(ev => {
    const p = ev.payload || {};
    return {
      batchId: ev.batchId || p.batchId || null,
      operation: p.operation || null,
      summary: p.summary || null,
      startedAt: p.startedAt || null,
      finishedAt: p.finishedAt || null,
      eventId: ev.id,
      createdAt: ev.createdAt
    };
  });
  return { items, count: items.length };
}

module.exports = {
  VALID_BATCH_OPERATIONS,
  MAX_BATCH_ITEMS,
  runBatchOperations,
  getBatchReport,
  listBatches
};
