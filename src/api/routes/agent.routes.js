const express = require('express');
const { AppError, sendError } = require('../../contracts/errors');
const { getProjectById } = require('../../db/repositories/projectRepo');
const { editProjectBlueprint } = require('../../engine/editing');
const {
  buildSubtitles,
  buildProjectExport,
  ensureProjectArtifacts,
  listProjectArtifacts,
  importProjectPayload
} = require('../../engine/artifacts');
const {
  runProjectQa,
  generateContactSheetForProject
} = require('../../engine/qa');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const { getProjectCostsSummary } = require('../../db/repositories/metricsRepo');
const { normalizeCosts } = require('../../engine/artifacts');

const router = express.Router();

function requireProject(projectId) {
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, { status: 404 });
  }
  return project;
}

// ── Edição estruturada, validada e transacional ─────────────────────────────

router.post('/projects/:id/edit', requireApiKeyIfExternal, (req, res) => {
  try {
    const body = req.body || {};
    const result = editProjectBlueprint({
      projectId: req.params.id,
      operations: body.operations,
      dryRun: Boolean(body.dryRun || body.dry_run),
      validateOnly: Boolean(body.validateOnly || body.validate_only),
      expectedChecksum: body.expectedChecksum || body.expected_checksum || null,
      expectedUpdatedAt: body.expectedUpdatedAt || body.expected_updated_at || null,
      label: body.label || null,
      includeBlueprint: body.includeBlueprint !== false
    });
    res.json({
      ok: true,
      ...result,
      message: result.applied
        ? `Edição aplicada (${result.changesCount} alteração(ões)).`
        : (result.dryRun ? 'Dry-run concluído (nenhuma alteração foi salva).' : 'Validação concluída.')
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/validate', requireApiKeyIfExternal, (req, res) => {
  try {
    const body = req.body || {};
    const ops = Array.isArray(body.operations) ? body.operations : [];
    const result = editProjectBlueprint({
      projectId: req.params.id,
      operations: ops,
      validateOnly: true,
      expectedChecksum: body.expectedChecksum || null,
      expectedUpdatedAt: body.expectedUpdatedAt || null,
      includeBlueprint: body.includeBlueprint !== false
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

// ── QA Fechado, contact sheets e keyframes ──────────────────────────────────

router.get('/projects/:id/qa', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = requireProject(req.params.id);
    res.json({
      ok: true,
      projectId: project.id,
      renderQa: project.renderQa || null,
      visualQa: project.visualQa || null,
      blueprintChecksum: project.blueprintChecksum
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/qa', requireApiKeyIfExternal, async (req, res) => {
  try {
    const body = req.body || {};
    const qa = await runProjectQa({
      projectId: req.params.id,
      fileName: body.fileName || null,
      runVisualQa: Boolean(body.runVisualQa || body.visual),
      keyframes: Boolean(body.keyframes),
      save: body.save !== false,
      timeoutMs: Number(body.timeoutMs) || 180000
    });
    const project = body.save === false ? getProjectById(req.params.id) : getProjectById(req.params.id);
    res.json({ ok: true, qa, project });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/:id/contact-sheet', requireApiKeyIfExternal, async (req, res) => {
  try {
    const body = req.body || {};
    const result = await generateContactSheetForProject({
      projectId: req.params.id,
      fileName: body.fileName || null,
      timestamps: Array.isArray(body.timestamps) ? body.timestamps : null,
      keyframes: Boolean(body.keyframes),
      save: body.save !== false
    });
    const project = getProjectById(req.params.id);
    res.json({ ok: true, ...result, project });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

// ── Artefatos legíveis por máquina ──────────────────────────────────────────

router.get('/projects/:id/manifest', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = requireProject(req.params.id);
    const ensured = ensureProjectArtifacts(project, { write: true });
    res.json({
      ok: true,
      projectId: project.id,
      manifest: ensured.manifest,
      manifestSha256: ensured.manifestSha256,
      manifestUrl: ensured.manifestUrl,
      subtitles: ensured.subtitles
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/projects/:id/artifacts', requireApiKeyIfExternal, (req, res) => {
  try {
    const listing = listProjectArtifacts(req.params.id, { write: true });
    res.json({ ok: true, ...listing });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/projects/:id/subtitles.:ext', requireApiKeyIfExternal, (req, res) => {
  try {
    const ext = String(req.params.ext || 'srt').toLowerCase();
    if (!['srt', 'vtt'].includes(ext)) {
      throw new AppError('INVALID_ARGUMENTS', 'Formato de legenda não suportado. Use srt ou vtt.', { status: 400 });
    }
    const project = requireProject(req.params.id);
    const content = buildSubtitles(project, ext);
    res.setHeader('Content-Type', ext === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="subtitles.${ext}"`);
    }
    res.send(content);
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/projects/:id/costs', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = requireProject(req.params.id);
    const summary = getProjectCostsSummary(project.id);
    const costs = normalizeCosts(project.costs || {
      ...summary.totals,
      source: summary.totals.jobsTracked > 0 ? 'telemetry' : undefined,
      tracked: summary.totals.jobsTracked > 0
    });
    res.json({
      ok: true,
      projectId: project.id,
      currency: costs.currency,
      estimatedTotal: costs.estimatedTotal,
      costs,
      totals: summary.totals,
      jobs: summary.jobs.map(j => ({
        jobId: j.jobId,
        jobType: j.jobType,
        createdAt: j.createdAt,
        summary: j.metrics?.summary || null,
        costs: j.costs
      }))
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/projects/:id/export', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = requireProject(req.params.id);
    const exported = buildProjectExport(project);
    if (req.query.download === '1') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${project.id}-export.json"`);
      return res.send(JSON.stringify(exported, null, 2));
    }
    res.json({ ok: true, ...exported });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/projects/import', requireApiKeyIfExternal, (req, res) => {
  try {
    const body = req.body || {};
    const payload = body.export && typeof body.export === 'object' ? body.export : body;
    const overrides = {};
    for (const k of ['title', 'sourceImageUrl', 'webhookUrl', 'social360PackageId', 'clientId']) {
      if (body?.[k] !== undefined) overrides[k] = body[k];
      else if (body?.overrides?.[k] !== undefined) overrides[k] = body.overrides[k];
    }
    const result = importProjectPayload(payload, overrides);
    res.status(201).json({
      ok: true,
      project: result.project,
      warnings: result.warnings,
      droppedMedia: result.droppedMedia,
      sourceSchemaVersion: result.sourceSchemaVersion
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
