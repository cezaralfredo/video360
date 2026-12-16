/**
 * Contrato Único de Erros Estruturados do Video360 Studio (Agent-First).
 * Toda resposta de erro (REST API e MCP) expõe:
 *   { ok: false, error, message, code, retryable, hint, details?, requestId? }
 * `error` é mantido por compatibilidade retroativa com a UI e integrações antigas.
 */

const DEFAULT_STATUS_BY_CODE = {
  BAD_REQUEST: 400,
  INVALID_ARGUMENTS: 400,
  INVALID_OPERATION: 400,
  VALIDATION_ERROR: 422,
  BLUEPRINT_VALIDATION_FAILED: 422,
  PROJECT_NOT_READY: 400,
  NOT_FOUND: 404,
  PROJECT_NOT_FOUND: 404,
  JOB_NOT_FOUND: 404,
  FILE_NOT_FOUND: 404,
  VERSION_NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  METHOD_NOT_ALLOWED: 405,
  JOB_NOT_CANCELLABLE: 409,
  JOB_NOT_RETRYABLE: 409,
  JOB_ALREADY_ACTIVE: 409,
  VERSION_CONFLICT: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  JOB_CANCELLED: 409,
  UNSUPPORTED_MEDIA: 415,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  JOB_TIMEOUT: 504,
  FFMPEG_TIMEOUT: 504,
  PROVIDER_UNAVAILABLE: 502,
  UPSTREAM_ERROR: 502,
  INTERNAL_ERROR: 500,
  FFMPEG_FAILED: 500,
  RENDER_FAILED: 500
};

const DEFAULT_HINT_BY_CODE = {
  BAD_REQUEST: 'Revise o corpo/parâmetros da requisição conforme o schema da rota.',
  NOT_FOUND: 'Confira o identificador na URL e use as ferramentas de listagem para localizar recursos válidos.',
  UNAUTHORIZED: 'Envie uma API Key válida no header X-API-Key (ou Authorization: Bearer) ou autentique-se na sessão.',
  FORBIDDEN: 'Você não tem permissão para acessar este recurso com as credenciais atuais.',
  INVALID_ARGUMENTS: 'Revise os campos obrigatórios e os tipos no schema da ferramenta/rota.',
  INVALID_OPERATION: 'Verifique a lista de operações suportadas e os índices de cena (sceneIndex é 1-based).',
  VALIDATION_ERROR: 'Corrija os campos indicados em details e tente novamente.',
  BLUEPRINT_VALIDATION_FAILED: 'Use validate_video_blueprint / POST /projects/:id/validate para inspecionar os erros antes de aplicar.',
  PROJECT_NOT_FOUND: 'Use list_video_projects para obter um projectId válido.',
  JOB_NOT_FOUND: 'Use list_jobs ou get_video_project para localizar o jobId correto.',
  JOB_NOT_CANCELLABLE: 'Apenas jobs queued ou running podem ser cancelados.',
  JOB_NOT_RETRYABLE: 'Apenas jobs com status error ou cancelled podem ser reexecutados.',
  JOB_ALREADY_ACTIVE: 'Aguarde o job ativo terminar ou cancele-o antes de enfileirar outro.',
  VERSION_CONFLICT: 'Recarregue o projeto, revise o diff e reaplique usando o checksum atualizado.',
  IDEMPOTENCY_KEY_REUSED: 'Use uma nova Idempotency-Key para uma requisição diferente.',
  JOB_CANCELLED: 'O job foi cancelado; use retry_job se quiser reexecutá-lo.',
  FILE_NOT_FOUND: 'Confira se o arquivo existe (use get_project_artifacts para listar arquivos do projeto).',
  JOB_TIMEOUT: 'Aumente timeoutSec nas opções do job ou reduza a complexidade do render.',
  RENDER_FAILED: 'Consulte o erro detalhado no job e tente novamente com retry_job.',
  INTERNAL_ERROR: 'Consulte os logs do servidor com o requestId informado.'
};

class AppError extends Error {
  constructor(code, message, options = {}) {
    super(message || code || 'Erro desconhecido');
    this.name = 'AppError';
    this.code = code || 'INTERNAL_ERROR';
    this.status = options.status || DEFAULT_STATUS_BY_CODE[this.code] || 500;
    this.retryable = options.retryable !== undefined
      ? Boolean(options.retryable)
      : (this.status >= 500 || this.status === 429 || this.code === 'JOB_TIMEOUT' || this.code === 'FFMPEG_TIMEOUT');
    this.hint = options.hint !== undefined ? options.hint : (DEFAULT_HINT_BY_CODE[this.code] || null);
    this.details = options.details !== undefined ? options.details : null;
  }
}

function inferCodeFromStatusAndMessage(status = 500, message = '') {
  const msg = String(message || '').toLowerCase();
  if (msg.includes('não encontrado') || msg.includes('nao encontrado') || msg.includes('not found')) return 'NOT_FOUND';
  if (msg.includes('já existe job') || msg.includes('job ativo')) return 'JOB_ALREADY_ACTIVE';
  if (msg.includes('idempot')) return 'IDEMPOTENCY_KEY_REUSED';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 400) return 'BAD_REQUEST';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'VERSION_CONFLICT';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 415 || status === 422) return 'VALIDATION_ERROR';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 502 || status === 503) return 'UPSTREAM_ERROR';
  if (status === 504) return 'JOB_TIMEOUT';
  if (status >= 500) return 'INTERNAL_ERROR';
  return 'BAD_REQUEST';
}

function statusForErrorCode(code, fallback = 500) {
  return DEFAULT_STATUS_BY_CODE[code] || fallback;
}

/**
 * Converte qualquer Error (AppError ou nativo) em um payload de erro padronizado.
 */
function toErrorPayload(err, ctx = {}) {
  const status = Number(ctx.status || err?.status || 0) || 500;
  const code = err?.code && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(err.code)
    ? err.code
    : inferCodeFromStatusAndMessage(status, err?.message || '');
  const message = String(err?.message || 'Erro interno no servidor.');
  const resolvedStatus = err instanceof AppError ? err.status : (ctx.status || statusForErrorCode(code, status));
  const retryable = err?.retryable !== undefined
    ? Boolean(err.retryable)
    : (resolvedStatus >= 500 || resolvedStatus === 429 || code === 'JOB_TIMEOUT');
  const payload = {
    ok: false,
    error: message,
    message,
    code,
    retryable,
    hint: err?.hint !== undefined ? err.hint : (DEFAULT_HINT_BY_CODE[code] || null)
  };
  if (err?.details !== undefined && err.details !== null) payload.details = err.details;
  if (ctx.requestId) payload.requestId = ctx.requestId;
  return { status: resolvedStatus, payload };
}

function sendError(res, err, ctx = {}) {
  const { status, payload } = toErrorPayload(err, {
    requestId: ctx.requestId || res?.req?.id || undefined,
    status: ctx.status
  });
  if (res.headersSent) return;
  res.status(status).json(payload);
}

function requireString(value, fieldName, { min = 1, max = 0, trim = true } = {}) {
  if (typeof value !== 'string') {
    throw new AppError('INVALID_ARGUMENTS', `Campo "${fieldName}" é obrigatório e deve ser texto.`, {
      status: 400,
      details: { field: fieldName, receivedType: typeof value }
    });
  }
  const out = trim ? value.trim() : value;
  if (out.length < min) {
    throw new AppError('INVALID_ARGUMENTS', `Campo "${fieldName}" deve ter ao menos ${min} caractere(s).`, {
      status: 400,
      details: { field: fieldName }
    });
  }
  if (max > 0 && out.length > max) {
    return out.slice(0, max);
  }
  return out;
}

function requireArray(value, fieldName, { min = 0, max = 0 } = {}) {
  if (!Array.isArray(value)) {
    throw new AppError('INVALID_ARGUMENTS', `Campo "${fieldName}" deve ser uma lista (array).`, {
      status: 400,
      details: { field: fieldName, receivedType: typeof value }
    });
  }
  if (value.length < min) {
    throw new AppError('INVALID_ARGUMENTS', `Campo "${fieldName}" deve conter ao menos ${min} item(ns).`, {
      status: 400,
      details: { field: fieldName, length: value.length }
    });
  }
  if (max > 0 && value.length > max) {
    return value.slice(0, max);
  }
  return value;
}

module.exports = {
  AppError,
  DEFAULT_STATUS_BY_CODE,
  DEFAULT_HINT_BY_CODE,
  toErrorPayload,
  sendError,
  inferCodeFromStatusAndMessage,
  statusForErrorCode,
  requireString,
  requireArray
};
