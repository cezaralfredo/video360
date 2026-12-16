const crypto = require('crypto');
const { getDb } = require('../index');
const { computeJsonChecksum } = require('../../contracts/checksum');
const { AppError } = require('../../contracts/errors');

const VALID_KINDS = ['template', 'brand_kit', 'recipe', 'media'];

function safeParse(str, fallback = null) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map(t => String(t || '').trim()).filter(Boolean))].slice(0, 30);
}

function hydrateVersion(row) {
  if (!row) return null;
  return {
    version: Number(row.version),
    data: safeParse(row.data_json, {}),
    metadata: safeParse(row.metadata_json, {}),
    changelog: row.changelog || '',
    checksum: row.checksum || '',
    createdAt: row.created_at
  };
}

function hydrateItem(row, versionRow, extra = {}) {
  if (!row) return null;
  const ver = hydrateVersion(versionRow);
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description || '',
    tags: safeParse(row.tags_json, []),
    currentVersion: Number(row.current_version) || 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(ver ? {
      version: ver.version,
      isCurrent: ver.version === Number(row.current_version),
      data: ver.data,
      metadata: ver.metadata,
      changelog: ver.changelog,
      checksum: ver.checksum,
      versionCreatedAt: ver.createdAt
    } : {}),
    ...extra
  };
}

function createLibraryItem({ kind, name, description = '', tags = [], data, metadata = {}, changelog = '' }) {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `lib_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const checksum = computeJsonChecksum(data || {});
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO library_items (id, kind, name, description, tags_json, current_version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, kind, name, description || '', JSON.stringify(normalizeTags(tags)), now, now);
    db.prepare(`
      INSERT INTO library_item_versions (item_id, version, data_json, metadata_json, changelog, checksum, created_at)
      VALUES (?, 1, ?, ?, ?, ?, ?)
    `).run(id, JSON.stringify(data || {}), JSON.stringify(metadata || {}), String(changelog || ''), checksum, now);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  return getLibraryItem(id);
}

function getLibraryItem(id, { version = null, includeVersions = false } = {}) {
  if (!id) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM library_items WHERE id = ?').get(id);
  if (!row) return null;
  const targetVersion = version !== null && version !== undefined ? Number(version) : Number(row.current_version);
  if (!Number.isInteger(targetVersion) || targetVersion < 1) return null;
  const vRow = db.prepare('SELECT * FROM library_item_versions WHERE item_id = ? AND version = ?').get(id, targetVersion);
  if (!vRow) return null;
  const versionCount = db.prepare('SELECT COUNT(*) AS cnt FROM library_item_versions WHERE item_id = ?').get(id)?.cnt || 0;
  const item = hydrateItem(row, vRow, { versionCount });
  if (includeVersions) {
    item.versions = listLibraryItemVersions(id, { includeData: false }).map(v => ({ ...v, isCurrent: v.version === Number(row.current_version) }));
  }
  return item;
}

function listLibraryItems(filters = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (filters.kind) {
    where.push('kind = ?');
    params.push(String(filters.kind));
  }
  if (filters.q) {
    where.push('(lower(name) LIKE ? OR lower(description) LIKE ?)');
    const like = `%${String(filters.q).toLowerCase()}%`;
    params.push(like, like);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 50));
  const offset = Math.max(0, Number(filters.offset) || 0);
  const rows = db.prepare(`
    SELECT * FROM library_items
    ${whereSql}
    ORDER BY updated_at DESC, rowid DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const tagFilter = filters.tag ? String(filters.tag).trim().toLowerCase() : null;
  const items = [];
  for (const row of rows) {
    const vRow = db.prepare('SELECT * FROM library_item_versions WHERE item_id = ? AND version = ?').get(row.id, Number(row.current_version));
    const item = hydrateItem(row, vRow);
    if (!item) continue;
    if (tagFilter && !item.tags.some(t => t.toLowerCase() === tagFilter)) continue;
    if (filters.includeData === false) {
      delete item.data;
    }
    items.push(item);
  }
  const total = db.prepare(`SELECT COUNT(*) AS cnt FROM library_items ${whereSql}`).get(...params)?.cnt || 0;
  return { items, total, limit, offset };
}

function listLibraryItemVersions(itemId, { includeData = false } = {}) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM library_item_versions
    WHERE item_id = ?
    ORDER BY version DESC
  `).all(itemId);
  return rows.map(r => {
    const v = hydrateVersion(r);
    const out = {
      version: v.version,
      checksum: v.checksum,
      changelog: v.changelog,
      metadata: v.metadata,
      createdAt: v.createdAt
    };
    if (includeData) out.data = v.data;
    return out;
  });
}

function updateLibraryItemMetadata(id, { name, description, tags } = {}) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM library_items WHERE id = ?').get(id);
  if (!current) return null;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE library_items
    SET name = ?, description = ?, tags_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    name !== undefined ? name : current.name,
    description !== undefined ? description : current.description,
    tags !== undefined ? JSON.stringify(normalizeTags(tags)) : current.tags_json,
    now,
    id
  );
  return getLibraryItem(id);
}

function createLibraryItemVersion(id, { data, metadata = {}, changelog = '' }) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM library_items WHERE id = ?').get(id);
  if (!current) return null;
  const nextVersion = Number(current.current_version) + 1;
  const now = new Date().toISOString();
  const checksum = computeJsonChecksum(data || {});
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO library_item_versions (item_id, version, data_json, metadata_json, changelog, checksum, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, nextVersion, JSON.stringify(data || {}), JSON.stringify(metadata || {}), String(changelog || ''), checksum, now);
    db.prepare('UPDATE library_items SET current_version = ?, updated_at = ? WHERE id = ?')
      .run(nextVersion, now, id);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  return getLibraryItem(id);
}

function deleteLibraryItem(id) {
  const db = getDb();
  const info = db.prepare('DELETE FROM library_items WHERE id = ?').run(id);
  return info.changes > 0;
}

function requireLibraryKind(kind) {
  if (!VALID_KINDS.includes(kind)) {
    throw new AppError('INVALID_ARGUMENTS', `Tipo de item inválido: "${kind || ''}". Use um de: ${VALID_KINDS.join(', ')}.`, {
      status: 400,
      details: { validKinds: VALID_KINDS }
    });
  }
  return kind;
}

module.exports = {
  VALID_KINDS,
  normalizeTags,
  createLibraryItem,
  getLibraryItem,
  listLibraryItems,
  listLibraryItemVersions,
  updateLibraryItemMetadata,
  createLibraryItemVersion,
  deleteLibraryItem,
  requireLibraryKind
};
