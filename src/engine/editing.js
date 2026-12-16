const { AppError } = require('../contracts/errors');
const { sanitizeBlueprint, areBlueprintsEqual } = require('../contracts/blueprint.schema');
const { computeBlueprintChecksum, normalizeChecksumInput } = require('../contracts/checksum');
const { validateBlueprint, estimateSceneDuration } = require('../director/validation');
const { loadSettings } = require('../config/settingsStore');
const {
  getProjectById,
  updateProject,
  appendBlueprintHistory
} = require('../db/repositories/projectRepo');

/**
 * Edição Estruturada, Validada e Transacional de Video Blueprints (Agent-First).
 * - Operações tipadas (sem regex de linguagem natural)
 * - dry-run / validate com diff estruturado + validação pré-render
 * - Aplicação atômica com concorrência otimista (expectedChecksum / expectedUpdatedAt)
 * - Histórico de versões via appendBlueprintHistory
 */

const VALID_OPERATIONS = [
  'project.update',
  'brand.set',
  'audio.set',
  'music.clear',
  'scene.add',
  'scene.remove',
  'scene.update',
  'scene.reorder',
  'scene.duplicate',
  'scene.split',
  'scene.trim',
  'scene.clearMedia',
  'scene.setMedia',
  'blueprint.replace'
];

const PROJECT_UPDATE_FIELDS = [
  'projectTitle', 'title', 'targetDurationSec', 'formats', 'captionStyle', 'captionMode',
  'colorGrade', 'cardTheme', 'transition', 'renderEngine', 'pace', 'mediaStrategy', 'multiCut',
  'visionCuration', 'directorNotes'
];

const BRAND_FIELDS = ['name', 'handle', 'colors', 'logoPath', 'logoPosition'];
const AUDIO_FIELDS = [
  'voiceProvider', 'voice', 'speed', 'musicMood', 'musicVolume', 'sfxEnabled',
  'customMusicPath', 'customMusicName', 'clearMusic'
];
const SCENE_UPDATE_FIELDS = [
  'role', 'layout', 'layoutData', 'badge', 'headline', 'narration', 'visualQuery',
  'visualMode', 'cameraMotion', 'durationSec', 'customMediaPath', 'customMediaType', 'customMediaName'
];
const SCENE_ADD_FIELDS = [...SCENE_UPDATE_FIELDS];
const MAX_SCENES = 18;

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj === undefined ? null : obj));
}

function displayValue(v) {
  if (v === undefined) return null;
  if (typeof v === 'string') return v.length > 400 ? `${v.slice(0, 400)}…` : v;
  try {
    const s = JSON.stringify(v);
    return s && s.length > 600 ? `${s.slice(0, 600)}…` : v;
  } catch {
    return String(v);
  }
}

function diffValues(before, after, path, out, limit) {
  if (out.length >= limit) return;
  if (before === after) return;

  const isPlainObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  if (Array.isArray(before) && Array.isArray(after)) {
    const max = Math.max(before.length, after.length);
    for (let i = 0; i < max && out.length < limit; i++) {
      const p = `${path}[${i}]`;
      if (i >= before.length) {
        out.push({ path: p, kind: 'added', after: displayValue(after[i]) });
      } else if (i >= after.length) {
        out.push({ path: p, kind: 'removed', before: displayValue(before[i]) });
      } else {
        diffValues(before[i], after[i], p, out, limit);
      }
    }
    return;
  }
  if (isPlainObj(before) && isPlainObj(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of keys) {
      if (out.length >= limit) break;
      const p = path ? `${path}.${k}` : k;
      const hasB = Object.prototype.hasOwnProperty.call(before, k);
      const hasA = Object.prototype.hasOwnProperty.call(after, k);
      if (!hasB) out.push({ path: p, kind: 'added', after: displayValue(after[k]) });
      else if (!hasA) out.push({ path: p, kind: 'removed', before: displayValue(before[k]) });
      else diffValues(before[k], after[k], p, out, limit);
    }
    return;
  }
  out.push({ path, kind: 'changed', before: displayValue(before), after: displayValue(after) });
}

function diffBlueprints(beforeBp = {}, afterBp = {}, options = {}) {
  const limit = Math.max(1, Math.min(300, Number(options.maxChanges) || 120));
  const changes = [];
  diffValues(beforeBp || {}, afterBp || {}, '', changes, limit);
  return changes;
}

function describeChanges(changes = [], max = 6) {
  return changes.slice(0, max).map(c => {
    if (c.kind === 'added') return `+ ${c.path}`;
    if (c.kind === 'removed') return `- ${c.path}`;
    return `~ ${c.path}`;
  }).join(', ') + (changes.length > max ? ` (+${changes.length - max})` : '');
}

function normalizeOpName(op = {}) {
  return String(op.op || op.type || op.action || '').trim();
}

function validateOperationFields(opName, fields, allowed, excluded = []) {
  const keys = Object.keys(fields || {}).filter(k => !excluded.includes(k));
  const unknown = keys.filter(k => !allowed.includes(k));
  if (unknown.length > 0) {
    throw new AppError('INVALID_ARGUMENTS', `Campo(s) não suportado(s) em "${opName}": ${unknown.join(', ')}.`, {
      status: 400,
      details: { operation: opName, unknownFields: unknown, allowedFields: allowed }
    });
  }
  if (keys.length === 0) {
    throw new AppError('INVALID_ARGUMENTS', `Operação "${opName}" sem campos para alterar.`, {
      status: 400,
      details: { operation: opName, allowedFields: allowed }
    });
  }
  const out = {};
  for (const k of keys) out[k] = fields[k];
  return out;
}

function getPatch(op = {}, opName, excluded, allowed) {
  if (op.patch !== undefined) {
    if (!op.patch || typeof op.patch !== 'object' || Array.isArray(op.patch)) {
      throw new AppError('INVALID_ARGUMENTS', `"patch" de "${opName}" deve ser um objeto.`, {
        status: 400,
        details: { operation: opName }
      });
    }
    return validateOperationFields(opName, op.patch, allowed, []);
  }
  const rest = {};
  for (const k of Object.keys(op)) {
    if (!excluded.includes(k)) rest[k] = op[k];
  }
  return validateOperationFields(opName, rest, allowed, []);
}

function resolveSceneIndex(scenes, op = {}, { max = null, field = 'sceneIndex' } = {}) {
  const upper = max === null ? scenes.length : max;
  if (op.sceneId !== undefined && op.sceneId !== null) {
    const idx = scenes.findIndex(s => String(s.id) === String(op.sceneId));
    if (idx === -1) {
      throw new AppError('INVALID_OPERATION', `Cena com sceneId "${op.sceneId}" não encontrada.`, {
        status: 400,
        details: { sceneId: op.sceneId, availableIds: scenes.map(s => s.id) }
      });
    }
    return idx;
  }
  const raw = op[field];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > upper) {
    throw new AppError('INVALID_ARGUMENTS', `${field} deve ser um inteiro entre 1 e ${upper} (1-based).`, {
      status: 400,
      details: { field, value: raw, min: 1, max: upper, scenesCount: scenes.length }
    });
  }
  return n - 1;
}

function nextTempSceneId(scenes) {
  let max = 0;
  for (const s of scenes) {
    const n = Number(s?.id);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max + 1;
}

function ensureCanAdd(scenes, howMany = 1) {
  if (scenes.length + howMany > MAX_SCENES) {
    throw new AppError('VALIDATION_ERROR', `O Blueprint aceita no máximo ${MAX_SCENES} cenas (atualmente ${scenes.length}).`, {
      status: 422,
      details: { scenesCount: scenes.length, maxScenes: MAX_SCENES, adding: howMany }
    });
  }
}

function applySingleOperation(bp, op, ctx = {}) {
  const idxLabel = ctx.index !== undefined ? `operations[${ctx.index}]` : 'operação';
  if (!op || typeof op !== 'object') {
    throw new AppError('INVALID_ARGUMENTS', `${idxLabel} deve ser um objeto.`, {
      status: 400,
      details: { validOperations: VALID_OPERATIONS }
    });
  }
  const opName = normalizeOpName(op);
  if (!VALID_OPERATIONS.includes(opName)) {
    throw new AppError('INVALID_OPERATION', `Operação desconhecida em ${idxLabel}: "${opName || '(vazia)'}".`, {
      status: 400,
      details: { operation: opName || null, validOperations: VALID_OPERATIONS }
    });
  }

  bp.audio = bp.audio || {};
  bp.brand = bp.brand || {};
  if (!Array.isArray(bp.scenes)) bp.scenes = [];

  switch (opName) {
    case 'project.update': {
      const patch = getPatch(op, opName, ['op', 'type', 'action', 'patch'], PROJECT_UPDATE_FIELDS);
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'title') bp.projectTitle = v;
        else if (k === 'formats') bp.formats = Array.isArray(v) ? v : v;
        else bp[k] = v;
      }
      return `${opName}: ${Object.keys(patch).join(', ')}`;
    }

    case 'brand.set': {
      const patch = getPatch(op, opName, ['op', 'type', 'action', 'patch'], BRAND_FIELDS);
      bp.brand = { ...bp.brand, ...patch };
      return `${opName}: ${Object.keys(patch).join(', ')}`;
    }

    case 'audio.set': {
      const patch = getPatch(op, opName, ['op', 'type', 'action', 'patch'], AUDIO_FIELDS);
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'clearMusic') {
          if (v) {
            bp.audio.customMusicPath = null;
            bp.audio.customMusicName = null;
          }
        } else {
          bp.audio[k] = v;
        }
      }
      return `${opName}: ${Object.keys(patch).filter(k => k !== 'clearMusic').join(', ') || 'clearMusic'}`;
    }

    case 'music.clear': {
      bp.audio.customMusicPath = null;
      bp.audio.customMusicName = null;
      return 'music.clear';
    }

    case 'blueprint.replace': {
      if (!op.blueprint || typeof op.blueprint !== 'object' || Array.isArray(op.blueprint)) {
        throw new AppError('INVALID_ARGUMENTS', 'blueprint.replace exige o campo "blueprint" (objeto).', {
          status: 400,
          details: { operation: opName }
        });
      }
      const replacement = cloneJson(op.blueprint);
      if (!replacement.jevAudit && ctx.project?.blueprint?.jevAudit) {
        replacement.jevAudit = cloneJson(ctx.project.blueprint.jevAudit);
      }
      Object.keys(bp).forEach(k => { delete bp[k]; });
      Object.assign(bp, replacement);
      return 'blueprint.replace';
    }

    case 'scene.add': {
      let sceneInput;
      if (op.scene !== undefined) {
        if (!op.scene || typeof op.scene !== 'object' || Array.isArray(op.scene)) {
          throw new AppError('INVALID_ARGUMENTS', 'scene.add: "scene" deve ser um objeto.', { status: 400 });
        }
        sceneInput = validateOperationFields(opName, op.scene, SCENE_ADD_FIELDS, []);
      } else {
        sceneInput = getPatch(op, opName, ['op', 'type', 'action', 'position'], SCENE_ADD_FIELDS);
      }
      ensureCanAdd(bp.scenes, 1);
      const scene = {
        ...cloneJson(sceneInput),
        id: sceneInput.id !== undefined ? sceneInput.id : nextTempSceneId(bp.scenes)
      };
      if (scene.layoutData && typeof scene.layoutData === 'object') {
        scene.layoutData = cloneJson(scene.layoutData);
      }
      let insertAt = bp.scenes.length;
      if (op.position !== undefined) {
        if (op.position === 'start') insertAt = 0;
        else if (op.position === 'end') insertAt = bp.scenes.length;
        else {
          const pos = Number(op.position);
          if (!Number.isInteger(pos) || pos < 1 || pos > bp.scenes.length + 1) {
            throw new AppError('INVALID_ARGUMENTS', `scene.add: position deve ser 1..${bp.scenes.length + 1} (1-based) ou "start"/"end".`, {
              status: 400,
              details: { position: op.position, min: 1, max: bp.scenes.length + 1 }
            });
          }
          insertAt = pos - 1;
        }
      }
      bp.scenes.splice(insertAt, 0, scene);
      return `scene.add (posição ${insertAt + 1})`;
    }

    case 'scene.remove': {
      const idx = resolveSceneIndex(bp.scenes, op);
      if (bp.scenes.length <= 1) {
        throw new AppError('INVALID_OPERATION', 'Não é possível remover a única cena do Blueprint.', {
          status: 400,
          details: { scenesCount: bp.scenes.length }
        });
      }
      bp.scenes.splice(idx, 1);
      return `scene.remove (cena ${idx + 1})`;
    }

    case 'scene.update': {
      const idx = resolveSceneIndex(bp.scenes, op);
      const patch = getPatch(op, opName, ['op', 'type', 'action', 'sceneIndex', 'sceneId', 'patch'], SCENE_UPDATE_FIELDS);
      const current = bp.scenes[idx] || {};
      const next = { ...current };
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'layoutData' && v && typeof v === 'object' && !Array.isArray(v)) {
          next.layoutData = { ...(current.layoutData || {}), ...cloneJson(v) };
        } else {
          next[k] = v;
        }
      }
      if (patch.customMediaPath === null && patch.visualMode === undefined) {
        next.visualMode = 'auto';
        next.customMediaType = patch.customMediaType !== undefined ? patch.customMediaType : null;
        next.customMediaName = patch.customMediaName !== undefined ? patch.customMediaName : null;
      }
      bp.scenes[idx] = next;
      return `scene.update (cena ${idx + 1}: ${Object.keys(patch).join(', ')})`;
    }

    case 'scene.reorder': {
      const fromIdx = op.sceneId !== undefined
        ? resolveSceneIndex(bp.scenes, op)
        : resolveSceneIndex(bp.scenes, op, { field: 'from' });
      const toRaw = op.to !== undefined ? op.to : op.position;
      const toPos = Number(toRaw);
      if (!Number.isInteger(toPos) || toPos < 1 || toPos > bp.scenes.length) {
        throw new AppError('INVALID_ARGUMENTS', `scene.reorder: "to" deve ser um inteiro entre 1 e ${bp.scenes.length} (1-based).`, {
          status: 400,
          details: { to: toRaw, min: 1, max: bp.scenes.length, scenesCount: bp.scenes.length }
        });
      }
      const toIdx = toPos - 1;
      if (fromIdx !== toIdx) {
        const [moved] = bp.scenes.splice(fromIdx, 1);
        bp.scenes.splice(toIdx, 0, moved);
      }
      return `scene.reorder (cena ${fromIdx + 1} → ${toPos})`;
    }

    case 'scene.duplicate': {
      const idx = resolveSceneIndex(bp.scenes, op);
      ensureCanAdd(bp.scenes, 1);
      const copy = cloneJson(bp.scenes[idx]);
      copy.id = nextTempSceneId(bp.scenes);
      bp.scenes.splice(idx + 1, 0, copy);
      return `scene.duplicate (cena ${idx + 1})`;
    }

    case 'scene.split': {
      const idx = resolveSceneIndex(bp.scenes, op);
      ensureCanAdd(bp.scenes, 1);
      const scene = bp.scenes[idx] || {};
      const words = String(scene.narration || '').trim().split(/\s+/).filter(Boolean);
      if (words.length < 2) {
        throw new AppError('INVALID_OPERATION', `scene.split: a cena ${idx + 1} precisa ter ao menos 2 palavras na narração.`, {
          status: 400,
          details: { sceneIndex: idx + 1, wordsCount: words.length }
        });
      }
      let atWord = op.atWord !== undefined ? Number(op.atWord) : Math.ceil(words.length / 2);
      if (!Number.isInteger(atWord) || atWord < 1 || atWord >= words.length) {
        throw new AppError('INVALID_ARGUMENTS', `scene.split: atWord deve ser um inteiro entre 1 e ${words.length - 1}.`, {
          status: 400,
          details: { atWord: op.atWord, min: 1, max: words.length - 1, wordsCount: words.length }
        });
      }
      const firstWords = words.slice(0, atWord);
      const secondWords = words.slice(atWord);
      const speed = Number(ctx.blueprint?.audio?.speed) > 0 ? Number(ctx.blueprint.audio.speed) : 1.04;
      const baseDur = Number(scene.durationSec) > 0
        ? Number(scene.durationSec)
        : estimateSceneDuration(scene, speed);
      const ratio = atWord / words.length;
      let dur1 = Number(Math.max(2, Math.min(45, baseDur * ratio)).toFixed(1));
      let dur2 = Number(Math.max(2, Math.min(45, baseDur - dur1)).toFixed(1));
      if (dur1 + dur2 > 45) dur2 = Number(Math.max(2, 45 - dur1).toFixed(1));

      const secondNarration = secondWords.join(' ');
      const firstScene = {
        ...scene,
        narration: firstWords.join(' '),
        durationSec: dur1
      };
      const secondScene = {
        ...cloneJson(scene),
        id: nextTempSceneId(bp.scenes),
        role: 'insight',
        headline: secondNarration.slice(0, 56),
        narration: secondNarration,
        durationSec: dur2,
        customMediaPath: null,
        customMediaType: null,
        customMediaName: null
      };
      if (secondScene.visualMode === 'user_upload') secondScene.visualMode = 'auto';
      bp.scenes.splice(idx, 1, firstScene, secondScene);
      return `scene.split (cena ${idx + 1} em 2: ${atWord}+${words.length - atWord} palavras)`;
    }

    case 'scene.trim': {
      const idx = resolveSceneIndex(bp.scenes, op);
      const scene = bp.scenes[idx] || {};
      const speed = Number(ctx.blueprint?.audio?.speed) > 0 ? Number(ctx.blueprint.audio.speed) : 1.04;
      const base = Number(scene.durationSec) > 0
        ? Number(scene.durationSec)
        : estimateSceneDuration(scene, speed);
      let nextDur;
      if (op.durationSec !== undefined) {
        const d = Number(op.durationSec);
        if (!Number.isFinite(d) || d < 2 || d > 45) {
          throw new AppError('VALIDATION_ERROR', 'scene.trim: durationSec deve estar entre 2 e 45 segundos.', {
            status: 422,
            details: { durationSec: op.durationSec, min: 2, max: 45 }
          });
        }
        nextDur = d;
      } else if (op.deltaSec !== undefined) {
        const delta = Number(op.deltaSec);
        if (!Number.isFinite(delta)) {
          throw new AppError('INVALID_ARGUMENTS', 'scene.trim: deltaSec deve ser numérico.', { status: 400 });
        }
        nextDur = base + delta;
      } else {
        throw new AppError('INVALID_ARGUMENTS', 'scene.trim exige "durationSec" (absoluto) ou "deltaSec" (relativo).', {
          status: 400,
          details: { allowedFields: ['durationSec', 'deltaSec'] }
        });
      }
      nextDur = Number(Math.max(2, Math.min(45, nextDur)).toFixed(1));
      bp.scenes[idx] = { ...scene, durationSec: nextDur };
      return `scene.trim (cena ${idx + 1}: ${base}s → ${nextDur}s)`;
    }

    case 'scene.clearMedia': {
      const idx = resolveSceneIndex(bp.scenes, op);
      const scene = bp.scenes[idx] || {};
      bp.scenes[idx] = {
        ...scene,
        visualMode: 'auto',
        customMediaPath: null,
        customMediaType: null,
        customMediaName: null
      };
      return `scene.clearMedia (cena ${idx + 1})`;
    }

    case 'scene.setMedia': {
      const idx = resolveSceneIndex(bp.scenes, op);
      const rawPath = String(op.path || op.customMediaPath || '').trim();
      if (!rawPath) {
        throw new AppError('INVALID_ARGUMENTS', 'scene.setMedia exige o campo "path" com o caminho do arquivo de mídia.', {
          status: 400
        });
      }
      if (!require('fs').existsSync(rawPath)) {
        throw new AppError('FILE_NOT_FOUND', `Arquivo de mídia não encontrado: ${rawPath}`, {
          status: 404,
          details: { path: rawPath }
        });
      }
      const isVideo = op.mediaType === 'video'
        || (op.mediaType !== 'image' && /\.(mp4|mov|webm|mkv)$/i.test(rawPath));
      const scene = bp.scenes[idx] || {};
      bp.scenes[idx] = {
        ...scene,
        visualMode: 'user_upload',
        customMediaPath: rawPath,
        customMediaType: isVideo ? 'video' : 'image',
        customMediaName: op.mediaName || require('path').basename(rawPath)
      };
      return `scene.setMedia (cena ${idx + 1})`;
    }

    default:
      throw new AppError('INVALID_OPERATION', `Operação não implementada: "${opName}".`, {
        status: 400,
        details: { validOperations: VALID_OPERATIONS }
      });
  }
}

function buildFallbackMeta(project) {
  const bp = project?.blueprint || {};
  const audio = bp.audio || {};
  return {
    title: project?.title || bp.projectTitle,
    brands: bp.brand,
    brandName: bp.brand?.name,
    brandHandle: bp.brand?.handle,
    brandColors: bp.brand?.colors,
    brandLogoPath: bp.brand?.logoPath,
    brandLogoPosition: bp.brand?.logoPosition,
    customMusicPath: audio.customMusicPath,
    customMusicName: audio.customMusicName,
    captionStyle: bp.captionStyle,
    captionMode: bp.captionMode,
    colorGrade: bp.colorGrade,
    transition: bp.transition,
    mediaStrategy: bp.mediaStrategy,
    targetDurationSec: bp.targetDurationSec,
    renderEngine: bp.renderEngine,
    pace: bp.pace,
    speed: audio.speed,
    musicVolume: audio.musicVolume,
    sfxEnabled: audio.sfxEnabled,
    musicMood: audio.musicMood,
    multiCut: bp.multiCut,
    visionCuration: bp.visionCuration,
    directorEngine: bp.directorEngine
  };
}

function checkConcurrency(project, { expectedChecksum, expectedUpdatedAt, checksumBefore }) {
  const currentChecksum = checksumBefore || computeBlueprintChecksum(project?.blueprint || {});
  if (expectedChecksum) {
    const expected = normalizeChecksumInput(expectedChecksum);
    if (expected !== currentChecksum) {
      throw new AppError('VERSION_CONFLICT', 'O Blueprint foi alterado desde que você o carregou (checksum divergente).', {
        status: 409,
        retryable: false,
        hint: 'Recarregue o projeto, revise o diff e reaplique usando o blueprintChecksum atualizado.',
        details: {
          expectedChecksum: expected,
          currentChecksum,
          currentUpdatedAt: project.updatedAt || null
        }
      });
    }
  }
  if (expectedUpdatedAt) {
    const expected = String(expectedUpdatedAt).trim();
    if (expected !== String(project.updatedAt || '')) {
      throw new AppError('VERSION_CONFLICT', 'O projeto foi alterado desde que você o carregou (updatedAt divergente).', {
        status: 409,
        retryable: false,
        hint: 'Recarregue o projeto e reaplique a edição.',
        details: {
          expectedUpdatedAt: expected,
          currentUpdatedAt: project.updatedAt || null,
          currentChecksum
        }
      });
    }
  }
  return currentChecksum;
}

function mergeValidation(rawValidation, finalValidation) {
  const errors = [...(rawValidation?.errors || [])];
  const seen = new Set(errors.map(e => `${e.code}|${e.path}`));
  for (const e of (finalValidation?.errors || [])) {
    const key = `${e.code}|${e.path}`;
    if (!seen.has(key)) {
      seen.add(key);
      errors.push(e);
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings: finalValidation?.warnings || [],
    checks: finalValidation?.checks || [],
    stats: finalValidation?.stats || null,
    sceneDiagnostics: finalValidation?.sceneDiagnostics || []
  };
}

/**
 * Finaliza uma candidata a Blueprint (após ops ou revisão NL): sanitiza, valida,
 * calcula diff/checksums e opcionalmente aplica de forma atômica.
 */
function finalizeBlueprintCandidate(project, rawCandidate, options = {}) {
  const {
    dryRun = false,
    validateOnly = false,
    expectedChecksum = null,
    expectedUpdatedAt = null,
    label = null,
    includeBlueprint = true,
    appliedOperations = [],
    preserveMissingJevAudit = true,
    chatEntries = null
  } = options;

  const checksumBefore = computeBlueprintChecksum(project.blueprint || {});
  checkConcurrency(project, { expectedChecksum, expectedUpdatedAt, checksumBefore });

  const rawClone = cloneJson(rawCandidate || {});
  if (preserveMissingJevAudit && !rawClone.jevAudit && project.blueprint?.jevAudit) {
    rawClone.jevAudit = cloneJson(project.blueprint.jevAudit);
  }

  const rawValidation = validateBlueprint(rawClone);
  const savedSettings = loadSettings();
  const nextBlueprint = sanitizeBlueprint(rawClone, buildFallbackMeta(project), savedSettings);
  const finalValidation = validateBlueprint(nextBlueprint);
  const validation = mergeValidation(rawValidation, finalValidation);

  const changes = diffBlueprints(project.blueprint || {}, nextBlueprint);
  const checksumAfter = computeBlueprintChecksum(nextBlueprint);
  const changed = checksumAfter !== checksumBefore;

  const result = {
    ok: true,
    projectId: project.id,
    dryRun: Boolean(dryRun),
    validateOnly: Boolean(validateOnly),
    valid: validation.ok,
    applied: false,
    changed,
    checksumBefore,
    checksumAfter,
    changes,
    changesCount: changes.length,
    appliedOperations,
    validation,
    project: null
  };

  if (validateOnly || dryRun) {
    if (includeBlueprint) result.proposedBlueprint = nextBlueprint;
    return result;
  }

  if (!validation.ok) {
    throw new AppError('BLUEPRINT_VALIDATION_FAILED', `Edição rejeitada: ${validation.errors.length} erro(s) de validação no Blueprint.`, {
      status: 422,
      retryable: false,
      hint: 'Use validate_video_blueprint (ou dryRun:true) para inspecionar errors/warnings e corrija as operações.',
      details: {
        errors: validation.errors,
        warnings: validation.warnings.slice(0, 12),
        changes,
        checksumBefore,
        checksumAfter
      }
    });
  }

  if (!changed) {
    result.project = project;
    result.checksumAfter = checksumBefore;
    return result;
  }

  const now = new Date().toISOString();
  const auditLabel = label || `Edição estruturada${appliedOperations.length ? `: ${appliedOperations.slice(0, 3).join('; ')}` : ''}`;

  const updated = updateProject(project.id, p => {
    // Revalidação otimista dentro do updater (proteção contra corrida)
    const currentChecksum = computeBlueprintChecksum(p.blueprint || {});
    if (currentChecksum !== checksumBefore) {
      throw new AppError('VERSION_CONFLICT', 'O Blueprint foi alterado por outra requisição durante a edição.', {
        status: 409,
        retryable: false,
        hint: 'Recarregue o projeto e reaplique a edição.',
        details: { currentChecksum, expectedChecksum: checksumBefore }
      });
    }
    if (areBlueprintsEqual(p.blueprint || {}, nextBlueprint)) {
      return p;
    }
    const hist = appendBlueprintHistory(p, nextBlueprint, auditLabel);
    const chatHistory = Array.isArray(p.chatHistory) ? p.chatHistory : [];
    const newEntries = Array.isArray(chatEntries) && chatEntries.length > 0
      ? chatEntries.map(e => ({ role: e.role || 'director', text: String(e.text || ''), at: e.at || now }))
      : [{
        role: 'director',
        text: `🧩 [Edição estruturada] ${auditLabel} (${changes.length} alteração(ões): ${describeChanges(changes)}).`,
        at: now
      }];
    return {
      ...p,
      title: nextBlueprint.projectTitle || p.title,
      blueprint: nextBlueprint,
      ...hist,
      chatHistory: [...chatHistory, ...newEntries]
    };
  });

  result.applied = true;
  result.project = updated;
  return result;
}

/**
 * Aplica uma lista de operações tipadas sobre o Blueprint do projeto.
 */
function editProjectBlueprint(input = {}) {
  const {
    projectId,
    project: providedProject,
    operations,
    dryRun = false,
    validateOnly = false,
    expectedChecksum = null,
    expectedUpdatedAt = null,
    label = null,
    includeBlueprint = true
  } = input;

  const project = providedProject || getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId || ''}" não encontrado.`, {
      status: 404,
      details: { projectId: projectId || null }
    });
  }

  if (operations !== undefined && operations !== null && !Array.isArray(operations)) {
    throw new AppError('INVALID_ARGUMENTS', 'Campo "operations" deve ser uma lista (array) de operações tipadas.', {
      status: 400,
      details: { validOperations: VALID_OPERATIONS }
    });
  }
  const ops = Array.isArray(operations) ? operations : [];
  if (!validateOnly && ops.length === 0) {
    throw new AppError('INVALID_ARGUMENTS', 'Informe ao menos 1 operação em "operations" (ou use validateOnly:true para validar o Blueprint atual).', {
      status: 400,
      details: { validOperations: VALID_OPERATIONS }
    });
  }

  if (ops.length > 60) {
    throw new AppError('INVALID_ARGUMENTS', 'Máximo de 60 operações por edição.', { status: 400 });
  }

  // Checagem antecipada de concorrência antes de executar operações
  checkConcurrency(project, {
    expectedChecksum,
    expectedUpdatedAt,
    checksumBefore: computeBlueprintChecksum(project.blueprint || {})
  });

  const rawCandidate = cloneJson(project.blueprint || {});
  const appliedOperations = [];
  for (let i = 0; i < ops.length; i++) {
    const desc = applySingleOperation(rawCandidate, ops[i], { index: i, project, blueprint: project.blueprint });
    appliedOperations.push(desc);
  }

  return finalizeBlueprintCandidate(project, rawCandidate, {
    dryRun,
    validateOnly,
    expectedChecksum,
    expectedUpdatedAt,
    label,
    includeBlueprint,
    appliedOperations
  });
}

/**
 * Aplica o resultado de uma revisão em linguagem natural (reviseVideoBlueprint)
 * com o mesmo pipeline de sanitização, validação, diff e concorrência otimista.
 */
function applyRevisedBlueprint({
  projectId,
  project: providedProject,
  blueprint,
  instruction = '',
  reply = '',
  engine = null,
  dryRun = false,
  expectedChecksum = null,
  expectedUpdatedAt = null,
  label = null,
  includeBlueprint = true
}) {
  const project = providedProject || getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId || ''}" não encontrado.`, {
      status: 404,
      details: { projectId: projectId || null }
    });
  }
  if (!blueprint || typeof blueprint !== 'object') {
    throw new AppError('INVALID_ARGUMENTS', 'Resultado de revisão sem Blueprint válido.', { status: 400 });
  }
  const now = new Date().toISOString();
  const rawInstr = String(instruction || '').trim();
  const shortInstr = rawInstr.slice(0, 48);
  const chatEntries = [];
  if (rawInstr) chatEntries.push({ role: 'user', text: rawInstr, at: now });
  chatEntries.push({
    role: 'director',
    text: String(reply || 'Revisão aplicada ao Blueprint.').slice(0, 1200),
    at: now
  });
  return finalizeBlueprintCandidate(project, blueprint, {
    dryRun,
    validateOnly: false,
    expectedChecksum,
    expectedUpdatedAt,
    label: label || (shortInstr ? `Revisão: ${shortInstr}` : 'Revisão de Blueprint'),
    includeBlueprint,
    appliedOperations: [`revise${engine ? ` (${engine})` : ''}: ${shortInstr || 'instrução'}`],
    preserveMissingJevAudit: true,
    chatEntries
  });
}

module.exports = {
  VALID_OPERATIONS,
  diffBlueprints,
  describeChanges,
  computeBlueprintChecksum,
  editProjectBlueprint,
  applyRevisedBlueprint,
  finalizeBlueprintCandidate
};
