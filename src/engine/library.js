const fs = require('fs');
const path = require('path');
const { AppError } = require('../contracts/errors');
const { getProjectById } = require('../db/repositories/projectRepo');
const {
  VALID_KINDS,
  createLibraryItem: repoCreateItem,
  getLibraryItem: repoGetItem,
  listLibraryItems: repoListItems,
  listLibraryItemVersions: repoListVersions,
  updateLibraryItemMetadata: repoUpdateMetadata,
  createLibraryItemVersion: repoCreateVersion,
  deleteLibraryItem: repoDeleteItem,
  requireLibraryKind
} = require('../db/repositories/libraryRepo');
const { VALID_OPERATIONS, editProjectBlueprint, finalizeBlueprintCandidate } = require('./editing');
const { publishEvent } = require('./eventHub');

const TEMPLATE_FIELDS = [
  'projectTitle', 'title', 'targetDurationSec', 'formats', 'captionStyle', 'captionMode',
  'colorGrade', 'transition', 'renderEngine', 'pace', 'mediaStrategy', 'multiCut',
  'visionCuration', 'directorNotes', 'brand', 'audio', 'scenes'
];
const BRAND_FIELDS = ['name', 'handle', 'colors', 'logoPath', 'logoPosition'];
const MEDIA_TYPES = ['image', 'video'];

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj === undefined ? null : obj));
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map(t => String(t || '').trim()).filter(Boolean))].slice(0, 30);
}

function normalizeName(name) {
  const out = String(name || '').trim();
  if (!out) {
    throw new AppError('INVALID_ARGUMENTS', 'Informe "name" para o item da biblioteca.', { status: 400 });
  }
  if (out.length > 120) {
    throw new AppError('INVALID_ARGUMENTS', 'O nome do item deve ter no máximo 120 caracteres.', { status: 400 });
  }
  return out;
}

function normalizeDescription(description) {
  return String(description || '').trim().slice(0, 1200);
}

function validateBlueprintPartial(data) {
  if (!isPlainObject(data)) {
    throw new AppError('INVALID_ARGUMENTS', 'Template exige "data" como objeto com campos de Blueprint.', { status: 400 });
  }
  const keys = Object.keys(data).filter(k => data[k] !== undefined);
  const unknown = keys.filter(k => !TEMPLATE_FIELDS.includes(k));
  if (unknown.length > 0) {
    throw new AppError('INVALID_ARGUMENTS', `Campos não suportados no template: ${unknown.join(', ')}.`, {
      status: 400,
      details: { unknownFields: unknown, allowedFields: TEMPLATE_FIELDS }
    });
  }
  if (keys.length === 0) {
    throw new AppError('INVALID_ARGUMENTS', 'Template precisa conter ao menos um campo de Blueprint em "data".', {
      status: 400,
      details: { allowedFields: TEMPLATE_FIELDS }
    });
  }
  if (data.formats !== undefined && (!Array.isArray(data.formats) || data.formats.length === 0)) {
    throw new AppError('INVALID_ARGUMENTS', 'template.formats deve ser uma lista não vazia (ex: ["9:16"]).', { status: 400 });
  }
  if (data.scenes !== undefined && !Array.isArray(data.scenes)) {
    throw new AppError('INVALID_ARGUMENTS', 'template.scenes deve ser uma lista de cenas.', { status: 400 });
  }
  if (data.brand !== undefined && !isPlainObject(data.brand)) {
    throw new AppError('INVALID_ARGUMENTS', 'template.brand deve ser um objeto.', { status: 400 });
  }
  if (data.audio !== undefined && !isPlainObject(data.audio)) {
    throw new AppError('INVALID_ARGUMENTS', 'template.audio deve ser um objeto.', { status: 400 });
  }
  return {...data};
}

function validateBrandKit(data) {
  if (!isPlainObject(data)) {
    throw new AppError('INVALID_ARGUMENTS', 'Brand kit exige "data" como objeto.', { status: 400 });
  }
  const source = isPlainObject(data.brand) ? data.brand : data;
  const out = {};
  const unknown = Object.keys(source).filter(k => !BRAND_FIELDS.includes(k));
  if (unknown.length > 0) {
    throw new AppError('INVALID_ARGUMENTS', `Campos não suportados no brand_kit: ${unknown.join(', ')}.`, {
      status: 400,
      details: { unknownFields: unknown, allowedFields: BRAND_FIELDS }
    });
  }
  for (const field of BRAND_FIELDS) {
    if (source[field] !== undefined) out[field] = cloneJson(source[field]);
  }
  if (Object.keys(out).length === 0) {
    throw new AppError('INVALID_ARGUMENTS', `Brand kit precisa conter ao menos um campo: ${BRAND_FIELDS.join(', ')}.`, {
      status: 400,
      details: { allowedFields: BRAND_FIELDS }
    });
  }
  if (out.colors !== undefined) {
    if (!Array.isArray(out.colors) || out.colors.length === 0 || out.colors.some(c => typeof c !== 'string' || !c.trim())) {
      throw new AppError('INVALID_ARGUMENTS', 'brand_kit.colors deve ser uma lista de cores hex válidas.', { status: 400 });
    }
  }
  if (out.logoPosition !== undefined && typeof out.logoPosition !== 'string') {
    throw new AppError('INVALID_ARGUMENTS', 'brand_kit.logoPosition deve ser string (ex: top-right).', { status: 400 });
  }
  if (out.name !== undefined && (typeof out.name !== 'string' || !out.name.trim())) {
    throw new AppError('INVALID_ARGUMENTS', 'brand_kit.name deve ser string não vazia.', { status: 400 });
  }
  if (out.handle !== undefined && (typeof out.handle !== 'string' || !out.handle.trim())) {
    throw new AppError('INVALID_ARGUMENTS', 'brand_kit.handle deve ser string não vazia.', { status: 400 });
  }
  return out;
}

function validateRecipe(data) {
  if (!isPlainObject(data)) {
    throw new AppError('INVALID_ARGUMENTS', 'Receita exige "data" como objeto com "operations".', { status: 400 });
  }
  if (!Array.isArray(data.operations) || data.operations.length === 0) {
    throw new AppError('INVALID_ARGUMENTS', 'Receita exige "data.operations" como lista não vazia de operações tipadas.', {
      status: 400,
      details: { validOperations: VALID_OPERATIONS }
    });
  }
  if (data.operations.length > 60) {
    throw new AppError('INVALID_ARGUMENTS', 'Receita suporta no máximo 60 operações.', { status: 400 });
  }
  data.operations.forEach((op, idx) => {
    if (!isPlainObject(op)) {
      throw new AppError('INVALID_ARGUMENTS', `recipe.operations[${idx}] deve ser um objeto.`, { status: 400 });
    }
    const opName = String(op.op || op.type || op.action || '').trim();
    if (!VALID_OPERATIONS.includes(opName)) {
      throw new AppError('INVALID_ARGUMENTS', `recipe.operations[${idx}] tem operação inválida "${opName}".`, {
        status: 400,
        details: { index: idx, operation: opName || null, validOperations: VALID_OPERATIONS }
      });
    }
  });
  const out = { operations: cloneJson(data.operations) };
  if (data.notes !== undefined) out.notes = String(data.notes || '').slice(0, 1200);
  return out;
}

function validateMediaItem(data) {
  if (!isPlainObject(data)) {
    throw new AppError('INVALID_ARGUMENTS', 'Mídia exige "data" como objeto com "filePath" (ou "path").', { status: 400 });
  }
  const rawPath = String(data.filePath || data.path || '').trim();
  if (!rawPath) {
    throw new AppError('INVALID_ARGUMENTS', 'Mídia exige "filePath" (ou "path") apontando para um arquivo local.', { status: 400 });
  }
  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved)) {
    throw new AppError('FILE_NOT_FOUND', `Arquivo de mídia não encontrado: ${rawPath}`, {
      status: 404,
      details: { path: rawPath, resolvedPath: resolved }
    });
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new AppError('INVALID_ARGUMENTS', `Caminho de mídia não é um arquivo: ${rawPath}`, { status: 400 });
  }
  let mediaType = String(data.mediaType || '').toLowerCase().trim();
  if (!MEDIA_TYPES.includes(mediaType)) {
    mediaType = /\.(mp4|mov|webm|mkv|m4v)$/i.test(resolved) ? 'video' : 'image';
  }
  const out = {
    filePath: resolved,
    mediaType,
    mediaName: String(data.mediaName || path.basename(resolved)).slice(0, 200),
    fileName: path.basename(resolved),
    sizeBytes: stat.size
  };
  for (const k of ['width', 'height', 'durationSec', 'source', 'notes']) {
    if (data[k] !== undefined && data[k] !== null) out[k] = data[k];
  }
  return out;
}

function validateKindData(kind, data) {
  requireLibraryKind(kind);
  if (kind === 'template') return validateBlueprintPartial(data);
  if (kind === 'brand_kit') return validateBrandKit(data);
  if (kind === 'recipe') return validateRecipe(data);
  if (kind === 'media') return validateMediaItem(data);
  return cloneJson(data || {});
}

function substituteVariables(value, variables) {
  if (!variables || typeof variables !== 'object') return cloneJson(value);
  const replaceStr = (str) => String(str).replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key) => {
    const parts = key.split('.');
    let cur = variables;
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in cur) cur = cur[p];
      else return match;
    }
    return cur === undefined || cur === null ? match : String(cur);
  });
  const walk = (v) => {
    if (typeof v === 'string') return replaceStr(v);
    if (Array.isArray(v)) return v.map(walk);
    if (isPlainObject(v)) {
      const out = {};
      for (const [k, val] of Object.entries(v)) out[k] = walk(val);
      return out;
    }
    return v;
  };
  return walk(value);
}

function createLibraryItem(input = {}) {
  const kind = requireLibraryKind(String(input.kind || '').trim().toLowerCase());
  const name = normalizeName(input.name);
  const description = normalizeDescription(input.description);
  const tags = normalizeTags(input.tags);
  const data = validateKindData(kind, input.data);
  const metadata = isPlainObject(input.metadata) ? cloneJson(input.metadata) : {};
  const changelog = String(input.changelog || 'Versão inicial').slice(0, 600);
  return repoCreateItem({ kind, name, description, tags, data, metadata, changelog });
}

function getLibraryItem(id, options = {}) {
  const item = repoGetItem(id, { version: options.version, includeVersions: options.includeVersions !== false });
  if (!item) {
    throw new AppError('LIBRARY_ITEM_NOT_FOUND', `Item de biblioteca "${id}" não encontrado${options.version ? ` na versão ${options.version}` : ''}.`, {
      status: 404,
      details: { itemId: id, version: options.version ?? null }
    });
  }
  return item;
}

function listLibraryItems(filters = {}) {
  const kind = filters.kind ? requireLibraryKind(String(filters.kind).trim().toLowerCase()) : null;
  return repoListItems({
    kind,
    tag: filters.tag,
    q: filters.q,
    limit: filters.limit,
    offset: filters.offset,
    includeData: filters.includeData !== false
  });
}

function listLibraryItemVersions(id, options = {}) {
  const item = repoGetItem(id, { includeVersions: false });
  if (!item) {
    throw new AppError('LIBRARY_ITEM_NOT_FOUND', `Item de biblioteca "${id}" não encontrado.`, { status: 404 });
  }
  const versions = repoListVersions(id, { includeData: Boolean(options.includeData) });
  return versions.map(v => ({ ...v, isCurrent: v.version === item.currentVersion }));
}

function updateLibraryItem(id, patch = {}) {
  const existing = getLibraryItem(id, { includeVersions: false });
  const updates = {};
  if (patch.name !== undefined) updates.name = normalizeName(patch.name);
  if (patch.description !== undefined) updates.description = normalizeDescription(patch.description);
  if (patch.tags !== undefined) updates.tags = normalizeTags(patch.tags);
  const updated = repoUpdateMetadata(existing.id, updates);
  return updated;
}

function createLibraryItemVersion(id, input = {}) {
  const existing = getLibraryItem(id, { includeVersions: false });
  if (input.data === undefined) {
    throw new AppError('INVALID_ARGUMENTS', 'Informe "data" completo para a nova versão do item.', { status: 400 });
  }
  const data = validateKindData(existing.kind, input.data);
  const metadata = isPlainObject(input.metadata) ? cloneJson(input.metadata) : {};
  const changelog = String(input.changelog || `Versão ${existing.currentVersion + 1}`).slice(0, 600);
  return repoCreateVersion(existing.id, { data, metadata, changelog });
}

function deleteLibraryItem(id) {
  const removed = repoDeleteItem(id);
  if (!removed) {
    throw new AppError('LIBRARY_ITEM_NOT_FOUND', `Item de biblioteca "${id}" não encontrado.`, { status: 404 });
  }
  return { ok: true, itemId: id, removed: true };
}

function buildTemplateCandidate(project, data) {
  const bp = cloneJson(project.blueprint || {});
  if (!Array.isArray(bp.scenes)) bp.scenes = [];
  if (!isPlainObject(bp.brand)) bp.brand = {};
  if (!isPlainObject(bp.audio)) bp.audio = {};

  if (data.projectTitle !== undefined) bp.projectTitle = data.projectTitle;
  if (data.title !== undefined && data.projectTitle === undefined) bp.projectTitle = data.title;

  for (const field of TEMPLATE_FIELDS) {
    if (field === 'projectTitle' || field === 'title' || field === 'brand' || field === 'audio' || field === 'scenes') continue;
    if (data[field] !== undefined) bp[field] = cloneJson(data[field]);
  }
  if (isPlainObject(data.brand)) {
    bp.brand = { ...bp.brand, ...cloneJson(data.brand) };
  }
  if (isPlainObject(data.audio)) {
    bp.audio = { ...bp.audio, ...cloneJson(data.audio) };
  }
  if (Array.isArray(data.scenes) && data.scenes.length > 0) {
    bp.scenes = cloneJson(data.scenes);
  }
  return bp;
}

function applyLibraryItem(input = {}) {
  const itemId = input.itemId || input.id;
  if (!itemId) {
    throw new AppError('INVALID_ARGUMENTS', 'Informe "itemId" do item de biblioteca a aplicar.', { status: 400 });
  }
  const rawItem = repoGetItem(itemId, { version: input.version, includeVersions: false });
  if (!rawItem) {
    throw new AppError('LIBRARY_ITEM_NOT_FOUND', `Item de biblioteca "${itemId}" não encontrado${input.version ? ` na versão ${input.version}` : ''}.`, {
      status: 404,
      details: { itemId, version: input.version ?? null }
    });
  }
  const projectId = input.projectId;
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId || ''}" não encontrado.`, {
      status: 404,
      details: { projectId: projectId || null }
    });
  }

  const item = {
    ...rawItem,
    data: substituteVariables(rawItem.data || {}, input.variables || null)
  };
  const dryRun = Boolean(input.dryRun);
  const expectedChecksum = input.expectedChecksum || null;
  const expectedUpdatedAt = input.expectedUpdatedAt || null;
  const baseLabel = `${item.kind}: ${item.name} (v${item.version})`;

  let result = null;
  if (item.kind === 'template') {
    const candidate = buildTemplateCandidate(project, item.data);
    result = finalizeBlueprintCandidate(project, candidate, {
      dryRun,
      validateOnly: false,
      expectedChecksum,
      expectedUpdatedAt,
      label: `Template aplicado: ${baseLabel}`,
      includeBlueprint: input.includeBlueprint !== false,
      appliedOperations: [`library.apply:template:${item.id}@v${item.version}`]
    });
  } else if (item.kind === 'brand_kit') {
    const brandPatch = {};
    for (const field of BRAND_FIELDS) {
      if (item.data[field] !== undefined) brandPatch[field] = item.data[field];
    }
    result = editProjectBlueprint({
      projectId: project.id,
      operations: [{ op: 'brand.set', ...brandPatch }],
      dryRun,
      expectedChecksum,
      expectedUpdatedAt,
      label: `Brand kit aplicado: ${baseLabel}`,
      includeBlueprint: input.includeBlueprint !== false
    });
  } else if (item.kind === 'recipe') {
    result = editProjectBlueprint({
      projectId: project.id,
      operations: item.data.operations || [],
      dryRun,
      expectedChecksum,
      expectedUpdatedAt,
      label: `Receita aplicada: ${baseLabel}`,
      includeBlueprint: input.includeBlueprint !== false
    });
  } else if (item.kind === 'media') {
    const sceneIndex = input.sceneIndex;
    const sceneId = input.sceneId;
    if (sceneIndex === undefined && sceneId === undefined) {
      throw new AppError('INVALID_ARGUMENTS', 'Aplicar mídia exige "sceneIndex" (1-based) ou "sceneId" da cena de destino.', {
        status: 400,
        details: { itemId: item.id, sceneIndex: null, sceneId: null }
      });
    }
    const op = {
      op: 'scene.setMedia',
      path: item.data.filePath,
      mediaType: item.data.mediaType,
      mediaName: input.mediaName || item.data.mediaName || item.name
    };
    if (sceneId !== undefined) op.sceneId = sceneId;
    else op.sceneIndex = sceneIndex;
    result = editProjectBlueprint({
      projectId: project.id,
      operations: [op],
      dryRun,
      expectedChecksum,
      expectedUpdatedAt,
      label: `Mídia da biblioteca aplicada: ${baseLabel}`,
      includeBlueprint: input.includeBlueprint !== false
    });
  } else {
    throw new AppError('INVALID_ARGUMENTS', `Tipo de item não suportado para aplicação: "${item.kind}".`, { status: 400 });
  }

  if (result?.applied) {
    publishEvent({
      projectId: project.id,
      eventType: 'library.applied',
      payload: {
        itemId: item.id,
        kind: item.kind,
        name: item.name,
        version: item.version,
        dryRun,
        changesCount: result.changesCount || 0,
        appliedOperations: result.appliedOperations || []
      }
    });
  }

  return {
    ok: true,
    itemId: item.id,
    kind: item.kind,
    name: item.name,
    version: item.version,
    dryRun,
    applied: Boolean(result?.applied),
    changed: Boolean(result?.changed),
    changesCount: Number(result?.changesCount) || 0,
    valid: result?.valid !== false,
    checksumBefore: result?.checksumBefore || null,
    checksumAfter: result?.checksumAfter || null,
    changes: result?.changes || [],
    validation: result?.validation || null,
    appliedOperations: result?.appliedOperations || [],
    result,
    project: result?.project || project
  };
}

module.exports = {
  VALID_KINDS,
  TEMPLATE_FIELDS,
  BRAND_FIELDS,
  createLibraryItem,
  getLibraryItem,
  listLibraryItems,
  listLibraryItemVersions,
  updateLibraryItem,
  createLibraryItemVersion,
  deleteLibraryItem,
  applyLibraryItem
};
