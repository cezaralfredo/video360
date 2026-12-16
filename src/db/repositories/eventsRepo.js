const { getDb } = require('../index');

function safeParse(str, fallback = null) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function hydrateEventRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    projectId: row.project_id || null,
    jobId: row.job_id || null,
    batchId: row.batch_id || null,
    eventType: row.event_type,
    payload: safeParse(row.payload_json, {}),
    createdAt: row.created_at
  };
}

function insertAgentEvent({ projectId = null, jobId = null, batchId = null, eventType, payload = {} }) {
  if (!eventType) throw new Error('eventType obrigatório');
  const db = getDb();
  const now = new Date().toISOString();
  const info = db.prepare(`
    INSERT INTO agent_events (project_id, job_id, batch_id, event_type, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    projectId || null,
    jobId || null,
    batchId || null,
    String(eventType).slice(0, 120),
    JSON.stringify(payload || {}),
    now
  );
  return hydrateEventRow(db.prepare('SELECT * FROM agent_events WHERE id = ?').get(info.lastInsertRowid));
}

function buildEventWhere(filters = {}) {
  const where = [];
  const params = [];
  if (filters.projectId) {
    where.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.jobId) {
    where.push('job_id = ?');
    params.push(filters.jobId);
  }
  if (filters.batchId) {
    where.push('batch_id = ?');
    params.push(filters.batchId);
  }
  if (Array.isArray(filters.eventTypes) && filters.eventTypes.length > 0) {
    where.push(`event_type IN (${filters.eventTypes.map(() => '?').join(', ')})`);
    params.push(...filters.eventTypes);
  } else if (filters.eventType) {
    where.push('event_type = ?');
    params.push(String(filters.eventType));
  }
  if (filters.afterId !== undefined && filters.afterId !== null && Number(filters.afterId) > 0) {
    where.push('id > ?');
    params.push(Number(filters.afterId));
  }
  if (filters.beforeId !== undefined && filters.beforeId !== null && Number(filters.beforeId) > 0) {
    where.push('id < ?');
    params.push(Number(filters.beforeId));
  }
  return { whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

function listAgentEvents(filters = {}) {
  const db = getDb();
  const { whereSql, params } = buildEventWhere(filters);
  const limit = Math.max(1, Math.min(500, Number(filters.limit) || 100));
  const desc = filters.order === 'desc';
  const rows = db.prepare(`
    SELECT * FROM agent_events
    ${whereSql}
    ORDER BY id ${desc ? 'DESC' : 'ASC'}
    LIMIT ?
  `).all(...params, limit);
  const events = rows.map(hydrateEventRow);
  const lastId = events.length > 0 ? events[events.length - 1].id : Number(filters.afterId) || 0;
  return {
    events,
    count: events.length,
    cursor: lastId,
    hasMore: events.length >= limit
  };
}

function getAgentEvent(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM agent_events WHERE id = ?').get(Number(id));
  return hydrateEventRow(row);
}

function getLatestBatchReportEvent(batchId) {
  if (!batchId) return null;
  const db = getDb();
  const row = db.prepare(`
    SELECT * FROM agent_events
    WHERE batch_id = ? AND event_type = 'batch.completed'
    ORDER BY id DESC
    LIMIT 1
  `).get(String(batchId));
  return hydrateEventRow(row);
}

function listBatchReports({ limit = 20 } = {}) {
  const db = getDb();
  const lim = Math.max(1, Math.min(100, Number(limit) || 20));
  const rows = db.prepare(`
    SELECT * FROM agent_events
    WHERE event_type = 'batch.completed'
    ORDER BY id DESC
    LIMIT ?
  `).all(lim);
  return rows.map(hydrateEventRow);
}

function getLatestEventId() {
  const db = getDb();
  return Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM agent_events').get()?.maxId || 0);
}

module.exports = {
  insertAgentEvent,
  listAgentEvents,
  getAgentEvent,
  getLatestBatchReportEvent,
  listBatchReports,
  getLatestEventId
};
