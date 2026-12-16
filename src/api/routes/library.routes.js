const express = require('express');
const { sendError } = require('../../contracts/errors');
const { requireApiKeyIfExternal } = require('../middlewares/security');
const {
  createLibraryItem,
  getLibraryItem,
  listLibraryItems,
  listLibraryItemVersions,
  updateLibraryItem,
  createLibraryItemVersion,
  deleteLibraryItem,
  applyLibraryItem
} = require('../../engine/library');

const router = express.Router();

router.get('/library', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = listLibraryItems({
      kind: req.query.kind ? String(req.query.kind) : undefined,
      tag: req.query.tag ? String(req.query.tag) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
      offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
      includeData: req.query.includeData !== 'false'
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/library', requireApiKeyIfExternal, (req, res) => {
  try {
    const item = createLibraryItem(req.body || {});
    res.status(201).json({ ok: true, item, message: `Item de biblioteca criado (v${item.version}).` });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/library/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const item = getLibraryItem(req.params.id, {
      version: req.query.version !== undefined ? Number(req.query.version) : undefined,
      includeVersions: req.query.includeVersions !== 'false'
    });
    res.json({ ok: true, item });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.patch('/library/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const item = updateLibraryItem(req.params.id, req.body || {});
    res.json({ ok: true, item, message: 'Metadados do item atualizados.' });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.get('/library/:id/versions', requireApiKeyIfExternal, (req, res) => {
  try {
    const item = getLibraryItem(req.params.id, { includeVersions: false });
    const versions = listLibraryItemVersions(req.params.id, { includeData: req.query.includeData === 'true' });
    res.json({ ok: true, itemId: item.id, kind: item.kind, name: item.name, currentVersion: item.currentVersion, count: versions.length, versions });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/library/:id/versions', requireApiKeyIfExternal, (req, res) => {
  try {
    const item = createLibraryItemVersion(req.params.id, req.body || {});
    res.status(201).json({ ok: true, item, message: `Nova versão criada (v${item.version}).` });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.post('/library/:id/apply', requireApiKeyIfExternal, (req, res) => {
  try {
    const body = req.body || {};
    const result = applyLibraryItem({
      itemId: req.params.id,
      projectId: body.projectId,
      version: body.version !== undefined ? Number(body.version) : undefined,
      dryRun: Boolean(body.dryRun || body.dry_run),
      expectedChecksum: body.expectedChecksum || body.expected_checksum || null,
      expectedUpdatedAt: body.expectedUpdatedAt || body.expected_updated_at || null,
      sceneIndex: body.sceneIndex !== undefined ? body.sceneIndex : body.scene_index,
      sceneId: body.sceneId !== undefined ? body.sceneId : body.scene_id,
      mediaName: body.mediaName || null,
      variables: body.variables || body.overrides || body.vars || null,
      includeBlueprint: body.includeBlueprint !== false
    });
    res.json({
      ...result,
      message: result.applied
        ? `Item "${result.name}" (v${result.version}) aplicado (${result.changesCount} alteração(ões)).`
        : (result.dryRun ? 'Dry-run concluído (nenhuma alteração salva).' : 'Nenhuma alteração aplicada.')
    });
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

router.delete('/library/:id', requireApiKeyIfExternal, (req, res) => {
  try {
    const result = deleteLibraryItem(req.params.id);
    res.json(result);
  } catch (err) {
    sendError(res, err, { requestId: req.id });
  }
});

module.exports = router;
