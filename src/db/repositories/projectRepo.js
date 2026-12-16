const crypto = require('crypto');
const { getDb } = require('../index');
const { areBlueprintsEqual } = require('../../contracts/blueprint.schema');
const { computeBlueprintChecksum } = require('../../contracts/checksum');

// Cache leve em memória para progresso em tempo real sem martelar disco a cada 1%
const liveProgressMap = new Map();

function safeJsonParse(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function loadVersionsForProject(db, projectId) {
  const rows = db.prepare(`
    SELECT version, label, saved_at, blueprint_json
    FROM project_versions
    WHERE project_id = ?
    ORDER BY idx_order ASC
  `).all(projectId);

  return rows.map(r => ({
    version: r.version,
    label: r.label,
    savedAt: r.saved_at,
    blueprint: safeJsonParse(r.blueprint_json, {})
  }));
}

function hydrateProjectRow(db, row, { includeHistory = true } = {}) {
  if (!row) return null;
  const meta = safeJsonParse(row.meta_json, {});
  const dbProgress = safeJsonParse(row.progress_json, { percent: 0, stage: 'draft', message: '' });
  const live = liveProgressMap.get(row.id);

  const project = {
    id: row.id,
    title: row.title,
    status: row.status,
    progress: (live && (row.status === 'rendering' || row.status === 'queued')) ? live.progress : dbProgress,
    blueprint: safeJsonParse(row.blueprint_json, {}),
    historyCursor: row.history_cursor,
    sourceImageUrl: meta.sourceImageUrl || null,
    webhookUrl: meta.webhookUrl || null,
    social360PackageId: meta.social360PackageId || null,
    clientId: meta.clientId || null,
    abHooks: meta.abHooks || null,
    abHooksEngine: meta.abHooksEngine || null,
    visualQa: meta.visualQa || null,
    ctrThumbnails: meta.ctrThumbnails || null,
    autoClipMeta: meta.autoClipMeta || null,
    talkingHeadMeta: meta.talkingHeadMeta || null,
    sceneMediaMeta: meta.sceneMediaMeta || null,
    sceneTimings: meta.sceneTimings || null,
    renderQa: meta.renderQa || null,
    costs: meta.costs || null,
    lastJobId: meta.lastJobId || null,
    totalDurationSec: meta.totalDurationSec || null,
    chatHistory: safeJsonParse(row.chat_json, []),
    outputs: safeJsonParse(row.outputs_json, []),
    error: row.error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    blueprintChecksum: computeBlueprintChecksum(safeJsonParse(row.blueprint_json, {}))
  };

  if (includeHistory) {
    project.blueprintHistory = loadVersionsForProject(db, row.id);
  }
  return project;
}

function extractMetaFromProject(p = {}) {
  return {
    sourceImageUrl: p.sourceImageUrl || null,
    webhookUrl: p.webhookUrl || null,
    social360PackageId: p.social360PackageId || null,
    clientId: p.clientId || null,
    abHooks: p.abHooks || null,
    abHooksEngine: p.abHooksEngine || null,
    visualQa: p.visualQa || null,
    ctrThumbnails: p.ctrThumbnails || null,
    autoClipMeta: p.autoClipMeta || null,
    talkingHeadMeta: p.talkingHeadMeta || null,
    sceneMediaMeta: p.sceneMediaMeta || null,
    sceneTimings: p.sceneTimings || null,
    renderQa: p.renderQa || null,
    costs: p.costs || null,
    lastJobId: p.lastJobId || null,
    totalDurationSec: p.totalDurationSec || null
  };
}

function replaceProjectVersions(db, projectId, history = []) {
  db.prepare('DELETE FROM project_versions WHERE project_id = ?').run(projectId);
  const stmt = db.prepare(`
    INSERT INTO project_versions (project_id, idx_order, version, label, blueprint_json, saved_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  history.forEach((h, idx) => {
    stmt.run(
      projectId,
      idx,
      Number(h.version) || (idx + 1),
      String(h.label || 'Versão').slice(0, 80),
      JSON.stringify(h.blueprint || {}),
      h.savedAt || new Date().toISOString()
    );
  });
}

function createProjectRecord({
  blueprint,
  sourceImageUrl = null,
  webhookUrl = null,
  social360PackageId = null,
  clientId = null
}) {
  const db = getDb();
  const id = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const title = blueprint.projectTitle || 'Novo Vídeo';
  const progress = { percent: 0, stage: 'draft', message: 'Blueprint pronto para revisão ou renderização.' };
  const chatHistory = [
    {
      role: 'director',
      text: blueprint.directorNotes || 'Roteiro de direção criado! Você pode me pedir ajustes por chat ou renderizar agora.',
      at: now
    }
  ];
  const initialHistory = [
    {
      version: 1,
      label: 'Versão inicial',
      savedAt: now,
      blueprint: JSON.parse(JSON.stringify(blueprint))
    }
  ];
  const meta = {
    sourceImageUrl,
    webhookUrl,
    social360PackageId,
    clientId
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO projects (
        id, title, status, progress_json, blueprint_json, history_cursor,
        meta_json, outputs_json, chat_json, error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      title,
      'draft',
      JSON.stringify(progress),
      JSON.stringify(blueprint),
      0,
      JSON.stringify(meta),
      '[]',
      JSON.stringify(chatHistory),
      null,
      now,
      now
    );
    replaceProjectVersions(db, id, initialHistory);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getProjectById(id);
}

function getProjectById(id) {
  if (!id) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  return hydrateProjectRow(db, row, { includeHistory: true });
}

function listProjects(limit = 50) {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const rows = db.prepare('SELECT * FROM projects ORDER BY created_at DESC LIMIT ?').all(safeLimit);
  // Na listagem lateral não precisamos carregar 20 snapshots pesados por projeto!
  return rows.map(r => hydrateProjectRow(db, r, { includeHistory: false }));
}

function updateProject(id, updater) {
  const db = getDb();
  const current = getProjectById(id);
  if (!current) return null;

  const updated = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
  const now = new Date().toISOString();
  updated.updatedAt = now;

  if (updated.status === 'completed' || updated.status === 'preview_ready' || updated.status === 'error' || updated.status === 'draft' || updated.status === 'cancelled') {
    liveProgressMap.delete(id);
  } else if (updated.progress) {
    liveProgressMap.set(id, { progress: updated.progress, flushedAt: Date.now() });
  }

  const meta = extractMetaFromProject(updated);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      UPDATE projects
      SET title = ?,
          status = ?,
          progress_json = ?,
          blueprint_json = ?,
          history_cursor = ?,
          meta_json = ?,
          outputs_json = ?,
          chat_json = ?,
          error = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      updated.title || updated.blueprint?.projectTitle || current.title,
      updated.status || 'draft',
      JSON.stringify(updated.progress || { percent: 0, stage: 'draft', message: '' }),
      JSON.stringify(updated.blueprint || current.blueprint),
      typeof updated.historyCursor === 'number' ? updated.historyCursor : 0,
      JSON.stringify(meta),
      JSON.stringify(Array.isArray(updated.outputs) ? updated.outputs : []),
      JSON.stringify(Array.isArray(updated.chatHistory) ? updated.chatHistory : []),
      updated.error || null,
      now,
      id
    );

    if (Array.isArray(updated.blueprintHistory)) {
      replaceProjectVersions(db, id, updated.blueprintHistory);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getProjectById(id);
}

/**
 * Atualização ultra-rápida apenas do progresso de renderização (com throttle de escrita SQLite).
 */
function updateProjectProgressFast(id, progress, forceFlush = false) {
  const nowMs = Date.now();
  const prev = liveProgressMap.get(id);
  const stageChanged = !prev || prev.progress?.stage !== progress?.stage;
  liveProgressMap.set(id, {
    progress,
    flushedAt: (forceFlush || stageChanged || !prev || (nowMs - prev.flushedAt >= 650)) ? nowMs : prev.flushedAt
  });

  if (forceFlush || stageChanged || !prev || (nowMs - prev.flushedAt >= 650)) {
    const db = getDb();
    db.prepare('UPDATE projects SET progress_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(progress),
      new Date().toISOString(),
      id
    );
  }
}

/**
 * Registra nova versão no histórico de Undo/Redo APENAS quando o Blueprint realmente mudou!
 */
function appendBlueprintHistory(project, nextBlueprint, label = 'Edição no Blueprint') {
  const now = new Date().toISOString();
  let history = Array.isArray(project.blueprintHistory) ? [...project.blueprintHistory] : [];
  let cursor = typeof project.historyCursor === 'number' ? project.historyCursor : (history.length - 1);

  if (history.length === 0 && project.blueprint) {
    history.push({
      version: 1,
      label: 'Versão inicial',
      savedAt: project.createdAt || now,
      blueprint: JSON.parse(JSON.stringify(project.blueprint))
    });
    cursor = 0;
  }

  const activeSnap = history[cursor]?.blueprint || project.blueprint;
  if (activeSnap && areBlueprintsEqual(activeSnap, nextBlueprint)) {
    // Não polui o Undo/Redo com snapshots idênticos gerados por auto-saves repetidos!
    return {
      blueprintHistory: history,
      historyCursor: Math.max(0, cursor)
    };
  }

  if (cursor >= 0 && cursor < history.length - 1) {
    history = history.slice(0, cursor + 1);
  }

  const nextVer = (history[history.length - 1]?.version || 0) + 1;
  history.push({
    version: nextVer,
    label: String(label || 'Edição').slice(0, 68),
    savedAt: now,
    blueprint: JSON.parse(JSON.stringify(nextBlueprint))
  });

  if (history.length > 25) {
    history = history.slice(history.length - 25);
  }

  return {
    blueprintHistory: history,
    historyCursor: history.length - 1
  };
}

function undoProjectBlueprint(projectId) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const history = Array.isArray(project.blueprintHistory) ? project.blueprintHistory : [];
  const cursor = typeof project.historyCursor === 'number' ? project.historyCursor : (history.length - 1);
  if (history.length <= 1 || cursor <= 0) {
    throw new Error('Não há versão anterior para desfazer.');
  }
  const nextCursor = cursor - 1;
  const target = history[nextCursor];
  return updateProject(projectId, p => ({
    ...p,
    title: target.blueprint.projectTitle || p.title,
    blueprint: JSON.parse(JSON.stringify(target.blueprint)),
    historyCursor: nextCursor
  }));
}

function redoProjectBlueprint(projectId) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const history = Array.isArray(project.blueprintHistory) ? project.blueprintHistory : [];
  const cursor = typeof project.historyCursor === 'number' ? project.historyCursor : (history.length - 1);
  if (history.length <= 1 || cursor >= history.length - 1) {
    throw new Error('Não há versão seguinte para refazer.');
  }
  const nextCursor = cursor + 1;
  const target = history[nextCursor];
  return updateProject(projectId, p => ({
    ...p,
    title: target.blueprint.projectTitle || p.title,
    blueprint: JSON.parse(JSON.stringify(target.blueprint)),
    historyCursor: nextCursor
  }));
}

function restoreProjectVersion(projectId, index) {
  const project = getProjectById(projectId);
  if (!project) throw new Error('Projeto não encontrado.');
  const history = Array.isArray(project.blueprintHistory) ? project.blueprintHistory : [];
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= history.length) {
    throw new Error('Versão selecionada inválida.');
  }
  const target = history[idx];
  return updateProject(projectId, p => ({
    ...p,
    title: target.blueprint.projectTitle || p.title,
    blueprint: JSON.parse(JSON.stringify(target.blueprint)),
    historyCursor: idx
  }));
}

function deleteProjectRecord(projectId) {
  const db = getDb();
  liveProgressMap.delete(projectId);
  db.prepare('DELETE FROM jobs WHERE project_id = ?').run(projectId);
  const info = db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  return info.changes > 0;
}

module.exports = {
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
};
