const fs = require('fs');
const path = require('path');
const express = require('express');
const { sanitizeBlueprint } = require('../../director');
const { generateAbHooks } = require('../../director/hookFactory');
const { runVisualQaAudit } = require('../../director/visualQa');
const { loadSettings } = require('../../config/settingsStore');
const { sendError } = require('../../contracts/errors');
const { runAutoHealEdit } = require('../../engine/qa');
const { generateCtrThumbnailsForProject } = require('../../media/thumbnailEngine');
const {
  OUTPUT_DIR,
  createProjectRecord,
  getProjectById,
  updateProject,
  enqueueRenderJob,
  enqueueAutoClipJob,
  enqueueTalkingHeadJob,
  enqueueAbHooksRenderJob,
  appendBlueprintHistory
} = require('../../engine/jobQueue');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const { uploadLongVideo } = require('../middlewares/uploads');

const router = express.Router();

router.post('/projects/:id/render', requireApiKeyIfExternal, (req, res) => {
  try {
    const body = req.body || {};
    const q = body.quality;
    const quality = ['draft', 'hd720', 'final'].includes(q) ? q : 'final';
    const queued = enqueueRenderJob(req.params.id, {
      useAiVisuals: body.useAiVisuals !== false,
      aiVideoProvider: body.aiVideoProvider,
      aiVideoMaxClips: body.aiVideoMaxClips,
      quality,
      autoHeal: Boolean(body.autoHeal),
      runPostQa: Boolean(body.runPostQa),
      minQaScore: Number(body.minQaScore) || 8.0,
      priority: Number(body.priority) || 0,
      maxAttempts: body.maxAttempts,
      timeoutSec: Number(body.timeoutSec) > 0 ? Number(body.timeoutSec) : undefined,
      idempotencyKey: req.idempotencyKey || body.idempotencyKey || null
    });
    res.json({
      ok: true,
      quality,
      autoHeal: Boolean(body.autoHeal),
      jobId: queued.jobId,
      job: queued.job,
      deduplicated: queued.deduplicated,
      dedupeReason: queued.dedupeReason,
      project: queued.project
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/auto-heal', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const qa = project.visualQa || {};
    const body = req.body || {};
    const heal = await runAutoHealEdit(project.id, {
      fixPrompt: body.fixPrompt,
      dryRun: Boolean(body.dryRun),
      expectedChecksum: body.expectedChecksum || null
    });

    if (heal.dryRun) {
      return res.json({
        ok: true,
        dryRun: true,
        reply: heal.reply,
        engine: heal.engine,
        valid: heal.valid,
        changes: heal.changes,
        validation: heal.validation,
        proposedBlueprint: heal.proposedBlueprint
      });
    }

    const lastOut = project.outputs?.[0];
    const requestedQ = body.quality;
    const quality = ['hd720', 'final'].includes(requestedQ)
      ? requestedQ
      : (lastOut?.quality === 'final' ? 'final' : 'hd720');

    if (body.autoRender === false) {
      return res.json({
        ok: true,
        quality: null,
        reply: heal.reply,
        engine: heal.engine,
        changes: heal.changes,
        project: heal.project
      });
    }

    const queued = enqueueRenderJob(project.id, {
      useAiVisuals: true,
      aiVideoProvider: body.aiVideoProvider,
      aiVideoMaxClips: body.aiVideoMaxClips,
      quality,
      runPostQa: true,
      initialQaScore: qa.overallScore || null,
      idempotencyKey: req.idempotencyKey || body.idempotencyKey || null
    });

    res.json({
      ok: true,
      quality,
      reply: heal.reply,
      engine: heal.engine,
      changes: heal.changes,
      jobId: queued.jobId,
      deduplicated: queued.deduplicated,
      project: queued.project
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/visual-qa', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const outputs = project.outputs || [];
    if (outputs.length === 0) {
      return res.status(400).json({ ok: false, error: 'Renderize o vídeo (Preview Rápido ou Final HD) antes de rodar o Auto-QA Visual.' });
    }

    const requestedFile = req.body?.fileName;
    const chosen = outputs.find(o => o.fileName === requestedFile) || outputs.find(o => !o.isDraft) || outputs[0];
    const videoPath = path.join(OUTPUT_DIR, project.id, chosen.fileName);
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ ok: false, error: 'Arquivo MP4 não encontrado em disco.' });
    }

    const sbFile = `storyboard_${chosen.fileName.replace(/\.mp4$/i, '')}.jpg`;
    const sbPath = path.join(OUTPUT_DIR, project.id, sbFile);

    const qa = await runVisualQaAudit({
      videoPath,
      storyboardOutPath: sbPath,
      projectTitle: project.title
    });

    const qaRecord = {
      ...qa,
      fileName: chosen.fileName,
      storyboardUrl: `/api/projects/${project.id}/files/${sbFile}?t=${Date.now()}`
    };

    const updated = updateProject(project.id, p => ({ ...p, visualQa: qaRecord }));
    res.json({ ok: true, visualQa: qaRecord, project: updated });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/thumbnail', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const projDir = path.join(OUTPUT_DIR, project.id);
    fs.mkdirSync(projDir, { recursive: true });

    const customTitle = String(req.body?.customTitle || '').trim();
    const ctrThumbnails = await generateCtrThumbnailsForProject(project, projDir, customTitle);
    const updated = updateProject(project.id, p => ({ ...p, ctrThumbnails }));

    res.json({ ok: true, ctrThumbnails, project: updated, message: '🖼️ Capas CTR 9:16 e 16:9 geradas com sucesso!' });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/ab-hooks', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const { hooks, engine } = await generateAbHooks(project.blueprint);
    const updated = updateProject(project.id, p => ({ ...p, abHooks: hooks, abHooksEngine: engine }));

    res.json({ ok: true, abHooks: hooks, engine, project: updated, message: '🎯 3 Ganchos A/B criados pelo Multi-Hook Agent!' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/ab-hooks/apply', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const hookId = String(req.body?.hookId || '').toUpperCase();
    const hk = (project.abHooks || []).find(h => h.id === hookId);
    if (!hk) return res.status(400).json({ ok: false, error: 'Variação de gancho não encontrada.' });

    const nextBp = JSON.parse(JSON.stringify(project.blueprint));
    if (nextBp.scenes?.[0]) {
      nextBp.scenes[0] = {
        ...nextBp.scenes[0],
        badge: hk.badge || `GANCHO ${hk.id}`,
        headline: hk.headline,
        narration: hk.narration,
        visualQuery: hk.visualQuery || nextBp.scenes[0].visualQuery,
        cameraMotion: hk.cameraMotion || 'zoom-in'
      };
    }

    const updated = updateProject(project.id, p => {
      const hist = appendBlueprintHistory(p, nextBp, `🎯 Gancho ${hk.id} (${hk.angle})`);
      return { ...p, blueprint: nextBp, ...hist };
    });

    res.json({ ok: true, project: updated, message: `✓ Gancho ${hk.id} (${hk.angle}) aplicado na Cena 1!` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/projects/:id/ab-hooks/render', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
    if (!Array.isArray(project.abHooks) || project.abHooks.length === 0) {
      return res.status(400).json({ ok: false, error: 'Gere os 3 Ganchos A/B primeiro.' });
    }
    const quality = req.body?.quality === 'final' ? 'final' : 'hd720';
    const queued = enqueueAbHooksRenderJob(project.id, {
      quality,
      aiVideoProvider: req.body?.aiVideoProvider,
      aiVideoMaxClips: req.body?.aiVideoMaxClips,
      priority: Number(req.body?.priority) || 0,
      idempotencyKey: req.idempotencyKey || req.body?.idempotencyKey || null
    });
    res.json({ ok: true, quality, jobId: queued.jobId, deduplicated: queued.deduplicated, project: queued.project });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/autoclip', requireApiKeyIfExternal, uploadLongVideo.single('video'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um vídeo (MP4, MOV, WebM ou MKV).' });
    const saved = loadSettings();
    const bk = saved.brandKit || {};
    const title = String(req.body?.title || path.parse(req.file.originalname || 'Auto-Clipping').name).trim();
    const formatId = req.body?.format || '9:16';
    const captionStyle = req.body?.captionStyle || 'hormozi-bold';
    const maxClips = Math.max(1, Math.min(5, Number(req.body?.maxClips) || 3));
    const targetDurationSec = Math.max(15, Math.min(60, Number(req.body?.targetDurationSec) || 35));
    const removeSilences = req.body?.removeSilences !== 'false' && req.body?.removeSilences !== false;

    const blueprint = sanitizeBlueprint({
      projectTitle: `✂️ ${title}`,
      formats: [formatId],
      captionStyle,
      brand: {
        name: req.body?.brandName || bk.name || 'Anauê Design',
        handle: req.body?.brandHandle || bk.handle || '@anauedesign',
        colors: [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF']
      },
      scenes: [
        {
          role: 'hook',
          badge: 'AUTO-CLIPPING',
          headline: title.slice(0, 72),
          narration: `Cortes automáticos gerados a partir de ${req.file.originalname}.`,
          visualQuery: 'podcast studio video'
        }
      ],
      directorNotes: `Modo Auto-Clipping (OpusClip): extraindo até ${maxClips} cortes de ~${targetDurationSec}s em ${formatId}.`
    }, {}, saved);

    const project = createProjectRecord({ blueprint });
    const queued = enqueueAutoClipJob(project.id, {
      sourceVideoPath: req.file.path,
      maxClips,
      targetDurationSec,
      formatId,
      captionStyle,
      removeSilences,
      brandName: blueprint.brand.name,
      brandHandle: blueprint.brand.handle,
      brandColors: blueprint.brand.colors,
      idempotencyKey: req.idempotencyKey || null
    });

    res.status(201).json({ ok: true, project: queued.project, jobId: queued.jobId, deduplicated: queued.deduplicated });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/talking-head', requireApiKeyIfExternal, uploadLongVideo.single('video'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'Envie um vídeo gravado (MP4, MOV, WebM ou MKV).' });
    const saved = loadSettings();
    const bk = saved.brandKit || {};
    const title = String(req.body?.title || path.parse(req.file.originalname || 'Talking Head').name).trim();
    const formatId = req.body?.format || '9:16';
    const captionStyle = req.body?.captionStyle || 'hormozi-bold';
    const captionMode = req.body?.captionMode || 'karaoke';
    const colorGrade = req.body?.colorGrade || 'clean-corporate';
    const musicMood = req.body?.musicMood || 'corporate-modern';
    const removeSilences = req.body?.removeSilences !== 'false' && req.body?.removeSilences !== false;
    const injectBroll = req.body?.injectBroll !== 'false' && req.body?.injectBroll !== false;

    const blueprint = sanitizeBlueprint({
      projectTitle: `🎙️ ${title}`,
      formats: [formatId],
      captionStyle,
      captionMode,
      colorGrade,
      audio: { musicMood },
      brand: {
        name: req.body?.brandName || bk.name || 'Anauê Design',
        handle: req.body?.brandHandle || bk.handle || '@anauedesign',
        colors: [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF']
      },
      scenes: [
        {
          role: 'hook',
          badge: 'TALKING HEAD',
          headline: title.slice(0, 72),
          narration: `Edição Talking Head + B-Roll IA a partir de ${req.file.originalname}.`,
          visualQuery: 'modern studio presenter'
        }
      ],
      directorNotes: `Modo Talking Head IA: Jump Cuts (${removeSilences ? 'ON' : 'OFF'}), B-Roll Cutaways (${injectBroll ? 'ON' : 'OFF'}), Legenda ${captionMode} e -14 LUFS.`
    }, {}, saved);

    const project = createProjectRecord({ blueprint });
    const queued = enqueueTalkingHeadJob(project.id, {
      sourceVideoPath: req.file.path,
      title,
      formatId,
      captionStyle,
      captionMode,
      colorGrade,
      musicMood,
      removeSilences,
      injectBroll,
      brandName: blueprint.brand.name,
      brandHandle: blueprint.brand.handle,
      brandColors: blueprint.brand.colors,
      idempotencyKey: req.idempotencyKey || null
    });

    res.status(201).json({ ok: true, project: queued.project, jobId: queued.jobId, deduplicated: queued.deduplicated });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
