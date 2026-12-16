const express = require('express');
const { sendError } = require('../../contracts/errors');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const { listAgentEvents, getAgentEvent } = require('../../db/repositories/eventsRepo');
const { progressBus } = require('../../engine/eventHub');

const router = express.Router();

function parseEventFilters(req) {
  const q = req.query || {};
  const rawTypes = q.eventType || q.eventTypes || q.type;
  const eventTypes = rawTypes
    ? String(rawTypes).split(',').map(s => s.trim()).filter(Boolean)
    : null;
  return {
    projectId: q.projectId ? String(q.projectId) : undefined,
    jobId: q.jobId ? String(q.jobId) : undefined,
    batchId: q.batchId ? String(q.batchId) : undefined,
    eventTypes: eventTypes && eventTypes.length > 0 ? eventTypes : undefined
  };
}

function matchesEventFilters(ev, filters) {
  if (!ev) return false;
  if (filters.projectId && ev.projectId !== filters.projectId) return false;
  if (filters.jobId && ev.jobId !== filters.jobId) return false;
  if (filters.batchId && ev.batchId !== filters.batchId) return false;
  if (filters.eventTypes && filters.eventTypes.length > 0 && !filters.eventTypes.includes(ev.eventType)) return false;
  return true;
}

function toSseEvent(ev) {
  return {
    id: ev.id ?? null,
    eventType: ev.eventType,
    type: ev.eventType,
    projectId: ev.projectId || null,
    jobId: ev.jobId || null,
    batchId: ev.batchId || null,
    payload: ev.payload || {},
    data: ev.payload || {},
    createdAt: ev.createdAt || null
  };
}

router.get('/events', requireApiKeyIfExternal, (req, res) => {
  try {
    const filters = parseEventFilters(req);
    const afterId = req.query.afterId !== undefined
      ? Number(req.query.afterId)
      : (req.headers['last-event-id'] ? Number(req.headers['last-event-id']) : 0);
    const result = listAgentEvents({
      ...filters,
      afterId: Number.isFinite(afterId) ? afterId : 0,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : 100,
      order: req.query.order === 'desc' ? 'desc' : 'asc'
    });
    res.json({ ok: true, ...result, latestId: result.cursor });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/events/:id', requireApiKeyIfExternal, (req, res, next) => {
  // Evita que /events/stream caia no parâmetro :id (rota SSE é registrada abaixo)
  if (req.params.id === 'stream') return next('route');
  try {
    const ev = getAgentEvent(req.params.id);
    if (!ev) {
      return res.status(404).json({
        ok: false,
        error: `Evento "${req.params.id}" não encontrado.`,
        code: 'EVENT_NOT_FOUND'
      });
    }
    res.json({ ok: true, event: ev });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

// ── SSE de agentes com replay por cursor (Last-Event-ID / afterId) ───────────
router.get('/events/stream', requireApiKeyIfExternal, (req, res) => {
  const filters = parseEventFilters(req);
  const lastHeader = req.headers['last-event-id'];
  const rawAfter = lastHeader !== undefined ? lastHeader : (req.query.afterId !== undefined ? req.query.afterId : req.query.cursor);
  const afterId = Math.max(0, Number(rawAfter) || 0);
  const replayLimit = Math.max(0, Math.min(500, Number(req.query.replayLimit) || 200));
  const once = req.query.once === '1' || req.query.replayOnly === '1';

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Video360-Event-Cursor': String(afterId)
  });
  res.write('retry: 3000\n\n');
  res.write(`event: stream.connected\ndata: ${JSON.stringify({
    ok: true,
    afterId,
    filters: {
      projectId: filters.projectId || null,
      jobId: filters.jobId || null,
      batchId: filters.batchId || null,
      eventTypes: filters.eventTypes || null
    },
    timestamp: new Date().toISOString()
  })}\n\n`);

  const sentIds = new Set();
  let lastSent = afterId;
  let closed = false;
  let replaying = true;
  const buffered = [];
  let replayed = 0;

  const writeEvent = (ev) => {
    if (closed || !ev) return false;
    const id = Number(ev.id);
    if (!Number.isFinite(id) || id <= afterId) return false;
    if (!matchesEventFilters(ev, filters)) return false;
    if (sentIds.has(id)) return false;
    sentIds.add(id);
    try {
      res.write(`id: ${id}\nevent: ${ev.eventType}\ndata: ${JSON.stringify(toSseEvent(ev))}\n\n`);
    } catch {
      return false;
    }
    lastSent = Math.max(lastSent, id);
    replayed++;
    return true;
  };

  const onAgent = (ev) => {
    if (closed) return;
    const normalized = {
      id: ev.id,
      eventType: ev.eventType,
      projectId: ev.projectId || null,
      jobId: ev.jobId || null,
      batchId: ev.batchId || null,
      payload: ev.payload || ev.data || {},
      createdAt: ev.createdAt || null
    };
    if (replaying) buffered.push(normalized);
    else writeEvent(normalized);
  };

  progressBus.on('agent', onAgent);

  // Replay dos eventos persistidos (cursor afterId/Last-Event-ID)
  try {
    let cursor = afterId;
    let fetchedTotal = 0;
    while (fetchedTotal < replayLimit) {
      const pageLimit = Math.min(500, replayLimit - fetchedTotal);
      const page = listAgentEvents({
        ...filters,
        afterId: cursor,
        limit: pageLimit,
        order: 'asc'
      });
      if (!page.events || page.events.length === 0) break;
      for (const ev of page.events) {
        writeEvent(ev);
        cursor = Math.max(cursor, Number(ev.id) || 0);
        fetchedTotal++;
      }
      if (!page.hasMore || page.events.length < pageLimit) break;
    }
  } catch (err) {
    console.warn(`⚠️ [SSE] Falha no replay de eventos: ${err.message}`);
  }

  replaying = false;
  buffered.sort((a, b) => Number(a.id) - Number(b.id));
  for (const ev of buffered) writeEvent(ev);
  buffered.length = 0;

  if (once) {
    try {
      res.write(`event: stream.end\ndata: ${JSON.stringify({ ok: true, cursor: lastSent, replayed })}\n\n`);
    } catch {}
    res.end();
    progressBus.off('agent', onAgent);
    closed = true;
    return;
  }

  const keepAlive = setInterval(() => {
    if (closed) return;
    try { res.write(': ping\n\n'); } catch {}
  }, 10000);
  if (keepAlive.unref) keepAlive.unref();

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepAlive);
    progressBus.off('agent', onAgent);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
});

module.exports = router;
