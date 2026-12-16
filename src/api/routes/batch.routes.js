const express = require('express');
const { sendError } = require('../../contracts/errors');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const {
  runBatchOperations,
  getBatchReport,
  listBatches,
  VALID_BATCH_OPERATIONS
} = require('../../engine/batch');

const router = express.Router();

async function handleBatch(req, res) {
  try {
    const body = req.body || {};
    const report = await runBatchOperations({
      operation: body.operation || body.op,
      items: body.items,
      projectIds: body.projectIds,
      options: body.options,
      stopOnError: Boolean(body.stopOnError || body.stop_on_error),
      batchId: body.batchId || null
    });
    res.json({
      ...report,
      message: report.summary.failed === 0
        ? `Lote concluído: ${report.summary.succeeded}/${report.summary.total} item(ns) com sucesso.`
        : `Lote concluído com falhas parciais: ${report.summary.succeeded} sucesso(s), ${report.summary.failed} falha(s).`
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
}

router.post('/batch', requireApiKeyIfExternal, handleBatch);
router.post('/batches', requireApiKeyIfExternal, handleBatch);

router.get('/batch/operations', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, operations: VALID_BATCH_OPERATIONS });
});

router.get('/batches', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = listBatches({ limit: req.query.limit !== undefined ? Number(req.query.limit) : 20 });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/batches/:batchId', requireApiKeyIfExternal, (req, res) => {
  try {
    const report = getBatchReport(req.params.batchId);
    res.json({ ok: true, report });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
