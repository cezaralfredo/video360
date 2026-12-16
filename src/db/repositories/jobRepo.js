const crypto = require('crypto');
const { getDb } = require('../index');

function safeParse(str, fallback = {}) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function appendJobEvent(db, jobId, eventType, payload = {}) {
  try {
    db.prepare(`
      INSERT INTO job_events (job_id, event_type, payload_json, created_at)
      VALUES (?, ?, ?, ?)
    `).run(jobId, eventType, JSON.stringify(payload || {}), nowIso());
  } catch {}
}

function hydrateJobRow(db, row, { includeEvents = true } = {}) {
  if (!row) return null;
  const errorDetails = row.error_json
    ? safeParse(row.error_json, null)
    : (row.error ? {
      code: row.error_code || 'JOB_FAILED',
      message: row.error,
      retryable: true,
      hint: null
    } : null);
  const result = row.result_json ? safeParse(row.result_json, null) : null;
  const job = {
    id: row.id,
    projectId: row.project_id,
    type: row.job_type,
    status: row.status,
    priority: Number(row.priority) || 0,
    options: safeParse(row.options_json, {}),
    attempts: Number(row.attempts) || 0,
    maxAttempts: Number(row.max_attempts) || 3,
    timeoutSec: row.timeout_sec !== null && row.timeout_sec !== undefined ? Number(row.timeout_sec) : null,
    cancelRequested: Boolean(row.cancel_requested),
    idempotencyKey: row.idempotency_key || null,
    retriedFrom: row.retried_from || null,
    progress: safeParse(row.progress_json, {}),
    result,
    error: row.error || null,
    errorCode: row.error_code || (errorDetails?.code || null),
    errorDetails,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null
  };
  if (job.startedAt && job.finishedAt) {
    const ms = Date.parse(job.finishedAt) - Date.parse(job.startedAt);
    if (Number.isFinite(ms) && ms >= 0) job.durationMs = ms;
  }
  if (includeEvents) {
    const events = db.prepare(`
      SELECT id, event_type, payload_json, created_at
      FROM job_events
      WHERE job_id = ?
      ORDER BY id ASC
      LIMIT 200
    `).all(row.id);
    job.events = events.map(e => ({
      id: e.id,
      type: e.event_type,
      payload: safeParse(e.payload_json, {}),
      at: e.created_at
    }));
  }
  return job;
}

/**
 * Enfileira um job persistente. Retorna `{ id, deduplicated, reason, job }`.
 * - Idempotência: se `meta.idempotencyKey` já existir, retorna o job existente.
 * - Deduplicação por projeto: se já houver job ativo (queued/running) no projeto, retorna-o.
 */
function enqueuePersistentJob(projectId, jobType = 'render', options = {}, meta = {}) {
  const db = getDb();
  const now = nowIso();
  const priority = Number(meta.priority) || 0;
  const idempotencyKey = meta.idempotencyKey ? String(meta.idempotencyKey).slice(0, 200) : null;
  const maxAttempts = Math.max(1, Math.min(10, Number(meta.maxAttempts) || 3));
  const timeoutSec = Number(meta.timeoutSec) > 0 ? Math.round(Number(meta.timeoutSec)) : null;

  if (idempotencyKey) {
    const byKey = db.prepare('SELECT * FROM jobs WHERE idempotency_key = ? LIMIT 1').get(idempotencyKey);
    if (byKey) {
      return {
        id: byKey.id,
        deduplicated: true,
        reason: 'idempotency_key',
        job: hydrateJobRow(db, byKey, { includeEvents: true })
      };
    }
  }

  const existing = db.prepare(`
    SELECT * FROM jobs
    WHERE project_id = ? AND status IN ('queued', 'running')
    ORDER BY created_at ASC
    LIMIT 1
  `).get(projectId);

  if (existing) {
    if (existing.status === 'queued') {
      db.prepare(`
        UPDATE jobs
        SET job_type = ?, options_json = ?, priority = MAX(priority, ?), max_attempts = ?, timeout_sec = COALESCE(?, timeout_sec),
            idempotency_key = COALESCE(idempotency_key, ?), updated_at = ?
        WHERE id = ? AND status = 'queued'
      `).run(jobType, JSON.stringify(options || {}), priority, maxAttempts, timeoutSec, idempotencyKey, now, existing.id);
    } else if (idempotencyKey && !existing.idempotency_key) {
      try {
        db.prepare(`UPDATE jobs SET idempotency_key = COALESCE(idempotency_key, ?) WHERE id = ?`).run(idempotencyKey, existing.id);
      } catch {}
    }
    appendJobEvent(db, existing.id, 'deduplicated', { reason: 'active_job', requestedType: jobType });
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(existing.id);
    return {
      id: existing.id,
      deduplicated: true,
      reason: 'active_job',
      job: hydrateJobRow(db, row, { includeEvents: true })
    };
  }

  const id = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`
    INSERT INTO jobs (
      id, project_id, job_type, status, options_json, attempts, max_attempts,
      error, error_code, error_json, priority, cancel_requested, idempotency_key,
      retried_from, timeout_sec, progress_json, result_json, created_at, updated_at, started_at, finished_at
    )
    VALUES (?, ?, ?, 'queued', ?, 0, ?, NULL, NULL, NULL, ?, 0, ?, ?, ?, '{}', NULL, ?, ?, NULL, NULL)
  `).run(
    id,
    projectId,
    jobType,
    JSON.stringify(options || {}),
    maxAttempts,
    priority,
    idempotencyKey,
    meta.retriedFrom || null,
    timeoutSec,
    now,
    now
  );
  appendJobEvent(db, id, 'enqueued', {
    type: jobType,
    priority,
    idempotencyKey,
    retriedFrom: meta.retriedFrom || null
  });
  return {
    id,
    deduplicated: false,
    reason: null,
    job: hydrateJobRow(db, db.prepare('SELECT * FROM jobs WHERE id = ?').get(id), { includeEvents: true })
  };
}

function claimNextQueuedJob() {
  const db = getDb();
  const row = db.prepare(`
    SELECT * FROM jobs
    WHERE status = 'queued'
    ORDER BY priority DESC, created_at ASC, rowid ASC
    LIMIT 1
  `).get();

  if (!row) return null;
  const now = nowIso();
  db.prepare(`
    UPDATE jobs
    SET status = 'running', attempts = attempts + 1, started_at = ?, progress_json = '{}', updated_at = ?
    WHERE id = ?
  `).run(now, now, row.id);
  appendJobEvent(db, row.id, 'started', { attempt: (Number(row.attempts) || 0) + 1 });

  const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(row.id);
  return hydrateJobRow(db, updated, { includeEvents: false });
}

function updatePersistentJobProgress(jobId, progress = {}) {
  const db = getDb();
  db.prepare(`
    UPDATE jobs SET progress_json = ?, updated_at = ?
    WHERE id = ? AND status = 'running'
  `).run(JSON.stringify(progress || {}), nowIso(), jobId);
}

function completePersistentJob(jobId, result = null) {
  const db = getDb();
  const now = nowIso();
  db.prepare(`
    UPDATE jobs
    SET status = 'completed', error = NULL, error_code = NULL, error_json = NULL,
        result_json = ?, finished_at = ?, updated_at = ?
    WHERE id = ?
  `).run(result !== null && result !== undefined ? JSON.stringify(result) : null, now, now, jobId);
  appendJobEvent(db, jobId, 'completed', {
    resultKeys: result && typeof result === 'object' ? Object.keys(result) : []
  });
}

function failPersistentJob(jobId, errorMsg, info = {}) {
  const db = getDb();
  const now = nowIso();
  const payload = {
    code: info.code || 'JOB_FAILED',
    message: String(errorMsg || 'Erro desconhecido'),
    retryable: info.retryable !== undefined ? Boolean(info.retryable) : true,
    hint: info.hint || null,
    details: info.details || null
  };
  db.prepare(`
    UPDATE jobs
    SET status = 'error', error = ?, error_code = ?, error_json = ?, finished_at = ?, updated_at = ?
    WHERE id = ?
  `).run(payload.message, payload.code, JSON.stringify(payload), now, now, jobId);
  appendJobEvent(db, jobId, 'failed', payload);
}

function markPersistentJobCancelled(jobId, reason = null) {
  const db = getDb();
  const now = nowIso();
  const message = reason || 'Job cancelado.';
  const payload = {
    code: 'JOB_CANCELLED',
    message,
    retryable: true,
    hint: 'Use retry_job para reexecutar este job.'
  };
  db.prepare(`
    UPDATE jobs
    SET status = 'cancelled', error = ?, error_code = 'JOB_CANCELLED', error_json = ?,
        cancel_requested = 1, finished_at = ?, updated_at = ?
    WHERE id = ?
  `).run(message, JSON.stringify(payload), now, now, jobId);
  appendJobEvent(db, jobId, 'cancelled', { message });
}

function setPersistentJobCancelRequested(jobId) {
  const db = getDb();
  const now = nowIso();
  const info = db.prepare(`
    UPDATE jobs SET cancel_requested = 1, updated_at = ?
    WHERE id = ? AND status = 'running'
  `).run(now, jobId);
  if (info.changes > 0) {
    appendJobEvent(db, jobId, 'cancel_requested', {});
    return true;
  }
  return false;
}

function cancelQueuedPersistentJob(jobId) {
  const db = getDb();
  const now = nowIso();
  const payload = {
    code: 'JOB_CANCELLED',
    message: 'Job cancelado antes de iniciar a execução.',
    retryable: true,
    hint: 'Use retry_job para reexecutar este job.'
  };
  const info = db.prepare(`
    UPDATE jobs
    SET status = 'cancelled', error = ?, error_code = 'JOB_CANCELLED', error_json = ?,
        cancel_requested = 1, finished_at = ?, updated_at = ?
    WHERE id = ? AND status = 'queued'
  `).run(payload.message, JSON.stringify(payload), now, now, jobId);
  if (info.changes > 0) {
    appendJobEvent(db, jobId, 'cancelled', { message: payload.message });
    return true;
  }
  return false;
}

function retryPersistentJob(originalJobId, overrides = {}) {
  const db = getDb();
  const original = db.prepare('SELECT * FROM jobs WHERE id = ?').get(originalJobId);
  if (!original) return null;
  const now = nowIso();
  const idempotencyKey = overrides.idempotencyKey ? String(overrides.idempotencyKey).slice(0, 200) : null;

  if (idempotencyKey) {
    const byKey = db.prepare('SELECT * FROM jobs WHERE idempotency_key = ? LIMIT 1').get(idempotencyKey);
    if (byKey) {
      return {
        id: byKey.id,
        deduplicated: true,
        job: hydrateJobRow(db, byKey, { includeEvents: true })
      };
    }
  }

  const newId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const optionsJson = overrides.options ? JSON.stringify(overrides.options) : original.options_json;
  const priority = overrides.priority !== undefined ? Number(overrides.priority) || 0 : (Number(original.priority) || 0);
  const timeoutSec = overrides.timeoutSec !== undefined && Number(overrides.timeoutSec) > 0
    ? Math.round(Number(overrides.timeoutSec))
    : original.timeout_sec;

  db.prepare(`
    INSERT INTO jobs (
      id, project_id, job_type, status, options_json, attempts, max_attempts,
      error, error_code, error_json, priority, cancel_requested, idempotency_key,
      retried_from, timeout_sec, progress_json, result_json, created_at, updated_at, started_at, finished_at
    )
    VALUES (?, ?, ?, 'queued', ?, 0, ?, NULL, NULL, NULL, ?, 0, ?, ?, ?, '{}', NULL, ?, ?, NULL, NULL)
  `).run(
    newId,
    original.project_id,
    original.job_type,
    optionsJson,
    Number(original.max_attempts) || 3,
    priority,
    idempotencyKey,
    original.id,
    timeoutSec ?? null,
    now,
    now
  );
  appendJobEvent(db, newId, 'enqueued', { retriedFrom: original.id, type: original.job_type, priority });
  appendJobEvent(db, original.id, 'retried', { newJobId: newId });
  return {
    id: newId,
    deduplicated: false,
    job: hydrateJobRow(db, db.prepare('SELECT * FROM jobs WHERE id = ?').get(newId), { includeEvents: true })
  };
}

function getPersistentJob(jobId, options = {}) {
  if (!jobId) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  return hydrateJobRow(db, row, { includeEvents: options.includeEvents !== false });
}

function listPersistentJobs(filters = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (filters.projectId) {
    where.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.status) {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters.type) {
    where.push('job_type = ?');
    params.push(filters.type);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 20));
  const offset = Math.max(0, Number(filters.offset) || 0);

  const total = db.prepare(`SELECT COUNT(*) AS cnt FROM jobs ${whereSql}`).get(...params)?.cnt || 0;
  const rows = db.prepare(`
    SELECT * FROM jobs
    ${whereSql}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  return {
    jobs: rows.map(r => hydrateJobRow(db, r, { includeEvents: filters.includeEvents === true })),
    total,
    limit,
    offset
  };
}

function getRunningPersistentJobs() {
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM jobs WHERE status = 'running' ORDER BY created_at ASC`).all();
  return rows.map(r => hydrateJobRow(db, r, { includeEvents: false }));
}

function getActiveJobForProject(projectId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT * FROM jobs
    WHERE project_id = ? AND status IN ('queued', 'running')
    ORDER BY created_at ASC
    LIMIT 1
  `).get(projectId);
  return row ? hydrateJobRow(db, row, { includeEvents: false }) : null;
}

function getJobCounts() {
  const db = getDb();
  const rows = db.prepare(`SELECT status, COUNT(*) AS cnt FROM jobs GROUP BY status`).all();
  const counts = { queued: 0, running: 0, completed: 0, error: 0, cancelled: 0 };
  for (const r of rows) counts[r.status] = Number(r.cnt) || 0;
  return counts;
}

/**
 * Na inicialização do servidor:
 * - Jobs 'queued' permanecem na fila e são retomados automaticamente.
 * - Jobs 'running' interrompidos por restart são re-enfileirados (se attempts < maxAttempts)
 *   ou finalizados com erro limpo; jobs com cancelamento solicitado viram 'cancelled'.
 */
function recoverJobsOnStartup() {
  const db = getDb();
  const now = nowIso();

  const interrupted = db.prepare(`SELECT * FROM jobs WHERE status = 'running'`).all();
  let requeued = 0;
  let failed = 0;
  let cancelled = 0;

  for (const j of interrupted) {
    if (j.cancel_requested) {
      markPersistentJobCancelled(j.id, 'Job cancelado durante reinicialização do servidor.');
      db.prepare(`UPDATE projects SET status = 'cancelled', progress_json = ?, updated_at = ? WHERE id = ?`).run(
        JSON.stringify({ percent: 0, stage: 'cancelled', message: 'Render cancelado.' }),
        now,
        j.project_id
      );
      cancelled++;
    } else if ((j.attempts || 1) < (j.max_attempts || 2) && (j.job_type === 'render' || j.job_type === 'ab_hooks')) {
      db.prepare(`UPDATE jobs SET status = 'queued', started_at = NULL, updated_at = ? WHERE id = ?`).run(now, j.id);
      appendJobEvent(db, j.id, 'requeued', { reason: 'server_restart' });
      db.prepare(`UPDATE projects SET status = 'queued', updated_at = ? WHERE id = ?`).run(now, j.project_id);
      requeued++;
    } else {
      const msg = 'Processamento interrompido por reinicialização do servidor. Clique em Renderizar novamente.';
      failPersistentJob(j.id, msg, {
        code: 'JOB_INTERRUPTED',
        retryable: true,
        hint: 'Use retry_job para reexecutar após o restart.'
      });
      db.prepare(`
        UPDATE projects
        SET status = 'error',
            error = ?,
            progress_json = ?,
            updated_at = ?
        WHERE id = ?
      `).run(msg, JSON.stringify({ percent: 0, stage: 'error', message: msg }), now, j.project_id);
      failed++;
    }
  }

  const orphanProjects = db.prepare(`
    SELECT p.id FROM projects p
    WHERE p.status IN ('rendering', 'queued')
      AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.project_id = p.id AND j.status IN ('queued', 'running')
      )
  `).all();

  for (const op of orphanProjects) {
    const msg = 'Render interrompido por reinicialização do servidor. Clique em Renderizar novamente.';
    db.prepare(`
      UPDATE projects
      SET status = 'error',
          error = ?,
          progress_json = ?,
          updated_at = ?
      WHERE id = ?
    `).run(msg, JSON.stringify({ percent: 0, stage: 'error', message: msg }), now, op.id);
    failed++;
  }

  const pendingCount = db.prepare(`SELECT COUNT(*) AS cnt FROM jobs WHERE status = 'queued'`).get()?.cnt || 0;
  return { requeued, failed, cancelled, pendingCount };
}

module.exports = {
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
};
