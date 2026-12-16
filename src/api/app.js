const path = require('path');
const express = require('express');
const cors = require('cors');
const { securityHeadersMiddleware, requireApiKeyIfExternal } = require('./middlewares/security');
const { agentContextMiddleware } = require('./middlewares/agentContext');
const { toErrorPayload } = require('../contracts/errors');
const authRouter = require('./routes/auth.routes');
const { APP_VERSION, settingsRouter } = require('./routes/settings.routes');
const projectsRouter = require('./routes/projects.routes');
const pipelinesRouter = require('./routes/pipelines.routes');
const jobsRouter = require('./routes/jobs.routes');
const agentRouter = require('./routes/agent.routes');
const social360Router = require('./routes/social360.routes');
const libraryRouter = require('./routes/library.routes');
const batchRouter = require('./routes/batch.routes');
const webhooksRouter = require('./routes/webhooks.routes');
const eventsRouter = require('./routes/events.routes');
const { handleMcpJsonRpc } = require('../mcp/handler');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(securityHeadersMiddleware);
  app.use(cors());
  // agentContext antes do body parser: garante req.id/X-Request-Id mesmo em erros de JSON inválido
  app.use(agentContextMiddleware);
  app.use(express.json({ limit: '15mb' }));
  app.use(express.static(path.join(__dirname, '..', '..', 'public')));

  // Rotas modulares da API REST
  app.use('/api', authRouter);
  app.use('/api', settingsRouter);
  app.use('/api', projectsRouter);
  app.use('/api', pipelinesRouter);
  app.use('/api', jobsRouter);
  app.use('/api', agentRouter);
  app.use('/api', social360Router);
  app.use('/api', libraryRouter);
  app.use('/api', batchRouter);
  app.use('/api', webhooksRouter);
  app.use('/api', eventsRouter);

  // Servidor MCP over HTTP (JSON-RPC 2.0)
  app.post('/mcp', requireApiKeyIfExternal, async (req, res) => {
    const response = await handleMcpJsonRpc(req.body || {}, { requestId: req.id });
    res.json(response);
  });

  // 404 estruturado para rotas inexistentes (Agent-First)
  app.use((req, res) => {
    const { status, payload } = toErrorPayload(
      { code: 'NOT_FOUND', message: `Rota não encontrada: ${req.method} ${req.originalUrl || req.url}` },
      { requestId: req.id, status: 404 }
    );
    res.status(status).json(payload);
  });

  // Middleware Global de Erros (contrato único estruturado)
  app.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      const { status, payload } = toErrorPayload({ code: 'PAYLOAD_TOO_LARGE', message: 'Arquivo enviado excede o tamanho máximo permitido.' }, { requestId: req.id, status: 413 });
      return res.status(status).json(payload);
    }
    if (err && err.type === 'entity.parse.failed') {
      const { status, payload } = toErrorPayload({ code: 'BAD_REQUEST', message: 'JSON inválido no corpo da requisição.' }, { requestId: req.id, status: 400 });
      return res.status(status).json(payload);
    }
    console.error('[VIDEO360 GLOBAL ERROR]:', err?.message || err);
    if (!res.headersSent) {
      const { status, payload } = toErrorPayload(err || {}, { requestId: req.id });
      res.status(status).json(payload);
    }
  });

  return app;
}

module.exports = {
  APP_VERSION,
  createApp
};
