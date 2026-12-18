const fs = require('fs');
const {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  COLOR_GRADES,
  SCENE_LAYOUTS,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES,
  VOICE_CATALOG
} = require('../contracts/designTokens');
const { wrapHeadlineLines, estimateTextWidth } = require('../contracts/textLayout');
const {
  buildWordTimeline,
  groupIntoCaptionWindows,
  splitNarrationIntoKaraokeSteps,
  splitIntoSentences
} = require('../contracts/captionTimeline');

const VALID_FORMATS = Object.keys(VIDEO_FORMATS);
const VALID_CAPTION_STYLES = CAPTION_STYLES.map(s => s.id);
const VALID_COLOR_GRADES = COLOR_GRADES.map(g => g.id);
const VALID_LAYOUTS = SCENE_LAYOUTS.map(l => l.id);
const VALID_TRANSITIONS = TRANSITION_STYLES.map(t => t.id);
const VALID_MEDIA_STRATEGIES = MEDIA_STRATEGIES.map(m => m.id);
const VALID_MUSIC_MOODS = MUSIC_MOODS.map(m => m.id);
const VALID_CAPTION_MODES = CAPTION_MODES.map(m => m.id);
const VALID_VOICES = new Set(VOICE_CATALOG.map(v => (typeof v === 'string' ? v : v.id)));
const VALID_VISUAL_MODES = ['auto', 'broll', 'stock_photo', 'ai_image', 'source_image', 'user_upload'];
const VALID_ROLES = ['hook', 'insight', 'cta'];

const LAYOUT_DATA_REQUIREMENTS = {
  'big-stat': ['statValue', 'statLabel'],
  'stat-duo': ['leftValue', 'rightValue'],
  'myth-vs-fact': ['mythText', 'factText'],
  'metric-bars': ['bars'],
  'numbered-pillars': ['pillars'],
  'bullet-checklist': ['bullets'],
  'timeline-steps': ['steps'],
  'feature-spotlight': ['featureTitle'],
  'split-compare': ['beforeText', 'afterText'],
  'quote-spotlight': ['quoteAuthor'],
  'cta-endcard': ['ctaButton'],
  'side-panel': ['sidePoints'],
  'bottom-sheet': ['sheetSub'],
  'corner-card': ['cornerTag', 'cornerHighlight'],
  'giant-number': ['numberValue', 'numberLabel'],
  'poster-collage': ['posterItems'],
  'ticker-band': ['tickerWords', 'tickerSub']
};

const HEADLINE_FONT_SIZE_BY_FORMAT = {
  '9:16': 92,
  '4:5': 86,
  '1:1': 82,
  '16:9': 80
};

const MAX_HEADLINE_LINES_BY_LAYOUT = {
  'hero-broll': 4,
  'quote-spotlight': 4,
  'big-stat': 3,
  'stat-duo': 3,
  'myth-vs-fact': 3,
  'metric-bars': 3,
  'numbered-pillars': 3,
  'bullet-checklist': 3,
  'split-compare': 3,
  'timeline-steps': 3,
  'feature-spotlight': 3,
  'cta-endcard': 3,
  'side-panel': 4,
  'bottom-sheet': 3,
  'corner-card': 4,
  'giant-number': 3,
  'poster-collage': 3,
  'ticker-band': 3
};

const SENTENCE_END_RE = /[.!?…]["'”’)\]]*$/;

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function estimateSceneDuration(scene = {}, speed = 1.04) {
  const explicit = Number(scene.durationSec);
  if (Number.isFinite(explicit) && explicit >= 2.0 && explicit <= 45) return Number(explicit.toFixed(1));
  const narration = String(scene.narration || scene.headline || 'Cena em destaque.');
  const wordCount = Math.max(1, narration.split(/\s+/).filter(Boolean).length);
  const auto = Math.max(2.6, (wordCount / (2.45 * (speed || 1.04))) + 0.7);
  return Number(Math.min(35, auto).toFixed(1));
}

function computeHeadlineFit(headline, formatId, layoutId) {
  const fmt = VIDEO_FORMATS[formatId] || VIDEO_FORMATS['9:16'];
  const fontSize = HEADLINE_FONT_SIZE_BY_FORMAT[formatId] || 88;
  const marginX = formatId === '9:16' ? 68 : 92;
  const isLandscape = fmt.width > fmt.height;
  const isSquareFormat = Math.abs(fmt.width - fmt.height) < 40;
  const portraitWidthFactor = isSquareFormat ? 0.68 : 0.62;
  const layoutWidthFactor = isLandscape
    ? {
        'side-panel': 0.4,
        'corner-card': 0.36,
        'bottom-sheet': 0.94,
        'giant-number': 0.9,
        'poster-collage': 0.94,
        'ticker-band': 0.74
      }[layoutId]
    : {
        'side-panel': 0.58,
        'corner-card': portraitWidthFactor,
        'bottom-sheet': 0.94,
        'giant-number': 0.92,
        'poster-collage': 0.94,
        'ticker-band': 0.94
      }[layoutId];
  const availableWidth = Math.round((fmt.width - marginX * 2) * (layoutWidthFactor || 1));
  const maxChars = Math.max(8, Math.floor(availableWidth / (fontSize * 0.58)));
  const maxLines = MAX_HEADLINE_LINES_BY_LAYOUT[layoutId] || 3;
  const text = String(headline || '').trim();
  if (!text) return { ok: true, lines: 0, maxLines, maxChars, overflow: false };
  const lines = wrapHeadlineLines(text, maxChars);
  const words = text.split(/\s+/).filter(Boolean);
  let widestWord = '';
  let widestWordPx = 0;
  for (const w of words) {
    const px = estimateTextWidth(w, fontSize);
    if (px > widestWordPx) {
      widestWordPx = px;
      widestWord = w;
    }
  }
  const wordOverflow = widestWordPx > availableWidth;
  const linesOverflow = lines.length > maxLines;
  return {
    ok: !wordOverflow && !linesOverflow,
    overflow: wordOverflow || linesOverflow,
    lines: lines.length,
    maxLines,
    maxChars,
    lineTexts: lines,
    wordOverflow,
    linesOverflow,
    widestWord: wordOverflow ? widestWord : null,
    widestWordPx: Math.round(widestWordPx),
    availableWidth
  };
}

/**
 * Validação pré-render / pré-aplicação do Video Blueprint.
 * Retorna erros (bloqueantes) e warnings (orientação) estruturados, com paths e hints.
 */
function validateBlueprint(blueprint = {}, options = {}) {
  const raw = blueprint && typeof blueprint === 'object' ? blueprint : {};
  const errors = [];
  const warnings = [];
  const checks = [];
  const stats = {
    scenesCount: 0,
    totalDurationSec: 0,
    targetDurationSec: Number(raw.targetDurationSec) || 30,
    formats: [],
    captionMode: raw.captionMode || 'karaoke',
    captionStyle: raw.captionStyle || 'hormoza-bold',
    captionWindowsCount: 0,
    captionStepsCount: 0,
    estimatedDurationSec: 0
  };

  const addCheck = (id, status, message, details = null) => {
    checks.push({ id, status, message, ...(details ? { details } : {}) });
  };
  const addError = (code, message, path, extra = {}) => {
    errors.push({ code, message, path, ...extra });
  };
  const addWarning = (code, message, path, extra = {}) => {
    warnings.push({ code, message, path, ...extra });
  };

  // 1. Estrutura básica
  const scenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  stats.scenesCount = scenes.length;
  if (!Array.isArray(raw.scenes) || scenes.length === 0) {
    addError('BLUEPRINT_NO_SCENES', 'O Video Blueprint precisa ter ao menos 1 cena.', 'scenes', {
      hint: 'Use edit_video_blueprint com scene.add para adicionar cenas.'
    });
    addCheck('structure', 'fail', 'Blueprint sem cenas.');
  } else if (scenes.length > 18) {
    addError('TOO_MANY_SCENES', `O Blueprint possui ${scenes.length} cenas; o máximo suportado é 18.`, 'scenes', {
      details: { scenesCount: scenes.length, maxScenes: 18 }
    });
    addCheck('structure', 'fail', `Excesso de cenas (${scenes.length}/18).`);
  } else {
    addCheck('structure', 'pass', `${scenes.length} cena(s) no Blueprint.`);
    if (scenes.length > 12) addWarning('MANY_SCENES', 'Muitas cenas podem alongar o vídeo e reduzir retenção.', 'scenes');
  }

  // 2. Formatos e enums globais
  let formats = Array.isArray(raw.formats) && raw.formats.length > 0 ? raw.formats : null;
  if (!formats) {
    addWarning('FORMATS_DEFAULTED', 'Nenhum formato informado; será usado 9:16 por padrão.', 'formats');
    formats = ['9:16'];
  }
  const invalidFormats = formats.filter(f => !VALID_FORMATS.includes(f));
  if (invalidFormats.length > 0) {
    addError('INVALID_FORMATS', `Formato(s) inválido(s): ${invalidFormats.join(', ')}.`, 'formats', {
      details: { invalidFormats, validFormats: VALID_FORMATS }
    });
  }
  stats.formats = formats.filter(f => VALID_FORMATS.includes(f));

  const enumChecks = [
    ['captionStyle', raw.captionStyle, VALID_CAPTION_STYLES, 'estilo de legenda'],
    ['captionMode', raw.captionMode, VALID_CAPTION_MODES, 'modo de legenda'],
    ['colorGrade', raw.colorGrade, VALID_COLOR_GRADES, 'color grading'],
    ['transition', raw.transition, VALID_TRANSITIONS, 'transição'],
    ['mediaStrategy', raw.mediaStrategy, VALID_MEDIA_STRATEGIES, 'estratégia de mídia'],
    ['renderEngine', raw.renderEngine, ['remotion', 'ffmpeg'], 'motor de render'],
    ['pace', raw.pace, ['fast', 'dynamic', 'calm'], 'ritmo']
  ];
  for (const [field, value, valid, label] of enumChecks) {
    if (value !== undefined && value !== null && !valid.includes(value)) {
      addError('INVALID_FIELD', `Valor inválido para ${field}: "${value}".`, field, {
        details: { field, value, validValues: valid },
        hint: `Use um dos valores válidos para ${label}.`
      });
    }
  }
  if (raw.targetDurationSec !== undefined) {
    const t = Number(raw.targetDurationSec);
    if (!Number.isFinite(t) || t < 10 || t > 300) {
      addError('INVALID_TARGET_DURATION', 'targetDurationSec deve estar entre 10 e 300 segundos.', 'targetDurationSec', {
        details: { value: raw.targetDurationSec, min: 10, max: 300 }
      });
    }
  }
  if (!errors.some(e => e.path.startsWith('formats') || e.code === 'INVALID_FIELD')) {
    addCheck('contract_fields', 'pass', 'Formatos e enums globais válidos.');
  }

  // 3. Áudio e marca
  const audio = raw.audio || {};
  if (audio.musicMood !== undefined && !VALID_MUSIC_MOODS.includes(audio.musicMood)) {
    addError('INVALID_FIELD', `Valor inválido para audio.musicMood: "${audio.musicMood}".`, 'audio.musicMood', {
      details: { validValues: VALID_MUSIC_MOODS }
    });
  }
  if (audio.speed !== undefined) {
    const sp = Number(audio.speed);
    if (!Number.isFinite(sp) || sp < 0.8 || sp > 1.35) {
      addWarning('AUDIO_SPEED_CLAMPED', 'audio.speed fora do intervalo 0.8–1.35; será ajustado automaticamente.', 'audio.speed', {
        details: { value: audio.speed }
      });
    }
  }
  if (audio.musicVolume !== undefined) {
    const mv = Number(audio.musicVolume);
    if (!Number.isFinite(mv) || mv < 0 || mv > 0.55) {
      addWarning('AUDIO_VOLUME_CLAMPED', 'audio.musicVolume fora do intervalo 0–0.55; será ajustado automaticamente.', 'audio.musicVolume', {
        details: { value: audio.musicVolume }
      });
    }
  }
  if (audio.voice && audio.voice !== 'auto' && audio.voice !== 'pt-BR') {
    const v = String(audio.voice);
    const known = VALID_VOICES.has(v) || v.startsWith('openai:') || v.startsWith('elevenlabs:');
    if (!known) {
      addWarning('UNKNOWN_VOICE', `Voz "${v}" não está no catálogo; verifique se o provider está configurado.`, 'audio.voice', {
        details: { voice: v }
      });
    }
  }
  if (audio.customMusicPath && !fs.existsSync(audio.customMusicPath)) {
    addError('MEDIA_MISSING', 'Trilha customizada não encontrada no disco.', 'audio.customMusicPath', {
      details: { path: audio.customMusicPath }
    });
  }
  const brand = raw.brand || {};
  if (!brand.name) addWarning('BRAND_NAME_MISSING', 'Nome da marca (brand.name) não definido.', 'brand.name');
  if (Array.isArray(brand.colors)) {
    const badColor = brand.colors.find(c => typeof c !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c));
    if (badColor) addWarning('BRAND_COLOR_INVALID', `Cor de marca inválida: "${badColor}".`, 'brand.colors');
  }

  // 4. Cenas: campos, mídia, legendas, headline
  const speed = Number(audio.speed) > 0 ? Number(audio.speed) : 1.04;
  const captionMode = VALID_CAPTION_MODES.includes(raw.captionMode) ? raw.captionMode : (raw.captionMode || 'karaoke');
  const headlineIssues = [];
  const captionIssues = [];
  const sceneDiagnostics = [];
  let totalDuration = 0;

  scenes.forEach((sc, idx) => {
    const scenePath = `scenes[${idx}]`;
    const sceneLabel = `Cena ${idx + 1}`;
    const narration = String(sc?.narration ?? sc?.speech ?? sc?.text ?? '').trim();
    const headline = sc?.headline === undefined ? null : String(sc.headline ?? '');
    const layout = sc?.layout || 'hero-broll';
    const durationSec = estimateSceneDuration(sc, speed);
    totalDuration += durationSec;
    const diag = {
      index: idx,
      sceneId: sc?.id ?? idx + 1,
      layout,
      role: sc?.role || null,
      headlineLength: headline ? headline.length : 0,
      narrationWords: narration ? narration.split(/\s+/).filter(Boolean).length : 0,
      estimatedDurationSec: durationSec,
      captionWindows: 0,
      headlineOverflow: []
    };

    if (!narration) {
      addError('SCENE_EMPTY_NARRATION', `${sceneLabel} está sem narração/fala.`, `${scenePath}.narration`, {
        sceneIndex: idx + 1
      });
    } else if (narration.length > 1200) {
      addWarning('NARRATION_LONG', `${sceneLabel} tem narração muito longa (${narration.length} chars).`, `${scenePath}.narration`, {
        sceneIndex: idx + 1
      });
    }
    if (headline === null) {
      addWarning('HEADLINE_MISSING', `${sceneLabel} sem headline explícita; será derivada da narração.`, `${scenePath}.headline`, {
        sceneIndex: idx + 1
      });
    } else if (headline.length > 92) {
      addWarning('HEADLINE_TOO_LONG', `${sceneLabel} tem headline com ${headline.length} chars (máx. 92).`, `${scenePath}.headline`, {
        sceneIndex: idx + 1,
        details: { length: headline.length, max: 92 }
      });
    }
    if (sc?.badge !== undefined && String(sc.badge).length > 26) {
      addWarning('BADGE_TOO_LONG', `${sceneLabel} tem badge com mais de 26 chars.`, `${scenePath}.badge`, { sceneIndex: idx + 1 });
    }
    if (sc?.durationSec !== undefined) {
      const d = Number(sc.durationSec);
      if (!Number.isFinite(d) || d < 2 || d > 45) {
        addError('INVALID_SCENE_DURATION', `${sceneLabel} tem durationSec inválido (${sc.durationSec}); use 2–45s.`, `${scenePath}.durationSec`, {
          sceneIndex: idx + 1,
          details: { value: sc.durationSec, min: 2, max: 45 }
        });
      }
    }
    if (sc?.role !== undefined && !VALID_ROLES.includes(sc.role)) {
      addError('INVALID_SCENE_ROLE', `${sceneLabel} tem role inválido: "${sc.role}".`, `${scenePath}.role`, {
        sceneIndex: idx + 1,
        details: { validValues: VALID_ROLES }
      });
    }
    if (sc?.layout !== undefined && !VALID_LAYOUTS.includes(sc.layout)) {
      addError('INVALID_SCENE_LAYOUT', `${sceneLabel} tem layout inválido: "${sc.layout}".`, `${scenePath}.layout`, {
        sceneIndex: idx + 1,
        details: { validValues: VALID_LAYOUTS }
      });
    }
    if (sc?.cameraMotion !== undefined && !CAMERA_MOTIONS.includes(sc.cameraMotion)) {
      addError('INVALID_CAMERA_MOTION', `${sceneLabel} tem cameraMotion inválido: "${sc.cameraMotion}".`, `${scenePath}.cameraMotion`, {
        sceneIndex: idx + 1,
        details: { validValues: CAMERA_MOTIONS }
      });
    }
    if (sc?.visualMode !== undefined && !VALID_VISUAL_MODES.includes(sc.visualMode)) {
      addError('INVALID_VISUAL_MODE', `${sceneLabel} tem visualMode inválido: "${sc.visualMode}".`, `${scenePath}.visualMode`, {
        sceneIndex: idx + 1,
        details: { validValues: VALID_VISUAL_MODES }
      });
    }
    // Mídia própria
    const mediaPath = sc?.customMediaPath;
    if (mediaPath && !fs.existsSync(mediaPath)) {
      addError('MEDIA_MISSING', `${sceneLabel} referencia mídia própria inexistente.`, `${scenePath}.customMediaPath`, {
        sceneIndex: idx + 1,
        details: { path: mediaPath }
      });
    }
    if (sc?.visualMode === 'user_upload' && !mediaPath) {
      addError('MEDIA_MISSING', `${sceneLabel} está em visualMode "user_upload" sem customMediaPath.`, `${scenePath}.visualMode`, {
        sceneIndex: idx + 1
      });
    }

    // layoutData mínimo
    const needed = LAYOUT_DATA_REQUIREMENTS[layout] || [];
    if (needed.length > 0) {
      const ld = sc?.layoutData && typeof sc.layoutData === 'object' ? sc.layoutData : {};
      const missing = needed.filter(key => {
        const v = ld[key];
        if (Array.isArray(v)) return v.filter(Boolean).length < 2;
        return v === undefined || v === null || String(v).trim() === '';
      });
      if (missing.length > 0) {
        addWarning('LAYOUT_DATA_MISSING', `${sceneLabel} (${layout}) sem layoutData completo (${missing.join(', ')}); o sanitizador preencherá automaticamente.`, `${scenePath}.layoutData`, {
          sceneIndex: idx + 1,
          details: { layout, missingFields: missing }
        });
      }
    }

    // Headlines nas dimensões de saída
    if (headline && VALID_LAYOUTS.includes(layout)) {
      for (const fmt of stats.formats) {
        const fit = computeHeadlineFit(headline, fmt, layout);
        if (!fit.ok) {
          const issue = {
            sceneIndex: idx + 1,
            sceneId: diag.sceneId,
            format: fmt,
            headline,
            lines: fit.lines,
            maxLines: fit.maxLines,
            maxChars: fit.maxChars,
            wordOverflow: fit.wordOverflow,
            widestWord: fit.widestWord
          };
          headlineIssues.push(issue);
          diag.headlineOverflow.push(issue);
        }
      }
    }

    // Legendas: janelas, sobreposição, frases, órfãs
    if (captionMode !== 'none' && narration) {
      const windowSize = captionMode === 'block' ? 6 : 4;
      const timedWords = buildWordTimeline(narration, durationSec, null);
      const windows = groupIntoCaptionWindows(timedWords, windowSize);
      diag.captionWindows = windows.length;
      stats.captionWindowsCount += windows.length;

      const sentences = splitIntoSentences(timedWords);
      for (const sentence of sentences) {
        // splitIntoSentences retorna grupos; garante que janelas nunca atravessem fronteira
        // (verificação indireta abaixo: nenhuma janela pode conter fim de frase no meio).
      }
      for (let wIdx = 0; wIdx < windows.length; wIdx++) {
        const win = windows[wIdx];
        if (win.words.length > windowSize) {
          const issue = { sceneIndex: idx + 1, windowIndex: wIdx, words: win.words.length, maxWords: windowSize };
          captionIssues.push({ code: 'CAPTION_WINDOW_TOO_LONG', ...issue });
          addWarning('CAPTION_WINDOW_TOO_LONG', `${sceneLabel}: janela de legenda com ${win.words.length} palavras (máx. ${windowSize}).`, `${scenePath}.narration`, {
            sceneIndex: idx + 1,
            details: issue
          });
        }
        if (win.words.length === 1 && timedWords.length > 2) {
          const issue = { sceneIndex: idx + 1, windowIndex: wIdx, text: win.words[0].word };
          captionIssues.push({ code: 'CAPTION_ORPHAN_WINDOW', ...issue });
          addWarning('CAPTION_ORPHAN_WINDOW', `${sceneLabel}: janela de legenda órfã de 1 palavra ("${win.words[0].word}").`, `${scenePath}.narration`, {
            sceneIndex: idx + 1,
            details: issue
          });
        }
        for (let k = 0; k < win.words.length - 1; k++) {
          if (SENTENCE_END_RE.test(win.words[k].word)) {
            const issue = { sceneIndex: idx + 1, windowIndex: wIdx, text: win.words.map(x => x.word).join(' ') };
            captionIssues.push({ code: 'CAPTION_SENTENCE_CROSS', ...issue });
            addError('CAPTION_SENTENCE_CROSS', `${sceneLabel}: janela de legenda atravessa fim de frase.`, `${scenePath}.narration`, {
              sceneIndex: idx + 1,
              details: issue
            });
            break;
          }
        }
        const text = win.words.map(x => x.word).join(' ');
        if (text.length > 46) {
          addWarning('CAPTION_LONG_WINDOW', `${sceneLabel}: janela de legenda longa (${text.length} chars): "${text.slice(0, 60)}..."`, `${scenePath}.narration`, {
            sceneIndex: idx + 1,
            details: { textLength: text.length, text }
          });
        }
        if (win.end <= win.start) {
          const issue = { sceneIndex: idx + 1, windowIndex: wIdx, start: win.start, end: win.end };
          captionIssues.push({ code: 'CAPTION_INVALID_TIME', ...issue });
          addError('CAPTION_INVALID_TIME', `${sceneLabel}: janela de legenda com tempo inválido.`, `${scenePath}.narration`, {
            sceneIndex: idx + 1,
            details: issue
          });
        }
        if (win.end > durationSec + 0.15) {
          addWarning('CAPTION_TIME_OVERFLOW', `${sceneLabel}: janela de legenda ultrapassa a duração da cena.`, `${scenePath}.durationSec`, {
            sceneIndex: idx + 1,
            details: { windowEnd: Number(win.end.toFixed(2)), durationSec }
          });
        }
        if (wIdx > 0) {
          const prev = windows[wIdx - 1];
          if (prev.end > win.start + 0.03) {
            const issue = { sceneIndex: idx + 1, windowIndex: wIdx, prevEnd: Number(prev.end.toFixed(2)), start: Number(win.start.toFixed(2)) };
            captionIssues.push({ code: 'CAPTION_OVERLAP', ...issue });
            addError('CAPTION_OVERLAP', `${sceneLabel}: sobreposição entre janelas de legenda.`, `${scenePath}.narration`, {
              sceneIndex: idx + 1,
              details: issue
            });
          }
        }
      }

      if (captionMode === 'karaoke') {
        const steps = splitNarrationIntoKaraokeSteps(narration, durationSec, null);
        stats.captionStepsCount += steps.length;
        for (let sIdx = 0; sIdx < steps.length; sIdx++) {
          const st = steps[sIdx];
          if (st.end < st.start) {
            addError('CAPTION_INVALID_TIME', `${sceneLabel}: passo karaokê com tempo invertido.`, `${scenePath}.narration`, {
              sceneIndex: idx + 1,
              details: { stepIndex: sIdx, start: st.start, end: st.end }
            });
            break;
          }
          if (sIdx > 0 && steps[sIdx - 1].end > st.start + 0.03) {
            addError('CAPTION_OVERLAP', `${sceneLabel}: sobreposição em passos karaokê.`, `${scenePath}.narration`, {
              sceneIndex: idx + 1,
              details: { stepIndex: sIdx, prevEnd: steps[sIdx - 1].end, start: st.start }
            });
            break;
          }
          if (st.start < 0 || st.end > durationSec + 0.15) {
            addWarning('CAPTION_TIME_OVERFLOW', `${sceneLabel}: passo karaokê fora da duração da cena.`, `${scenePath}.durationSec`, {
              sceneIndex: idx + 1,
              details: { stepIndex: sIdx, start: st.start, end: st.end, durationSec }
            });
            break;
          }
        }
      }
    }

    sceneDiagnostics.push(diag);
  });

  stats.totalDurationSec = Number(totalDuration.toFixed(2));
  stats.estimatedDurationSec = stats.totalDurationSec;

  if (headlineIssues.length > 0) {
    addCheck('headlines', 'warn', `${headlineIssues.length} risco(s) de overflow de headline detectado(s).`, {
      issues: headlineIssues.slice(0, 20)
    });
    for (const issue of headlineIssues.slice(0, 12)) {
      addWarning('HEADLINE_OVERFLOW', `Cena ${issue.sceneIndex} (${issue.format}): headline pode estourar (${issue.lines} linhas > ${issue.maxLines} ou palavra muito larga).`, `scenes[${issue.sceneIndex - 1}].headline`, {
        sceneIndex: issue.sceneIndex,
        details: issue,
        hint: 'Encurte a headline para caber com segurança na safe zone.'
      });
    }
  } else if (scenes.length > 0) {
    addCheck('headlines', 'pass', 'Headlines cabem nas dimensões/safe zones estimadas.');
  }

  if (captionIssues.length > 0) {
    const hardCaptions = captionIssues.filter(i => i.code === 'CAPTION_SENTENCE_CROSS' || i.code === 'CAPTION_OVERLAP' || i.code === 'CAPTION_INVALID_TIME');
    addCheck('captions', hardCaptions.length > 0 ? 'fail' : 'warn', `${captionIssues.length} observação(ões) de legenda.`, {
      issues: captionIssues.slice(0, 20)
    });
  } else if (captionMode !== 'none' && scenes.length > 0) {
    addCheck('captions', 'pass', `Legendas válidas (${captionMode}): ${stats.captionWindowsCount} janela(s), ${stats.captionStepsCount} passo(s) karaokê.`);
  } else if (captionMode === 'none') {
    addCheck('captions', 'pass', 'Legendas desativadas (captionMode=none).');
  }

  // 5. Duração alvo e estrutura narrativa
  const target = stats.targetDurationSec;
  const durationTolerance = Math.max(8, target * 0.3);
  if (scenes.length > 0) {
    const diff = Math.abs(stats.totalDurationSec - target);
    if (diff > durationTolerance) {
      addWarning('DURATION_MISMATCH', `Duração estimada ${stats.totalDurationSec}s está distante da meta de ${target}s.`, 'targetDurationSec', {
        details: { estimatedSec: stats.totalDurationSec, targetSec: target, diffSec: Number(diff.toFixed(1)) },
        hint: 'Ajuste a narração/durationSec das cenas ou o targetDurationSec.'
      });
      addCheck('duration', 'warn', `Duração ${stats.totalDurationSec}s vs meta ${target}s.`);
    } else {
      addCheck('duration', 'pass', `Duração estimada ${stats.totalDurationSec}s próxima da meta (${target}s).`);
    }
  }

  if (scenes.length >= 2) {
    const firstRole = scenes[0]?.role;
    const last = scenes[scenes.length - 1];
    const warningsStructural = [];
    if (firstRole && firstRole !== 'hook') warningsStructural.push('Primeira cena não tem role "hook".');
    if (last && last.role !== 'cta' && last.layout !== 'cta-endcard') warningsStructural.push('Última cena não tem role "cta" / layout "cta-endcard".');
    if (warningsStructural.length > 0) {
      for (const msg of warningsStructural) addWarning('STRUCTURE_HINT', msg, 'scenes');
      addCheck('narrative_structure', 'warn', warningsStructural.join(' '));
    } else {
      addCheck('narrative_structure', 'pass', 'Estrutura narrativa com gancho inicial e CTA final.');
    }
  }

  if (errors.length === 0) {
    addCheck('validation', 'pass', 'Nenhum erro bloqueante encontrado.');
  } else {
    addCheck('validation', 'fail', `${errors.length} erro(s) bloqueante(s) encontrado(s).`);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    checks,
    stats,
    sceneDiagnostics
  };
}

function validationIssueKeys(validation) {
  return new Set((validation?.errors || []).map(e => `${e.code}:${e.path}`));
}

module.exports = {
  validateBlueprint,
  validationIssueKeys,
  computeHeadlineFit,
  estimateSceneDuration,
  VALID_VOICES,
  SENTENCE_END_RE
};
