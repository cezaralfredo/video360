require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  directVideoBlueprint,
  reviseVideoBlueprint,
  sanitizeBlueprint,
  resolveLlmCredentials,
  testDirectorLlmConnection
} = require('./director');
const { loadSettings, getMaskedSettings, saveSettings, isMaskedValue } = require('./config/settingsStore');
const { isJevActive, resolveJevConfig, evaluateBlueprintWithJev, testJevConnection } = require('./director/jevDecider');
const { checkFfmpegAvailable } = require('./engine/ffmpeg');
const {
  OUTPUT_DIR,
  progressBus,
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  deleteProject,
  enqueueRenderJob
} = require('./engine/jobQueue');
const { handleMcpJsonRpc } = require('./mcp/handler');

const app = express();
const PORT = Number(process.env.PORT) || 3002;
const API_KEY = (process.env.VIDEO360_API_KEY || '').trim();

app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

/**
 * Autenticação de API para integrações externas (Social360 / MCP) quando VIDEO360_API_KEY estiver configurada.
 * Chamadas da própria interface Web (mesma origem) passam normalmente.
 */
function requireApiKeyIfExternal(req, res, next) {
  const savedKey = (loadSettings().integration?.apiKey || '').trim();
  const activeKey = savedKey || API_KEY;
  if (!activeKey || activeKey === 'troque-por-uma-chave-forte-aqui') return next();
  const origin = req.headers.origin || '';
  const host = req.get('host') || '';
  const referer = req.headers.referer || '';
  const isSameOriginUi = (origin && origin.includes(host)) || (referer && referer.includes(host));
  if (isSameOriginUi) return next();

  const headerKey = (req.headers['x-api-key'] || '').trim() ||
    ((req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()) ||
    (req.query.apiKey || '').trim();

  if (headerKey === activeKey) return next();
  return res.status(401).json({ error: 'API Key inválida ou ausente (envie header X-API-Key).' });
}

// ---------------------------------------------------------------------------
// 1. HEALTH, METADADOS & CONFIGURAÇÕES (LLMs, MÍDIA, VOZ & MCP)
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  const ffmpeg = checkFfmpegAvailable();
  const activeLlm = resolveLlmCredentials();
  const saved = loadSettings();
  const jevCfg = resolveJevConfig();
  res.json({
    ok: ffmpeg.available,
    service: 'video360-studio',
    version: '1.3.0',
    ffmpeg,
    capabilities: {
      directorLlm: activeLlm ? `${activeLlm.provider} (${activeLlm.model})` : 'native-structured',
      directorLlmActive: Boolean(activeLlm),
      jevActive: isJevActive(),
      jevModel: isJevActive() ? jevCfg.model : null,
      pexelsBroll: Boolean(saved.media?.pexelsApiKey || process.env.PEXELS_API_KEY),
      premiumTts: Boolean(saved.tts?.elevenLabsApiKey || saved.tts?.openaiApiKey || process.env.ELEVENLABS_API_KEY || process.env.OPENAI_API_KEY),
      mcpEndpoint: '/mcp'
    }
  });
});

app.get('/api/settings', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, settings: getMaskedSettings() });
});

app.post('/api/settings', requireApiKeyIfExternal, (req, res) => {
  try {
    saveSettings(req.body || {});
    res.json({
      ok: true,
      settings: getMaskedSettings(),
      message: 'Configurações de LLMs, Mídia e Voz salvas com sucesso!'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-llm', requireApiKeyIfExternal, async (req, res) => {
  try {
    const saved = loadSettings().llm || {};
    const { provider, model, apiKey, baseUrl } = req.body || {};
    const realKey = (!apiKey || isMaskedValue(apiKey)) ? saved.apiKey : String(apiKey).trim();
    const result = await testDirectorLlmConnection({
      provider: provider || saved.provider || 'auto',
      model: model !== undefined ? String(model).trim() : saved.model,
      apiKey: realKey,
      baseUrl: baseUrl !== undefined ? String(baseUrl).trim() : saved.baseUrl
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-jev', requireApiKeyIfExternal, async (req, res) => {
  try {
    const { apiKey, model, endpoint } = req.body || {};
    const result = await testJevConnection({ apiKey, model, endpoint });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/settings/test-pexels', requireApiKeyIfExternal, async (req, res) => {
  try {
    const savedKey = loadSettings().media?.pexelsApiKey || process.env.PEXELS_API_KEY || '';
    const incoming = req.body?.pexelsApiKey;
    const realKey = (!incoming || isMaskedValue(incoming)) ? savedKey : String(incoming).trim();
    if (!realKey) {
      return res.json({ ok: false, error: 'Informe sua Pexels API Key (gratuita em pexels.com/api) para testar.' });
    }
    const r = await fetch('https://api.pexels.com/videos/search?query=technology&per_page=1', {
      headers: { 'Authorization': realKey }
    });
    const data = await r.json().catch(() => null);
    if (r.ok && data) {
      return res.json({
        ok: true,
        message: `Pexels B-Roll HD conectado! (${data.total_results || 0} vídeos disponíveis para busca)`
      });
    }
    return res.json({ ok: false, error: `Pexels retornou HTTP ${r.status}: ${data?.error || 'Chave inválida'}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/config/options', (req, res) => {
  res.json({
    formats: Object.values(VIDEO_FORMATS),
    captionStyles: CAPTION_STYLES
  });
});

// ---------------------------------------------------------------------------
// 2. PROJETOS & AGENTE DIRETOR
// ---------------------------------------------------------------------------
app.get('/api/projects', requireApiKeyIfExternal, (req, res) => {
  res.json({ projects: listProjects(Number(req.query.limit) || 50) });
});

app.get('/api/projects/:id', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
  res.json({ project });
});

// Criar projeto com o Agente Diretor (usado pela UI e pela integração do Social360)
app.post('/api/projects/direct', requireApiKeyIfExternal, async (req, res) => {
  try {
    const brief = req.body || {};
    const llmOptions = brief.llm || {};

    const blueprint = await directVideoBlueprint(brief, llmOptions);
    const project = createProjectRecord({
      blueprint,
      sourceImageUrl: brief.sourceImageUrl || null,
      webhookUrl: brief.webhookUrl || null,
      social360PackageId: brief.social360PackageId || null,
      clientId: brief.clientId || null
    });

    if (brief.autoRender) {
      enqueueRenderJob(project.id, { useAiVisuals: brief.useAiVisuals !== false });
    }

    res.status(201).json({
      ok: true,
      project: getProjectById(project.id)
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Chat Copiloto do Diretor: editar Blueprint por linguagem natural
app.post('/api/projects/:id/revise', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

    const { instruction, llm } = req.body || {};
    if (!instruction || !String(instruction).trim()) {
      return res.status(400).json({ error: 'Informe a instrução para o Agente Diretor.' });
    }

    const rev = await reviseVideoBlueprint(project.blueprint, instruction, llm || {});
    const now = new Date().toISOString();

    const updated = updateProject(project.id, p => ({
      ...p,
      title: rev.blueprint.projectTitle || p.title,
      blueprint: rev.blueprint,
      chatHistory: [
        ...(p.chatHistory || []),
        { role: 'user', text: String(instruction).trim(), at: now },
        { role: 'director', text: rev.reply, at: now }
      ]
    }));

    res.json({ ok: true, reply: rev.reply, engine: rev.engine, project: updated });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Edição manual direta do Blueprint (se o usuário ajustar textos/formatos nos campos da UI)
app.put('/api/projects/:id/blueprint', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

  const nextBp = sanitizeBlueprint(req.body?.blueprint || req.body, {
    title: project.title,
    brandName: project.blueprint?.brand?.name,
    brandHandle: project.blueprint?.brand?.handle,
    brandColors: project.blueprint?.brand?.colors
  });

  const updated = updateProject(project.id, p => ({
    ...p,
    title: nextBp.projectTitle || p.title,
    blueprint: nextBp
  }));

  res.json({ ok: true, project: updated });
});

// Auditoria sob demanda do Blueprint usando Jev (System 1 · OpenRouter Decisions API)
app.post('/api/projects/:id/jev-audit', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const jevCfg = resolveJevConfig();
    if (!jevCfg.apiKey) {
      return res.status(400).json({
        ok: false,
        error: 'Configure sua OpenRouter API Key em ⚙️ Configurações & LLMs (no card Jev ou na LLM OpenRouter) para auditar.'
      });
    }

    const audit = await evaluateBlueprintWithJev(project.blueprint, { title: project.title }, { enabled: true });
    if (!audit) {
      return res.status(502).json({ ok: false, error: 'Jev não retornou avaliação. Verifique sua chave OpenRouter e créditos.' });
    }

    const applyRecommended = Boolean(req.body?.applyRecommended);
    const updated = updateProject(project.id, p => {
      const nextBp = { ...(p.blueprint || {}), jevAudit: audit };
      if (applyRecommended && audit.recommendedCaptionStyle) {
        nextBp.captionStyle = audit.recommendedCaptionStyle;
      }
      if (applyRecommended && nextBp.scenes?.[0] && audit.openingCameraMotion) {
        nextBp.scenes[0].cameraMotion = audit.openingCameraMotion;
      }
      return { ...p, blueprint: nextBp };
    });

    res.json({ ok: true, audit, project: updated });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Disparar renderização assíncrona multi-formato
app.post('/api/projects/:id/render', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = enqueueRenderJob(req.params.id, {
      useAiVisuals: req.body?.useAiVisuals !== false
    });
    res.json({ ok: true, project });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Stream SSE de progresso de renderização em tempo real
app.get('/api/projects/:id/events', (req, res) => {
  const projectId = req.params.id;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  const current = getProjectById(projectId);
  if (current) {
    res.write(`event: progress\ndata: ${JSON.stringify(current.progress)}\n\n`);
    if (current.status === 'completed') {
      res.write(`event: done\ndata: ${JSON.stringify({ project: current })}\n\n`);
    }
  }

  const handler = ({ event, data }) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  progressBus.on(`project:${projectId}`, handler);
  req.on('close', () => {
    progressBus.off(`project:${projectId}`, handler);
  });
});

// Servir arquivos renderizados (MP4 com suporte a Range streaming + Thumbnails JPG)
app.get('/api/projects/:id/files/:filename', (req, res) => {
  const safeId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeFile = path.basename(String(req.params.filename || ''));
  const filePath = path.join(OUTPUT_DIR, safeId, safeFile);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  const ext = path.extname(safeFile).toLowerCase();
  if (ext === '.mp4') {
    const stat = fs.statSync(filePath);
    const range = req.headers.range;
    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : stat.size - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': (end - start) + 1,
        'Content-Type': 'video/mp4'
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': 'video/mp4' });
    return fs.createReadStream(filePath).pipe(res);
  }

  res.sendFile(filePath);
});

app.delete('/api/projects/:id', requireApiKeyIfExternal, (req, res) => {
  const ok = deleteProject(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Projeto não encontrado.' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 3. SERVIDOR MCP OVER HTTP (JSON-RPC 2.0)
// ---------------------------------------------------------------------------
app.post('/mcp', requireApiKeyIfExternal, async (req, res) => {
  const response = await handleMcpJsonRpc(req.body || {});
  res.json(response);
});

app.listen(PORT, () => {
  const ff = checkFfmpegAvailable();
  console.log(`\n🎬 Video360 Studio rodando em http://localhost:${PORT}`);
  console.log(`   ├─ FFmpeg: ${ff.available ? ff.binary : 'NÃO ENCONTRADO'}`);
  console.log(`   ├─ API REST: /api/projects/direct | /api/projects/:id/revise | /api/projects/:id/render`);
  console.log(`   └─ MCP Endpoint: POST /mcp\n`);
});
