const EventEmitter = require('events');
const { insertAgentEvent } = require('../db/repositories/eventsRepo');

/**
 * Barramento de tempo real + diário persistido de eventos (agent_events).
 * - progressBus mantém compatibilidade com SSE legado por projeto.
 * - publishEvent persiste eventos significativos (com cursor id) e distribui
 *   para os canais globais/por projeto/job/batch para streaming SSE de agentes.
 */

const progressBus = new EventEmitter();
progressBus.setMaxListeners(240);

function publishEvent({ projectId = null, jobId = null, batchId = null, eventType, payload = {}, persist = true }) {
  if (!eventType) return null;
  const createdAt = new Date().toISOString();
  let id = null;
  if (persist) {
    try {
      const saved = insertAgentEvent({ projectId, jobId, batchId, eventType, payload });
      id = saved?.id ?? null;
    } catch (err) {
      console.warn(`⚠️ [Eventos] Falha ao persistir evento "${eventType}": ${err.message}`);
    }
  }

  const envelope = {
    id,
    eventType,
    type: eventType,
    projectId: projectId || null,
    jobId: jobId || null,
    batchId: batchId || null,
    payload: payload || {},
    data: payload || {},
    createdAt
  };

  try { progressBus.emit('agent', envelope); } catch {}
  if (projectId) {
    try {
      progressBus.emit(`project:${projectId}`, {
        event: eventType,
        data: payload || {},
        id,
        eventType,
        projectId,
        jobId: jobId || null,
        batchId: batchId || null,
        createdAt
      });
    } catch {}
  }
  if (jobId) {
    try { progressBus.emit(`job:${jobId}`, envelope); } catch {}
  }
  if (batchId) {
    try { progressBus.emit(`batch:${batchId}`, envelope); } catch {}
  }
  return envelope;
}

function emitTransientProjectEvent(projectId, eventName, data, meta = {}) {
  if (!projectId || !eventName) return;
  try {
    progressBus.emit(`project:${projectId}`, { event: eventName, data, id: null, ...meta });
  } catch {}
}

module.exports = {
  progressBus,
  publishEvent,
  emitTransientProjectEvent
};
