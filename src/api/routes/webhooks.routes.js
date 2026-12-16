const express = require('express');
const { sendError } = require('../../contracts/errors');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const {
  registerWebhook,
  getWebhookOrThrow,
  listWebhooks,
  updateWebhook,
  removeWebhook,
  replayWebhookDelivery,
  testWebhook,
  listWebhookDeliveries,
  getWebhookDeliveryOrThrow,
  processDueWebhookDeliveries,
  WEBHOOK_EVENTS,
  DELIVERY_STATUSES
} = require('../../engine/webhooks');

const router = express.Router();

router.get('/webhook-events', requireApiKeyIfExternal, (req, res) => {
  res.json({ ok: true, events: WEBHOOK_EVENTS, deliveryStatuses: DELIVERY_STATUSES });
});

router.get('/webhooks', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = listWebhooks({
      projectId: req.query.projectId ? String(req.query.projectId) : undefined,
      active: req.query.active,
      event: req.query.event ? String(req.query.event) : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/webhooks', requireApiKeyIfExternal, (req, res) => {
  try {
    const webhook = registerWebhook(req.body || {});
    res.status(201).json({
      ok: true,
      webhook,
      message: 'Webhook registrado. Guarde o "secret" para validar a assinatura X-Video360-Signature.'
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/webhooks/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const webhook = getWebhookOrThrow(req.params.id);
    res.json({ ok: true, webhook });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.patch('/webhooks/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const webhook = updateWebhook(req.params.id, req.body || {});
    res.json({
      ok: true,
      webhook,
      ...(webhook.rotatedSecret ? { message: 'Webhook atualizado e segredo rotacionado. Guarde o novo "secret".' } : { message: 'Webhook atualizado.' })
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/webhooks/:id/rotate-secret', requireApiKeyIfExternal, (req, res) => {
  try {
    const webhook = updateWebhook(req.params.id, { rotateSecret: true });
    res.json({ ok: true, webhook, message: 'Segredo rotacionado. Guarde o novo "secret".' });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.delete('/webhooks/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = removeWebhook(req.params.id);
    res.json(result);
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/webhooks/:id/test', requireApiKeyIfExternal, async (req, res) => {
  try {
    const delivery = await testWebhook(req.params.id);
    res.json({
      ok: delivery?.status === 'delivered',
      delivery,
      message: delivery?.status === 'delivered'
        ? 'Webhook de teste entregue com sucesso.'
        : `Webhook de teste falhou (${delivery?.lastError || 'sem resposta'}). Novas tentativas automáticas ocorrerão conforme a fila.`
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/webhooks/:id/deliveries', requireApiKeyIfExternal, (req, res) => {
  try {
    getWebhookOrThrow(req.params.id);
    const result = listWebhookDeliveries({
      webhookId: req.params.id,
      status: req.query.status ? String(req.query.status) : undefined,
      event: req.query.event ? String(req.query.event) : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
      offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined
    });
    res.json({ ok: true, webhookId: req.params.id, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/webhook-deliveries', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = listWebhookDeliveries({
      webhookId: req.query.webhookId ? String(req.query.webhookId) : undefined,
      projectId: req.query.projectId ? String(req.query.projectId) : undefined,
      jobId: req.query.jobId ? String(req.query.jobId) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      event: req.query.event ? String(req.query.event) : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
      offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/webhook-deliveries/process-due', requireApiKeyIfExternal, async (req, res) => {
  try {
    const result = await processDueWebhookDeliveries({ limit: Number(req.body?.limit) || 20 });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/webhook-deliveries/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const delivery = getWebhookDeliveryOrThrow(req.params.id);
    res.json({ ok: true, delivery });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/webhook-deliveries/:id/replay', requireApiKeyIfExternal, async (req, res) => {
  try {
    const delivery = await replayWebhookDelivery(req.params.id);
    res.json({
      ok: true,
      delivery,
      replayed: true,
      message: delivery?.status === 'delivered'
        ? 'Entrega reexecutada com sucesso.'
        : `Entrega reexecutada, mas falhou (${delivery?.lastError || 'sem resposta'}).`
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
