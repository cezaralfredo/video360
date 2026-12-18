/**
 * Contrato Canônico e Sanitizador Determinístico do Video Blueprint JSON.
 * - Preserva 100% das escolhas explícitas do usuário (mesmo headline vazia ou badge vazio).
 * - Impede que revisões de LLM apaguem mídias enviadas, trilhas próprias, voz ou logo.
 * - Detecta igualdade estrutural para não poluir o histórico de Undo/Redo.
 */

const {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  COLOR_GRADES,
  SCENE_LAYOUTS,
  CARD_THEMES,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES
} = require('./designTokens');

function cleanText(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[#*_`]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetricFromText(text = '') {
  const s = String(text || '');
  const m = s.match(/([+-]?\s?\d+(?:[.,]\d+)?\s?(?:%|×|(?:x|X|h|min|seg|dias|mil|k|K|M)\b)|R\$\s?\d+(?:[.,]\d+)?|24\/7)/);
  if (!m) return null;
  const val = m[1].replace(/\s+/g, '').replace(/x$/i, '×');
  const numMatch = val.match(/\d+(?:[.,]\d+)?/);
  const num = numMatch ? parseFloat(numMatch[0].replace(',', '.')) : 78;
  const pct = val.includes('%') ? Math.max(15, Math.min(100, Math.round(num))) : 82;
  return { statValue: val, statProgress: pct };
}

function deriveBulletsFromText(headline = '', narration = '') {
  const parts = String(narration || '')
    .split(/[.;!?•\n]+|,\s+(?=[a-zA-ZÀ-ÿ]{3,})/)
    .map(x => cleanText(x))
    .filter(x => x.length >= 8 && x.length <= 74);
  if (parts.length >= 2) return parts.slice(0, 4);

  const words = cleanText(narration || headline).split(/\s+/).filter(Boolean);
  if (words.length >= 9) {
    const step = Math.ceil(words.length / 3);
    return [
      words.slice(0, step).join(' '),
      words.slice(step, step * 2).join(' '),
      words.slice(step * 2).join(' ')
    ].filter(Boolean);
  }
  return [headline || 'Estratégia validada', 'Execução ágil e escalável', 'Resultado mensurável'];
}

function normalizeSceneLayout(rawScene, idx, totalScenes, role, headline, narration, brandName, brandHandle, badge = '') {
  const validLayouts = SCENE_LAYOUTS.map(l => l.id);
  let layout = validLayouts.includes(rawScene.layout) ? rawScene.layout : null;
  const rawLd = (rawScene.layoutData && typeof rawScene.layoutData === 'object') ? rawScene.layoutData : {};

  if (!layout) {
    if (idx === 0 || role === 'hook') {
      layout = 'hero-broll';
    } else if (idx === totalScenes - 1 || role === 'cta') {
      layout = 'cta-endcard';
    } else {
      const combined = `${headline} ${narration}`;
      const metric = extractMetricFromText(combined);
      if (metric) {
        layout = 'big-stat';
      } else if (/\b(antes|depois|erro|antigo|manual|vs\.?|versus|diferença)\b/i.test(combined)) {
        layout = 'split-compare';
      } else if (/\b(etapa|passo|fase|primeiro|segundo|terceiro|roteiro)\b/i.test(combined)) {
        layout = idx % 2 === 1 ? 'timeline-steps' : 'bullet-checklist';
      } else if (totalScenes >= 4 && idx === 2) {
        layout = 'bullet-checklist';
      } else {
        layout = 'hero-broll';
      }
    }
  }

  const layoutData = {};
  if (layout === 'big-stat') {
    const autoMetric = extractMetricFromText(`${headline} ${narration}`);
    layoutData.statValue = cleanText(rawLd.statValue || autoMetric?.statValue || '+3×').slice(0, 16);
    layoutData.statLabel = cleanText(rawLd.statLabel !== undefined ? rawLd.statLabel : (headline || 'Impacto Comprovado')).slice(0, 68);
    layoutData.statProgress = Math.max(15, Math.min(100, Number(rawLd.statProgress) || autoMetric?.statProgress || 82));
  } else if (layout === 'stat-duo') {
    layoutData.leftValue = cleanText(rawLd.leftValue || '93%').slice(0, 14);
    layoutData.leftLabel = cleanText(rawLd.leftLabel || 'Evidência Científica').slice(0, 42);
    layoutData.rightValue = cleanText(rawLd.rightValue || '7%').slice(0, 14);
    layoutData.rightLabel = cleanText(rawLd.rightLabel || 'Sem Comprovação').slice(0, 42);
    layoutData.dividerText = cleanText(rawLd.dividerText || 'VS').toUpperCase().slice(0, 8);
  } else if (layout === 'myth-vs-fact') {
    layoutData.mythLabel = cleanText(rawLd.mythLabel || 'MITO').toUpperCase().slice(0, 18);
    layoutData.mythText = cleanText(rawLd.mythText || 'Crença popular sem base comprovada').slice(0, 76);
    layoutData.factLabel = cleanText(rawLd.factLabel || 'VERDADE').toUpperCase().slice(0, 18);
    layoutData.factText = cleanText(rawLd.factText || headline || 'Fato validado na prática e em evidências').slice(0, 82);
  } else if (layout === 'metric-bars') {
    const rawBars = Array.isArray(rawLd.bars) ? rawLd.bars : [];
    const cleanedBars = rawBars
      .filter(b => b && typeof b === 'object')
      .map(b => ({
        label: cleanText(b.label || 'Indicador').slice(0, 34),
        value: cleanText(b.value || `${Math.max(10, Math.min(100, Number(b.pct) || 75))}%`).slice(0, 16),
        pct: Math.max(12, Math.min(100, Number(b.pct) || 75))
      }))
      .slice(0, 4);
    layoutData.bars = cleanedBars.length >= 2 ? cleanedBars : [
      { label: 'Método Validado', value: '92%', pct: 92 },
      { label: 'Aplicação Prática', value: '78%', pct: 78 },
      { label: 'Abordagem Comum', value: '34%', pct: 34 }
    ];
  } else if (layout === 'numbered-pillars') {
    const rawPillars = Array.isArray(rawLd.pillars) ? rawLd.pillars : [];
    const cleanedPillars = rawPillars
      .filter(p => p && typeof p === 'object')
      .map((p, pi) => ({
        num: cleanText(p.num || `0${pi + 1}`).slice(0, 4),
        title: cleanText(p.title || `Pilar ${pi + 1}`).slice(0, 28),
        desc: cleanText(p.desc || '').slice(0, 58)
      }))
      .slice(0, 3);
    if (cleanedPillars.length >= 2) {
      layoutData.pillars = cleanedPillars;
    } else {
      const derived = deriveBulletsFromText(headline, narration).slice(0, 3);
      layoutData.pillars = derived.map((txt, pi) => ({
        num: `0${pi + 1}`,
        title: txt.split(/[:–-]/)[0].trim().slice(0, 26) || `Pilar ${pi + 1}`,
        desc: txt.slice(0, 56)
      }));
    }
  } else if (layout === 'bullet-checklist') {
    const rawBullets = Array.isArray(rawLd.bullets) ? rawLd.bullets.map(cleanText).filter(Boolean).slice(0, 4) : [];
    layoutData.bullets = rawBullets.length >= 2 ? rawBullets : deriveBulletsFromText(headline, narration);
  } else if (layout === 'timeline-steps') {
    const rawSteps = Array.isArray(rawLd.steps)
      ? rawLd.steps.map(cleanText).filter(Boolean).slice(0, 4)
      : (Array.isArray(rawLd.bullets) ? rawLd.bullets.map(cleanText).filter(Boolean).slice(0, 4) : []);
    layoutData.steps = rawSteps.length >= 2 ? rawSteps : deriveBulletsFromText(headline, narration).slice(0, 3);
  } else if (layout === 'feature-spotlight') {
    layoutData.featureTag = cleanText(rawLd.featureTag || 'DESTAQUE').toUpperCase().slice(0, 22);
    layoutData.featureTitle = cleanText(rawLd.featureTitle || headline || 'Diferencial Competitivo').slice(0, 64);
    layoutData.featureHighlight = cleanText(rawLd.featureHighlight || extractMetricFromText(narration)?.statValue || '100% PRO').slice(0, 24);
    layoutData.featureDesc = cleanText(rawLd.featureDesc || narration).slice(0, 110);
  } else if (layout === 'split-compare') {
    layoutData.beforeLabel = cleanText(rawLd.beforeLabel || 'ANTES').toUpperCase().slice(0, 18);
    layoutData.beforeText = cleanText(rawLd.beforeText || 'Processos manuais lentos e inconsistentes').slice(0, 72);
    layoutData.afterLabel = cleanText(rawLd.afterLabel || 'DEPOIS').toUpperCase().slice(0, 18);
    layoutData.afterText = cleanText(rawLd.afterText || headline || 'Operação automatizada com alta escala').slice(0, 72);
  } else if (layout === 'quote-spotlight') {
    layoutData.quoteAuthor = cleanText(rawLd.quoteAuthor || brandName || 'Direção Editorial').slice(0, 44);
  } else if (layout === 'cta-endcard') {
    layoutData.ctaButton = cleanText(rawLd.ctaButton || 'Comece Agora').slice(0, 34);
    layoutData.ctaSub = cleanText(rawLd.ctaSub || `Siga ${brandHandle || '@anauedesign'} · Salve este vídeo`).slice(0, 60);
  } else if (layout === 'side-panel') {
    layoutData.sideTag = cleanText(rawLd.sideTag || badge || 'PAINEL').toUpperCase().slice(0, 24);
    const rawPoints = Array.isArray(rawLd.sidePoints)
      ? rawLd.sidePoints.map(cleanText).filter(Boolean).slice(0, 3)
      : [];
    layoutData.sidePoints = rawPoints.length >= 2 ? rawPoints : deriveBulletsFromText(headline, narration).slice(0, 3);
    layoutData.side = ['left', 'right'].includes(rawLd.side) ? rawLd.side : 'auto';
  } else if (layout === 'bottom-sheet') {
    layoutData.sheetTag = cleanText(rawLd.sheetTag || badge || 'DESTAQUE').toUpperCase().slice(0, 24);
    layoutData.sheetSub = cleanText(rawLd.sheetSub || narration || headline || 'Informação objetiva em destaque').slice(0, 110);
    layoutData.sheetStat = cleanText(rawLd.sheetStat || extractMetricFromText(`${headline} ${narration}`)?.statValue || '').slice(0, 18);
  } else if (layout === 'corner-card') {
    layoutData.cornerTag = cleanText(rawLd.cornerTag || badge || 'DESTAQUE').toUpperCase().slice(0, 24);
    layoutData.cornerHighlight = cleanText(
      rawLd.cornerHighlight || extractMetricFromText(`${headline} ${narration}`)?.statValue || '100% PRO'
    ).slice(0, 24);
    layoutData.cornerPosition = ['left', 'right'].includes(rawLd.cornerPosition) ? rawLd.cornerPosition : 'auto';
  } else if (layout === 'giant-number') {
    const autoMetric = extractMetricFromText(`${headline} ${narration}`);
    layoutData.numberValue = cleanText(rawLd.numberValue || autoMetric?.statValue || '+68%').slice(0, 16);
    layoutData.numberLabel = cleanText(rawLd.numberLabel || headline || 'Impacto comprovado').slice(0, 48);
  } else if (layout === 'poster-collage') {
    layoutData.posterKicker = cleanText(rawLd.posterKicker || badge || 'EDITORIAL').toUpperCase().slice(0, 26);
    const rawItems = Array.isArray(rawLd.posterItems)
      ? rawLd.posterItems.map(x => cleanText(x).slice(0, 72)).filter(Boolean).slice(0, 3)
      : [];
    layoutData.posterItems = rawItems.length >= 2 ? rawItems : deriveBulletsFromText(headline, narration).slice(0, 3);
  } else if (layout === 'ticker-band') {
    const rawWords = Array.isArray(rawLd.tickerWords)
      ? rawLd.tickerWords.map(x => cleanText(x).slice(0, 26)).filter(Boolean).slice(0, 5)
      : [];
    layoutData.tickerWords = rawWords.length >= 2
      ? rawWords
      : deriveBulletsFromText(headline, narration).slice(0, 3).map(x => x.slice(0, 24));
    layoutData.tickerSub = cleanText(rawLd.tickerSub || narration || headline || 'Destaque em movimento').slice(0, 100);
  }

  return { layout, layoutData };
}

function normalizeVoiceSelection(rawAudio = {}, fallbackMeta = {}, defaultTts = {}) {
  const rawVoice = String(rawAudio.voice ?? fallbackMeta.voice ?? '').trim();
  const rawProvider = String(rawAudio.voiceProvider ?? fallbackMeta.voiceProvider ?? '').trim().toLowerCase();

  let voiceProvider = rawProvider || 'auto';
  let voice = rawVoice || defaultTts.edgeVoice || 'pt-BR-AntonioNeural';

  if (voice === 'auto' || voice === 'pt-BR') {
    voice = defaultTts.edgeVoice || 'pt-BR-AntonioNeural';
  } else if (voice.startsWith('openai:')) {
    voiceProvider = 'openai';
    voice = voice.split(':')[1] || 'onyx';
  } else if (voice.startsWith('elevenlabs:')) {
    voiceProvider = 'elevenlabs';
    voice = voice.split(':')[1] || defaultTts.elevenLabsVoiceId || 'default';
  } else if (/Neural$/i.test(voice) && (voiceProvider === 'auto' || !rawProvider)) {
    // Mantém provider 'auto' se usuário tem chave premium? Não: se escolheu explicitamente uma voz Neural no projeto, usa edge-neural!
    if (rawVoice && /Neural$/i.test(rawVoice)) {
      voiceProvider = 'edge-neural';
    }
  }

  return { voiceProvider, voice };
}

function sanitizeBlueprint(raw = {}, fallbackMeta = {}, savedSettings = {}) {
  const savedBrandKit = savedSettings.brandKit || {};
  const savedTts = savedSettings.tts || {};

  const validFormatIds = Object.keys(VIDEO_FORMATS);
  const candidateFormats = Array.isArray(raw.formats) && raw.formats.length > 0
    ? raw.formats
    : (Array.isArray(fallbackMeta.formats) && fallbackMeta.formats.length > 0 ? fallbackMeta.formats : ['9:16']);
  const formats = [...new Set(candidateFormats.filter(f => validFormatIds.includes(f)))];
  if (formats.length === 0) formats.push('9:16');

  const validStyles = CAPTION_STYLES.map(s => s.id);
  const captionStyle = validStyles.includes(raw.captionStyle)
    ? raw.captionStyle
    : (validStyles.includes(fallbackMeta.captionStyle) ? fallbackMeta.captionStyle : 'hormozi-bold');

  const brandName = cleanText(raw.brand?.name ?? fallbackMeta.brandName ?? savedBrandKit.name ?? 'Anauê Design') || 'Anauê Design';
  const rawHandle = cleanText(raw.brand?.handle ?? fallbackMeta.brandHandle ?? savedBrandKit.handle ?? '@anauedesign');
  const brandHandle = rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : '';
  const brandColors = Array.isArray(raw.brand?.colors) && raw.brand.colors.length >= 2
    ? raw.brand.colors
    : (Array.isArray(fallbackMeta.brandColors) && fallbackMeta.brandColors.length >= 2
      ? fallbackMeta.brandColors
      : [savedBrandKit.primaryColor || '#0052FF', '#0A0E17', savedBrandKit.accentColor || '#00D2FF']);
  const brandLogoPath = raw.brand?.logoPath !== undefined
    ? raw.brand.logoPath
    : (fallbackMeta.brandLogoPath ?? savedBrandKit.logoPath ?? '');
  const brandLogoPosition = ['top-left', 'top-right'].includes(raw.brand?.logoPosition)
    ? raw.brand.logoPosition
    : (['top-left', 'top-right'].includes(fallbackMeta.brandLogoPosition)
      ? fallbackMeta.brandLogoPosition
      : (savedBrandKit.logoPosition || 'top-left'));

  const validTransitions = TRANSITION_STYLES.map(t => t.id);
  const transition = validTransitions.includes(raw.transition)
    ? raw.transition
    : (validTransitions.includes(fallbackMeta.transition) ? fallbackMeta.transition : 'smoothleft');

  const validGrades = COLOR_GRADES.map(g => g.id);
  const colorGrade = validGrades.includes(raw.colorGrade)
    ? raw.colorGrade
    : (validGrades.includes(fallbackMeta.colorGrade) ? fallbackMeta.colorGrade : 'auto');

  const validCardThemes = CARD_THEMES.map(c => c.id);
  const cardTheme = validCardThemes.includes(raw.cardTheme)
    ? raw.cardTheme
    : (validCardThemes.includes(fallbackMeta.cardTheme) ? fallbackMeta.cardTheme : 'auto');

  const validMediaStrategies = MEDIA_STRATEGIES.map(m => m.id);
  const mediaStrategy = validMediaStrategies.includes(raw.mediaStrategy)
    ? raw.mediaStrategy
    : (validMediaStrategies.includes(fallbackMeta.mediaStrategy) ? fallbackMeta.mediaStrategy : 'smart');

  const validMoods = MUSIC_MOODS.map(m => m.id);
  const rawMood = raw.audio?.musicMood ?? raw.musicMood;
  const musicMood = validMoods.includes(rawMood)
    ? rawMood
    : (validMoods.includes(fallbackMeta.musicMood) ? fallbackMeta.musicMood : 'corporate-modern');

  const validCaptionModes = CAPTION_MODES.map(m => m.id);
  const captionMode = validCaptionModes.includes(raw.captionMode)
    ? raw.captionMode
    : (validCaptionModes.includes(fallbackMeta.captionMode) ? fallbackMeta.captionMode : 'karaoke');

  const targetDurationSec = Math.max(10, Math.min(300, Number(raw.targetDurationSec ?? fallbackMeta.targetDurationSec) || 30));

  // Bugfix crítico: raw.renderEngine tem prioridade absoluta sobre fallbackMeta.renderEngine!
  let renderEngine = 'remotion';
  if (raw.renderEngine === 'ffmpeg' || raw.renderEngine === 'remotion') {
    renderEngine = raw.renderEngine;
  } else if (fallbackMeta.renderEngine === 'ffmpeg' || fallbackMeta.renderEngine === 'remotion') {
    renderEngine = fallbackMeta.renderEngine;
  }

  const { voiceProvider, voice } = normalizeVoiceSelection(raw.audio || {}, fallbackMeta, savedTts);
  const rawSpeed = Number(raw.audio?.speed ?? fallbackMeta.speed);
  const speed = Number.isFinite(rawSpeed) && rawSpeed > 0
    ? Math.max(0.8, Math.min(1.35, Number(rawSpeed.toFixed(2))))
    : 1.04;

  const rawVol = Number(raw.audio?.musicVolume ?? fallbackMeta.musicVolume);
  const musicVolume = Number.isFinite(rawVol) && rawVol >= 0
    ? Math.max(0, Math.min(0.55, Number(rawVol.toFixed(2))))
    : 0.24;

  const sfxEnabled = raw.audio?.sfxEnabled !== undefined
    ? Boolean(raw.audio.sfxEnabled)
    : (fallbackMeta.sfxEnabled !== undefined ? Boolean(fallbackMeta.sfxEnabled) : true);

  const validVisualModes = ['auto', 'broll', 'stock_photo', 'ai_image', 'source_image', 'user_upload'];
  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes.filter(s => s && typeof s === 'object') : [];

  const scenes = rawScenes
    .map((s, idx) => {
      const narration = cleanText(s.narration ?? s.speech ?? s.text ?? '');
      // Bugfix: respeita headline === '' quando o usuário apaga a manchete intencionalmente!
      const hasExplicitEmptyHeadline = s.headline === '';
      const headline = hasExplicitEmptyHeadline
        ? ''
        : (s.headline !== undefined ? cleanText(s.headline) : cleanText(s.caption || narration.slice(0, 62)));
      const finalNarration = narration || headline || 'Cena em destaque.';

      const wordCount = Math.max(1, finalNarration.split(/\s+/).filter(Boolean).length);
      const autoDur = Number(Math.max(2.6, (wordCount / (2.45 * speed)) + 0.7).toFixed(1));
      const explicitDur = Number(s.durationSec);
      const estimatedDuration = (Number.isFinite(explicitDur) && explicitDur >= 2.0 && explicitDur <= 45)
        ? Number(explicitDur.toFixed(1))
        : Math.min(35, autoDur);

      const role = ['hook', 'insight', 'cta'].includes(s.role)
        ? s.role
        : (idx === 0 ? 'hook' : (idx === rawScenes.length - 1 ? 'cta' : 'insight'));

      const badgeHint = s.badge === '' ? '' : cleanText(s.badge ?? '').toUpperCase().slice(0, 26);
      const { layout, layoutData } = normalizeSceneLayout(
        s,
        idx,
        rawScenes.length,
        role,
        headline.slice(0, 88),
        finalNarration,
        brandName,
        brandHandle,
        badgeHint
      );

      // Bugfix: respeita badge === '' quando o usuário quer cena limpa sem tag no topo
      const hasExplicitEmptyBadge = s.badge === '';
      const badge = hasExplicitEmptyBadge
        ? ''
        : (s.badge !== undefined
          ? cleanText(s.badge).toUpperCase().slice(0, 26)
          : (idx === 0 ? 'DESTAQUE' : (idx === rawScenes.length - 1 ? brandName.toUpperCase().slice(0, 22) : `PONTO 0${idx}`)));

      const visualMode = s.customMediaPath
        ? 'user_upload'
        : (validVisualModes.includes(s.visualMode) ? s.visualMode : 'auto');

      return {
        id: idx + 1,
        role,
        layout,
        layoutData,
        badge,
        headline: headline.slice(0, 92),
        narration: finalNarration,
        visualQuery: cleanText(s.visualQuery || s.brollQuery || 'modern business studio cinematic lighting') || 'modern business studio cinematic lighting',
        visualMode,
        cameraMotion: CAMERA_MOTIONS.includes(s.cameraMotion) ? s.cameraMotion : CAMERA_MOTIONS[idx % 4],
        durationSec: estimatedDuration,
        customMediaPath: s.customMediaPath || null,
        customMediaType: s.customMediaType || null,
        customMediaName: s.customMediaName || null
      };
    })
    .filter(s => s.headline.length >= 1 || s.narration.length >= 1)
    .slice(0, 18);

  return {
    version: '2.0',
    projectTitle: cleanText(raw.projectTitle || fallbackMeta.title || 'Vídeo Estratégico') || 'Vídeo Estratégico',
    brand: {
      name: brandName,
      handle: brandHandle,
      colors: brandColors,
      logoPath: brandLogoPath || '',
      logoPosition: brandLogoPosition
    },
    formats,
    captionStyle,
    captionMode,
    colorGrade,
    cardTheme,
    mediaStrategy,
    multiCut: raw.multiCut !== undefined ? Boolean(raw.multiCut) : (fallbackMeta.multiCut !== false),
    visionCuration: raw.visionCuration !== undefined ? Boolean(raw.visionCuration) : (fallbackMeta.visionCuration !== false),
    targetDurationSec,
    renderEngine,
    transition,
    pace: ['fast', 'dynamic', 'calm'].includes(raw.pace) ? raw.pace : (fallbackMeta.pace || 'dynamic'),
    audio: {
      voiceProvider,
      voice,
      speed,
      musicMood,
      musicVolume,
      sfxEnabled,
      customMusicPath: raw.audio?.customMusicPath !== undefined ? raw.audio.customMusicPath : (fallbackMeta.customMusicPath || null),
      customMusicName: raw.audio?.customMusicName !== undefined ? raw.audio.customMusicName : (fallbackMeta.customMusicName || null)
    },
    scenes,
    visualIdentitySlot: Number.isInteger(Number(raw.visualIdentitySlot))
      ? Number(raw.visualIdentitySlot)
      : (Number.isInteger(Number(fallbackMeta.visualIdentitySlot)) ? Number(fallbackMeta.visualIdentitySlot) : null),
    visualIdentityMode: ['boxed', 'frameless'].includes(raw.visualIdentityMode)
      ? raw.visualIdentityMode
      : (['boxed', 'frameless'].includes(fallbackMeta.visualIdentityMode) ? fallbackMeta.visualIdentityMode : null),
    visualIdentityLabel: cleanText(raw.visualIdentityLabel || fallbackMeta.visualIdentityLabel || '') || null,
    jevAudit: raw.jevAudit || null,
    directorEngine: raw.directorEngine || fallbackMeta.directorEngine || 'native-director',
    directorNotes: cleanText(raw.directorNotes || 'Roteiro estruturado com gancho inicial, desenvolvimento dinâmico e chamada para ação final.')
  };
}

/**
 * Mescla com segurança a resposta de revisão de uma LLM sobre o Blueprint atual,
 * preservando uploads de cena, MP3 próprio, logo, configurações não mencionadas e metadados.
 */
function mergeBlueprintPreservingAssets(currentBp = {}, candidateBp = {}, savedSettings = {}) {
  const curScenes = Array.isArray(currentBp.scenes) ? currentBp.scenes : [];
  const nextRawScenes = Array.isArray(candidateBp.scenes) && candidateBp.scenes.length > 0
    ? candidateBp.scenes
    : curScenes;

  const mergedScenes = nextRawScenes.map((sc, idx) => {
    const prevById = curScenes.find(p => p.id && sc.id && Number(p.id) === Number(sc.id));
    const prev = prevById || curScenes[idx] || {};
    return {
      ...prev,
      ...sc,
      customMediaPath: sc.customMediaPath !== undefined ? sc.customMediaPath : (prev.customMediaPath || null),
      customMediaType: sc.customMediaType !== undefined ? sc.customMediaType : (prev.customMediaType || null),
      customMediaName: sc.customMediaName !== undefined ? sc.customMediaName : (prev.customMediaName || null),
      visualMode: (sc.customMediaPath || prev.customMediaPath)
        ? 'user_upload'
        : (sc.visualMode || prev.visualMode || 'auto')
    };
  });

  const mergedRaw = {
    ...currentBp,
    ...candidateBp,
    brand: {
      ...(currentBp.brand || {}),
      ...(candidateBp.brand || {}),
      logoPath: candidateBp.brand?.logoPath !== undefined ? candidateBp.brand.logoPath : (currentBp.brand?.logoPath || ''),
      logoPosition: candidateBp.brand?.logoPosition || currentBp.brand?.logoPosition || 'top-left',
      colors: Array.isArray(candidateBp.brand?.colors) && candidateBp.brand.colors.length >= 2
        ? candidateBp.brand.colors
        : (currentBp.brand?.colors || undefined)
    },
    audio: {
      ...(currentBp.audio || {}),
      ...(candidateBp.audio || {}),
      customMusicPath: candidateBp.audio?.customMusicPath !== undefined ? candidateBp.audio.customMusicPath : (currentBp.audio?.customMusicPath || null),
      customMusicName: candidateBp.audio?.customMusicName !== undefined ? candidateBp.audio.customMusicName : (currentBp.audio?.customMusicName || null)
    },
    scenes: mergedScenes
  };

  return sanitizeBlueprint(mergedRaw, {
    title: currentBp.projectTitle,
    brandName: currentBp.brand?.name,
    brandHandle: currentBp.brand?.handle,
    brandColors: currentBp.brand?.colors,
    formats: currentBp.formats,
    captionStyle: currentBp.captionStyle,
    captionMode: currentBp.captionMode,
    colorGrade: currentBp.colorGrade,
    cardTheme: currentBp.cardTheme,
    transition: currentBp.transition,
    visualIdentitySlot: currentBp.visualIdentitySlot,
    visualIdentityMode: currentBp.visualIdentityMode,
    visualIdentityLabel: currentBp.visualIdentityLabel,
    mediaStrategy: currentBp.mediaStrategy,
    renderEngine: currentBp.renderEngine,
    multiCut: currentBp.multiCut,
    visionCuration: currentBp.visionCuration,
    targetDurationSec: currentBp.targetDurationSec,
    voiceProvider: currentBp.audio?.voiceProvider,
    voice: currentBp.audio?.voice,
    speed: currentBp.audio?.speed,
    musicMood: currentBp.audio?.musicMood,
    musicVolume: currentBp.audio?.musicVolume,
    sfxEnabled: currentBp.audio?.sfxEnabled
  }, savedSettings);
}

function stripTransientFieldsForCompare(bp = {}) {
  const copy = JSON.parse(JSON.stringify(bp || {}));
  delete copy.jevAudit;
  delete copy.directorNotes;
  delete copy.directorEngine;
  delete copy.version;
  return copy;
}

function areBlueprintsEqual(bpA, bpB) {
  if (!bpA || !bpB) return false;
  try {
    return JSON.stringify(stripTransientFieldsForCompare(bpA)) === JSON.stringify(stripTransientFieldsForCompare(bpB));
  } catch {
    return false;
  }
}

module.exports = {
  cleanText,
  extractMetricFromText,
  deriveBulletsFromText,
  normalizeSceneLayout,
  normalizeVoiceSelection,
  sanitizeBlueprint,
  mergeBlueprintPreservingAssets,
  areBlueprintsEqual
};
