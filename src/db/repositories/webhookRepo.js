const crypto = require('crypto');
const { getDb } = require('../index');

function safeParse(str, fallback = null) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function hydrateWebhook(row, { includeSecret = false } = {}) {
  if (!row) return null;
  const base = {
    id: row.id,
    projectId: row.project_id || null,
    url: row.url,
    events: safeParse(row.events_json, ['*']),
    description: row.description || '',
    active: Boolean(row.active),
    hasSecret: Boolean(row.secret),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
  if (includeSecret) base.secret = row.secret || '';
  else base.secretMasked = row.secret ? `${String(row.secret).slice(0, 4)}...${String(row.secret).slice(-4)}` : null;
  return base;
}

function hydrateDelivery(row) {
  if (!row) return null;
  const payload = safeParse(row.payload_json, {});
  return {
    id: row.id,
    webhookId: row.webhook_id || null,
    projectId: row.project_id || null,
    jobId: row.job_id || null,
    event: row.event,
    url: row.url,
    payload,
    status: row.status,
    attempts: Number(row.attempts) || 0,
    maxAttempts: Number(row.max_attempts) || 6,
    nextAttemptAt: row.next_attempt_at || null,
    lastAttemptAt: row.last_attempt_at || null,
    lastStatusCode: row.last_status_code !== null && row.last_status_code !== undefined ? Number(row.last_status_code) : null,
    lastError: row.last_error || null,
    lastResponseBody: row.last_response_body || null,
    deliveredAt: row.delivered_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function createWebhook({ url, secret, events = ['*'], projectId = null, description = '', active = true }) {
  const db = getDb();
  const id = `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const finalSecret = secret || crypto.randomBytes(24).toString('hex');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO webhooks (id, project_id, url, secret, events_json, description, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    projectId || null,
    url,
    finalSecret,
    JSON.stringify(Array.isArray(events) ? events : ['*']),
    String(description || ''),
    active ? 1 : 0,
    now,
    now
  );
  return getWebhookRow(id);
}

function getWebhookRow(id) {
  if (!id) return null;
  const db = getDb();
  return db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) || null;
}

function getWebhook(id, options = {}) {
  return hydrateWebhook(getWebhookRow(id), options);
}

function listWebhooks(filters = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (filters.projectId) {
    where.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.active !== undefined && filters.active !== null && filters.active !== '') {
    where.push('active = ?');
    params.push(filters.active === true || filters.active === 'true' || filters.active === 1 ? 1 : 0);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 50));
  const rows = db.prepare(`
    SELECT * FROM webhooks
    ${whereSql}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?
  `).all(...params, limit);
  const eventFilter = filters.event ? String(filters.event) : null;
  const result = [];
  for (const row of rows) {
    const wh = hydrateWebhook(row);
    if (eventFilter && !(wh.events || []).includes('*') && !(wh.events || []).includes(eventFilter)) continue;
    result.push(wh);
  }
  return result;
}

function listActiveWebhooksForEvent(event, projectId = null) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM webhooks
    WHERE active = 1
      AND (project_id IS NULL OR project_id = ?)
    ORDER BY created_at ASC
  `).all(projectId || '');
  return rows.filter(row => {
    const events = safeParse(row.events_json, ['*']);
    return events.includes('*') || events.includes(event);
  });
}

function updateWebhookRow(id, patch = {}) {
  const db = getDb();
  const current = getWebhookRow(id);
  if (!current) return null;
  const now = new Date().toISOString();
  const next = {
    url: patch.url !== undefined ? patch.url : current.url,
    secret: patch.secret !== undefined ? patch.secret : current.secret,
    events_json: patch.events !== undefined ? JSON.stringify(patch.events) : current.events_json,
    description: patch.description !== undefined ? String(patch.description || '') : current.description,
    active: patch.active !== undefined ? (patch.active ? 1 : 0) : current.active,
    project_id: patch.projectId !== undefined ? patch.projectId : current.project_id
  };
  db.prepare(`
    UPDATE webhooks
    SET url = ?, secret = ?, events_json = ?, description = ?, active = ?, project_id = ?, updated_at = ?
    WHERE id = ?
  `).run(next.url, next.secret, next.events_json, next.description, next.active, next.project_id, now, id);
  return getWebhookRow(id);
}

function deleteWebhook(id) {
  const db = getDb();
  const info = db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
  return info.changes > 0;
}

function createDelivery({ webhookId = null, projectId = null, jobId = null, event, url, secret = null, payload = {}, maxAttempts = 6, nextAttemptAt = null }) {
  const db = getDb();
  const id = `whd_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO webhook_deliveries (
      id, webhook_id, project_id, job_id, event, url, secret, payload_json,
      status, attempts, max_attempts, next_attempt_at, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)
  `).run(
    id,
    webhookId || null,
    projectId || null,
    jobId || null,
    String(event || 'webhook.test'),
    url,
    secret || null,
    JSON.stringify(payload || {}),
    Math.max(1, Math.min(20, Number(maxAttempts) || 6)),
    nextAttemptAt || null,
    now,
    now
  );
  return hydrateDelivery(db.prepare('SELECT * FROM webhook_deliveries WHERE id = ?').get(id));
}

function getDeliveryRow(id) {
  if (!id) return null;
  const db = getDb();
  return db.prepare('SELECT * FROM webhook_deliveries WHERE id = ?').get(id) || null;
}

function getDelivery(id, { includeSecret = false } = {}) {
  const row = getDeliveryRow(id);
  const out = hydrateDelivery(row);
  if (out && includeSecret) out.secret = row.secret || null;
  return out;
}

function updateDelivery(id, patch = {}) {
  const db = getDb();
  const current = getDeliveryRow(id);
  if (!current) return null;
  const cols = [];
  const params = [];
  const map = {
    status: 'status',
    attempts: 'attempts',
    maxAttempts: 'max_attempts',
    nextAttemptAt: 'next_attempt_at',
    lastAttemptAt: 'last_attempt_at',
    lastStatusCode: 'last_status_code',
    lastError: 'last_error',
    lastResponseBody: 'last_response_body',
    deliveredAt: 'delivered_at',
    url: 'url',
    secret: 'secret'
  };
  for (const [key, col] of Object.entries(map)) {
    if (patch[key] !== undefined) {
      cols.push(`${col} = ?`);
      params.push(patch[key]);
    }
  }
  if (cols.length === 0) return hydrateDelivery(current);
  const now = new Date().toISOString();
  cols.push('updated_at = ?');
  params.push(now, id);
  db.prepare(`UPDATE webhook_deliveries SET ${cols.join(', ')} WHERE id = ?`).run(...params);
  return hydrateDelivery(getDeliveryRow(id));
}

function listDeliveries(filters = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (filters.webhookId) {
    where.push('webhook_id = ?');
    params.push(filters.webhookId);
  }
  if (filters.projectId) {
    where.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.jobId) {
    where.push('job_id = ?');
    params.push(filters.jobId);
  }
  if (filters.status) {
    where.push('status = ?');
    params.push(String(filters.status));
  }
  if (filters.event) {
    where.push('event = ?');
    params.push(String(filters.event));
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 50));
  const offset = Math.max(0, Number(filters.offset) || 0);
  const rows = db.prepare(`
    SELECT * FROM webhook_deliveries
    ${whereSql}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS cnt FROM webhook_deliveries ${whereSql}`).get(...params)?.cnt || 0;
  return { items: rows.map(hydrateDelivery), total, limit, offset };
}

function getDueDeliveries({ limit = 20, now = new Date().toISOString() } = {}) {
  const db = getDb();
  const lim = Math.max(1, Math.min(100, Number(limit) || 20));
  const rows = db.prepare(`
    SELECT * FROM webhook_deliveries
    WHERE status = 'pending'
      AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
    ORDER BY COALESCE(next_attempt_at, created_at) ASC, rowid ASC
    LIMIT ?
  `).all(now, lim);
  return rows.map(r => ({ ...hydrateDelivery(r), secret: r.secret || null, webhookId: r.webhook_id || null }));
}

function getDeliveryRowForAttempt(id) {
  const row = getDeliveryRow(id);
  if (!row) return null;
  return { ...hydrateDelivery(row), secret: row.secret || null };
}

module.exports = {
  createWebhook,
  getWebhookRow,
  getWebhook,
  listWebhooks,
  listActiveWebhooksForEvent,
  updateWebhookRow,
  deleteWebhook,
  createDelivery,
  getDeliveryRow,
  getDelivery,
  updateDelivery,
  listDeliveries,
  getDueDeliveries,
  getDeliveryRowForAttempt
};
