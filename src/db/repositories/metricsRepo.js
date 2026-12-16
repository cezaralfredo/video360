const { getDb } = require('../index');

function safeParse(str, fallback = null) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function saveJobMetrics({ jobId, projectId, jobType, metrics }) {
  if (!jobId || !projectId || !metrics) return null;
  const db = getDb();
  const now = new Date().toISOString();
  const costs = metrics.costs || {};
  db.prepare(`
    INSERT INTO job_metrics (job_id, project_id, job_type, metrics_json, costs_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(job_id) DO UPDATE SET
      metrics_json = excluded.metrics_json,
      costs_json = excluded.costs_json
  `).run(
    jobId,
    projectId,
    jobType || metrics.jobType || 'render',
    JSON.stringify(metrics),
    JSON.stringify(costs),
    now
  );
  return metrics;
}

function hydrateMetricsRow(row) {
  if (!row) return null;
  return {
    jobId: row.job_id,
    projectId: row.project_id,
    jobType: row.job_type,
    metrics: safeParse(row.metrics_json, {}),
    costs: safeParse(row.costs_json, {}),
    createdAt: row.created_at
  };
}

function getJobMetrics(jobId) {
  if (!jobId) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM job_metrics WHERE job_id = ?').get(jobId);
  return hydrateMetricsRow(row);
}

function listJobMetrics(filters = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (filters.projectId) {
    where.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.jobType) {
    where.push('job_type = ?');
    params.push(filters.jobType);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 50));
  const rows = db.prepare(`
    SELECT * FROM job_metrics ${whereSql}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?
  `).all(...params, limit);
  return rows.map(hydrateMetricsRow);
}

function getProjectCostsSummary(projectId) {
  const items = listJobMetrics({ projectId, limit: 200 });
  const totals = {
    currency: 'USD',
    estimatedTotal: 0,
    jobsTracked: items.length,
    llmCalls: 0,
    llmInputTokens: 0,
    llmOutputTokens: 0,
    ttsCalls: 0,
    ttsCharacters: 0,
    renderDurationMs: 0,
    breakdown: []
  };
  const byCategory = {};
  for (const item of items) {
    const m = item.metrics || {};
    totals.llmCalls += Number(m.llm?.calls) || 0;
    totals.llmInputTokens += Number(m.llm?.inputTokens) || 0;
    totals.llmOutputTokens += Number(m.llm?.outputTokens) || 0;
    totals.ttsCalls += Number(m.tts?.calls) || 0;
    totals.ttsCharacters += Number(m.tts?.characters) || 0;
    totals.renderDurationMs += Number(m.render?.durationMs) || 0;
    totals.estimatedTotal += Number(m.costs?.estimatedTotal) || 0;
    for (const b of (m.costs?.breakdown || [])) {
      const key = `${b.category}|${b.provider || ''}|${b.model || ''}|${b.unit || ''}`;
      if (!byCategory[key]) {
        byCategory[key] = {
          category: b.category,
          provider: b.provider || null,
          ...(b.model ? { model: b.model } : {}),
          unit: b.unit,
          quantity: 0,
          costUsd: 0
        };
      }
      byCategory[key].quantity += Number(b.quantity) || 0;
      byCategory[key].costUsd += Number(b.costUsd) || 0;
    }
  }
  totals.estimatedTotal = Number(totals.estimatedTotal.toFixed(6));
  totals.breakdown = Object.values(byCategory).map(b => ({
    ...b,
    quantity: Number((Number(b.quantity) || 0).toFixed(6)),
    costUsd: Number((Number(b.costUsd) || 0).toFixed(6))
  }));
  return { totals, jobs: items };
}

module.exports = {
  saveJobMetrics,
  getJobMetrics,
  listJobMetrics,
  getProjectCostsSummary
};
