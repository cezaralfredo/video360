const crypto = require('crypto');
const { getDb } = require('../../db');
const { toErrorPayload, AppError } = require('../../contracts/errors');

/**
 * Middleware Agent-First:
 * - Gera/propaga X-Request-Id
 * - Enriquece TODAS as respostas de erro (status >= 400) com o contrato único:
 *   { ok:false, error, message, code, retryable, hint, details?, requestId? }
 * - Implementa idempotência HTTP via header `Idempotency-Key` em rotas mutantes,
 *   com replay da resposta armazenada (header `Idempotency-Replayed: true`).
 */

const inFlight = new Map();
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function cleanupOldKeys() {
  try {
    const db = getDb();
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(cutoff);
  } catch {}
}
const cleanupTimer = setInterval(cleanupOldKeys, 60 * 60 * 1000);
if (cleanupTimer.unref) cleanupTimer.unref();

function makeRequestId() {
  return `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function readIdempotencyRow(key) {
  try {
    const db = getDb();
    return db.prepare('SELECT * FROM idempotency_keys WHERE key = ?').get(key) || null;
  } catch {
    return null;
  }
}

function saveIdempotencyRow({ key, method, path, statusCode, body }) {
  try {
    const db = getDb();
    db.prepare(`
      INSERT OR REPLACE INTO idempotency_keys (key, method, path, status_code, body_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(key, method, path, statusCode, JSON.stringify(body), new Date().toISOString());
  } catch {}
}

function enrichErrorBody(body, statusCode, requestId) {
  if (statusCode < 400 || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  if (!('error' in body)) return body;
  if (body.code) return requestId ? { ...body, requestId } : body;
  const errLike = {
    message: typeof body.error === 'string' ? body.error : (body.message || 'Erro na requisição.'),
    code: body.code,
    retryable: body.retryable,
    hint: body.hint,
    details: body.details
  };
  const { payload } = toErrorPayload(errLike, { requestId, status: statusCode });
  return { ...body, ...payload };
}

function agentContextMiddleware(req, res, next) {
  const incomingId = String(req.headers['x-request-id'] || '').trim();
  req.id = incomingId || makeRequestId();
  res.setHeader('X-Request-Id', req.id);
  res.locals.requestId = req.id;

  const rawKey = req.headers['idempotency-key'];
  const key = rawKey ? String(rawKey).trim().slice(0, 200) : '';
  if (key) req.idempotencyKey = key;

  const originalJson = res.json.bind(res);
  const method = String(req.method || 'GET').toUpperCase();
  const reqPath = String(req.originalUrl || req.url || '').split('?')[0];
  const useIdempotency = Boolean(key) && MUTATING_METHODS.has(method);

  // Wrapper único: enriquecimento de erros + persistência de idempotência
  res.json = (body) => {
    let finalBody = body;
    const statusCode = res.statusCode || 200;
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      if (statusCode >= 400) {
        finalBody = enrichErrorBody(body, statusCode, req.id);
      } else if (body.ok === false && body.error && !body.code) {
        finalBody = enrichErrorBody(body, 400, req.id);
      }
    }

    if (useIdempotency && !res.locals._idempotencySaved) {
      res.locals._idempotencySaved = true;
      const entry = inFlight.get(key);
      if (statusCode < 500 && finalBody && typeof finalBody === 'object') {
        saveIdempotencyRow({ key, method, path: reqPath, statusCode, body: finalBody });
      }
      if (entry) {
        try { entry.resolve(); } catch {}
        inFlight.delete(key);
      }
    }
    return originalJson(finalBody);
  };

  if (useIdempotency) {
    const existing = readIdempotencyRow(key);
    if (existing) {
      res.locals._idempotencySaved = true;
      if (existing.method !== method || existing.path !== reqPath) {
        const { payload } = toErrorPayload(new AppError('IDEMPOTENCY_KEY_REUSED',
          `Idempotency-Key "${key}" já foi usada em ${existing.method} ${existing.path}.`,
          { status: 409, details: { key, originalMethod: existing.method, originalPath: existing.path } }
        ), { requestId: req.id });
        return res.status(409).json(payload);
      }
      res.setHeader('Idempotency-Replayed', 'true');
      res.status(Number(existing.status_code) || 200);
      try {
        return originalJson(JSON.parse(existing.body_json));
      } catch {
        return originalJson({ ok: true });
      }
    }

    if (inFlight.has(key)) {
      const pending = inFlight.get(key);
      if (pending.method !== method || pending.path !== reqPath) {
        res.locals._idempotencySaved = true;
        const { payload } = toErrorPayload(new AppError('IDEMPOTENCY_KEY_REUSED',
          `Idempotency-Key "${key}" está em uso por outra requisição (${pending.method} ${pending.path}).`,
          { status: 409, details: { key } }
        ), { requestId: req.id });
        return res.status(409).json(payload);
      }
      pending.promise.then(() => {
        const row = readIdempotencyRow(key);
        if (row && row.method === method && row.path === reqPath) {
          res.setHeader('Idempotency-Replayed', 'true');
          res.status(Number(row.status_code) || 200);
          try {
            return originalJson(JSON.parse(row.body_json));
          } catch {
            return originalJson({ ok: true });
          }
        }
        return next();
      }).catch(() => next());
      return;
    }

    let resolveFn;
    const promise = new Promise((resolve) => { resolveFn = resolve; });
    const entry = { method, path: reqPath, promise, resolve: resolveFn };
    inFlight.set(key, entry);
    const cleanup = () => {
      const cur = inFlight.get(key);
      if (cur === entry) {
        try { resolveFn(); } catch {}
        inFlight.delete(key);
      }
    };
    res.on('finish', cleanup);
    res.on('close', cleanup);
  }

  next();
}

module.exports = {
  agentContextMiddleware,
  enrichErrorBody
};
