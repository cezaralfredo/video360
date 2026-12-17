const fs = require('fs');
const path = require('path');
const express = require('express');
const {
  directVideoBlueprint,
  reviseVideoBlueprint,
  sanitizeBlueprint
} = require('../../director');
const { resolveJevConfig, evaluateBlueprintWithJev } = require('../../director/jevDecider');
const { loadSettings } = require('../../config/settingsStore');
const { buildZipFromFiles } = require('../../engine/zipBuilder');
const { sendError } = require('../../contracts/errors');
const { applyRevisedBlueprint } = require('../../engine/editing');
const { ensureProjectArtifacts } = require('../../engine/artifacts');
const { resolveSceneVisual, extractVisualPreviewJpeg } = require('../../media/broll');
const {
  OUTPUT_DIR,
  progressBus,
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  deleteProject,
  enqueueRenderJob,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion
} = require('../../engine/jobQueue');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const { uploadMedia } = require('../middlewares/uploads');

const router = express.Router();

router.get('/projects', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, projects: listProjects(Number(req.query.limit) || 50) });
});

router.get('/projects/:id', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
  res.json({ ok: true, project });
});

router.post('/projects/direct', requireApiKeyIfExternal, async (req, res) => {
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

    let queued = null;
    if (brief.autoRender) {
      const q = ['draft', 'hd720', 'final'].includes(brief.quality) ? brief.quality : 'hd720';
      queued = enqueueRenderJob(project.id, {
        useAiVisuals: brief.useAiVisuals !== false,
        aiVideoProvider: brief.aiVideoProvider,
        aiVideoMaxClips: brief.aiVideoMaxClips,
        quality: q,
        autoHeal: Boolean(brief.autoHeal),
        runPostQa: Boolean(brief.runPostQa),
        priority: Number(brief.priority) || 0,
        timeoutSec: Number(brief.timeoutSec) || undefined,
        idempotencyKey: req.idempotencyKey || null
      });
    }

    res.status(201).json({
      ok: true,
      project: getProjectById(project.id),
      jobId: queued?.jobId || null,
      deduplicated: Boolean(queued?.deduplicated)
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

// Duplicar projeto completo (para criar variações sem perder o original)
router.post('/projects/:id/duplicate', requireApiKeyIfExternal, (req, res) => {
  try {
    const source = getProjectById(req.params.id);
    if (!source) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const clonedBp = JSON.parse(JSON.stringify(source.blueprint || {}));
    clonedBp.projectTitle = `${source.title || clonedBp.projectTitle || 'Projeto'} (Cópia)`.slice(0, 88);
    // Limpa caminhos de mídia privada do projeto antigo para não apagar arquivos da origem se excluído
    if (Array.isArray(clonedBp.scenes)) {
      clonedBp.scenes = clonedBp.scenes.map(sc => ({
        ...sc,
        customMediaPath: null,
        customMediaType: null,
        customMediaName: null,
        visualMode: sc.visualMode === 'user_upload' ? 'auto' : (sc.visualMode || 'auto')
      }));
    }
    if (clonedBp.audio) {
      clonedBp.audio.customMusicPath = null;
      clonedBp.audio.customMusicName = null;
    }

    const duplicated = createProjectRecord({
      blueprint: clonedBp,
      sourceImageUrl: source.sourceImageUrl,
      clientId: source.clientId
    });

    res.status(201).json({
      ok: true,
      project: duplicated,
      message: `📋 Projeto duplicado como "${duplicated.title}"!`
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/revise', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const { instruction, llm, dryRun, expectedChecksum, expectedUpdatedAt } = req.body || {};
    if (!instruction || !String(instruction).trim()) {
      return res.status(400).json({ ok: false, error: 'Informe a instrução para o Agente Diretor.' });
    }

    const rev = await reviseVideoBlueprint(project.blueprint, instruction, llm || {});
    const applied = applyRevisedBlueprint({
      project,
      blueprint: rev.blueprint,
      instruction: String(instruction).trim(),
      reply: rev.reply,
      engine: rev.engine,
      dryRun: Boolean(dryRun),
      expectedChecksum: expectedChecksum || null,
      expectedUpdatedAt: expectedUpdatedAt || null,
      label: `Chat: ${String(instruction).trim().slice(0, 40)}`,
      includeBlueprint: Boolean(dryRun)
    });

    if (applied.dryRun) {
      return res.json({
        ok: true,
        dryRun: true,
        reply: rev.reply,
        engine: rev.engine,
        valid: applied.valid,
        changed: applied.changed,
        checksumBefore: applied.checksumBefore,
        checksumAfter: applied.checksumAfter,
        changes: applied.changes,
        validation: applied.validation,
        proposedBlueprint: applied.proposedBlueprint
      });
    }

    res.json({
      ok: true,
      reply: rev.reply,
      engine: rev.engine,
      changed: applied.changed,
      checksumBefore: applied.checksumBefore,
      checksumAfter: applied.checksumAfter,
      changes: applied.changes,
      validation: applied.validation,
      project: applied.project
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.put('/projects/:id/blueprint', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const savedSettings = loadSettings();
    const incomingRaw = req.body?.blueprint || req.body || {};
    const nextBp = sanitizeBlueprint(incomingRaw, {
      title: incomingRaw.projectTitle || project.title,
      brandName: project.blueprint?.brand?.name,
      brandHandle: project.blueprint?.brand?.handle,
      brandColors: project.blueprint?.brand?.colors,
      brandLogoPath: project.blueprint?.brand?.logoPath,
      brandLogoPosition: project.blueprint?.brand?.logoPosition,
      customMusicPath: project.blueprint?.audio?.customMusicPath,
      customMusicName: project.blueprint?.audio?.customMusicName
    }, savedSettings);

    // Preserva auditoria Jev existente se não veio no payload
    if (!nextBp.jevAudit && project.blueprint?.jevAudit) {
      nextBp.jevAudit = project.blueprint.jevAudit;
    }

    const updated = updateProject(project.id, p => {
      const hist = appendBlueprintHistory(p, nextBp, req.body?.label || 'Edição no Estúdio');
      return {
        ...p,
        title: nextBp.projectTitle || p.title,
        blueprint: nextBp,
        ...hist
      };
    });

    res.json({ ok: true, project: updated });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/undo', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = undoProjectBlueprint(req.params.id);
    res.json({ ok: true, project, message: '↩️ Alteração desfeita!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/redo', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = redoProjectBlueprint(req.params.id);
    res.json({ ok: true, project, message: '↪️ Alteração refeita!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/restore-version', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = restoreProjectVersion(req.params.id, req.body?.index);
    res.json({ ok: true, project, message: '🕒 Versão restaurada com sucesso!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/jev-audit', requireApiKeyIfExternal, async (req, res) => {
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

router.post('/projects/:id/scenes/:sceneIndex/media', requireApiKeyIfExternal, uploadMedia.single('media'), (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
  if (!req.file) return res.status(400).json({ ok: false, error: 'Nenhum arquivo de mídia recebido.' });

  const idx = parseInt(req.params.sceneIndex, 10);
  const scenes = project.blueprint?.scenes || [];
  if (Number.isNaN(idx) || idx < 0 || idx >= scenes.length) {
    return res.status(400).json({ ok: false, error: 'Índice de cena inválido.' });
  }

  const isVideo = (req.file.mimetype || '').startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(req.file.originalname || '');
  const updated = updateProject(project.id, p => {
    const nextScenes = (p.blueprint?.scenes || []).map((sc, i) => {
      if (i !== idx) return sc;
      if (sc.customMediaPath && sc.customMediaPath !== req.file.path && fs.existsSync(sc.customMediaPath)) {
        try { fs.unlinkSync(sc.customMediaPath); } catch {}
      }
      return {
        ...sc,
        visualMode: 'user_upload',
        customMediaPath: req.file.path,
        customMediaType: isVideo ? 'video' : 'image',
        customMediaName: req.file.originalname || path.basename(req.file.path)
      };
    });
    const nextBp = { ...p.blueprint, scenes: nextScenes };
    const hist = appendBlueprintHistory(p, nextBp, `Mídia anexada (Cena ${idx + 1})`);
    return { ...p, blueprint: nextBp, ...hist };
  });

  res.json({ ok: true, project: updated, message: `Mídia própria anexada à Cena ${idx + 1}!` });
});

router.get('/projects/:id/scenes/:sceneIndex/media-preview', requireApiKeyIfExternal, async (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).end();
  const idx = parseInt(req.params.sceneIndex, 10);
  const sc = project.blueprint?.scenes?.[idx];
  if (!sc) return res.status(404).end();

  res.setHeader('Cache-Control', 'no-store');

  if (sc.customMediaPath && fs.existsSync(sc.customMediaPath)) {
    if (sc.customMediaType === 'video' || /\.(mp4|mov|webm|mkv)$/i.test(sc.customMediaPath)) {
      const vidThumbPath = path.join(OUTPUT_DIR, project.id, 'previews', `custom_${idx + 1}.jpg`);
      if (!fs.existsSync(vidThumbPath)) {
        await extractVisualPreviewJpeg({ type: 'video', path: sc.customMediaPath }, vidThumbPath);
      }
      if (fs.existsSync(vidThumbPath)) return res.sendFile(path.resolve(vidThumbPath));
    } else {
      return res.sendFile(path.resolve(sc.customMediaPath));
    }
  }

  const resolvedPreview = path.join(OUTPUT_DIR, project.id, 'previews', `scene_${idx + 1}.jpg`);
  if (fs.existsSync(resolvedPreview)) {
    return res.sendFile(path.resolve(resolvedPreview));
  }

  return res.status(404).end();
});

router.post('/projects/:id/generate-media-previews', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const bp = project.blueprint || {};
    const scenes = Array.isArray(bp.scenes) ? bp.scenes : [];
    if (scenes.length === 0) {
      return res.status(400).json({ ok: false, error: 'Nenhuma cena encontrada no projeto.' });
    }

    const projDir = path.join(OUTPUT_DIR, project.id);
    const workPreviewDir = path.join(projDir, 'work_previews');
    fs.mkdirSync(workPreviewDir, { recursive: true });

    const primaryFormat = (bp.formats || ['9:16'])[0] || '9:16';
    const projectSeed = String(project.id || 'v360')
      .split('')
      .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 90000, 1000);

    const sceneMediaMeta = new Array(scenes.length);
    const usedAssetIds = new Set();
    const batchSize = 2;

    try {
      for (let start = 0; start < scenes.length; start += batchSize) {
        const slice = scenes.slice(start, start + batchSize);
        await Promise.all(slice.map(async (scene, offset) => {
          const i = start + offset;
          const visualRes = await resolveSceneVisual(scene, workPreviewDir, {
            brandColors: bp.brand?.colors,
            useAiVisuals: true,
            mediaStrategy: bp.mediaStrategy || 'smart',
            primaryFormat,
            colorGrade: bp.colorGrade || 'auto',
            captionStyle: bp.captionStyle || 'hormozi-bold',
            projectSeed,
            preferFastTiny: true,
            isDraft: true,
            enableVisionCuration: false,
            wantSecondaryClip: false,
            aiVideoMaxClips: 0,
            usedAssetIds,
            projectTitle: bp.projectTitle || project.title || ''
          });
          const previewPath = path.join(projDir, 'previews', `scene_${i + 1}.jpg`);
          const ok = await extractVisualPreviewJpeg(visualRes, previewPath);
          sceneMediaMeta[i] = {
            sceneIndex: i,
            source: visualRes?.source || 'media',
            type: visualRes?.type || 'image',
            hasPreview: ok
          };
        }));
      }
    } finally {
      try { fs.rmSync(workPreviewDir, { recursive: true, force: true }); } catch {}
    }

    const updated = updateProject(project.id, p => ({
      ...p,
      sceneMediaMeta
    }));

    const summary = sceneMediaMeta.map(m => m?.source).filter(Boolean);
    res.json({
      ok: true,
      project: updated,
      sceneMediaMeta,
      message: `🎨 Mídias geradas para ${scenes.length} cenas (${[...new Set(summary)].join(', ')})!`
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.delete('/projects/:id/scenes/:sceneIndex/media', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

  const idx = parseInt(req.params.sceneIndex, 10);
  const updated = updateProject(project.id, p => {
    const nextScenes = (p.blueprint?.scenes || []).map((sc, i) => {
      if (i !== idx) return sc;
      if (sc.customMediaPath && fs.existsSync(sc.customMediaPath)) {
        try { fs.unlinkSync(sc.customMediaPath); } catch {}
      }
      return { ...sc, visualMode: 'auto', customMediaPath: null, customMediaType: null, customMediaName: null };
    });
    const nextBp = { ...p.blueprint, scenes: nextScenes };
    const hist = appendBlueprintHistory(p, nextBp, `Mídia removida (Cena ${idx + 1})`);
    return { ...p, blueprint: nextBp, ...hist };
  });

  res.json({ ok: true, project: updated, message: `Mídia própria removida da Cena ${idx + 1}.` });
});

router.post('/projects/:id/music', requireApiKeyIfExternal, uploadMedia.single('music'), (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
  if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um arquivo MP3 ou WAV.' });

  const updated = updateProject(project.id, p => {
    const prev = p.blueprint?.audio?.customMusicPath;
    if (prev && prev !== req.file.path && fs.existsSync(prev)) {
      try { fs.unlinkSync(prev); } catch {}
    }
    const nextBp = {
      ...p.blueprint,
      audio: {
        ...(p.blueprint?.audio || {}),
        customMusicPath: req.file.path,
        customMusicName: req.file.originalname || path.basename(req.file.path)
      }
    };
    return { ...p, blueprint: nextBp };
  });

  res.json({ ok: true, project: updated, message: 'Trilha sonora customizada anexada ao projeto!' });
});

router.delete('/projects/:id/music', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

  const updated = updateProject(project.id, p => {
    const prev = p.blueprint?.audio?.customMusicPath;
    if (prev && fs.existsSync(prev)) {
      try { fs.unlinkSync(prev); } catch {}
    }
    return {
      ...p,
      blueprint: {
        ...p.blueprint,
        audio: { ...(p.blueprint?.audio || {}), customMusicPath: null, customMusicName: null }
      }
    };
  });

  res.json({ ok: true, project: updated, message: 'Trilha customizada removida (voltando ao mood padrão).' });
});

router.get('/projects/:id/events', requireApiKeyIfExternal, (req, res) => {
  const projectId = req.params.id;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  const current = getProjectById(projectId);
  if (current) {
    res.write(`event: progress\ndata: ${JSON.stringify(current.progress)}\n\n`);
    if (current.status === 'completed' || current.status === 'preview_ready') {
      const currentOut = (current.outputs || [])[0];
      const currentQuality = currentOut?.quality || (currentOut?.isDraft ? 'draft' : 'final');
      res.write(`event: done\ndata: ${JSON.stringify({ project: current, quality: currentQuality })}\n\n`);
    } else if (current.status === 'error') {
      res.write(`event: render_failed\ndata: ${JSON.stringify({ error: current.error || 'Erro desconhecido no render.', project: current })}\n\n`);
    }
  }

  const handler = ({ event, data }) => {
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
  };

  const keepAlive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 12000);

  progressBus.on(`project:${projectId}`, handler);
  req.on('close', () => {
    clearInterval(keepAlive);
    progressBus.off(`project:${projectId}`, handler);
  });
});

router.get('/projects/:id/download-all.zip', requireApiKeyIfExternal, (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

  const allOutputs = project.outputs || [];
  const finals = allOutputs.filter(o => !o.isDraft);
  const chosen = finals.length > 0 ? finals : allOutputs;
  if (chosen.length === 0) {
    return res.status(400).json({ error: 'Nenhum vídeo renderizado neste projeto.' });
  }

  const projDir = path.join(OUTPUT_DIR, project.id);
  const entries = [];
  for (const o of chosen) {
    const mp4Path = path.join(projDir, path.basename(o.fileName));
    if (fs.existsSync(mp4Path)) entries.push({ name: path.basename(o.fileName), filePath: mp4Path });
    if (o.thumbName) {
      const thPath = path.join(projDir, path.basename(o.thumbName));
      if (fs.existsSync(thPath)) entries.push({ name: path.basename(o.thumbName), filePath: thPath });
    }
  }
  if (project.ctrThumbnails?.cover9x16?.fileName) {
    const c9 = path.join(projDir, path.basename(project.ctrThumbnails.cover9x16.fileName));
    if (fs.existsSync(c9)) entries.push({ name: path.basename(c9), filePath: c9 });
  }
  if (project.ctrThumbnails?.cover16x9?.fileName) {
    const c16 = path.join(projDir, path.basename(project.ctrThumbnails.cover16x9.fileName));
    if (fs.existsSync(c16)) entries.push({ name: path.basename(c16), filePath: c16 });
  }
  // Artefatos legíveis por máquina (legendas, manifest com checksums, export do projeto)
  try {
    ensureProjectArtifacts(project, { write: true });
  } catch (artifactErr) {
    console.warn('[ZIP] Falha ao gerar artefatos do projeto:', artifactErr.message);
  }
  for (const artifactName of ['subtitles.srt', 'subtitles.vtt', 'manifest.json', 'project.json']) {
    const artifactPath = path.join(projDir, artifactName);
    if (fs.existsSync(artifactPath)) entries.push({ name: artifactName, filePath: artifactPath });
  }
  if (project.renderQa?.contactSheet?.fileName) {
    const cs = path.join(projDir, path.basename(project.renderQa.contactSheet.fileName));
    if (fs.existsSync(cs)) entries.push({ name: path.basename(cs), filePath: cs });
  }
  if (entries.length === 0) {
    return res.status(404).json({ error: 'Arquivos MP4 não encontrados em disco.' });
  }

  const slug = String(project.title || 'video360')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'video360';

  const zipBuf = buildZipFromFiles(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-todos-formatos.zip"`);
  res.setHeader('Content-Length', zipBuf.length);
  res.send(zipBuf);
});

router.get('/projects/:id/files/:filename', (req, res) => {
  const safeId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeFile = path.basename(String(req.params.filename || ''));
  if (!safeId || !safeFile) {
    return res.status(400).json({ error: 'Parâmetros inválidos.' });
  }
  const resolvedOut = path.resolve(OUTPUT_DIR);
  const filePath = path.resolve(resolvedOut, safeId, safeFile);
  if (!filePath.startsWith(resolvedOut + path.sep)) {
    return res.status(403).json({ error: 'Acesso negado.' });
  }

  const ext = path.extname(safeFile).toLowerCase();
  const allowedMediaExts = new Set(['.mp4', '.mov', '.webm', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp3', '.wav', '.zip', '.srt', '.vtt', '.json']);
  if (!allowedMediaExts.has(ext)) {
    return res.status(403).json({ error: 'Tipo de arquivo não permitido.' });
  }

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  if (ext === '.mp4') {
    const stat = fs.statSync(filePath);
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!m) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || start >= stat.size) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': (end - start) + 1,
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    return fs.createReadStream(filePath).pipe(res);
  }

  res.sendFile(filePath);
});

router.delete('/projects/:id', requireApiKeyIfExternal, (req, res) => {
  const ok = deleteProject(req.params.id);
  if (!ok) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
  res.json({ ok: true });
});

module.exports = router;
