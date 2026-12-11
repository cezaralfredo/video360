import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig
} from 'remotion';

/**
 * Composição Cinematográfica Broadcast Motion Graphics (Video360 Studio v2.2 — Remotion Pro)
 * - 6 Arquétipos Visuais Dinâmicos por Cena:
 *   1. hero-broll       (B-Roll/IA full-bleed + Pattern Interrupt no Gancho)
 *   2. big-stat         (KPI / Número Gigante com contador animado + barra glassmorphism)
 *   3. bullet-checklist (Checklist animado com checkmarks spring sincronizados)
 *   4. split-compare    (Antes × Depois / Dor vs Solução em alta retenção)
 *   5. quote-spotlight  (Citação editorial de autoridade com spotlight atmosférico)
 *   6. cta-endcard      (Tela final comercial com Logo PNG, botão pulsante e @handle)
 * - Transições Reais em Motion Graphics sem flash preto (smoothleft, smoothright, wipeleft, circleopen, zoom, dissolve/fade, cut)
 * - Color Grading Unificado (LUT presets + vinheta óptica + ambient light leak)
 * - Legenda Karaokê palavra-por-palavra sincronizada com WordBoundaries reais do Edge Neural TTS
 */

const STYLE_THEMES = {
  'hormozi-bold': {
    accent: '#FACC15',
    badgeBg: '#FACC15',
    badgeText: '#090D16',
    activePillBg: '#FACC15',
    activePillText: '#090D16',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: false,
    defaultGrade: 'teal-orange'
  },
  'editorial-clean': {
    accent: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.22)',
    badgeText: '#38BDF8',
    activePillBg: '#0284C7',
    activePillText: '#FFFFFF',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#F8FAFC',
    uppercase: false,
    centered: false,
    defaultGrade: 'editorial-moody'
  },
  'news-alert': {
    accent: '#E11D48',
    badgeBg: '#E11D48',
    badgeText: '#FFFFFF',
    activePillBg: '#E11D48',
    activePillText: '#FFFFFF',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: false,
    defaultGrade: 'clean-corporate'
  },
  'luxury-gold': {
    accent: '#F3E29B',
    badgeBg: 'rgba(243, 226, 155, 0.20)',
    badgeText: '#F3E29B',
    activePillBg: '#EAB308',
    activePillText: '#0B0906',
    headlineFont: "'Playfair Display', Georgia, serif",
    headlineColor: '#FFF8DC',
    uppercase: false,
    centered: true,
    defaultGrade: 'luxury-warm'
  },
  'viral-hook': {
    accent: '#38BDF8',
    badgeBg: '#38BDF8',
    badgeText: '#060A14',
    activePillBg: '#38BDF8',
    activePillText: '#060A14',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: true,
    defaultGrade: 'teal-orange'
  }
};

const COLOR_GRADE_LUT = {
  'teal-orange': {
    filter: 'contrast(1.18) saturate(1.30) sepia(0.14) hue-rotate(-10deg)',
    tint: 'linear-gradient(135deg, rgba(6, 182, 212, 0.26) 0%, rgba(15, 23, 42, 0.04) 48%, rgba(249, 115, 22, 0.26) 100%)'
  },
  'editorial-moody': {
    filter: 'contrast(1.24) saturate(0.72) brightness(0.88)',
    tint: 'linear-gradient(180deg, rgba(15, 23, 42, 0.36) 0%, rgba(30, 58, 138, 0.18) 100%)'
  },
  'clean-corporate': {
    filter: 'contrast(1.08) saturate(1.10) brightness(1.05)',
    tint: 'linear-gradient(135deg, rgba(56, 189, 248, 0.15) 0%, rgba(15, 23, 42, 0.04) 100%)'
  },
  'luxury-warm': {
    filter: 'contrast(1.14) saturate(1.08) sepia(0.26) brightness(0.95)',
    tint: 'linear-gradient(135deg, rgba(234, 179, 8, 0.24) 0%, rgba(12, 10, 9, 0.22) 100%)'
  },
  none: {
    filter: 'none',
    tint: 'none'
  }
};

function buildWordTimeline(narration, durationSec, wordTimings) {
  if (Array.isArray(wordTimings) && wordTimings.length >= 2) {
    return wordTimings.map((w, idx) => {
      const next = wordTimings[idx + 1];
      const start = Math.max(0, Number(w.start || 0));
      const end = next ? Math.max(start + 0.05, Number(next.start)) : Math.min(durationSec, Math.max(start + 0.15, Number(w.end || durationSec)));
      return { word: String(w.word || '').trim(), start, end };
    }).filter(x => x.word);
  }

  const words = String(narration || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const weights = words.map(w => {
    const base = Math.max(2, w.replace(/[^a-zA-Z0-9À-ÿ]/g, '').length);
    if (/[.!?]$/.test(w)) return base + 3.8;
    if (/[,;:]$/.test(w)) return base + 2.0;
    return base;
  });
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  let cur = 0;
  return words.map((word, i) => {
    const d = (weights[i] / totalW) * durationSec;
    const start = cur;
    const end = i === words.length - 1 ? durationSec : cur + d;
    cur += d;
    return { word, start, end };
  });
}

function groupIntoCaptionWindows(timedWords, windowSize = 4) {
  const windows = [];
  let i = 0;
  while (i < timedWords.length) {
    let take = windowSize;
    if (timedWords.length - i === windowSize + 1) take = windowSize + 1;
    const slice = timedWords.slice(i, i + take);
    windows.push({
      words: slice,
      start: slice[0].start,
      end: slice[slice.length - 1].end
    });
    i += take;
  }
  return windows;
}

/**
 * Formata um valor numérico animado para o arquétipo `big-stat` (ex: "+68%" -> "+0%".."+68%").
 */
function formatAnimatedStat(rawStat = '+3×', progress = 1) {
  const str = String(rawStat || '+3×').trim();
  const m = str.match(/^([^0-9]*)(\d+(?:[.,]\d+)?)(.*)$/);
  if (!m) return str;
  const [, prefix, numStr, suffix] = m;
  const usesComma = numStr.includes(',');
  const decimals = numStr.includes('.') || usesComma ? (numStr.split(/[.,]/)[1]?.length || 0) : 0;
  const target = parseFloat(numStr.replace(',', '.'));
  if (!Number.isFinite(target)) return str;
  const current = target * Math.max(0, Math.min(1, progress));
  let formatted = decimals > 0 ? current.toFixed(decimals) : String(Math.round(current));
  if (usesComma) formatted = formatted.replace('.', ',');
  return `${prefix}${formatted}${suffix}`;
}

const KineticKaraokeCaption = ({
  narration,
  durationSec,
  wordTimings,
  theme,
  captionMode,
  isLandscape,
  safeBottom,
  brandAccent
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (captionMode === 'none') return null;

  const timedWords = React.useMemo(
    () => buildWordTimeline(narration, durationSec, wordTimings),
    [narration, durationSec, wordTimings]
  );
  const windows = React.useMemo(
    () => groupIntoCaptionWindows(timedWords, isLandscape ? 6 : 4),
    [timedWords, isLandscape]
  );

  if (windows.length === 0) return null;

  const currentTimeSec = frame / fps;
  let activeWin = windows.find(w => currentTimeSec >= w.start && currentTimeSec <= w.end + 0.08);
  if (!activeWin) {
    activeWin = currentTimeSec < windows[0].start ? windows[0] : windows[windows.length - 1];
  }

  const winStartFrame = Math.round(activeWin.start * fps);
  const entrance = spring({
    frame: Math.max(0, frame - winStartFrame),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.6 }
  });
  const popScale = interpolate(entrance, [0, 1], [0.92, 1]);
  const fontSize = isLandscape ? 42 : 46;
  const activeBg = theme.activePillBg || brandAccent || '#FACC15';
  const activeTxt = theme.activePillText || '#090D16';

  return (
    <div
      style={{
        position: 'absolute',
        left: isLandscape ? 90 : 46,
        right: isLandscape ? 90 : 46,
        bottom: Math.max(96, safeBottom - 36),
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        pointerEvents: 'none',
        zIndex: 30
      }}
    >
      <div
        style={{
          transform: `scale(${popScale})`,
          display: 'inline-flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '8px 12px',
          padding: '16px 26px',
          borderRadius: 20,
          backgroundColor: 'rgba(7, 11, 22, 0.82)',
          border: `2px solid ${theme.accent}66`,
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.68)',
          maxWidth: '100%'
        }}
      >
        {activeWin.words.map((item, idx) => {
          const isSpeaking = captionMode === 'karaoke' && currentTimeSec >= item.start - 0.03 && currentTimeSec <= item.end + 0.06;
          const isPast = captionMode === 'karaoke' && currentTimeSec > item.end + 0.06;
          const wordFrame = Math.max(0, frame - Math.round(item.start * fps));
          const pop = isSpeaking
            ? spring({ frame: wordFrame, fps, config: { damping: 12, stiffness: 280, mass: 0.5 } })
            : 0;
          const wScale = isSpeaking ? interpolate(pop, [0, 1], [1.0, 1.1]) : 1;
          const displayWord = theme.uppercase ? item.word.toUpperCase() : item.word;

          return (
            <span
              key={`${idx}-${item.word}`}
              style={{
                fontFamily: theme.headlineFont,
                fontWeight: 900,
                fontSize,
                lineHeight: 1.18,
                padding: isSpeaking ? '3px 13px' : '3px 4px',
                borderRadius: 12,
                backgroundColor: isSpeaking ? activeBg : 'transparent',
                color: isSpeaking ? activeTxt : (isPast || captionMode === 'block' ? '#FFFFFF' : 'rgba(226, 232, 240, 0.64)'),
                transform: `scale(${wScale})`,
                textShadow: isSpeaking ? 'none' : '0 3px 10px rgba(0,0,0,0.92)',
                display: 'inline-block',
                transition: 'none'
              }}
            >
              {displayWord}
            </span>
          );
        })}
      </div>
    </div>
  );
};

/**
 * Calcula estilos de entrada para transições cinematográficas reais (sem flash preto).
 */
function computeTransitionStyle(transition, frame, transFrames, width, isFirst) {
  if (isFirst || transition === 'cut' || transFrames <= 0 || frame >= transFrames) {
    return { wrapperStyle: {}, wipeBarX: null, flashOpacity: 0 };
  }

  const p = interpolate(frame, [0, transFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic)
  });

  if (transition === 'smoothleft') {
    const tx = interpolate(p, [0, 1], [width, 0]);
    return {
      wrapperStyle: {
        transform: `translateX(${tx}px)`,
        boxShadow: '-24px 0 60px rgba(0, 0, 0, 0.72)'
      },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  if (transition === 'smoothright') {
    const tx = interpolate(p, [0, 1], [-width, 0]);
    return {
      wrapperStyle: {
        transform: `translateX(${tx}px)`,
        boxShadow: '24px 0 60px rgba(0, 0, 0, 0.72)'
      },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  if (transition === 'wipeleft') {
    const rightClip = Math.max(0, (1 - p) * 100);
    return {
      wrapperStyle: {
        clipPath: `inset(0 ${rightClip}% 0 0)`
      },
      wipeBarX: `${p * 100}%`,
      flashOpacity: 0
    };
  }
  if (transition === 'circleopen') {
    const radius = p * 150;
    return {
      wrapperStyle: {
        clipPath: `circle(${radius}% at 50% 50%)`
      },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  if (transition === 'zoom') {
    const sc = interpolate(p, [0, 1], [1.18, 1.0]);
    const flash = interpolate(frame, [0, 3, transFrames], [0.22, 0.08, 0], { extrapolateRight: 'clamp' });
    return {
      wrapperStyle: {
        opacity: p,
        transform: `scale(${sc})`
      },
      wipeBarX: null,
      flashOpacity: flash
    };
  }
  if (transition === 'dissolve') {
    const sc = interpolate(p, [0, 1], [1.05, 1.0]);
    return {
      wrapperStyle: {
        opacity: p,
        transform: `scale(${sc})`
      },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  // 'fade': cross-dissolve clássico suave direto sobre a cena anterior
  return {
    wrapperStyle: { opacity: p },
    wipeBarX: null,
    flashOpacity: 0
  };
}

/**
 * Motor Cinematográfico 2.5D de Animação de Imagens (CinematicPhotoMotion — Video360 v2.5)
 * Dá vida real a fotos Stock (Unsplash/Pixabay/Pexels/Wikimedia) e imagens IA (FLUX/Imagen/DALL-E):
 * - 5 coreografias de câmera de cinema alternadas por cena (dolly-push-tilt, dramatic-pullback, parallax-drift, handheld-float, cinema-pan)
 * - Rack focus cinematográfico (desfoque suave -> foco nítido nos primeiros 9 frames)
 * - Camada parallax atmosférica (light-sweep + glow em velocidade 1.8x para percepção real de profundidade 2.5D)
 */
const PHOTO_CHOREOGRAPHIES = [
  'dolly-push-tilt',
  'dramatic-pullback',
  'parallax-drift',
  'handheld-float',
  'cinema-pan'
];

const CinematicPhotoLayer = ({
  src,
  durationFrames,
  choreographyIndex = 0,
  baseFilter = 'none',
  accentColor = '#00D2FF',
  isHookPunch = false,
  needsSoftBg = false
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const dur = Math.max(24, durationFrames || 120);
  const t = Math.min(1, Math.max(0, frame / dur));
  const eased = Easing.inOut(Easing.cubic)(t);
  const mode = PHOTO_CHOREOGRAPHIES[Math.abs(choreographyIndex) % PHOTO_CHOREOGRAPHIES.length];

  let scale = 1.08;
  let tx = 0;
  let ty = 0;
  let rot = 0;

  if (mode === 'dolly-push-tilt') {
    scale = interpolate(eased, [0, 1], [1.05, 1.21]);
    tx = interpolate(eased, [0, 1], [-18, 18]);
    ty = interpolate(eased, [0, 1], [10, -10]);
    rot = interpolate(eased, [0, 1], [-0.85, 0.85]);
  } else if (mode === 'dramatic-pullback') {
    scale = interpolate(eased, [0, 1], [1.25, 1.06]);
    tx = interpolate(eased, [0, 1], [14, -14]);
    ty = interpolate(eased, [0, 1], [-8, 8]);
    rot = interpolate(eased, [0, 1], [1.0, -0.45]);
  } else if (mode === 'parallax-drift') {
    scale = interpolate(eased, [0, 1], [1.14, 1.22]);
    tx = interpolate(eased, [0, 1], [26, -26]);
    ty = interpolate(eased, [0, 1], [-14, 14]);
    rot = interpolate(eased, [0, 1], [-0.5, 0.6]);
  } else if (mode === 'handheld-float') {
    const sec = frame / fps;
    scale = interpolate(eased, [0, 1], [1.11, 1.18]);
    tx = Math.sin(sec * 1.15) * 14 + Math.cos(sec * 0.55) * 8;
    ty = Math.cos(sec * 0.95) * 10;
    rot = Math.sin(sec * 0.8) * 0.65;
  } else {
    // cinema-pan
    const dir = choreographyIndex % 2 === 0 ? 1 : -1;
    scale = 1.19;
    tx = interpolate(eased, [0, 1], [-36 * dir, 36 * dir]);
    ty = interpolate(eased, [0, 1], [6, -6]);
    rot = interpolate(eased, [0, 1], [-0.3 * dir, 0.3 * dir]);
  }

  if (isHookPunch) {
    const punch = spring({ frame, fps, config: { damping: 14, stiffness: 190 } });
    scale *= interpolate(punch, [0, 1], [1.10, 1.0]);
  }

  // Rack Focus cinematográfico (entra suavemente em foco nos primeiros 9 frames)
  const rackBlur = (!needsSoftBg && frame < 10)
    ? interpolate(frame, [0, 9], [3.2, 0], { extrapolateRight: 'clamp' })
    : 0;

  const filterParts = [];
  if (baseFilter && baseFilter !== 'none') filterParts.push(baseFilter);
  if (rackBlur > 0.1) filterParts.push(`blur(${rackBlur.toFixed(2)}px)`);
  const finalFilter = filterParts.length > 0 ? filterParts.join(' ') : 'none';

  // Parallax Atmosférico 2.5D: light sweep diagonal + brilho em velocidade 1.8x
  const sweepX = interpolate(t, [0, 1], [-45, 135]);
  const orbX = interpolate(t, [0, 1], [15, 82]);
  const orbY = interpolate(t, [0, 1], [72, 24]);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#050814' }}>
      <Img
        src={src}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          filter: finalFilter,
          transform: `scale(${scale.toFixed(4)}) translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(${rot.toFixed(3)}deg)`
        }}
      />
      {/* Camada Parallax 2.5D (orb atmosférico + varredura de luz cinematográfica) */}
      {!needsSoftBg ? (
        <>
          <AbsoluteFill
            style={{
              background: `radial-gradient(circle at ${orbX.toFixed(1)}% ${orbY.toFixed(1)}%, ${accentColor}26 0%, transparent 44%)`,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: '-20%',
              bottom: '-20%',
              left: `${sweepX.toFixed(1)}%`,
              width: '28%',
              transform: 'skewX(-18deg)',
              background: 'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.08) 50%, transparent 100%)',
              pointerEvents: 'none'
            }}
          />
        </>
      ) : null}
    </AbsoluteFill>
  );
};

const SceneSlide = ({
  scene,
  sceneIndex,
  totalScenes,
  brand,
  captionStyle,
  captionMode,
  colorGrade,
  transition,
  transFrames,
  audioDurFrames,
  safeTop,
  safeBottom,
  logicalWidth,
  logicalHeight
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const width = logicalWidth;
  const height = logicalHeight;
  const isLandscape = width > height;
  const isSquare = Math.abs(width - height) < 40;
  const brandPrimary = brand?.colors?.[0] || '#0052FF';
  const brandAccent = brand?.colors?.[2] || brand?.colors?.[0] || '#00D2FF';
  const baseTheme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];
  const theme = captionStyle === 'editorial-clean' ? { ...baseTheme, accent: brandAccent, badgeText: brandAccent } : baseTheme;

  const activeGradeKey = colorGrade && colorGrade !== 'auto' ? colorGrade : (baseTheme.defaultGrade || 'teal-orange');
  const lut = COLOR_GRADE_LUT[activeGradeKey] || COLOR_GRADE_LUT['teal-orange'];

  const layout = scene.layout || (sceneIndex === totalScenes ? 'cta-endcard' : 'hero-broll');
  const ld = scene.layoutData || {};
  const isFirst = sceneIndex === 1;
  const isHookPunch = isFirst && layout === 'hero-broll';

  // Transição real de entrada da cena (sem fade-out para preto!)
  const { wrapperStyle, wipeBarX, flashOpacity } = computeTransitionStyle(transition, frame, transFrames, width, isFirst);

  // Movimento Ken Burns suave + Hook Punch nos primeiros 10 frames da Cena 1
  const motion = scene.cameraMotion || 'zoom-in';
  let mediaScale = 1.06;
  let mediaTx = 0;
  if (motion === 'zoom-in') {
    mediaScale = interpolate(frame, [0, audioDurFrames], [1.0, 1.12], { extrapolateRight: 'clamp' });
  } else if (motion === 'zoom-out') {
    mediaScale = interpolate(frame, [0, audioDurFrames], [1.13, 1.01], { extrapolateRight: 'clamp' });
  } else if (motion === 'pan-left') {
    mediaScale = 1.12;
    mediaTx = interpolate(frame, [0, audioDurFrames], [28, -28], { extrapolateRight: 'clamp' });
  } else if (motion === 'pan-right') {
    mediaScale = 1.12;
    mediaTx = interpolate(frame, [0, audioDurFrames], [-28, 28], { extrapolateRight: 'clamp' });
  }

  if (isHookPunch) {
    const punch = spring({ frame, fps, config: { damping: 14, stiffness: 190 } });
    mediaScale *= interpolate(punch, [0, 1], [1.10, 1.0]);
  }

  // Blur suave de fundo para layouts focados em gráficos/cards (garante leitura impecável)
  const needsSoftBg = layout === 'big-stat' || layout === 'bullet-checklist' || layout === 'split-compare' || layout === 'quote-spotlight' || layout === 'cta-endcard';
  const bgFilterStr = [
    lut.filter !== 'none' ? lut.filter : '',
    needsSoftBg ? (layout === 'quote-spotlight' || layout === 'cta-endcard' ? 'blur(9px) brightness(0.42)' : 'blur(6px) brightness(0.48)') : ''
  ].filter(Boolean).join(' ') || 'none';

  // Física spring() para badge e manchete
  const badgeSpring = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 14, stiffness: 180 } });
  const badgeY = interpolate(badgeSpring, [0, 1], [-22, 0]);
  const headSpring = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 15, stiffness: 150 } });
  const headY = interpolate(headSpring, [0, 1], [28, 0]);

  const padX = isLandscape ? 88 : 60;
  const headText = theme.uppercase ? String(scene.headline || '').toUpperCase() : String(scene.headline || '');
  const compactHeadSize = isLandscape ? 42 : (isSquare ? 40 : 46);
  const heroHeadSize = isLandscape ? 54 : (headText.length > 52 ? 50 : 60);

  // Ambient light leak sutil na entrada de cada cena
  const lightLeakOpacity = interpolate(frame, [0, 5, 16], [0.28, 0.16, 0], { extrapolateRight: 'clamp' });

  // Safe center bounds (entre header superior e legenda inferior)
  const contentTop = safeTop + (isLandscape ? 168 : 220);
  const contentBottom = Math.max(175, safeBottom + (captionMode === 'none' ? 30 : 120));

  // Multi-Cut automático (Pacing CapCut ~3s): divide cenas >= 4.8s em 2 clipes B-Roll sincronizados na batida da fala
  const hasMultiCut = Boolean(scene.secondaryVisualUrl) && audioDurFrames >= Math.round(fps * 4.8);
  let splitFrame = Math.round(audioDurFrames * 0.52);
  if (hasMultiCut && Array.isArray(scene.wordTimings) && scene.wordTimings.length >= 4) {
    const durSec = scene.durationSec || (audioDurFrames / fps);
    const beat = scene.wordTimings.find(w => w.start >= durSec * 0.44 && w.start <= durSec * 0.60);
    if (beat && Number.isFinite(beat.start)) {
      splitFrame = Math.max(Math.round(fps * 2.2), Math.min(audioDurFrames - Math.round(fps * 1.8), Math.round(beat.start * fps)));
    }
  }
  const cutPopScale = hasMultiCut && frame >= splitFrame
    ? interpolate(spring({ frame: Math.max(0, frame - splitFrame), fps, config: { damping: 16, stiffness: 220 } }), [0, 1], [1.08, 1.03])
    : 1.03;

  return (
    <AbsoluteFill style={{ backgroundColor: '#050814', overflow: 'hidden', ...wrapperStyle }}>
      {/* 1. Camada Visual de Fundo (B-Roll HD + Multi-Cut Pacing 3s + Fotos/IA com Animação 2.5D Cinema) */}
      {hasMultiCut ? (
        <>
          <Sequence from={0} durationInFrames={splitFrame}>
            {scene.visualType === 'video' ? (
              <OffthreadVideo
                src={scene.visualUrl}
                muted
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  filter: bgFilterStr,
                  transform: `scale(${interpolate(frame, [0, splitFrame], [1.03, 1.08], { extrapolateRight: 'clamp' })})`
                }}
              />
            ) : (
              <CinematicPhotoLayer
                src={scene.visualUrl}
                durationFrames={splitFrame}
                choreographyIndex={sceneIndex - 1}
                baseFilter={bgFilterStr}
                accentColor={brandAccent}
                isHookPunch={isHookPunch}
                needsSoftBg={needsSoftBg}
              />
            )}
          </Sequence>
          <Sequence from={splitFrame}>
            {scene.secondaryVisualType === 'video' ? (
              <OffthreadVideo
                src={scene.secondaryVisualUrl}
                muted
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  filter: bgFilterStr,
                  transform: `scale(${cutPopScale})`
                }}
              />
            ) : (
              <CinematicPhotoLayer
                src={scene.secondaryVisualUrl}
                durationFrames={Math.max(24, audioDurFrames - splitFrame)}
                choreographyIndex={sceneIndex + 1}
                baseFilter={bgFilterStr}
                accentColor={theme.accent}
                isHookPunch={false}
                needsSoftBg={needsSoftBg}
              />
            )}
          </Sequence>
        </>
      ) : scene.visualUrl && scene.visualType === 'video' ? (
        <OffthreadVideo
          src={scene.visualUrl}
          muted
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            filter: bgFilterStr,
            transform: `scale(${interpolate(frame, [0, audioDurFrames], [1.03, 1.08], { extrapolateRight: 'clamp' })})`
          }}
        />
      ) : scene.visualUrl ? (
        <CinematicPhotoLayer
          src={scene.visualUrl}
          durationFrames={audioDurFrames}
          choreographyIndex={sceneIndex - 1}
          baseFilter={bgFilterStr}
          accentColor={brandAccent}
          isHookPunch={isHookPunch}
          needsSoftBg={needsSoftBg}
        />
      ) : (
        <div
          style={{
            width: '100%',
            height: '100%',
            background: `radial-gradient(circle at 25% 25%, ${brandAccent}44, transparent 55%), radial-gradient(circle at 80% 75%, ${brandPrimary}44, transparent 55%), linear-gradient(135deg, #050814, #0B1328)`
          }}
        />
      )}

      {/* 2. LUT Tint + Vinheta Óptica + Scrim Cinematográfico */}
      {lut.tint !== 'none' ? (
        <AbsoluteFill style={{ background: lut.tint, pointerEvents: 'none' }} />
      ) : null}
      <AbsoluteFill
        style={{
          background: needsSoftBg
            ? 'linear-gradient(180deg, rgba(5,8,18,0.84) 0%, rgba(5,8,18,0.52) 50%, rgba(5,8,18,0.88) 100%)'
            : 'linear-gradient(180deg, rgba(5,8,18,0.84) 0%, rgba(5,8,18,0.24) 36%, rgba(5,8,18,0.22) 64%, rgba(5,8,18,0.90) 100%)',
          pointerEvents: 'none'
        }}
      />
      <AbsoluteFill
        style={{
          background: 'radial-gradient(ellipse at center, transparent 48%, rgba(2, 6, 18, 0.56) 100%)',
          pointerEvents: 'none'
        }}
      />

      {/* Ambient Light Leak sutil na cor da marca ao entrar a cena */}
      {lightLeakOpacity > 0.01 ? (
        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 18% 15%, ${theme.accent}55, transparent 55%)`,
            opacity: lightLeakOpacity,
            pointerEvents: 'none'
          }}
        />
      ) : null}

      {/* 3. CONTEÚDO PRINCIPAL POR ARQUÉTIPO VISUAL */}
      {layout === 'hero-broll' ? (
        <div
          style={{
            position: 'absolute',
            top: safeTop + 62,
            left: padX,
            right: padX,
            display: 'flex',
            flexDirection: 'column',
            alignItems: theme.centered ? 'center' : 'flex-start',
            textAlign: theme.centered ? 'center' : 'left'
          }}
        >
          <div
            style={{
              transform: `translateY(${badgeY}px)`,
              opacity: badgeSpring,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 20px',
              borderRadius: 999,
              backgroundColor: theme.badgeBg,
              color: theme.badgeText,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 18,
              letterSpacing: 1.8,
              textTransform: 'uppercase',
              boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
              marginBottom: 20
            }}
          >
            <span>{scene.badge || `CENA ${sceneIndex}`}</span>
          </div>

          <div
            style={{
              transform: `translateY(${headY}px)`,
              opacity: headSpring,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: heroHeadSize,
              lineHeight: 1.12,
              letterSpacing: -1,
              color: theme.headlineColor,
              textShadow: '0 6px 24px rgba(0, 0, 0, 0.88)',
              borderLeft: !theme.centered && captionStyle === 'editorial-clean' ? `6px solid ${theme.accent}` : 'none',
              paddingLeft: !theme.centered && captionStyle === 'editorial-clean' ? 22 : 0
            }}
          >
            {headText}
          </div>

          {/* Pattern Interrupt: barra cinética animada no Gancho (Cena 1) */}
          {isHookPunch ? (
            <div
              style={{
                marginTop: 22,
                height: 6,
                width: `${interpolate(spring({ frame: Math.max(0, frame - 9), fps, config: { damping: 16 } }), [0, 1], [0, isLandscape ? 220 : 180])}px`,
                borderRadius: 999,
                background: `linear-gradient(90deg, ${theme.accent}, ${brandAccent})`,
                boxShadow: `0 0 20px ${theme.accent}88`
              }}
            />
          ) : null}
        </div>
      ) : null}

      {layout === 'big-stat' ? (() => {
        const cardSpring = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 14, stiffness: 160 } });
        const countProgress = interpolate(frame, [5, 28], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
        const displayStat = formatAnimatedStat(ld.statValue || '+3×', countProgress);
        const barPct = Math.max(15, Math.min(100, Number(ld.statProgress) || 82)) * countProgress;
        return (
          <div
            style={{
              position: 'absolute',
              top: safeTop + 68,
              bottom: contentBottom,
              left: padX,
              right: padX,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center'
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: isLandscape ? 980 : 920,
                padding: isLandscape ? '38px 52px' : '46px 40px',
                borderRadius: 30,
                backgroundColor: 'rgba(8, 13, 28, 0.80)',
                border: `2px solid ${theme.accent}66`,
                boxShadow: `0 24px 64px rgba(0, 0, 0, 0.72), 0 0 50px ${theme.accent}22`,
                transform: `scale(${interpolate(cardSpring, [0, 1], [0.88, 1])}) translateY(${interpolate(cardSpring, [0, 1], [36, 0])}px)`,
                opacity: cardSpring,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center'
              }}
            >
              <div
                style={{
                  padding: '8px 20px',
                  borderRadius: 999,
                  backgroundColor: theme.badgeBg,
                  color: theme.badgeText,
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 800,
                  fontSize: 17,
                  letterSpacing: 2,
                  textTransform: 'uppercase',
                  marginBottom: 18
                }}
              >
                {scene.badge || 'DADO DE IMPACTO'}
              </div>

              <div
                style={{
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 900,
                  fontSize: isLandscape ? 118 : (isSquare ? 108 : 132),
                  lineHeight: 1.0,
                  letterSpacing: -3,
                  color: theme.accent,
                  textShadow: `0 0 36px ${theme.accent}66`,
                  marginBottom: 18
                }}
              >
                {displayStat}
              </div>

              {/* Barra animada com ponta luminosa */}
              <div
                style={{
                  width: '82%',
                  height: 12,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  overflow: 'hidden',
                  marginBottom: 24
                }}
              >
                <div
                  style={{
                    width: `${barPct}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${brandPrimary}, ${theme.accent})`,
                    boxShadow: `0 0 18px ${theme.accent}`
                  }}
                />
              </div>

              <div
                style={{
                  fontFamily: theme.headlineFont,
                  fontWeight: 800,
                  fontSize: isLandscape ? 36 : 40,
                  lineHeight: 1.2,
                  color: '#FFFFFF',
                  maxWidth: '92%'
                }}
              >
                {ld.statLabel || scene.headline}
              </div>
            </div>
          </div>
        );
      })() : null}

      {layout === 'bullet-checklist' ? (() => {
        const bullets = Array.isArray(ld.bullets) && ld.bullets.length >= 2
          ? ld.bullets.slice(0, 4)
          : [scene.headline, 'Execução ágil orientada por dados', 'Escala previsível de resultados'];
        const stepFrames = Math.max(10, Math.min(24, Math.floor((audioDurFrames - 18) / Math.max(1, bullets.length))));
        return (
          <div
            style={{
              position: 'absolute',
              top: safeTop + 62,
              bottom: contentBottom,
              left: padX,
              right: padX,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-start'
            }}
          >
            <div style={{ marginBottom: isLandscape ? 22 : 30 }}>
              <div
                style={{
                  transform: `translateY(${badgeY}px)`,
                  opacity: badgeSpring,
                  display: 'inline-flex',
                  padding: '7px 18px',
                  borderRadius: 999,
                  backgroundColor: theme.badgeBg,
                  color: theme.badgeText,
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 800,
                  fontSize: 16,
                  letterSpacing: 1.8,
                  textTransform: 'uppercase',
                  marginBottom: 14
                }}
              >
                {scene.badge || 'PASSO A PASSO'}
              </div>
              <div
                style={{
                  transform: `translateY(${headY}px)`,
                  opacity: headSpring,
                  fontFamily: theme.headlineFont,
                  fontWeight: 900,
                  fontSize: compactHeadSize,
                  lineHeight: 1.15,
                  color: theme.headlineColor,
                  textShadow: '0 4px 18px rgba(0,0,0,0.85)'
                }}
              >
                {headText}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: isLandscape ? 14 : 18 }}>
              {bullets.map((item, bIdx) => {
                const startF = 8 + bIdx * stepFrames;
                const sp = spring({ frame: Math.max(0, frame - startF), fps, config: { damping: 14, stiffness: 170 } });
                return (
                  <div
                    key={bIdx}
                    style={{
                      transform: `translateX(${interpolate(sp, [0, 1], [-48, 0])}px)`,
                      opacity: sp,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 20,
                      padding: isLandscape ? '18px 24px' : '22px 26px',
                      borderRadius: 20,
                      backgroundColor: 'rgba(10, 16, 34, 0.80)',
                      border: `1.5px solid ${theme.accent}55`,
                      boxShadow: '0 12px 32px rgba(0, 0, 0, 0.55)'
                    }}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        minWidth: 48,
                        borderRadius: 999,
                        backgroundColor: theme.accent,
                        color: '#090D16',
                        fontFamily: "'Montserrat', sans-serif",
                        fontWeight: 900,
                        fontSize: 26,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: `0 0 20px ${theme.accent}66`
                      }}
                    >
                      ✓
                    </div>
                    <div
                      style={{
                        fontFamily: "'Montserrat', sans-serif",
                        fontWeight: 700,
                        fontSize: isLandscape ? 28 : 32,
                        lineHeight: 1.24,
                        color: '#F8FAFC'
                      }}
                    >
                      {item}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })() : null}

      {layout === 'split-compare' ? (() => {
        const beforeSp = spring({ frame: Math.max(0, frame - 5), fps, config: { damping: 14, stiffness: 160 } });
        const afterSp = spring({ frame: Math.max(0, frame - 14), fps, config: { damping: 14, stiffness: 160 } });
        return (
          <div
            style={{
              position: 'absolute',
              top: safeTop + 62,
              bottom: contentBottom,
              left: padX,
              right: padX,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: isLandscape ? 20 : 24
            }}
          >
            <div
              style={{
                textAlign: 'center',
                opacity: headSpring,
                transform: `translateY(${headY}px)`,
                fontFamily: theme.headlineFont,
                fontWeight: 900,
                fontSize: compactHeadSize,
                lineHeight: 1.15,
                color: '#FFFFFF',
                textShadow: '0 4px 18px rgba(0,0,0,0.85)'
              }}
            >
              {headText}
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: isLandscape ? 'row' : 'column',
                alignItems: 'stretch',
                gap: isLandscape ? 24 : 20
              }}
            >
              {/* Painel ANTES */}
              <div
                style={{
                  flex: 1,
                  padding: isLandscape ? '30px 32px' : '32px 30px',
                  borderRadius: 24,
                  backgroundColor: 'rgba(69, 10, 18, 0.78)',
                  border: '2px solid rgba(251, 113, 133, 0.55)',
                  boxShadow: '0 16px 40px rgba(0, 0, 0, 0.55)',
                  transform: `translateX(${interpolate(beforeSp, [0, 1], [-60, 0])}px)`,
                  opacity: beforeSp,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14
                }}
              >
                <span
                  style={{
                    alignSelf: 'flex-start',
                    padding: '6px 16px',
                    borderRadius: 999,
                    backgroundColor: 'rgba(244, 63, 94, 0.25)',
                    color: '#FDA4AF',
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 800,
                    fontSize: 17,
                    letterSpacing: 1.5
                  }}
                >
                  ✕ {ld.beforeLabel || 'ANTES'}
                </span>
                <div
                  style={{
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 700,
                    fontSize: isLandscape ? 30 : 34,
                    lineHeight: 1.25,
                    color: '#FFE4E6'
                  }}
                >
                  {ld.beforeText || 'Processos manuais lentos e retrabalho'}
                </div>
              </div>

              {/* Painel DEPOIS */}
              <div
                style={{
                  flex: 1,
                  padding: isLandscape ? '30px 32px' : '32px 30px',
                  borderRadius: 24,
                  backgroundColor: 'rgba(6, 78, 59, 0.78)',
                  border: '2px solid rgba(52, 211, 153, 0.72)',
                  boxShadow: '0 16px 46px rgba(16, 185, 129, 0.25)',
                  transform: `translateX(${interpolate(afterSp, [0, 1], [60, 0])}px)`,
                  opacity: afterSp,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14
                }}
              >
                <span
                  style={{
                    alignSelf: 'flex-start',
                    padding: '6px 16px',
                    borderRadius: 999,
                    backgroundColor: 'rgba(16, 185, 129, 0.28)',
                    color: '#6EE7B7',
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 800,
                    fontSize: 17,
                    letterSpacing: 1.5
                  }}
                >
                  ✓ {ld.afterLabel || 'DEPOIS'}
                </span>
                <div
                  style={{
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 800,
                    fontSize: isLandscape ? 30 : 34,
                    lineHeight: 1.25,
                    color: '#ECFDF5'
                  }}
                >
                  {ld.afterText || scene.headline}
                </div>
              </div>
            </div>
          </div>
        );
      })() : null}

      {layout === 'quote-spotlight' ? (() => {
        const qSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 15, stiffness: 140 } });
        return (
          <div
            style={{
              position: 'absolute',
              top: safeTop + 68,
              bottom: contentBottom,
              left: padX,
              right: padX,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              textAlign: 'center'
            }}
          >
            <div
              style={{
                fontFamily: "'Playfair Display', Georgia, serif",
                fontSize: isLandscape ? 130 : 150,
                lineHeight: 0.65,
                color: theme.accent,
                opacity: 0.42 * qSp,
                marginBottom: 14
              }}
            >
              “
            </div>
            <div
              style={{
                transform: `scale(${interpolate(qSp, [0, 1], [0.93, 1])})`,
                opacity: qSp,
                fontFamily: theme.headlineFont,
                fontWeight: 900,
                fontSize: isLandscape ? 50 : 56,
                lineHeight: 1.18,
                color: '#FFFFFF',
                textShadow: '0 8px 30px rgba(0, 0, 0, 0.9)',
                maxWidth: '94%'
              }}
            >
              {headText}
            </div>
            <div
              style={{
                marginTop: 28,
                width: `${interpolate(qSp, [0, 1], [0, 140])}px`,
                height: 4,
                borderRadius: 999,
                backgroundColor: theme.accent
              }}
            />
            <div
              style={{
                marginTop: 18,
                opacity: qSp,
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 700,
                fontSize: 22,
                letterSpacing: 2.2,
                textTransform: 'uppercase',
                color: theme.accent
              }}
            >
              — {ld.quoteAuthor || brand?.name || 'VIDEO360'}
            </div>
          </div>
        );
      })() : null}

      {layout === 'cta-endcard' ? (() => {
        const cardSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 14, stiffness: 150 } });
        const btnSp = spring({ frame: Math.max(0, frame - 12), fps, config: { damping: 12, stiffness: 180 } });
        const pulse = 1 + 0.032 * Math.sin((frame / fps) * Math.PI * 2.2);
        return (
          <div
            style={{
              position: 'absolute',
              top: safeTop + 62,
              bottom: contentBottom,
              left: padX,
              right: padX,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              textAlign: 'center'
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: isLandscape ? 1020 : 920,
                padding: isLandscape ? '38px 50px' : '48px 36px',
                borderRadius: 32,
                background: `radial-gradient(circle at 50% 0%, ${brandAccent}28, rgba(8, 13, 28, 0.86) 70%)`,
                border: `2px solid ${theme.accent}77`,
                boxShadow: `0 24px 70px rgba(0, 0, 0, 0.78), 0 0 60px ${brandAccent}24`,
                transform: `scale(${interpolate(cardSp, [0, 1], [0.9, 1])})`,
                opacity: cardSp,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: isLandscape ? 20 : 26
              }}
            >
              {brand?.logoUrl ? (
                <Img
                  src={brand.logoUrl}
                  style={{
                    maxHeight: isLandscape ? 88 : 110,
                    maxWidth: isLandscape ? 380 : 420,
                    objectFit: 'contain',
                    filter: 'drop-shadow(0 8px 22px rgba(0,0,0,0.65))'
                  }}
                />
              ) : (
                <div
                  style={{
                    padding: '12px 28px',
                    borderRadius: 16,
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: `1.5px solid ${theme.accent}66`,
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 900,
                    fontSize: 30,
                    letterSpacing: 3,
                    textTransform: 'uppercase',
                    color: '#FFFFFF'
                  }}
                >
                  {brand?.name || 'VIDEO360'}
                </div>
              )}

              <div
                style={{
                  fontFamily: theme.headlineFont,
                  fontWeight: 900,
                  fontSize: isLandscape ? 46 : 52,
                  lineHeight: 1.14,
                  color: '#FFFFFF',
                  textShadow: '0 4px 18px rgba(0,0,0,0.75)'
                }}
              >
                {headText}
              </div>

              <div
                style={{
                  transform: `scale(${btnSp * pulse})`,
                  opacity: btnSp,
                  padding: isLandscape ? '18px 46px' : '22px 52px',
                  borderRadius: 999,
                  background: `linear-gradient(135deg, ${brandPrimary}, ${theme.accent})`,
                  color: '#050814',
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 900,
                  fontSize: isLandscape ? 28 : 32,
                  letterSpacing: 1,
                  textTransform: 'uppercase',
                  boxShadow: `0 12px 34px ${theme.accent}66`
                }}
              >
                🚀 {ld.ctaButton || 'Comece Agora'}
              </div>

              <div
                style={{
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 700,
                  fontSize: isLandscape ? 22 : 24,
                  color: '#CBD5E1',
                  letterSpacing: 0.8
                }}
              >
                {ld.ctaSub || `${brand?.name || ''} · ${brand?.handle || ''}`}
              </div>
            </div>
          </div>
        );
      })() : null}

      {/* 4. Legenda Karaokê Animada (nível Captions / OpusClip) */}
      <KineticKaraokeCaption
        narration={scene.narration}
        durationSec={scene.durationSec || (audioDurFrames / fps)}
        wordTimings={scene.wordTimings}
        theme={theme}
        captionMode={captionMode}
        isLandscape={isLandscape}
        safeBottom={safeBottom}
        brandAccent={brandAccent}
      />

      {/* Feixe luminoso editorial na borda da transição wipeleft */}
      {wipeBarX ? (
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: wipeBarX,
            width: 8,
            backgroundColor: theme.accent,
            boxShadow: `0 0 28px ${theme.accent}`,
            pointerEvents: 'none',
            zIndex: 40
          }}
        />
      ) : null}

      {/* Flash cinematográfico suave na transição zoom */}
      {flashOpacity > 0.005 ? (
        <AbsoluteFill
          style={{
            backgroundColor: '#FFFFFF',
            opacity: flashOpacity,
            pointerEvents: 'none',
            zIndex: 45
          }}
        />
      ) : null}

      {/* 5. Áudio da Locução da Cena */}
      {scene.audioUrl ? <Audio src={scene.audioUrl} /> : null}
    </AbsoluteFill>
  );
};

export const VideoComposition = ({
  brand = {},
  captionStyle = 'hormozi-bold',
  captionMode = 'karaoke',
  colorGrade = 'auto',
  transition = 'smoothleft',
  baseWidth = null,
  baseHeight = null,
  safeTop = 210,
  safeBottom = 340,
  scenes = []
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  // Escala proporcional perfeita: permite renderizar em 720p (~2.2x mais rápido) com layout 100% idêntico ao 1080p!
  const logicalW = baseWidth || width;
  const logicalH = baseHeight || height;
  const scaleFactor = width / logicalW;
  const isLandscape = logicalW > logicalH;
  const padX = isLandscape ? 88 : 60;
  const brandAccent = brand?.colors?.[2] || brand?.colors?.[0] || '#00D2FF';
  const theme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];

  const transFrames = transition === 'cut'
    ? 0
    : (transition === 'dissolve' ? Math.max(12, Math.round(fps * 0.58)) : Math.max(8, Math.round(fps * 0.42)));

  // Calcula posições acumuladas mantendo áudio 100% sequencial e estendendo a cauda visual para cross-transition sem flash preto!
  let cursor = 0;
  const timelineScenes = scenes.map((sc, idx) => {
    const audioDurFrames = Math.max(30, Math.round((sc.durationSec || 5) * fps));
    const from = cursor;
    cursor += audioDurFrames;
    const isLast = idx === scenes.length - 1;
    const visualDurFrames = isLast ? audioDurFrames : audioDurFrames + transFrames;
    return { ...sc, from, audioDurFrames, visualDurFrames, sceneIndex: idx + 1 };
  });

  const currentSceneObj = timelineScenes.find(s => frame >= s.from && frame < s.from + s.audioDurFrames) || timelineScenes[timelineScenes.length - 1];
  const progressPct = Math.min(100, Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100));
  const logoPos = brand?.logoPosition || 'top-left';

  return (
    <AbsoluteFill style={{ backgroundColor: '#050814', overflow: 'hidden' }}>
      <div
        style={{
          position: 'relative',
          width: logicalW,
          height: logicalH,
          transform: scaleFactor !== 1 ? `scale(${scaleFactor})` : 'none',
          transformOrigin: '0 0',
          fontFamily: "'Montserrat', 'Liberation Sans', sans-serif"
        }}
      >
        {/* Sequências de Cenas com sobreposição limpa para transições reais */}
        {timelineScenes.map((sc) => (
          <Sequence
            key={sc.id || sc.sceneIndex}
            from={sc.from}
            durationInFrames={sc.visualDurFrames}
            style={{ zIndex: sc.sceneIndex }}
          >
            <SceneSlide
              scene={sc}
              sceneIndex={sc.sceneIndex}
              totalScenes={timelineScenes.length}
              brand={brand}
              captionStyle={captionStyle}
              captionMode={captionMode}
              colorGrade={colorGrade}
              transition={transition}
              transFrames={transFrames}
              audioDurFrames={sc.audioDurFrames}
              safeTop={safeTop}
              safeBottom={safeBottom}
              logicalWidth={logicalW}
              logicalHeight={logicalH}
            />
          </Sequence>
        ))}

        {/* HUD Global Persistente: Barra de Progresso Contínua Fluida + Logo PNG / Marca + Contador */}
        <div
          style={{
            position: 'absolute',
            top: safeTop - 24,
            left: padX,
            right: padX,
            pointerEvents: 'none',
            zIndex: 100
          }}
        >
          <div
            style={{
              width: '100%',
              height: 7,
              borderRadius: 999,
              backgroundColor: 'rgba(255, 255, 255, 0.20)',
              overflow: 'hidden',
              marginBottom: 14
            }}
          >
            <div
              style={{
                width: `${progressPct}%`,
                height: '100%',
                borderRadius: 999,
                background: `linear-gradient(90deg, ${brandAccent}, ${theme.accent})`,
                boxShadow: `0 0 14px ${theme.accent}`
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {brand?.logoUrl && logoPos === 'top-left' ? (
                <Img src={brand.logoUrl} style={{ maxHeight: 46, maxWidth: 210, objectFit: 'contain' }} />
              ) : (
                <span
                  style={{
                    fontWeight: 800,
                    fontSize: 21,
                    letterSpacing: 2.2,
                    color: '#FFFFFF',
                    textTransform: 'uppercase',
                    textShadow: '0 3px 12px rgba(0,0,0,0.85)'
                  }}
                >
                  {brand?.name || 'VIDEO360'}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {brand?.logoUrl && logoPos === 'top-right' ? (
                <Img src={brand.logoUrl} style={{ maxHeight: 46, maxWidth: 210, objectFit: 'contain' }} />
              ) : (
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 19,
                    color: '#E2E8F0',
                    textShadow: '0 3px 12px rgba(0,0,0,0.85)'
                  }}
                >
                  {String(currentSceneObj?.sceneIndex || 1).padStart(2, '0')} / {String(timelineScenes.length || 1).padStart(2, '0')}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Assinatura @handle na Safe Zone inferior (oculta no cta-endcard para não duplicar) */}
        {brand?.handle && currentSceneObj?.layout !== 'cta-endcard' ? (
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: Math.max(46, safeBottom - 108),
              textAlign: 'center',
              fontWeight: 700,
              fontSize: 21,
              letterSpacing: 1,
              color: 'rgba(255, 255, 255, 0.88)',
              textShadow: '0 3px 12px rgba(0,0,0,0.85)',
              pointerEvents: 'none',
              zIndex: 100
            }}
          >
            {brand.handle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
