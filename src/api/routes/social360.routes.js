const express = require('express');
const { sendError } = require('../../contracts/errors');
const { getProjectById } = require('../../engine/jobQueue');
const { listSocial360Clients, sendProjectToSocial360 } = require('../../services/social360');
const { requireApiKeyIfExternal } = require('../middlewares/security');

const router = express.Router();

router.get('/social360/clients', requireApiKeyIfExternal, async (req, res) => {
  const result = await listSocial360Clients();
  res.json(result);
});

router.post('/projects/:id/send-to-social360', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) {
      return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });
    }
    const result = await sendProjectToSocial360(project, { req });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
