require('dotenv').config();
const { APP_VERSION, createApp } = require('./api/app');
const { checkFfmpegAvailable } = require('./engine/ffmpeg');
const { checkRemotionAvailable } = require('./engine/remotionRenderer');
const { recoverStaleJobsOnStartup } = require('./engine/jobQueue');
const { runStorageCleanup } = require('./engine/cleanup');

const PORT = Number(process.env.PORT) || 3002;
const app = createApp();

// Limpeza automática silenciosa de pastas temporárias work* órfãs a cada 24h
setInterval(() => {
  try { runStorageCleanup({ cleanOrphanWorkOnly: true }); } catch {}
}, 24 * 60 * 60 * 1000).unref();

process.on('unhandledRejection', (reason) => {
  console.error('[VIDEO360 UNHANDLED REJECTION]:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('[VIDEO360 UNCAUGHT EXCEPTION]:', err?.stack || err?.message || err);
});

if (require.main === module) {
  recoverStaleJobsOnStartup();
  app.listen(PORT, () => {
    const ff = checkFfmpegAvailable();
    const rem = checkRemotionAvailable();
    console.log(`\n🎬 Video360 Studio v${APP_VERSION} rodando em http://localhost:${PORT}`);
    console.log(`   ├─ Storage: SQLite WAL (data/video360.db)`);
    console.log(`   ├─ FFmpeg: ${ff.available ? ff.binary : 'NÃO ENCONTRADO'}`);
    console.log(`   ├─ Remotion Pro: ${rem.available ? 'ATIVO (24fps Motion Graphics 2.5D)' : 'INDISPONÍVEL'}`);
    console.log(`   ├─ API REST: /api/projects/direct | /api/projects/:id/revise | /api/projects/:id/render`);
    console.log(`   └─ MCP Endpoint: POST /mcp\n`);
  });
}

module.exports = { app };
