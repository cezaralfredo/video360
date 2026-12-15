const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { DATA_DIR } = require('../db');
const {
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  updateProjectProgressFast,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion,
  deleteProjectRecord
} = require('../db/repositories/projectRepo');
const {
  enqueuePersistentJob,
  claimNextQueuedJob,
  completePersistentJob,
  failPersistentJob,
  recoverJobsOnStartup
} = require('../db/repositories/jobRepo');
const { renderVideoProject } = require('./renderer');
const { runAutoClipPipeline } = require('../media/autoClipper');
const { runTalkingHeadPipeline } = require('../media/talkingHead');
const { generateCtrThumbnailsForProject } = require('../media/thumbnailEngine');
const { runVisualQaAudit } = require('../director/visualQa');
const { reviseVideoBlueprint } = require('../director');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'output');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const progressBus = new EventEmitter();
progressBus.setMaxListeners(120);

let isWorkerRunning = false;

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function emitProjectEvent(projectId, eventName, payload) {
  progressBus.emit(`project:${projectId}`, { event: eventName, data: payload });
}

function emitAndStoreProgress(projectId, prog) {
  updateProjectProgressFast(projectId, prog);
  emitProjectEvent(projectId, 'progress', prog);
}

function recoverStaleJobsOnStartup() {
  try {
    const rec = recoverJobsOnStartup();
    if (rec.requeued > 0 || rec.failed > 0) {
      console.log(`♻️ [JobQueue SQLite] Recuperação concluída: ${rec.requeued} re-enfileirado(s), ${rec.failed} encerrado(s).`);
    }
    if (rec.pendingCount > 0) {
      setImmediate(processNextJob);
    }
  } catch (err) {
    console.warn('[JobQueue SQLite] Falha ao recuperar fila na inicialização:', err.message);
  }
}

function deleteProject(id) {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const removed = deleteProjectRecord(id);
  if (!removed) return false;

  if (safeId) {
    const projDir = path.join(OUTPUT_DIR, safeId);
    if (fs.existsSync(projDir)) {
      try { fs.rmSync(projDir, { recursive: true, force: true }); } catch {}
    }
    const uploadDir = path.join(DATA_DIR, 'uploads', 'projects', safeId);
    if (fs.existsSync(uploadDir)) {
      try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch {}
    }
  }
  return true;
}

async function downloadSourceImageIfNeeded(sourceImageUrl, projDir) {
  if (!sourceImageUrl || !sourceImageUrl.startsWith('http')) return null;
  try {
    const res = await fetch(sourceImageUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500) return null;
    const dest = path.join(projDir, 'source_cover.jpg');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(dest, buf);
    return dest;
  } catch {
    return null;
  }
}

async function notifyCompletionWebhook(project) {
  if (!project.webhookUrl || !project.webhookUrl.startsWith('http')) return;
  const baseUrl = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3002}`).replace(/\/+$/, '');
  const fullOutputs = (project.outputs || []).map(o => ({
    ...o,
    absoluteUrl: `${baseUrl}${o.url}`,
    absoluteThumbUrl: o.thumbUrl ? `${baseUrl}${o.thumbUrl}` : null
  }));
  const primary = fullOutputs.find(o => o.format === '9:16') || fullOutputs[0] || null;

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.SOCIAL360_API_TOKEN) {
      headers['Authorization'] = `Bearer ${process.env.SOCIAL360_API_TOKEN}`;
    }
    if (process.env.VIDEO360_API_KEY) {
      headers['X-Video360-Key'] = process.env.VIDEO360_API_KEY;
    }

    await fetch(project.webhookUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers,
      body: JSON.stringify({
        event: 'video.rendered',
        projectId: project.id,
        social360PackageId: project.social360PackageId,
        clientId: project.clientId,
        title: project.title,
        primaryVideoUrl: primary?.absoluteUrl || null,
        outputs: fullOutputs,
        renderedAt: new Date().toISOString()
      })
    });
    console.log(`📡 [Webhook] Notificação enviada para ${project.webhookUrl}`);
  } catch (err) {
    console.warn(`⚠️ [Webhook] Falha ao notificar ${project.webhookUrl}: ${err.message}`);
  }
}

function enqueueRenderJob(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');

  const prog = { percent: 3, stage: 'queued', message: 'Na fila de renderização...' };
  updateProject(projectId, p => ({ ...p, status: 'queued', error: null, progress: prog }));
  emitProjectEvent(projectId, 'progress', prog);

  enqueuePersistentJob(projectId, 'render', options);
  setImmediate(processNextJob);
  return getProjectById(projectId);
}

function enqueueAutoClipJob(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');

  const prog = { percent: 4, stage: 'queued', message: '✂️ Vídeo na fila do Auto-Clipper (Whisper + Jev)...' };
  updateProject(projectId, p => ({ ...p, status: 'queued', error: null, progress: prog }));
  emitProjectEvent(projectId, 'progress', prog);

  enqueuePersistentJob(projectId, 'autoclip', options);
  setImmediate(processNextJob);
  return getProjectById(projectId);
}

function enqueueTalkingHeadJob(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');

  const prog = { percent: 4, stage: 'queued', message: '🎙️ Talking Head na fila (Jump Cuts + B-Roll IA + Karaokê)...' };
  updateProject(projectId, p => ({ ...p, status: 'queued', error: null, progress: prog }));
  emitProjectEvent(projectId, 'progress', prog);

  enqueuePersistentJob(projectId, 'talking_head', options);
  setImmediate(processNextJob);
  return getProjectById(projectId);
}

function enqueueAbHooksRenderJob(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');

  const prog = { percent: 3, stage: 'queued', message: '🎯 Fábrica A/B na fila (3 variações de Gancho)...' };
  updateProject(projectId, p => ({ ...p, status: 'queued', error: null, progress: prog }));
  emitProjectEvent(projectId, 'progress', prog);

  enqueuePersistentJob(projectId, 'ab_hooks', options);
  setImmediate(processNextJob);
  return getProjectById(projectId);
}

async function processNextJob() {
  if (isWorkerRunning) return;
  const job = claimNextQueuedJob();
  if (!job) return;

  isWorkerRunning = true;
  const { id: jobId, type = 'render', projectId, options = {} } = job;

  try {
    const project = getProjectById(projectId);
    if (!project) {
      completePersistentJob(jobId);
      return;
    }

    const projDir = path.join(OUTPUT_DIR, projectId);
    fs.mkdirSync(projDir, { recursive: true });

    if (type === 'autoclip') {
      updateProject(projectId, p => ({
        ...p,
        status: 'rendering',
        progress: { percent: 6, stage: 'starting', message: '✂️ Iniciando motor de Auto-Clipping (OpusClip)...' }
      }));

      const result = await runAutoClipPipeline({
        projectId,
        sourceVideoPath: options.sourceVideoPath,
        outputDir: projDir,
        maxClips: options.maxClips || 3,
        targetDurationSec: options.targetDurationSec || 35,
        formatId: options.formatId || '9:16',
        captionStyle: options.captionStyle || 'hormozi-bold',
        removeSilences: options.removeSilences !== false,
        brandName: options.brandName || project.blueprint?.brand?.name,
        brandHandle: options.brandHandle || project.blueprint?.brand?.handle,
        brandColors: options.brandColors || project.blueprint?.brand?.colors,
        onProgress: (prog) => emitAndStoreProgress(projectId, prog)
      });

      const finished = updateProject(projectId, p => ({
        ...p,
        status: 'completed',
        outputs: result.outputs,
        autoClipMeta: {
          transcriptProvider: result.transcriptProvider,
          clipsCount: result.clipsCount,
          clips: result.clipsMeta
        },
        progress: { percent: 100, stage: 'completed', message: `✂️ ${result.clipsCount} corte(s) viral(is) gerado(s)!` },
        error: null
      }));

      completePersistentJob(jobId);
      emitProjectEvent(projectId, 'done', { project: finished, quality: 'autoclip' });
      return;
    }

    if (type === 'talking_head') {
      updateProject(projectId, p => ({
        ...p,
        status: 'rendering',
        progress: { percent: 6, stage: 'starting', message: '🎙️ Iniciando pós-produção Talking Head + B-Roll IA...' }
      }));

      const result = await runTalkingHeadPipeline({
        projectId,
        sourceVideoPath: options.sourceVideoPath,
        outputDir: projDir,
        title: options.title || project.title,
        formatId: options.formatId || '9:16',
        captionStyle: options.captionStyle || 'hormozi-bold',
        captionMode: options.captionMode || 'karaoke',
        colorGrade: options.colorGrade || 'clean-corporate',
        musicMood: options.musicMood || 'corporate-modern',
        removeSilences: options.removeSilences !== false,
        injectBroll: options.injectBroll !== false,
        brandName: options.brandName || project.blueprint?.brand?.name,
        brandHandle: options.brandHandle || project.blueprint?.brand?.handle,
        brandColors: options.brandColors || project.blueprint?.brand?.colors,
        onProgress: (prog) => emitAndStoreProgress(projectId, prog)
      });

      let ctrThumbnails = null;
      try {
        const tmpProj = { ...project, outputs: result.outputs };
        ctrThumbnails = await generateCtrThumbnailsForProject(tmpProj, projDir);
      } catch {}

      const finished = updateProject(projectId, p => ({
        ...p,
        status: 'completed',
        outputs: result.outputs,
        ctrThumbnails: ctrThumbnails || p.ctrThumbnails,
        totalDurationSec: result.totalDurationSec,
        talkingHeadMeta: {
          savedSeconds: result.savedSeconds,
          cutawaysCount: result.cutawaysCount,
          transcriptProvider: result.transcriptProvider
        },
        progress: {
          percent: 100,
          stage: 'completed',
          message: `🎙️ Talking Head pronto! (${result.cutawaysCount} cutaway(s) B-Roll${result.savedSeconds > 0 ? ` · ${result.savedSeconds}s de silêncio removidos` : ''})`
        },
        error: null
      }));

      completePersistentJob(jobId);
      emitProjectEvent(projectId, 'done', { project: finished, quality: 'talking_head' });
      await notifyCompletionWebhook(finished);
      return;
    }

    if (type === 'ab_hooks') {
      const hooks = Array.isArray(project.abHooks) ? project.abHooks.slice(0, 3) : [];
      if (hooks.length === 0) throw new Error('Gere os 3 ganchos A/B antes de renderizar o lote.');

      const quality = options.quality === 'final' ? 'final' : 'hd720';
      const primaryFmt = (project.blueprint?.formats || ['9:16'])[0] || '9:16';
      const fmtSlug = primaryFmt.replace(':', 'x');
      const sourceImagePath = options.sourceImagePath || await downloadSourceImageIfNeeded(project.sourceImageUrl, projDir);
      const abOutputs = [];

      updateProject(projectId, p => ({
        ...p,
        status: 'rendering',
        progress: { percent: 5, stage: 'ab_hooks', message: `🎯 Fábrica A/B: preparando 3 variações (${primaryFmt} · ${quality === 'final' ? '1080p' : '720p'})...` }
      }));

      for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
        const hk = hooks[hIdx];
        const variantBp = cloneJson(project.blueprint);
        variantBp.formats = [primaryFmt];
        if (variantBp.scenes?.[0]) {
          variantBp.scenes[0] = {
            ...variantBp.scenes[0],
            badge: hk.badge || `GANCHO ${hk.id}`,
            headline: hk.headline,
            narration: hk.narration,
            visualQuery: hk.visualQuery || variantBp.scenes[0].visualQuery,
            cameraMotion: hk.cameraMotion || 'zoom-in'
          };
        }

        const subDir = path.join(projDir, `ab_tmp_${hk.id}`);
        fs.mkdirSync(subDir, { recursive: true });

        const resV = await renderVideoProject({
          projectId,
          blueprint: variantBp,
          outputDir: subDir,
          sourceImagePath,
          useAiVisuals: true,
          quality,
          onProgress: (prog) => {
            const overall = Math.min(98, Math.round(((hIdx + (prog.percent || 0) / 100) / hooks.length) * 95));
            emitAndStoreProgress(projectId, {
              percent: overall,
              stage: 'ab_hooks',
              message: `🎯 Gancho ${hk.id} (${hIdx + 1}/${hooks.length} · ${hk.angle}): ${prog.message}`
            });
          }
        });

        const vOut = resV.outputs?.[0];
        if (vOut) {
          const finalName = `ab_hook_${hk.id}_${fmtSlug}.mp4`;
          const finalDest = path.join(projDir, finalName);
          fs.renameSync(path.join(subDir, vOut.fileName), finalDest);

          let finalThumbName = null;
          if (vOut.thumbName && fs.existsSync(path.join(subDir, vOut.thumbName))) {
            finalThumbName = `thumb_ab_${hk.id}_${fmtSlug}.jpg`;
            fs.renameSync(path.join(subDir, vOut.thumbName), path.join(projDir, finalThumbName));
          }

          abOutputs.push({
            ...vOut,
            format: `Hook ${hk.id} (${primaryFmt})`,
            abVariant: hk.id,
            abAngle: hk.angle,
            name: `🎯 Gancho ${hk.id} — ${hk.angle}`,
            fileName: finalName,
            url: `/api/projects/${projectId}/files/${finalName}`,
            thumbName: finalThumbName,
            thumbUrl: finalThumbName ? `/api/projects/${projectId}/files/${finalThumbName}` : null
          });
        }
        try { fs.rmSync(subDir, { recursive: true, force: true }); } catch {}
      }

      const finished = updateProject(projectId, p => ({
        ...p,
        status: 'completed',
        outputs: [...abOutputs, ...(p.outputs || []).filter(o => !o.abVariant && !o.isDraft)],
        progress: { percent: 100, stage: 'completed', message: `🎯 ${abOutputs.length} vídeos A/B (Ganchos A, B e C) renderizados!` },
        error: null
      }));

      completePersistentJob(jobId);
      emitProjectEvent(projectId, 'done', { project: finished, quality: 'ab_hooks' });
      return;
    }

    // Job padrão: 'render'
    updateProject(projectId, p => ({
      ...p,
      status: 'rendering',
      progress: { percent: 5, stage: 'starting', message: 'Iniciando motor de renderização...' }
    }));

    const sourceImagePath = options.sourceImagePath || await downloadSourceImageIfNeeded(project.sourceImageUrl, projDir);
    const quality = ['draft', 'hd720', 'final'].includes(options.quality) ? options.quality : 'final';
    const wantAutoHeal = quality !== 'draft' && Boolean(options.autoHeal);
    const wantPostQa = quality !== 'draft' && (wantAutoHeal || Boolean(options.runPostQa));
    const minQaScore = Math.max(5, Math.min(9.5, Number(options.minQaScore) || 8.0));

    let activeBlueprint = project.blueprint;
    let result = await renderVideoProject({
      projectId,
      blueprint: activeBlueprint,
      outputDir: projDir,
      sourceImagePath,
      useAiVisuals: options.useAiVisuals !== false,
      quality,
      onProgress: (prog) => {
        const scaledPct = wantPostQa ? Math.min(86, Math.round((prog.percent || 0) * 0.86)) : prog.percent;
        emitAndStoreProgress(projectId, { ...prog, percent: scaledPct });
      }
    });

    let visualQaResult = null;
    if (wantPostQa && Array.isArray(result.outputs) && result.outputs.length > 0) {
      const primaryOut = result.outputs.find(o => o.format === '9:16') || result.outputs[0];
      const primaryMp4Path = path.join(projDir, primaryOut.fileName);

      if (fs.existsSync(primaryMp4Path)) {
        emitAndStoreProgress(projectId, {
          percent: 89,
          stage: 'visual_qa',
          message: wantAutoHeal
            ? `🤖 Piloto Automático: auditando qualidade visual (meta ★ ${minQaScore}/10)...`
            : '👁️ Atualizando Auto-QA Visual pós-correção...'
        });

        const sbName = `storyboard_qa_${Date.now()}.jpg`;
        const sbPath = path.join(projDir, sbName);
        const qa = await runVisualQaAudit({
          videoPath: primaryMp4Path,
          storyboardOutPath: sbPath,
          projectTitle: project.title
        });

        visualQaResult = {
          ...qa,
          fileName: primaryOut.fileName,
          storyboardUrl: `/api/projects/${projectId}/files/${sbName}`,
          autoHeal: options.initialQaScore
            ? { status: 'healed', initialScore: options.initialQaScore, finalScore: qa.overallScore }
            : { status: 'approved_first_pass', initialScore: qa.overallScore, finalScore: qa.overallScore }
        };

        const isRealVision = !String(qa.engine || '').startsWith('storyboard-');
        const needsHeal = wantAutoHeal && isRealVision && (qa.overallScore < minQaScore || qa.approved === false);

        if (needsHeal) {
          const initialScore = qa.overallScore;
          const issuesText = (qa.issues || []).filter(Boolean).join('; ');
          const fixInstruction = [
            qa.recommendedFixPrompt || '',
            issuesText ? `Corrija os seguintes pontos do QA Visual: ${issuesText}` : ''
          ].filter(Boolean).join('. ') || 'Melhore contraste, encurte manchetes longas para evitar corte nas bordas e melhore a aderência visual das cenas.';

          const healProg = {
            percent: 91,
            stage: 'auto_healing',
            message: `🤖 Auto-QA deu ★ ${initialScore}/10 — Agente Diretor corrigindo Blueprint e re-renderizando...`
          };
          updateProject(projectId, p => ({ ...p, visualQa: visualQaResult, progress: healProg }));
          emitProjectEvent(projectId, 'progress', healProg);

          try {
            const rev = await reviseVideoBlueprint(activeBlueprint, fixInstruction);
            if (rev?.blueprint) {
              activeBlueprint = rev.blueprint;
              const nowIso = new Date().toISOString();
              updateProject(projectId, p => {
                const hist = appendBlueprintHistory(p, activeBlueprint, `🤖 Auto-Correção QA (★${initialScore})`);
                return {
                  ...p,
                  title: activeBlueprint.projectTitle || p.title,
                  blueprint: activeBlueprint,
                  ...hist,
                  chatHistory: [
                    ...(p.chatHistory || []),
                    { role: 'director', text: `🤖 [Piloto Automático · Auto-QA ★${initialScore}/10] Detectei pontos de melhoria e apliquei correção automática: ${rev.reply}`, at: nowIso }
                  ]
                };
              });

              result = await renderVideoProject({
                projectId,
                blueprint: activeBlueprint,
                outputDir: projDir,
                sourceImagePath,
                useAiVisuals: options.useAiVisuals !== false,
                quality,
                onProgress: (prog) => {
                  const pct2 = Math.min(95, 50 + Math.round((prog.percent || 0) * 0.45));
                  emitAndStoreProgress(projectId, { ...prog, percent: pct2, message: `🤖 [Auto-Correção] ${prog.message}` });
                }
              });

              const healedOut = result.outputs.find(o => o.format === '9:16') || result.outputs[0];
              const healedMp4 = healedOut ? path.join(projDir, healedOut.fileName) : null;
              if (healedMp4 && fs.existsSync(healedMp4)) {
                const sb2Name = `storyboard_qa_healed_${Date.now()}.jpg`;
                const sb2Path = path.join(projDir, sb2Name);
                const qa2 = await runVisualQaAudit({
                  videoPath: healedMp4,
                  storyboardOutPath: sb2Path,
                  projectTitle: activeBlueprint.projectTitle || project.title
                });
                visualQaResult = {
                  ...qa2,
                  fileName: healedOut.fileName,
                  storyboardUrl: `/api/projects/${projectId}/files/${sb2Name}`,
                  autoHeal: {
                    status: 'healed',
                    initialScore,
                    finalScore: qa2.overallScore,
                    fixApplied: rev.reply
                  }
                };
              }
            }
          } catch (healErr) {
            console.warn(`⚠️ [Self-Healing QA] Falha na auto-correção (${healErr.message}), mantendo 1º render.`);
            visualQaResult.autoHeal = { status: 'heal_skipped', initialScore, finalScore: initialScore, error: healErr.message };
          }
        }
      }
    }

    const finished = updateProject(projectId, p => {
      let nextOutputs;
      if (quality === 'draft') {
        const finals = (p.outputs || []).filter(o => !o.isDraft);
        nextOutputs = [...result.outputs, ...finals];
      } else {
        nextOutputs = result.outputs;
      }
      const ah = visualQaResult?.autoHeal;
      let doneMsg = quality === 'draft'
        ? '⚡ Preview Rápido 480p pronto!'
        : (quality === 'hd720' ? '⚡ Render Rápido 720p HD concluído!' : '🚀 Renderização Full HD 1080p concluída!');
      if (ah?.status === 'healed') {
        doneMsg = `🤖 Auto-Correção concluída! QA Visual: ★${ah.initialScore} → ★${ah.finalScore}/10`;
      } else if (wantAutoHeal && visualQaResult) {
        doneMsg = `🤖 Piloto Automático aprovou (★${visualQaResult.overallScore}/10)!`;
      }
      return {
        ...p,
        status: 'completed',
        outputs: nextOutputs,
        sceneMediaMeta: result.sceneMediaMeta || p.sceneMediaMeta || null,
        visualQa: visualQaResult || p.visualQa,
        totalDurationSec: result.totalDurationSec,
        progress: { percent: 100, stage: 'completed', message: doneMsg },
        error: null
      };
    });

    completePersistentJob(jobId);
    emitProjectEvent(projectId, 'done', { project: finished, quality, autoHealed: visualQaResult?.autoHeal?.status === 'healed' });
    if (quality === 'final' || quality === 'hd720') {
      await notifyCompletionWebhook(finished);
    }
  } catch (err) {
    console.error(`❌ [Render Worker] Erro no projeto ${projectId}:`, err.message);
    failPersistentJob(jobId, err.message);
    const failed = updateProject(projectId, p => ({
      ...p,
      status: 'error',
      error: err.message,
      progress: { percent: 0, stage: 'error', message: err.message }
    }));
    emitProjectEvent(projectId, 'render_failed', { error: err.message, project: failed });
    emitProjectEvent(projectId, 'error', { error: err.message, project: failed });
  } finally {
    isWorkerRunning = false;
    setImmediate(processNextJob);
  }
}

module.exports = {
  OUTPUT_DIR,
  progressBus,
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  deleteProject,
  enqueueRenderJob,
  enqueueAutoClipJob,
  enqueueTalkingHeadJob,
  enqueueAbHooksRenderJob,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion,
  recoverStaleJobsOnStartup
};
