const crypto = require('crypto');
const { getDb } = require('../index');

function safeParse(str, fallback = {}) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function enqueuePersistentJob(projectId, jobType = 'render', options = {}) {
  const db = getDb();
  const existing = db.prepare(`
    SELECT id FROM jobs
    WHERE project_id = ? AND status IN ('queued', 'running')
    LIMIT 1
  `).get(projectId);

  const now = new Date().toISOString();
  if (existing) {
    db.prepare(`
      UPDATE jobs
      SET job_type = ?, options_json = ?, updated_at = ?
      WHERE id = ? AND status = 'queued'
    `).run(jobType, JSON.stringify(options || {}), now, existing.id);
    return existing.id;
  }

  const id = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`
    INSERT INTO jobs (id, project_id, job_type, status, options_json, attempts, error, created_at, updated_at)
    VALUES (?, ?, ?, 'queued', ?, 0, NULL, ?, ?)
  `).run(id, projectId, jobType, JSON.stringify(options || {}), now, now);
  return id;
}

function claimNextQueuedJob() {
  const db = getDb();
  const row = db.prepare(`
    SELECT * FROM jobs
    WHERE status = 'queued'
    ORDER BY created_at ASC
    LIMIT 1
  `).get();

  if (!row) return null;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE jobs
    SET status = 'running', attempts = attempts + 1, updated_at = ?
    WHERE id = ?
  `).run(now, row.id);

  return {
    id: row.id,
    projectId: row.project_id,
    type: row.job_type,
    options: safeParse(row.options_json, {}),
    attempts: (row.attempts || 0) + 1
  };
}

function completePersistentJob(jobId) {
  const db = getDb();
  db.prepare(`
    UPDATE jobs
    SET status = 'completed', error = NULL, updated_at = ?
    WHERE id = ?
  `).run(new Date().toISOString(), jobId);
}

function failPersistentJob(jobId, errorMsg) {
  const db = getDb();
  db.prepare(`
    UPDATE jobs
    SET status = 'error', error = ?, updated_at = ?
    WHERE id = ?
  `).run(String(errorMsg || 'Erro desconhecido'), new Date().toISOString(), jobId);
}

/**
 * Na inicialização do servidor:
 * - Jobs que estavam 'queued' permanecem na fila e são retomados automaticamente!
 * - Jobs interrompidos em 'running' com <= 1 tentativa são re-enfileirados ('queued') se o arquivo de origem existir,
 *   ou marcados como erro limpo nos projetos órfãos sem job ativo.
 */
function recoverJobsOnStartup() {
  const db = getDb();
  const now = new Date().toISOString();

  // Re-enfileira jobs 'running' interrompidos por restart do container (até 2 tentativas máximas)
  const interrupted = db.prepare(`SELECT * FROM jobs WHERE status = 'running'`).all();
  let requeued = 0;
  let failed = 0;

  for (const j of interrupted) {
    if ((j.attempts || 1) < 2 && (j.job_type === 'render' || j.job_type === 'ab_hooks')) {
      db.prepare(`UPDATE jobs SET status = 'queued', updated_at = ? WHERE id = ?`).run(now, j.id);
      db.prepare(`UPDATE projects SET status = 'queued', updated_at = ? WHERE id = ?`).run(now, j.project_id);
      requeued++;
    } else {
      const msg = 'Processamento interrompido por reinicialização do servidor. Clique em Renderizar novamente.';
      db.prepare(`UPDATE jobs SET status = 'error', error = ?, updated_at = ? WHERE id = ?`).run(msg, now, j.id);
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

  // Projetos marcados como 'rendering'/'queued' mas sem nenhum job ativo na tabela jobs (ex: migrados de JSON antigo)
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
  return { requeued, failed, pendingCount };
}

module.exports = {
  enqueuePersistentJob,
  claimNextQueuedJob,
  completePersistentJob,
  failPersistentJob,
  recoverJobsOnStartup
};
