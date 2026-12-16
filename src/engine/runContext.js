/**
 * Contexto de execução assíncrono por job (AsyncLocalStorage).
 * Permite que qualquer etapa interna (FFmpeg, Remotion, probes, TTS, B-roll)
 * detecte cancelamento/watchdog sem precisar passar `signal` por todas as assinaturas.
 */

const { AsyncLocalStorage } = require('async_hooks');
const { AppError } = require('../contracts/errors');

const storage = new AsyncLocalStorage();

function createJobContext({ jobId, projectId = null, type = null, signal, startedAtMs = Date.now() }) {
  return {
    jobId: jobId || null,
    projectId: projectId || null,
    type: type || null,
    signal: signal || null,
    startedAtMs,
    telemetry: null,
    children: new Set()
  };
}

function runWithJobContext(context, fn) {
  return storage.run(context, fn);
}

function getJobContext() {
  return storage.getStore() || null;
}

function getAbortSignal() {
  return storage.getStore()?.signal || null;
}

function isCancelled() {
  return Boolean(storage.getStore()?.signal?.aborted);
}

function cancellationError(reason) {
  const code = (reason && typeof reason.code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(reason.code))
    ? reason.code
    : 'JOB_CANCELLED';
  const message = reason?.message || (code === 'JOB_TIMEOUT'
    ? 'Job excedeu o tempo limite (watchdog) e foi interrompido.'
    : 'Job cancelado.');
  return new AppError(code, message, {
    status: 409,
    retryable: code === 'JOB_TIMEOUT',
    hint: code === 'JOB_TIMEOUT'
      ? 'Aumente timeoutSec nas opções do job ou reduza a complexidade do render.'
      : 'Use retry_job se quiser reexecutar o job cancelado.'
  });
}

function throwIfCancelled() {
  const ctx = storage.getStore();
  if (ctx?.signal?.aborted) {
    throw cancellationError(ctx.signal.reason);
  }
}

/**
 * Registra um processo filho (child_process) no contexto atual para que
 * seja encerrado imediatamente em caso de cancelamento ou timeout.
 */
function trackChildProcess(child) {
  const ctx = storage.getStore();
  if (!ctx || !child) return () => {};
  ctx.children.add(child);
  const dispose = () => {
    try { ctx.children.delete(child); } catch {}
  };
  child.once('close', dispose);
  child.once('error', dispose);
  return dispose;
}

function killContextChildren(ctx) {
  if (!ctx || !ctx.children) return;
  for (const child of Array.from(ctx.children)) {
    try { child.kill('SIGKILL'); } catch {}
  }
  try { ctx.children.clear(); } catch {}
}

module.exports = {
  createJobContext,
  runWithJobContext,
  getJobContext,
  getAbortSignal,
  isCancelled,
  cancellationError,
  throwIfCancelled,
  trackChildProcess,
  killContextChildren
};
