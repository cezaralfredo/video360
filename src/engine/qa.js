const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { AppError } = require('../contracts/errors');
const { resolveScaledFormatSpec } = require('../contracts/designTokens');
const { validateBlueprint } = require('../director/validation');
const { analyzeMediaQuality, runFfmpeg, probeMedia, getMediaDuration } = require('./ffmpeg');
const { getProjectDir } = require('./artifacts');
const { getProjectById, updateProject } = require('../db/repositories/projectRepo');
const { runVisualQaAudit } = require('../director/visualQa');
const { reviseVideoBlueprint } = require('../director');
const { applyRevisedBlueprint } = require('./editing');

/**
 * QA Fechado (Closed-Loop) do Video360 Studio:
 * - Preflight determinístico do Blueprint (schema, headlines, legendas, durações)
 * - Análise técnica do MP4 final: FFprobe + loudness (-14 LUFS) + silencedetect + blackdetect
 * - Contact sheet 2x2 (ou grade customizada) + keyframes
 * - Auditoria visual opcional (Vision LLM) e auto-heal estruturado como tool
 */

function chooseOutput(project, requestedFile = null) {
  const outputs = project?.outputs || [];
  if (outputs.length === 0) return null;
  if (requestedFile) {
    const found = outputs.find(o => o.fileName === requestedFile);
    if (!found) {
      throw new AppError('FILE_NOT_FOUND', `Output "${requestedFile}" não encontrado no projeto.`, {
        status: 404,
        details: { fileName: requestedFile, available: outputs.map(o => o.fileName) }
      });
    }
    return found;
  }
  return outputs.find(o => !o.isDraft) || outputs[0];
}

async function generateContactSheet(videoPath, outJpgPath, options = {}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new AppError('FILE_NOT_FOUND', `Arquivo de vídeo não encontrado: ${videoPath}`, { status: 404 });
  }
  const dur = (await getMediaDuration(videoPath)) || 10;
  let timestamps = Array.isArray(options.timestamps) && options.timestamps.length > 0
    ? options.timestamps.map(t => Number(t)).filter(t => Number.isFinite(t) && t >= 0)
    : null;
  if (!timestamps || timestamps.length === 0) {
    const count = Math.max(1, Math.min(12, Number(options.count) || 4));
    timestamps = Array.from({ length: count }, (_, i) => {
      const frac = count === 1 ? 0.5 : (0.08 + (i / (count - 1)) * 0.84);
      return Number(Math.max(0.05, Math.min(Math.max(0.1, dur - 0.05), dur * frac)).toFixed(2));
    });
  }
  timestamps = timestamps.slice(0, 12);
  const cols = Math.max(1, Math.min(4, Number(options.cols) || (timestamps.length <= 4 ? 2 : 4)));
  const rows = Math.max(1, Math.min(4, Number(options.rows) || Math.ceil(timestamps.length / cols)));
  const tileW = Math.max(120, Math.min(640, Number(options.tileWidth) || 480));
  const tileH = Math.max(120, Math.min(640, Number(options.tileHeight) || 480));

  const tmpDir = path.join(path.dirname(outJpgPath), `qa_frames_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(path.dirname(outJpgPath), { recursive: true });
  const buffers = [];
  try {
    for (let i = 0; i < timestamps.length; i++) {
      const fPath = path.join(tmpDir, `f_${i}.jpg`);
      try {
        await runFfmpeg([
          '-y',
          '-ss', String(timestamps[i]),
          '-i', videoPath,
          '-frames:v', '1',
          '-q:v', '3',
          fPath
        ], 45000);
      } catch (err) {
        if (err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT') throw err;
      }
      if (fs.existsSync(fPath)) {
        const resized = await sharp(fPath)
          .resize(tileW, tileH, { fit: 'contain', background: { r: 8, g: 12, b: 24, alpha: 1 } })
          .jpeg({ quality: 84 })
          .toBuffer();
        buffers.push({ buf: resized, timestampSec: timestamps[i] });
      }
    }
    if (buffers.length === 0) {
      throw new AppError('RENDER_FAILED', 'Não foi possível extrair frames do vídeo para o contact sheet.', { status: 500 });
    }
    const composites = buffers.map((b, idx) => ({
      input: b.buf,
      left: (idx % cols) * tileW,
      top: Math.floor(idx / cols) * tileH
    }));
    await sharp({
      create: {
        width: cols * tileW,
        height: rows * tileH,
        channels: 3,
        background: { r: 6, g: 9, b: 19 }
      }
    })
      .composite(composites)
      .jpeg({ quality: 86 })
      .toFile(outJpgPath);

    return {
      outJpgPath,
      framesCount: buffers.length,
      timestamps: buffers.map(b => b.timestampSec),
      cols,
      rows,
      width: cols * tileW,
      height: rows * tileH,
      durationSec: dur
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function extractKeyframes(videoPath, outDir, options = {}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new AppError('FILE_NOT_FOUND', `Arquivo de vídeo não encontrado: ${videoPath}`, { status: 404 });
  }
  const dur = (await getMediaDuration(videoPath)) || 10;
  let timestamps = Array.isArray(options.timestamps) && options.timestamps.length > 0
    ? options.timestamps.map(t => Number(t)).filter(t => Number.isFinite(t) && t >= 0)
    : [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map(f => Number((dur * f).toFixed(2)));
  timestamps = timestamps.slice(0, 12);
  fs.mkdirSync(outDir, { recursive: true });
  const frames = [];
  for (let i = 0; i < timestamps.length; i++) {
    const fileName = `keyframe_${String(i + 1).padStart(2, '0')}.jpg`;
    const outPath = path.join(outDir, fileName);
    try {
      await runFfmpeg([
        '-y',
        '-ss', String(timestamps[i]),
        '-i', videoPath,
        '-frames:v', '1',
        '-vf', 'scale=720:-2',
        '-q:v', '3',
        outPath
      ], 45000);
      if (fs.existsSync(outPath)) {
        frames.push({ fileName, path: outPath, timestampSec: timestamps[i], sizeBytes: fs.statSync(outPath).size });
      }
    } catch (err) {
      if (err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT') throw err;
    }
  }
  return { frames, durationSec: dur };
}

async function generateContactSheetForProject({ projectId, fileName = null, timestamps = null, keyframes = false, save = true }) {
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
  }
  const chosen = chooseOutput(project, fileName);
  if (!chosen) {
    throw new AppError('PROJECT_NOT_READY', 'Nenhum vídeo renderizado neste projeto. Renderize antes de gerar contact sheet.', { status: 400 });
  }
  const projDir = getProjectDir(project.id);
  const videoPath = path.join(projDir, path.basename(chosen.fileName));
  if (!fs.existsSync(videoPath)) {
    throw new AppError('FILE_NOT_FOUND', `MP4 não encontrado em disco: ${chosen.fileName}`, {
      status: 404,
      details: { fileName: chosen.fileName }
    });
  }
  const base = path.basename(chosen.fileName).replace(/\.mp4$/i, '');
  const sheetName = `contact_sheet_${base}.jpg`;
  const sheetPath = path.join(projDir, sheetName);
  const sheet = await generateContactSheet(videoPath, sheetPath, { timestamps });
  const contactSheet = {
    fileName: sheetName,
    url: `/api/projects/${project.id}/files/${encodeURIComponent(sheetName)}?t=${Date.now()}`,
    framesCount: sheet.framesCount,
    timestamps: sheet.timestamps,
    cols: sheet.cols,
    rows: sheet.rows,
    width: sheet.width,
    height: sheet.height,
    durationSec: sheet.durationSec
  };
  let extracted = null;
  if (keyframes) {
    const kf = await extractKeyframes(videoPath, projDir, { timestamps: sheet.timestamps });
    extracted = {
      frames: kf.frames
        .filter(f => path.basename(f.path) === f.fileName)
        .map(f => ({
          fileName: f.fileName,
          url: `/api/projects/${project.id}/files/${encodeURIComponent(f.fileName)}`,
          timestampSec: f.timestampSec,
          sizeBytes: f.sizeBytes
        }))
    };
  }
  if (save) {
    updateProject(project.id, p => ({
      ...p,
      renderQa: {
        ...(p.renderQa || {}),
        contactSheet,
        ...(extracted ? { keyframes: extracted.frames } : {})
      }
    }));
  }
  return { projectId: project.id, fileName: chosen.fileName, contactSheet, keyframes: extracted?.frames || null };
}

function summarizePreflight(validation) {
  return {
    ok: validation.ok,
    errors: validation.errors,
    warnings: validation.warnings.slice(0, 30),
    checks: validation.checks,
    stats: validation.stats
  };
}

function computeDeterministicScore(checks = []) {
  let score = 10;
  for (const c of checks) {
    if (c.status === 'fail') score -= 2.5;
    else if (c.status === 'warn') score -= 0.4;
  }
  return Number(Math.max(0, Math.min(10, score)).toFixed(1));
}

/**
 * Executa o QA completo (preflight + análise técnica + contact sheet + auditoria visual opcional).
 */
async function runProjectQa({
  projectId,
  fileName = null,
  runVisualQa = false,
  keyframes = false,
  save = true,
  timeoutMs = 180000
}) {
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
  }
  const preflightValidation = validateBlueprint(project.blueprint || {});
  const preflight = summarizePreflight(preflightValidation);
  const checks = [];
  const warnings = [];
  checks.push({
    id: 'preflight_blueprint',
    status: preflightValidation.ok ? 'pass' : 'fail',
    message: preflightValidation.ok
      ? `Preflight OK: ${preflightValidation.stats.scenesCount} cena(s), ~${preflightValidation.stats.totalDurationSec}s, ${preflightValidation.warnings.length} aviso(s).`
      : `Preflight encontrou ${preflightValidation.errors.length} erro(s) no Blueprint.`
  });
  for (const w of preflightValidation.warnings) warnings.push(`[preflight] ${w.message}`);

  const chosen = chooseOutput(project, fileName);
  if (!chosen) {
    const score = computeDeterministicScore(checks);
    const record = {
      ok: preflightValidation.ok,
      approved: preflightValidation.ok,
      hasRender: false,
      score,
      overallScore: score,
      checkedAt: new Date().toISOString(),
      fileName: null,
      durationSec: null,
      warnings: [...warnings, 'Nenhum vídeo renderizado para análise técnica.'],
      checks,
      preflight
    };
    if (save) updateProject(project.id, p => ({ ...p, renderQa: record }));
    return record;
  }

  const projDir = getProjectDir(project.id);
  const safeFile = path.basename(chosen.fileName);
  const videoPath = path.join(projDir, safeFile);
  if (!fs.existsSync(videoPath)) {
    throw new AppError('FILE_NOT_FOUND', `Arquivo MP4 não encontrado em disco: ${safeFile}`, {
      status: 404,
      details: { fileName: safeFile }
    });
  }

  const analysis = await analyzeMediaQuality(videoPath, { timeoutMs });
  for (const c of analysis.checks) checks.push(c);
  for (const w of analysis.warnings) warnings.push(w);

  const probe = analysis.probe;
  const expectedFormat = chosen.format && !String(chosen.format).startsWith('Hook')
    ? chosen.format
    : ((project.blueprint?.formats || ['9:16'])[0] || '9:16');
  const quality = chosen.quality || (chosen.isDraft ? 'draft' : 'final');
  const formatSpec = resolveScaledFormatSpec(expectedFormat, quality);
  const width = probe.video?.width || chosen.width || null;
  const height = probe.video?.height || chosen.height || null;
  const resolutionOk = width === formatSpec.width && height === formatSpec.height;
  checks.push({
    id: 'video_resolution',
    status: resolutionOk ? 'pass' : 'warn',
    message: resolutionOk
      ? `Resolução ${width}x${height} compatível com ${expectedFormat} (${quality}).`
      : `Resolução real ${width}x${height} difere do esperado ${formatSpec.width}x${formatSpec.height} (${expectedFormat}/${quality}).`,
    measured: { width, height },
    expected: { width: formatSpec.width, height: formatSpec.height }
  });
  if (!resolutionOk) warnings.push(`Resolução ${width}x${height} difere de ${formatSpec.width}x${formatSpec.height}.`);

  const metaDuration = Number(project.totalDurationSec) || Number(chosen.durationSec) || null;
  const realDuration = Number(probe.durationSec) || 0;
  if (metaDuration) {
    const diff = Math.abs(realDuration - metaDuration);
    const durationOk = diff <= Math.max(0.75, metaDuration * 0.05);
    checks.push({
      id: 'duration_matches_metadata',
      status: durationOk ? 'pass' : 'warn',
      message: durationOk
        ? `Duração real ${realDuration.toFixed(2)}s confere com metadados (${metaDuration.toFixed(2)}s).`
        : `Duração real ${realDuration.toFixed(2)}s difere dos metadados (${metaDuration.toFixed(2)}s).`,
      measured: realDuration,
      expected: metaDuration
    });
    if (!durationOk) warnings.push(`Duração real ${realDuration.toFixed(2)}s difere dos metadados (${metaDuration.toFixed(2)}s).`);
  }

  const estimatedTotal = Number(preflightValidation.stats.totalDurationSec) || 0;
  if (estimatedTotal > 0) {
    const diff = Math.abs(realDuration - estimatedTotal);
    const ok = diff <= Math.max(3, estimatedTotal * 0.25);
    checks.push({
      id: 'duration_matches_script',
      status: ok ? 'pass' : 'warn',
      message: ok
        ? `Duração real ${realDuration.toFixed(1)}s próxima do roteiro estimado (${estimatedTotal.toFixed(1)}s).`
        : `Duração real ${realDuration.toFixed(1)}s distante do roteiro estimado (${estimatedTotal.toFixed(1)}s).`,
      measured: Number(realDuration.toFixed(2)),
      expected: estimatedTotal
    });
    if (!ok) warnings.push(`Duração real ${realDuration.toFixed(1)}s distante do estimado ${estimatedTotal.toFixed(1)}s.`);
  }

  // Contact sheet
  const base = safeFile.replace(/\.mp4$/i, '');
  const sheetName = `contact_sheet_${base}.jpg`;
  const sheetPath = path.join(projDir, sheetName);
  let contactSheet = null;
  try {
    const sheet = await generateContactSheet(videoPath, sheetPath, {});
    contactSheet = {
      fileName: sheetName,
      url: `/api/projects/${project.id}/files/${encodeURIComponent(sheetName)}?t=${Date.now()}`,
      framesCount: sheet.framesCount,
      timestamps: sheet.timestamps,
      width: sheet.width,
      height: sheet.height
    };
  } catch (err) {
    if (err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT') throw err;
    warnings.push(`Contact sheet indisponível: ${err.message}`);
  }

  let extractedKeyframes = null;
  if (keyframes) {
    try {
      const kf = await extractKeyframes(videoPath, projDir, {});
      extractedKeyframes = kf.frames.map(f => ({
        fileName: f.fileName,
        url: `/api/projects/${project.id}/files/${encodeURIComponent(f.fileName)}`,
        timestampSec: f.timestampSec,
        sizeBytes: f.sizeBytes
      }));
    } catch (err) {
      if (err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT') throw err;
      warnings.push(`Keyframes indisponíveis: ${err.message}`);
    }
  }

  // Auditoria visual (Vision LLM) opcional
  let visualQa = project.visualQa || null;
  if (runVisualQa) {
    const sbName = `storyboard_${base}.jpg`;
    const sbPath = path.join(projDir, sbName);
    const qa = await runVisualQaAudit({
      videoPath,
      storyboardOutPath: sbPath,
      projectTitle: project.title
    });
    visualQa = {
      ...qa,
      fileName: safeFile,
      storyboardUrl: `/api/projects/${project.id}/files/${encodeURIComponent(sbName)}?t=${Date.now()}`
    };
    checks.push({
      id: 'visual_qa',
      status: qa.approved && Number(qa.overallScore) >= 8 ? 'pass' : 'warn',
      message: `QA Visual (${qa.engine}): ★ ${qa.overallScore}/10 — ${qa.approved ? 'aprovado' : 'revisar'}.`,
      measured: qa.overallScore
    });
    if ((qa.issues || []).length > 0) {
      for (const issue of qa.issues.slice(0, 5)) warnings.push(`[visual] ${issue}`);
    }
  }

  const deterministicScore = computeDeterministicScore(checks);
  const visualScore = visualQa && Number.isFinite(Number(visualQa.overallScore))
    ? Number(visualQa.overallScore)
    : null;
  const overallScore = visualScore !== null
    ? Number(((deterministicScore * 0.6) + (visualScore * 0.4)).toFixed(1))
    : deterministicScore;
  const hasFail = checks.some(c => c.status === 'fail');
  const approved = !hasFail && overallScore >= 6.5;

  const record = {
    ok: !hasFail,
    approved,
    hasRender: true,
    score: deterministicScore,
    overallScore,
    checkedAt: new Date().toISOString(),
    projectId: project.id,
    fileName: safeFile,
    format: expectedFormat,
    quality,
    durationSec: realDuration,
    sizeBytes: probe.sizeBytes,
    probe: {
      durationSec: probe.durationSec,
      sizeBytes: probe.sizeBytes,
      bitrate: probe.bitrate,
      formatName: probe.formatName,
      hasVideo: probe.hasVideo,
      hasAudio: probe.hasAudio,
      video: probe.video,
      audio: probe.audio
    },
    audio: analysis.audio,
    video: analysis.video,
    checks,
    warnings,
    contactSheet,
    keyframes: extractedKeyframes,
    preflight,
    visualQa: visualQa ? {
      engine: visualQa.engine || null,
      overallScore: visualQa.overallScore ?? null,
      approved: visualQa.approved ?? null,
      issues: visualQa.issues || [],
      storyboardUrl: visualQa.storyboardUrl || null
    } : null
  };

  if (save) {
    updateProject(project.id, p => ({
      ...p,
      renderQa: record,
      ...(runVisualQa && visualQa ? { visualQa } : {})
    }));
  }
  return record;
}

async function probeMediaTool({ filePath, projectId, fileName }) {
  let resolved = filePath;
  if (!resolved && projectId) {
    const project = getProjectById(projectId);
    if (!project) {
      throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
    }
    const chosen = chooseOutput(project, fileName);
    if (!chosen) {
      throw new AppError('PROJECT_NOT_READY', 'Nenhum output renderizado no projeto para sondar.', { status: 400 });
    }
    resolved = path.join(getProjectDir(project.id), path.basename(chosen.fileName));
  }
  if (!resolved) {
    throw new AppError('INVALID_ARGUMENTS', 'Informe filePath ou projectId (+ fileName opcional).', { status: 400 });
  }
  return probeMedia(resolved);
}

function buildAutoHealInstruction(project, customPrompt = '') {
  const direct = String(customPrompt || '').trim();
  if (direct) return direct;
  const qa = project.visualQa || {};
  const rq = project.renderQa || {};
  const issues = [
    ...(qa.issues || []),
    ...((rq.warnings || []).map(w => String(w).replace(/^\[preflight\]\s*/i, '')))
  ].filter(Boolean);
  const uniqueIssues = [...new Set(issues)].slice(0, 8);
  const issuesText = uniqueIssues.join('; ');
  const parts = [
    qa.recommendedFixPrompt || '',
    issuesText ? `Corrija os seguintes pontos: ${issuesText}` : '',
    'Mantenha as cenas e assets existentes; encurte manchetes longas, melhore contraste/visualQuery e respeite as safe zones.'
  ].filter(Boolean);
  return parts.join('. ');
}

async function runAutoHealEdit(projectId, options = {}) {
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
  }
  const instruction = buildAutoHealInstruction(project, options.fixPrompt || '');
  const rev = await reviseVideoBlueprint(project.blueprint, instruction);
  if (!rev?.blueprint) {
    throw new AppError('RENDER_FAILED', 'Agente Diretor não conseguiu gerar correção para o Blueprint.', {
      status: 500,
      retryable: true
    });
  }
  const applied = applyRevisedBlueprint({
    project,
    blueprint: rev.blueprint,
    instruction: instruction,
    reply: rev.reply,
    engine: rev.engine,
    dryRun: Boolean(options.dryRun),
    expectedChecksum: options.expectedChecksum || null,
    expectedUpdatedAt: options.expectedUpdatedAt || null,
    label: '🤖 Auto-Correção QA',
    includeBlueprint: Boolean(options.dryRun)
  });
  return {
    reply: rev.reply,
    engine: rev.engine,
    instruction,
    changes: applied.changes,
    applied: applied.applied,
    valid: applied.valid,
    validation: applied.validation,
    project: applied.project,
    dryRun: Boolean(options.dryRun),
    proposedBlueprint: applied.proposedBlueprint
  };
}

module.exports = {
  chooseOutput,
  generateContactSheet,
  extractKeyframes,
  generateContactSheetForProject,
  runProjectQa,
  probeMediaTool,
  buildAutoHealInstruction,
  runAutoHealEdit
};
