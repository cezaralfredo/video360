const { STYLE_THEMES, CARD_THEME_SPECS } = require('../contracts/designTokens');
const { listProjects } = require('../db/repositories/projectRepo');

/**
 * Sequência Anti-Repetição Visual — 15 Identidades Contrastantes (Video360 Studio v2.9.3)
 * Alterna rigorosamente entre vídeos COM FUNDO (boxed: cards com superfície + legenda em caixa)
 * e vídeos SEM FUNDO (frameless: cards 100% transparentes/contorno/fonte pura + legenda flutuante sem caixa),
 * variando também cardTheme, captionStyle, colorGrade (LUT), transition, pace e arquétipos centrais.
 * Todas as 15 combinações (cardTheme + captionStyle) são únicas.
 */
const VISUAL_ROTATION_SEQUENCE = [
  {
    slot: 1,
    mode: 'boxed',
    label: 'Com Fundo · Neo-Brutalista Impacto Viral',
    cardTheme: 'neo-brutal',
    captionStyle: 'hormozi-bold',
    colorGrade: 'teal-orange',
    transition: 'zoom',
    pace: 'fast',
    preferredMiddleLayouts: ['stat-duo', 'myth-vs-fact', 'ticker-band', 'metric-bars', 'corner-card']
  },
  {
    slot: 2,
    mode: 'frameless',
    label: 'Sem Fundo · Tipografia Pura Editorial',
    cardTheme: 'type-only',
    captionStyle: 'serif-float',
    colorGrade: 'luxury-warm',
    transition: 'dissolve',
    pace: 'calm',
    preferredMiddleLayouts: ['quote-spotlight', 'poster-collage', 'numbered-pillars', 'timeline-steps', 'giant-number']
  },
  {
    slot: 3,
    mode: 'boxed',
    label: 'Com Fundo · Cyber HUD Futurista',
    cardTheme: 'cyber-hud',
    captionStyle: 'neon-cyber',
    colorGrade: 'cyber-neon',
    transition: 'wipeleft',
    pace: 'fast',
    preferredMiddleLayouts: ['feature-spotlight', 'metric-bars', 'side-panel', 'split-compare', 'big-stat']
  },
  {
    slot: 4,
    mode: 'frameless',
    label: 'Sem Fundo · Somente Contorno Clean',
    cardTheme: 'outline-only',
    captionStyle: 'clean-outline',
    colorGrade: 'clean-corporate',
    transition: 'smoothleft',
    pace: 'dynamic',
    preferredMiddleLayouts: ['myth-vs-fact', 'stat-duo', 'bottom-sheet', 'numbered-pillars', 'bullet-checklist']
  },
  {
    slot: 5,
    mode: 'boxed',
    label: 'Com Fundo · Apple Keynote Vidro Claro',
    cardTheme: 'apple-frosted',
    captionStyle: 'minimal-apple',
    colorGrade: 'editorial-moody',
    transition: 'fade',
    pace: 'calm',
    preferredMiddleLayouts: ['numbered-pillars', 'feature-spotlight', 'poster-collage', 'timeline-steps', 'big-stat']
  },
  {
    slot: 6,
    mode: 'frameless',
    label: 'Sem Fundo · Linha Lateral Pop Esmeralda',
    cardTheme: 'accent-line',
    captionStyle: 'pop-color',
    colorGrade: 'teal-orange',
    transition: 'circleopen',
    pace: 'fast',
    preferredMiddleLayouts: ['split-compare', 'metric-bars', 'ticker-band', 'bullet-checklist', 'quote-spotlight']
  },
  {
    slot: 7,
    mode: 'boxed',
    label: 'Com Fundo · Revista Luxo Dourado',
    cardTheme: 'warm-editorial',
    captionStyle: 'luxury-gold',
    colorGrade: 'vintage-film',
    transition: 'smoothright',
    pace: 'calm',
    preferredMiddleLayouts: ['quote-spotlight', 'poster-collage', 'feature-spotlight', 'side-panel', 'timeline-steps']
  },
  {
    slot: 8,
    mode: 'frameless',
    label: 'Sem Fundo · Sublinhado Mono Noir Neon',
    cardTheme: 'underline-clean',
    captionStyle: 'neon-glow',
    colorGrade: 'mono-noir',
    transition: 'cut',
    pace: 'fast',
    preferredMiddleLayouts: ['myth-vs-fact', 'corner-card', 'big-stat', 'numbered-pillars', 'giant-number']
  },
  {
    slot: 9,
    mode: 'boxed',
    label: 'Com Fundo · Breaking News Plantão',
    cardTheme: 'glass-dark',
    captionStyle: 'news-alert',
    colorGrade: 'clean-corporate',
    transition: 'wipeleft',
    pace: 'fast',
    preferredMiddleLayouts: ['stat-duo', 'bottom-sheet', 'bullet-checklist', 'split-compare', 'feature-spotlight']
  },
  {
    slot: 10,
    mode: 'frameless',
    label: 'Sem Fundo · Cinema Streaming Limpo',
    cardTheme: 'type-only',
    captionStyle: 'cinema-clean',
    colorGrade: 'editorial-moody',
    transition: 'fade',
    pace: 'calm',
    preferredMiddleLayouts: ['hero-broll', 'giant-number', 'poster-collage', 'quote-spotlight', 'timeline-steps']
  },
  {
    slot: 11,
    mode: 'boxed',
    label: 'Com Fundo · Editorial Corporativo Translúcido',
    cardTheme: 'minimal-borderless',
    captionStyle: 'editorial-clean',
    colorGrade: 'none',
    transition: 'smoothleft',
    pace: 'dynamic',
    preferredMiddleLayouts: ['metric-bars', 'side-panel', 'numbered-pillars', 'myth-vs-fact', 'bottom-sheet']
  },
  {
    slot: 12,
    mode: 'frameless',
    label: 'Sem Fundo · Contorno Neon Tech Transparente',
    cardTheme: 'outline-only',
    captionStyle: 'neon-glow',
    colorGrade: 'cyber-neon',
    transition: 'zoom',
    pace: 'fast',
    preferredMiddleLayouts: ['feature-spotlight', 'ticker-band', 'split-compare', 'corner-card', 'metric-bars']
  },
  {
    slot: 13,
    mode: 'boxed',
    label: 'Com Fundo · Gancho Viral Hero Brutalista',
    cardTheme: 'neo-brutal',
    captionStyle: 'viral-hook',
    colorGrade: 'mono-noir',
    transition: 'cut',
    pace: 'fast',
    preferredMiddleLayouts: ['big-stat', 'giant-number', 'myth-vs-fact', 'corner-card', 'stat-duo']
  },
  {
    slot: 14,
    mode: 'frameless',
    label: 'Sem Fundo · Linha Lateral Retrô Kodak',
    cardTheme: 'accent-line',
    captionStyle: 'serif-float',
    colorGrade: 'vintage-film',
    transition: 'dissolve',
    pace: 'calm',
    preferredMiddleLayouts: ['quote-spotlight', 'poster-collage', 'side-panel', 'timeline-steps', 'hero-broll']
  },
  {
    slot: 15,
    mode: 'boxed',
    label: 'Com Fundo · Cinema Âmbar Glass Dark',
    cardTheme: 'glass-dark',
    captionStyle: 'cinema-sub',
    colorGrade: 'luxury-warm',
    transition: 'smoothright',
    pace: 'dynamic',
    preferredMiddleLayouts: ['timeline-steps', 'bottom-sheet', 'split-compare', 'ticker-band', 'giant-number']
  }
];

function classifyProjectVisualMode(bp = {}) {
  if (bp.cardTheme && bp.cardTheme !== 'auto' && CARD_THEME_SPECS[bp.cardTheme]) {
    return CARD_THEME_SPECS[bp.cardTheme].isTransparent ? 'frameless' : 'boxed';
  }
  const stSpec = STYLE_THEMES[bp.captionStyle];
  return Boolean(stSpec?.noBox) ? 'frameless' : 'boxed';
}

function resolveSlotFromBlueprint(bp = {}) {
  const slotNum = Number(bp.visualIdentitySlot);
  if (Number.isInteger(slotNum) && slotNum >= 1 && slotNum <= VISUAL_ROTATION_SEQUENCE.length) {
    return slotNum;
  }
  const exact = VISUAL_ROTATION_SEQUENCE.find(
    s => s.cardTheme === bp.cardTheme && s.captionStyle === bp.captionStyle
  );
  return exact ? exact.slot : null;
}

/**
 * Seleciona automaticamente o próximo slot visual dentro do ciclo de 15 identidades garantindo:
 * 1) Alternância estrita COM FUNDO (boxed) <-> SEM FUNDO (frameless) em relação ao último projeto criado;
 * 2) Percorre todas as identidades do modo alvo antes de repetir um slot;
 * 3) Máxima distância de cardTheme, captionStyle, colorGrade, transition, pace e arquétipos centrais.
 */
function pickNextVisualRotationSlot(recentProjects = null) {
  let recent = Array.isArray(recentProjects) ? recentProjects : [];
  if (!Array.isArray(recentProjects)) {
    try {
      recent = listProjects(15) || [];
    } catch {
      recent = [];
    }
  }

  const recentBps = recent.map(p => (p?.blueprint ? p.blueprint : p)).filter(Boolean);
  const lastBp = recentBps[0] || null;
  const lastMode = lastBp ? classifyProjectVisualMode(lastBp) : null;
  const desiredMode = lastMode === 'boxed' ? 'frameless' : 'boxed';

  const recentSlots = recentBps.slice(0, 15).map(resolveSlotFromBlueprint).filter(Boolean);
  const recentCardThemes = recentBps.slice(0, 8).map(b => b.cardTheme).filter(Boolean);
  const recentCaptionStyles = recentBps.slice(0, 10).map(b => b.captionStyle).filter(Boolean);
  const recentGrades = recentBps.slice(0, 6).map(b => b.colorGrade).filter(Boolean);
  const recentTransitions = recentBps.slice(0, 4).map(b => b.transition).filter(Boolean);
  const lastPace = lastBp?.pace || null;
  const lastMiddleLayouts = (lastBp?.scenes || [])
    .slice(1, -1)
    .map(s => s?.layout)
    .filter(Boolean);

  // Filtra estritamente apenas os slots do modo oposto ao último vídeo (boxed <-> frameless)
  const modeCandidates = VISUAL_ROTATION_SEQUENCE.filter(s => s.mode === desiredMode);

  let bestSlot = modeCandidates[0];
  let bestScore = -Infinity;

  for (const cand of modeCandidates) {
    let score = 200;

    // Penalização máxima se este slot exato já foi usado no ciclo recente (força percorrer os 15 slots!)
    const slotIdx = recentSlots.indexOf(cand.slot);
    if (slotIdx !== -1) score -= (160 - slotIdx * 9);

    // Penaliza repetição de cardTheme
    const ctIdx = recentCardThemes.indexOf(cand.cardTheme);
    if (ctIdx !== -1) score -= (60 - ctIdx * 6);

    // Penaliza repetição de captionStyle
    const csIdx = recentCaptionStyles.indexOf(cand.captionStyle);
    if (csIdx !== -1) score -= (55 - csIdx * 5);

    // Penaliza repetição de colorGrade (peso extra se for o mesmo do vídeo imediatamente anterior!)
    const grIdx = recentGrades.indexOf(cand.colorGrade);
    if (grIdx === 0) score -= 42;
    else if (grIdx !== -1) score -= (24 - grIdx * 3);

    // Penaliza repetição de transição
    const trIdx = recentTransitions.indexOf(cand.transition);
    if (trIdx === 0) score -= 24;
    else if (trIdx !== -1) score -= (14 - trIdx * 3);

    // Incentiva alternância de ritmo (fast/dynamic/calm) em relação ao vídeo anterior
    if (lastPace && cand.pace === lastPace) score -= 10;

    // Penaliza sobreposição de arquétipos centrais com o vídeo anterior
    const overlap = cand.preferredMiddleLayouts.filter(l => lastMiddleLayouts.includes(l)).length;
    score -= overlap * 5;

    if (score > bestScore) {
      bestScore = score;
      bestSlot = cand;
    }
  }

  return {
    ...bestSlot,
    totalIdentities: VISUAL_ROTATION_SEQUENCE.length,
    previousMode: lastMode,
    previousSlot: lastBp ? resolveSlotFromBlueprint(lastBp) : null,
    previousCardTheme: lastBp?.cardTheme || null,
    previousCaptionStyle: lastBp?.captionStyle || null,
    lastMiddleLayouts
  };
}

module.exports = {
  VISUAL_ROTATION_SEQUENCE,
  classifyProjectVisualMode,
  resolveSlotFromBlueprint,
  pickNextVisualRotationSlot
};
