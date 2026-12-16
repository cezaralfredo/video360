const express = require('express');
const { AppError, sendError } = require('../../contracts/errors');
const {
  listJobs,
  getJob,
  getJobWithProject,
  cancelJob,
  retryJob,
  getActiveJob,
  getJobCounts,
  getProjectById
} = require('../../engine/jobQueue');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const { getJobMetrics, getProjectCostsSummary, listJobMetrics } = require('../../db/repositories/metricsRepo');
const { normalizeCosts } = require('../../engine/artifacts');

const router = express.Router();

router.get('/jobs', requireApiKeyIfExternal, (req, res) => {
  const result = listJobs({
    projectId: req.query.projectId ? String(req.query.projectId) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    type: req.query.type ? String(req.query.type) : undefined,
    limit: Number(req.query.limit) || 20,
    offset: Number(req.query.offset) || 0,
    includeEvents: req.query.includeEvents === 'true'
  });
  res.json({
    ok: true,
    ...result,
    counts: getJobCounts(),
    activeJob: getActiveJob()
  });
});

router.get('/jobs/active', requireApiKeyIfExternal, (req, res) => {
  res.json({
    ok: true,
    job: getActiveJob(),
    counts: getJobCounts()
  });
});

router.get('/jobs/metrics', requireApiKeyIfExternal, (req, res) => {
  try {
    const items = listJobMetrics({
      projectId: req.query.projectId ? String(req.query.projectId) : undefined,
      jobType: req.query.type ? String(req.query.type) : undefined,
      limit: Number(req.query.limit) || 50
    });
    res.json({ ok: true, count: items.length, items });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/jobs/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const found = getJobWithProject(req.params.id);
    if (!found) {
      throw new AppError('JOB_NOT_FOUND', `Job "${req.params.id}" não encontrado.`, { status: 404 });
    }
    const metricRow = getJobMetrics(req.params.id);
    res.json({
      ok: true,
      ...found,
      metrics: metricRow?.metrics || null,
      costs: metricRow?.costs || null
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/jobs/:id/metrics', requireApiKeyIfExternal, (req, res) => {
  try {
    const job = getJob(req.params.id);
    if (!job) {
      throw new AppError('JOB_NOT_FOUND', `Job "${req.params.id}" não encontrado.`, { status: 404 });
    }
    const metricRow = getJobMetrics(req.params.id);
    res.json({
      ok: true,
      jobId: job.id,
      projectId: job.projectId,
      type: job.type,
      status: job.status,
      tracked: Boolean(metricRow),
      metrics: metricRow?.metrics || null,
      costs: metricRow?.costs || null
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/jobs/:id/cancel', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = cancelJob(req.params.id, { reason: req.body?.reason || null });
    if (!result.cancelled) {
      throw new AppError('JOB_NOT_CANCELLABLE', result.reason || 'Job não pode ser cancelado no estado atual.', {
        status: 409,
        details: { jobId: req.params.id, status: result.job?.status || null }
      });
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/jobs/:id/retry', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = retryJob(req.params.id, {
      idempotencyKey: req.idempotencyKey || req.body?.idempotencyKey || null,
      priority: req.body?.priority,
      timeoutSec: req.body?.timeoutSec
    });
    res.json({
      ok: true,
      jobId: result.jobId,
      job: result.job,
      project: result.project,
      retriedFrom: result.retriedFrom,
      deduplicated: result.deduplicated
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/projects/:id/jobs', requireApiKeyIfExternal, (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) {
      throw new AppError('PROJECT_NOT_FOUND', `Projeto "${req.params.id}" não encontrado.`, { status: 404 });
    }
    const result = listJobs({
      projectId: req.params.id,
      status: req.query.status ? String(req.query.status) : undefined,
      type: req.query.type ? String(req.query.type) : undefined,
      limit: Number(req.query.limit) || 20,
      offset: Number(req.query.offset) || 0,
      includeEvents: req.query.includeEvents === 'true'
    });
    res.json({
      ok: true,
      projectId: project.id,
      ...result,
      activeJob: getActiveJob()?.projectId === project.id ? getActiveJob() : null
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
