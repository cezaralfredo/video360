import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig
} from 'remotion';

/**
 * Composição Cinematográfica Motion Graphics (Video360 Studio v2.0 — Remotion React 30fps)
 * - Barra de progresso contínua frame-a-frame
 * - Tipografia cinética com física spring()
 * - Legenda Karaokê estilo Captions/OpusClip sincronizada com WordBoundaries reais do Edge Neural TTS
 * - B-Roll Vídeo (<OffthreadVideo>) ou Imagem IA (<Img>) com Ken Burns GPU/CSS suave
 * - Brand Kit com Logo PNG animado e cartão de CTA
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
    centered: false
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
    centered: false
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
    centered: false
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
    centered: true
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
    centered: true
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

const KineticKaraokeCaption = ({ narration, durationSec, wordTimings, theme, captionMode, isLandscape, safeBottom, brandAccent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (captionMode === 'none') return null;

  const currentTimeSec = frame / fps;
  const timedWords = React.useMemo(
    () => buildWordTimeline(narration, durationSec, wordTimings),
    [narration, durationSec, wordTimings]
  );
  const windows = React.useMemo(() => groupIntoCaptionWindows(timedWords, isLandscape ? 6 : 4), [timedWords, isLandscape]);

  const activeWin = windows.find(w => currentTimeSec >= w.start && currentTimeSec <= w.end + 0.12)
    || (currentTimeSec < (windows[0]?.start || 0) ? windows[0] : windows[windows.length - 1]);

  if (!activeWin) return null;

  const winStartFrame = Math.round(activeWin.start * fps);
  const winPop = spring({
    frame: Math.max(0, frame - winStartFrame),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.6 }
  });
  const winScale = interpolate(winPop, [0, 1], [0.92, 1]);
  const winOpacity = interpolate(winPop, [0, 1], [0.2, 1]);

  const fontSize = isLandscape ? 42 : 48;
  const activeBg = theme.activePillBg || brandAccent || '#FACC15';
  const activeTxt = theme.activePillText || '#090D16';

  return (
    <div
      style={{
        position: 'absolute',
        left: isLandscape ? 90 : 48,
        right: isLandscape ? 90 : 48,
        bottom: safeBottom,
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
        transform: `scale(${winScale})`,
        opacity: winOpacity
      }}
    >
      <div
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '8px 11px',
          padding: '16px 26px',
          borderRadius: 24,
          backgroundColor: 'rgba(7, 11, 22, 0.78)',
          border: `2px solid ${theme.accent}66`,
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.65)',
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

const SceneSlide = ({ scene, sceneIndex, totalScenes, brand, captionStyle, captionMode, safeTop, safeBottom, logicalWidth, logicalHeight }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const width = logicalWidth;
  const height = logicalHeight;
  const isLandscape = width > height;
  const brandAccent = brand?.colors?.[2] || brand?.colors?.[0] || '#00D2FF';
  const baseTheme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];
  const theme = captionStyle === 'editorial-clean' ? { ...baseTheme, accent: brandAccent, badgeText: brandAccent } : baseTheme;

  // Entrada e saída suaves (cross-dissolve cinematográfico)
  const fadeIn = interpolate(frame, [0, 10], [0, 1], { extrapolateRight: 'clamp' });
  const fadeOut = interpolate(frame, [Math.max(0, durationInFrames - 9), durationInFrames], [1, 0], { extrapolateLeft: 'clamp' });
  const sceneOpacity = Math.min(fadeIn, fadeOut);

  // Movimento Ken Burns suave em CSS para imagens
  const motion = scene.cameraMotion || 'zoom-in';
  let mediaScale = 1.06;
  let mediaTx = 0;
  if (motion === 'zoom-in') {
    mediaScale = interpolate(frame, [0, durationInFrames], [1.0, 1.12]);
  } else if (motion === 'zoom-out') {
    mediaScale = interpolate(frame, [0, durationInFrames], [1.13, 1.01]);
  } else if (motion === 'pan-left') {
    mediaScale = 1.12;
    mediaTx = interpolate(frame, [0, durationInFrames], [28, -28]);
  } else if (motion === 'pan-right') {
    mediaScale = 1.12;
    mediaTx = interpolate(frame, [0, durationInFrames], [-28, 28]);
  }

  // Física spring() para badge e manchete
  const badgeSpring = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 14, stiffness: 180 } });
  const badgeY = interpolate(badgeSpring, [0, 1], [-24, 0]);

  const headSpring = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 15, stiffness: 150 } });
  const headY = interpolate(headSpring, [0, 1], [32, 0]);

  const padX = isLandscape ? 88 : 64;
  const headText = theme.uppercase ? String(scene.headline || '').toUpperCase() : String(scene.headline || '');
  const headFontSize = isLandscape ? 54 : (headText.length > 52 ? 52 : 62);
  const isCta = scene.role === 'cta' || sceneIndex === totalScenes;

  return (
    <AbsoluteFill style={{ opacity: sceneOpacity, backgroundColor: '#050814', overflow: 'hidden' }}>
      {/* 1. Camada Visual de Fundo (Vídeo B-Roll HD ou Imagem IA / Branded com Ken Burns) */}
      {scene.visualUrl && scene.visualType === 'video' ? (
        <OffthreadVideo
          src={scene.visualUrl}
          muted
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `scale(${interpolate(frame, [0, durationInFrames], [1.02, 1.06])})`
          }}
        />
      ) : scene.visualUrl ? (
        <Img
          src={scene.visualUrl}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `scale(${mediaScale}) translateX(${mediaTx}px)`
          }}
        />
      ) : (
        <div
          style={{
            width: '100%',
            height: '100%',
            background: `radial-gradient(circle at 25% 25%, ${brandAccent}44, transparent 55%), radial-gradient(circle at 80% 75%, ${brand?.colors?.[0] || '#0052FF'}44, transparent 55%), linear-gradient(135deg, #050814, #0B1328)`
          }}
        />
      )}

      {/* 2. Scrim Cinematográfico (contraste perfeito no topo e rodapé, deixando o centro vivo!) */}
      <AbsoluteFill
        style={{
          background: 'linear-gradient(180deg, rgba(5,8,18,0.82) 0%, rgba(5,8,18,0.28) 36%, rgba(5,8,18,0.22) 64%, rgba(5,8,18,0.88) 100%)'
        }}
      />

      {/* 3. Cabeçalho da Cena: Badge + Manchete com Tipografia Cinética */}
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
            marginBottom: 22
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
            fontSize: headFontSize,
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

        {isCta && brand?.handle ? (
          <div
            style={{
              marginTop: 28,
              opacity: spring({ frame: Math.max(0, frame - 14), fps, config: { damping: 14 } }),
              padding: '12px 24px',
              borderRadius: 14,
              backgroundColor: 'rgba(10, 16, 32, 0.72)',
              border: `2px solid ${theme.accent}`,
              color: '#FFFFFF',
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 24,
              letterSpacing: 0.6,
              boxShadow: `0 0 28px ${theme.accent}44`
            }}
          >
            ✨ {brand.name} · {brand.handle}
          </div>
        ) : null}
      </div>

      {/* 4. Legenda Karaokê Animada (nível Captions / OpusClip) */}
      <KineticKaraokeCaption
        narration={scene.narration}
        durationSec={scene.durationSec || (durationInFrames / fps)}
        wordTimings={scene.wordTimings}
        theme={theme}
        captionMode={captionMode}
        isLandscape={isLandscape}
        safeBottom={safeBottom}
        brandAccent={brandAccent}
      />

      {/* 5. Áudio da Locução da Cena */}
      {scene.audioUrl ? <Audio src={scene.audioUrl} /> : null}
    </AbsoluteFill>
  );
};

export const VideoComposition = ({
  brand = {},
  captionStyle = 'hormozi-bold',
  captionMode = 'karaoke',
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
  const padX = isLandscape ? 88 : 64;
  const brandAccent = brand?.colors?.[2] || brand?.colors?.[0] || '#00D2FF';
  const theme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];

  // Calcula posições acumuladas de cada cena em frames
  let cursor = 0;
  const timelineScenes = scenes.map((sc, idx) => {
    const durFrames = Math.max(30, Math.round((sc.durationSec || 5) * fps));
    const from = cursor;
    cursor += durFrames;
    return { ...sc, from, durFrames, sceneIndex: idx + 1 };
  });

  const currentSceneObj = timelineScenes.find(s => frame >= s.from && frame < s.from + s.durFrames) || timelineScenes[timelineScenes.length - 1];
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
        {/* Sequências de Cenas */}
        {timelineScenes.map((sc) => (
          <Sequence key={sc.id || sc.sceneIndex} from={sc.from} durationInFrames={sc.durFrames}>
            <SceneSlide
              scene={sc}
              sceneIndex={sc.sceneIndex}
              totalScenes={timelineScenes.length}
              brand={brand}
              captionStyle={captionStyle}
              captionMode={captionMode}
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
            pointerEvents: 'none'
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

        {/* Assinatura @handle na Safe Zone inferior */}
        {brand?.handle ? (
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
              pointerEvents: 'none'
            }}
          >
            {brand.handle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
