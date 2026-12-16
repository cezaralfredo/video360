const crypto = require('crypto');
const { AppError } = require('../contracts/errors');
const { getProjectById } = require('../db/repositories/projectRepo');
const {
  createWebhook,
  getWebhookRow,
  getWebhook,
  listWebhooks,
  listActiveWebhooksForEvent,
  updateWebhookRow,
  deleteWebhook,
  createDelivery,
  getDelivery,
  updateDelivery,
  listDeliveries,
  getDueDeliveries,
  getDeliveryRowForAttempt
} = require('../db/repositories/webhookRepo');
const { publishEvent } = require('./eventHub');

const WEBHOOK_EVENTS = [
  '*',
  'video.rendered',
  'video.preview_ready',
  'video.render_failed',
  'video.cancelled',
  'batch.completed',
  'webhook.test'
];

const DELIVERY_STATUSES = ['pending', 'delivered', 'failed'];

function nowIso() {
  return new Date().toISOString();
}

function getRetryBaseMs() {
  const fromEnv = Number(process.env.VIDEO360_WEBHOOK_RETRY_BASE_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 10000;
}

function getWebhookTimeoutMs() {
  const fromEnv = Number(process.env.VIDEO360_WEBHOOK_TIMEOUT_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 8000;
}

function normalizeWebhookEvents(events) {
  if (events === undefined || events === null) return ['*'];
  const list = Array.isArray(events) ? events : [events];
  const out = [];
  for (const raw of list) {
    const ev = String(raw || '').trim();
    if (!ev) continue;
    if (!WEBHOOK_EVENTS.includes(ev)) {
      throw new AppError('INVALID_ARGUMENTS', `Evento de webhook não suportado: "${ev}".`, {
        status: 400,
        details: { event: ev, validEvents: WEBHOOK_EVENTS }
      });
    }
    if (!out.includes(ev)) out.push(ev);
  }
  if (out.length === 0) return ['*'];
  if (out.includes('*')) return ['*'];
  return out;
}

function validateWebhookUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) {
    throw new AppError('INVALID_ARGUMENTS', 'Informe "url" do webhook.', { status: 400 });
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError('INVALID_ARGUMENTS', `URL de webhook inválida: "${raw}".`, { status: 400 });
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AppError('INVALID_ARGUMENTS', 'A URL do webhook deve usar http:// ou https://.', { status: 400 });
  }
  return raw.slice(0, 2000);
}

function healthySecret(secret) {
  if (secret === undefined || secret === null || secret === '') return null;
  const out = String(secret).trim();
  if (out.length < 8 || out.length > 256) {
    throw new AppError('INVALID_ARGUMENTS', 'O segredo do webhook deve ter entre 8 e 256 caracteres.', { status: 400 });
  }
  return out;
}

function registerWebhook(input = {}) {
  const url = validateWebhookUrl(input.url);
  const events = normalizeWebhookEvents(input.events);
  const secret = healthySecret(input.secret);
  const active = input.active !== false;
  let projectId = input.projectId || null;
  if (projectId) {
    const project = getProjectById(projectId);
    if (!project) {
      throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
    }
  }
  const normalizedProjectId = projectId || null;
  const row = createWebhook({
    url,
    secret,
    events,
    projectId: normalizedProjectId,
    description: input.description || '',
    active
  });
  const wh = getWebhook(row.id, { includeSecret: true });
  return {
    ...wh,
    signing: {
      algorithm: 'HMAC-SHA256',
      header: 'X-Video360-Signature',
      format: 'sha256=<hex>',
      signedContent: '<X-Video360-Timestamp>.<raw-request-body>',
      timestampHeader: 'X-Video360-Timestamp',
      deliveryHeader: 'X-Video360-Delivery',
      eventHeader: 'X-Video360-Event',
      hint: 'Valide HMAC(secret, `${timestamp}.${rawBody}`) e compare com o valor após "sha256=". Guarde bem o secret: ele não é exibido novamente.'
    }
  };
}

function getWebhookOrThrow(id, options = {}) {
  const wh = getWebhook(id, options);
  if (!wh) {
    throw new AppError('WEBHOOK_NOT_FOUND', `Webhook "${id}" não encontrado.`, {
      status: 404,
      details: { webhookId: id }
    });
  }
  return wh;
}

function listWebhooksTool(filters = {}) {
  const items = listWebhooks(filters);
  return { items, count: items.length };
}

function updateWebhook(id, patch = {}) {
  const current = getWebhookRow(id);
  if (!current) {
    throw new AppError('WEBHOOK_NOT_FOUND', `Webhook "${id}" não encontrado.`, { status: 404 });
  }
  const updates = {};
  if (patch.url !== undefined) updates.url = validateWebhookUrl(patch.url);
  if (patch.events !== undefined) updates.events = normalizeWebhookEvents(patch.events);
  if (patch.description !== undefined) updates.description = String(patch.description || '').slice(0, 600);
  if (patch.active !== undefined) updates.active = Boolean(patch.active);
  if (patch.projectId !== undefined) {
    if (patch.projectId) {
      const project = getProjectById(patch.projectId);
      if (!project) {
        throw new AppError('PROJECT_NOT_FOUND', `Projeto "${patch.projectId}" não encontrado.`, { status: 404 });
      }
    }
    updates.projectId = patch.projectId || null;
  }
  let newSecret = null;
  if (patch.rotateSecret || patch.secret !== undefined) {
    newSecret = patch.secret !== undefined ? healthySecret(patch.secret) : crypto.randomBytes(24).toString('hex');
    updates.secret = newSecret || crypto.randomBytes(24).toString('hex');
  }
  updateWebhookRow(id, updates);
  const wh = getWebhook(id, { includeSecret: Boolean(newSecret) });
  return { ...wh, ...(newSecret ? { secret: updates.secret, rotatedSecret: true } : {}) };
}

function removeWebhook(id) {
  const removed = deleteWebhook(id);
  if (!removed) {
    throw new AppError('WEBHOOK_NOT_FOUND', `Webhook "${id}" não encontrado.`, { status: 404 });
  }
  return { ok: true, webhookId: id, removed: true };
}

function signWebhookPayload(secret, timestamp, rawBody) {
  return crypto
    .createHmac('sha256', String(secret))
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

function verifyWebhookSignature({ secret, timestamp, rawBody, signature, toleranceSec = 300 } = {}) {
  if (!secret || !timestamp || rawBody === undefined || signature === undefined) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (toleranceSec > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - ts) > toleranceSec) return false;
  }
  const expected = signWebhookPayload(secret, timestamp, rawBody);
  const provided = String(signature).replace(/^sha256=/i, '').trim();
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(provided, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildLegacyHeaders() {
  const headers = {};
  if (process.env.SOCIAL360_API_TOKEN) headers.Authorization = `Bearer ${process.env.SOCIAL360_API_TOKEN}`;
  if (process.env.VIDEO360_API_KEY) headers['X-Video360-Key'] = process.env.VIDEO360_API_KEY;
  return headers;
}

async function attemptDelivery(deliveryId) {
  const delivery = getDeliveryRowForAttempt(deliveryId);
  if (!delivery) return null;
  if (delivery.status === 'delivered') return getDelivery(deliveryId);
  if (delivery.status === 'failed' && delivery.attempts >= delivery.maxAttempts) return getDelivery(deliveryId);

  const rawBody = JSON.stringify(delivery.payload || {});
  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Video360-Webhook/2.8',
    'X-Video360-Event': delivery.event,
    'X-Video360-Delivery': delivery.id,
    'X-Video360-Timestamp': timestamp
  };
  if (delivery.secret) {
    const sig = signWebhookPayload(delivery.secret, timestamp, rawBody);
    headers['X-Video360-Signature'] = `sha256=${sig}`;
    headers['X-Video360-Signature-256'] = sig;
  }
  if (!delivery.webhookId) {
    Object.assign(headers, buildLegacyHeaders());
  }

  const attemptAt = nowIso();
  const nextAttempts = (Number(delivery.attempts) || 0) + 1;
  let statusCode = null;
  let responseBody = null;
  let errorMsg = null;
  let success = false;

  try {
    const res = await fetch(delivery.url, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: AbortSignal.timeout(getWebhookTimeoutMs())
    });
    statusCode = res.status;
    try {
      const text = await res.text();
      responseBody = String(text || '').slice(0, 2000);
    } catch {}
    if (res.ok) {
      success = true;
    } else {
      errorMsg = `HTTP ${res.status}`;
    }
  } catch (err) {
    errorMsg = err?.name === 'TimeoutError' ? 'Timeout ao entregar webhook' : String(err?.message || err);
  }

  let updated;
  if (success) {
    updated = updateDelivery(delivery.id, {
      status: 'delivered',
      attempts: nextAttempts,
      nextAttemptAt: null,
      lastAttemptAt: attemptAt,
      lastStatusCode: statusCode,
      lastError: null,
      lastResponseBody: responseBody,
      deliveredAt: nowIso()
    });
    publishEvent({
      projectId: delivery.projectId,
      jobId: delivery.jobId,
      eventType: 'webhook.delivery.succeeded',
      payload: {
        deliveryId: delivery.id,
        webhookId: delivery.webhookId,
        event: delivery.event,
        url: delivery.url,
        attempts: nextAttempts,
        statusCode
      }
    });
  } else {
    const maxAttempts = Number(delivery.maxAttempts) || 6;
    const finalFailure = nextAttempts >= maxAttempts;
    const baseMs = getRetryBaseMs();
    const delayMs = Math.min(3600 * 1000, baseMs * Math.pow(2, Math.max(0, nextAttempts - 1)));
    const nextAttemptAt = finalFailure ? null : new Date(Date.now() + delayMs).toISOString();
    updated = updateDelivery(delivery.id, {
      status: finalFailure ? 'failed' : 'pending',
      attempts: nextAttempts,
      nextAttemptAt,
      lastAttemptAt: attemptAt,
      lastStatusCode: statusCode,
      lastError: errorMsg || 'Falha desconhecida no webhook',
      lastResponseBody: responseBody
    });
    if (finalFailure) {
      publishEvent({
        projectId: delivery.projectId,
        jobId: delivery.jobId,
        eventType: 'webhook.delivery.failed',
        payload: {
          deliveryId: delivery.id,
          webhookId: delivery.webhookId,
          event: delivery.event,
          url: delivery.url,
          attempts: nextAttempts,
          maxAttempts,
          lastStatusCode: statusCode,
          lastError: errorMsg
        }
      });
    }
  }
  return updated;
}

/**
 * Persiste e tenta entregar um evento para todos os webhooks inscritos (+ legado project.webhookUrl).
 */
async function dispatchWebhookEvent({
  event,
  payload = {},
  projectId = null,
  jobId = null,
  batchId = null,
  legacyWebhookUrl = null,
  legacySecret = null,
  onlyWebhookId = null,
  immediate = true
}) {
  if (!event) throw new Error('evento obrigatório');
  const hooks = onlyWebhookId
    ? [getWebhook(onlyWebhookId, { includeSecret: true })].filter(Boolean)
    : listActiveWebhooksForEvent(event, projectId);
  const targets = [];
  for (const hook of hooks) {
    targets.push({
      webhookId: hook.id,
      url: hook.url,
      secret: hook.secret || null,
      legacy: false
    });
  }
  const legacyEvent = event === 'video.rendered' || event === 'video.render_failed';
  if (!onlyWebhookId && legacyEvent && legacyWebhookUrl && typeof legacyWebhookUrl === 'string' && legacyWebhookUrl.startsWith('http')) {
    if (!targets.some(t => t.url === legacyWebhookUrl)) {
      targets.push({ webhookId: null, url: legacyWebhookUrl, secret: legacySecret || null, legacy: true });
    }
  }

  const body = { event, ...payload };
  const deliveries = [];
  for (const target of targets) {
    const created = createDelivery({
      webhookId: target.webhookId,
      projectId,
      jobId,
      event,
      url: target.url,
      secret: target.secret,
      payload: body
    });
    let finalDelivery = created;
    if (immediate) {
      try {
        finalDelivery = await attemptDelivery(created.id);
      } catch (err) {
        console.warn(`⚠️ [Webhook] Falha ao tentar entregar ${created.id}: ${err.message}`);
        finalDelivery = getDelivery(created.id);
      }
    }
    deliveries.push(finalDelivery);
  }
  return deliveries;
}

let isProcessingDeliveries = false;
async function processDueWebhookDeliveries({ limit = 20 } = {}) {
  if (isProcessingDeliveries) return { processed: 0, skipped: true, delivered: 0, retried: 0, failed: 0 };
  isProcessingDeliveries = true;
  try {
    const due = getDueDeliveries({ limit });
    let delivered = 0;
    let retried = 0;
    let failed = 0;
    for (const d of due) {
      const result = await attemptDelivery(d.id);
      if (!result) continue;
      if (result.status === 'delivered') delivered++;
      else if (result.status === 'failed') failed++;
      else retried++;
    }
    return { processed: due.length, delivered, retried, failed };
  } finally {
    isProcessingDeliveries = false;
  }
}

function replayWebhookDelivery(deliveryId) {
  const row = getDeliveryRowForAttempt(deliveryId);
  if (!row) {
    throw new AppError('WEBHOOK_DELIVERY_NOT_FOUND', `Entrega de webhook "${deliveryId}" não encontrada.`, {
      status: 404,
      details: { deliveryId }
    });
  }
  updateDelivery(deliveryId, {
    status: 'pending',
    attempts: 0,
    nextAttemptAt: nowIso(),
    lastError: null,
    deliveredAt: null
  });
  return attemptDelivery(deliveryId);
}

async function testWebhook(webhookId) {
  const wh = getWebhookOrThrow(webhookId, { includeSecret: true });
  const deliveries = await dispatchWebhookEvent({
    event: 'webhook.test',
    payload: {
      message: 'Teste de entrega de webhook do Video360 Studio.',
      ping: true,
      webhookId: wh.id,
      sentAt: nowIso()
    },
    onlyWebhookId: wh.id,
    immediate: true
  });
  return deliveries[0] || null;
}

function getWebhookOrThrowLocal(id, options = {}) {
  return getWebhookOrThrow(id, options);
}

function listWebhookDeliveries(filters = {}) {
  return listDeliveries(filters);
}

function getWebhookDeliveryOrThrow(id) {
  const d = getDelivery(id);
  if (!d) {
    throw new AppError('WEBHOOK_DELIVERY_NOT_FOUND', `Entrega de webhook "${id}" não encontrada.`, {
      status: 404,
      details: { deliveryId: id }
    });
  }
  return d;
}

let workerTimer = null;
let workerRunning = false;
function startWebhookWorker() {
  if (workerTimer) return workerTimer;
  if (process.env.VIDEO360_DISABLE_WEBHOOK_WORKER === '1') return null;
  const pollMs = Math.max(500, Number(process.env.VIDEO360_WEBHOOK_POLL_MS) || 5000);
  workerTimer = setInterval(async () => {
    if (workerRunning) return;
    workerRunning = true;
    try {
      await processDueWebhookDeliveries({ limit: 20 });
    } catch (err) {
      console.warn(`⚠️ [Webhook Worker] ${err.message}`);
    } finally {
      workerRunning = false;
    }
  }, pollMs);
  if (workerTimer.unref) workerTimer.unref();
  return workerTimer;
}

function stopWebhookWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}

if (process.env.VIDEO360_DISABLE_WEBHOOK_WORKER !== '1') {
  startWebhookWorker();
  setImmediate(() => {
    if (process.env.VIDEO360_DISABLE_WEBHOOK_WORKER === '1') return;
    processDueWebhookDeliveries({ limit: 10 }).catch(() => {});
  });
}

module.exports = {
  WEBHOOK_EVENTS,
  DELIVERY_STATUSES,
  registerWebhook,
  getWebhookOrThrow: getWebhookOrThrowLocal,
  listWebhooks: listWebhooksTool,
  updateWebhook,
  removeWebhook,
  dispatchWebhookEvent,
  attemptDelivery,
  processDueWebhookDeliveries,
  replayWebhookDelivery,
  testWebhook,
  listWebhookDeliveries,
  getWebhookDeliveryOrThrow,
  signWebhookPayload,
  verifyWebhookSignature,
  startWebhookWorker,
  stopWebhookWorker
};
