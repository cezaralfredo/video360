const path = require('path');
const express = require('express');
const cors = require('cors');
const { securityHeadersMiddleware, requireApiKeyIfExternal } = require('./middlewares/security');
const authRouter = require('./routes/auth.routes');
const { APP_VERSION, settingsRouter } = require('./routes/settings.routes');
const projectsRouter = require('./routes/projects.routes');
const pipelinesRouter = require('./routes/pipelines.routes');
const social360Router = require('./routes/social360.routes');
const { handleMcpJsonRpc } = require('../mcp/handler');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(securityHeadersMiddleware);
  app.use(cors());
  app.use(express.json({ limit: '15mb' }));
  app.use(express.static(path.join(__dirname, '..', '..', 'public')));

  // Rotas modulares da API REST
  app.use('/api', authRouter);
  app.use('/api', settingsRouter);
  app.use('/api', projectsRouter);
  app.use('/api', pipelinesRouter);
  app.use('/api', social360Router);

  // Servidor MCP over HTTP (JSON-RPC 2.0)
  app.post('/mcp', requireApiKeyIfExternal, async (req, res) => {
    const response = await handleMcpJsonRpc(req.body || {});
    res.json(response);
  });

  // Middleware Global de Erros
  app.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ ok: false, error: 'Arquivo enviado excede o tamanho máximo permitido.' });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ ok: false, error: 'JSON inválido no corpo da requisição.' });
    }
    console.error('[VIDEO360 GLOBAL ERROR]:', err?.message || err);
    if (!res.headersSent) {
      res.status(err?.status || 500).json({ ok: false, error: err?.message || 'Erro interno no servidor.' });
    }
  });

  return app;
}

module.exports = {
  APP_VERSION,
  createApp
};
