import React from 'react';
import {
  AbsoluteFill,
  Audio,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig
} from 'remotion';
import { STYLE_THEMES, resolveColorGradeSpec, resolveCardThemeSpec } from '../contracts/designTokens';
import { computeTransitionStyle } from './components/Transitions';
import { CinematicPhotoLayer } from './components/CinematicPhotoLayer';
import { KineticKaraokeCaption } from './components/KineticKaraokeCaption';
import { GlobalHud } from './components/GlobalHud';
import { SceneArchetypeRenderer } from './archetypes';

/**
 * Composição Cinematográfica Modular (Video360 Studio v2.6 — Remotion Pro)
 * - Consome Design Tokens e Color Grading diretamente de `src/contracts/designTokens`
 * - 18 Arquétipos Visuais dedicados em `src/remotion/archetypes/`
 * - Animações 2.5D e movimentos de câmera (`zoom-in`, `zoom-out`, `pan-left`, `pan-right`, `static`) ativos tanto em fotos quanto em vídeos
 */

const SOFT_BG_LAYOUTS = new Set([
  'big-stat',
  'stat-duo',
  'bullet-checklist',
  'split-compare',
  'myth-vs-fact',
  'metric-bars',
  'numbered-pillars',
  'quote-spotlight',
  'timeline-steps',
  'feature-spotlight',
  'cta-endcard',
  'side-panel',
  'bottom-sheet',
  'corner-card',
  'giant-number',
  'poster-collage',
  'ticker-band'
]);

function computeVideoTransform(motion, frame, durFrames, extraPopScale = 1.0) {
  const safeDur = Math.max(24, durFrames || 120);
  let scale = 1.05;
  let tx = 0;

  if (motion === 'static') {
    scale = 1.01;
  } else if (motion === 'zoom-out') {
    scale = interpolate(frame, [0, safeDur], [1.14, 1.02], { extrapolateRight: 'clamp' });
  } else if (motion === 'pan-left') {
    scale = 1.12;
    tx = interpolate(frame, [0, safeDur], [28, -28], { extrapolateRight: 'clamp' });
  } else if (motion === 'pan-right') {
    scale = 1.12;
    tx = interpolate(frame, [0, safeDur], [-28, 28], { extrapolateRight: 'clamp' });
  } else {
    scale = interpolate(frame, [0, safeDur], [1.02, 1.12], { extrapolateRight: 'clamp' });
  }

  return `scale(${(scale * extraPopScale).toFixed(4)}) translate3d(${tx.toFixed(1)}px, 0, 0)`;
}

const SceneSlide = ({
  scene,
  sceneIndex,
  totalScenes,
  brand,
  captionStyle,
  captionMode,
  colorGrade,
  cardTheme,
  transition,
  transFrames,
  audioDurFrames,
  safeTop,
  safeBottom,
  logicalWidth,
  logicalHeight,
  isDraft = false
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
  const theme = captionStyle === 'editorial-clean'
    ? { ...baseTheme, accent: brandAccent, badgeText: brandAccent }
    : baseTheme;

  const lutSpec = resolveColorGradeSpec(colorGrade, captionStyle);
  const cardThemeSpec = resolveCardThemeSpec(cardTheme, captionStyle);
  const layout = scene.layout || (sceneIndex === totalScenes ? 'cta-endcard' : 'hero-broll');
  const ld = scene.layoutData || {};
  const isFirst = sceneIndex === 1;
  const isHookPunch = isFirst && layout === 'hero-broll';

  const { wrapperStyle, wipeBarX, flashOpacity } = computeTransitionStyle(
    transition,
    frame,
    transFrames,
    width,
    isFirst
  );

  const needsSoftBg = SOFT_BG_LAYOUTS.has(layout);
  const isTransparentCards = Boolean(cardThemeSpec?.isTransparent);
  // Evita CSS blur() quadro-a-quadro (gargalo severo de CPU no Chromium swangle em Docker); o Scrim óptico já garante contraste de leitura.
  // O LUT + Scrim já escurecem a cena: o brightness extra aqui é apenas um leve rebaixamento para não "apagar" o B-roll.
  const softBrightness = isTransparentCards ? 'brightness(0.88)' : 'brightness(0.82)';
  const bgFilterStr = [
    !isDraft && lutSpec.cssFilter && lutSpec.cssFilter !== 'none' ? lutSpec.cssFilter : '',
    needsSoftBg ? softBrightness : ''
  ].filter(Boolean).join(' ') || 'none';

  // Vídeo e foto compartilham exatamente a mesma cadeia de filtros (LUT + rebaixamento leve do fundo)
  const videoFilterStr = bgFilterStr;

  const padX = isLandscape ? 88 : 60;
  const rawHeadline = String(scene.headline ?? '');
  const headText = theme.uppercase ? rawHeadline.toUpperCase() : rawHeadline;
  const compactHeadSize = isLandscape ? 42 : (isSquare ? 40 : 46);
  const heroHeadSize = isLandscape ? 54 : (headText.length > 52 ? 50 : 60);

  // Capacidade de caracteres por linha para quebra balanceada das manchetes
  // (estimativa conservadora baseada no tamanho da fonte e largura útil do layout)
  const headCharFactor = theme.uppercase ? 0.74 : 0.7;
  const calcHeadChars = (fontSize, availablePx) => Math.max(
    12,
    Math.min(48, Math.floor(availablePx / (fontSize * headCharFactor)))
  );
  const contentWidthPx = logicalWidth - padX * 2;
  let headlineMaxChars;
  if (layout === 'hero-broll') {
    headlineMaxChars = calcHeadChars(heroHeadSize, contentWidthPx);
  } else if (layout === 'cta-endcard') {
    const cardInner = Math.min(contentWidthPx, isLandscape ? 1020 : 920) - (isLandscape ? 100 : 72);
    headlineMaxChars = calcHeadChars(isLandscape ? 46 : 52, cardInner);
  } else if (layout === 'feature-spotlight') {
    const cardInner = Math.min(contentWidthPx, isLandscape ? 1020 : 920) - (isLandscape ? 96 : 76);
    headlineMaxChars = calcHeadChars(isLandscape ? 46 : 50, cardInner);
  } else if (layout === 'quote-spotlight') {
    headlineMaxChars = calcHeadChars(isLandscape ? 50 : 56, contentWidthPx * 0.94);
  } else if (layout === 'side-panel') {
    const panelW = Math.min(contentWidthPx * (isLandscape ? 0.40 : 0.60), isLandscape ? 640 : 560) - (isLandscape ? 72 : 64);
    headlineMaxChars = calcHeadChars(isLandscape ? 42 : (isSquare ? 40 : 44), panelW);
  } else if (layout === 'bottom-sheet') {
    const sheetW = contentWidthPx - (isLandscape ? 80 : 68);
    headlineMaxChars = calcHeadChars(isLandscape ? 40 : (isSquare ? 38 : 42), sheetW);
  } else if (layout === 'corner-card') {
    const cardW = Math.min(contentWidthPx * (isLandscape ? 0.36 : 0.66), isLandscape ? 600 : 560) - (isLandscape ? 52 : 56);
    headlineMaxChars = calcHeadChars(isLandscape ? 34 : (isSquare ? 32 : 36), cardW);
  } else if (layout === 'giant-number') {
    const fgW = contentWidthPx * (isLandscape ? 0.58 : 0.92);
    headlineMaxChars = calcHeadChars(isLandscape ? 52 : 54, fgW);
  } else if (layout === 'poster-collage') {
    headlineMaxChars = calcHeadChars(isLandscape ? 54 : (isSquare ? 48 : 56), contentWidthPx * 0.94);
  } else if (layout === 'ticker-band') {
    headlineMaxChars = calcHeadChars(isLandscape ? 46 : (isSquare ? 42 : 46), contentWidthPx * (isLandscape ? 0.72 : 0.94));
  } else {
    headlineMaxChars = calcHeadChars(compactHeadSize, contentWidthPx);
  }

  const lightLeakOpacity = interpolate(frame, [0, 5, 16], [0.28, 0.16, 0], { extrapolateRight: 'clamp' });
  const contentBottom = Math.max(175, safeBottom + (captionMode === 'none' ? 30 : 120));

  const hasMultiCut = Boolean(scene.secondaryVisualUrl) && audioDurFrames >= Math.round(fps * 4.8);
  let splitFrame = Math.round(audioDurFrames * 0.52);
  if (hasMultiCut && Array.isArray(scene.wordTimings) && scene.wordTimings.length >= 4) {
    const durSec = scene.durationSec || (audioDurFrames / fps);
    const beat = scene.wordTimings.find(w => w.start >= durSec * 0.44 && w.start <= durSec * 0.60);
    if (beat && Number.isFinite(beat.start)) {
      splitFrame = Math.max(
        Math.round(fps * 2.2),
        Math.min(audioDurFrames - Math.round(fps * 1.8), Math.round(beat.start * fps))
      );
    }
  }

  const hookPunchMult = isHookPunch
    ? interpolate(spring({ frame, fps, config: { damping: 14, stiffness: 190 } }), [0, 1], [1.08, 1.0])
    : 1.0;

  const cutPopMult = hasMultiCut && frame >= splitFrame
    ? interpolate(
        spring({ frame: Math.max(0, frame - splitFrame), fps, config: { damping: 16, stiffness: 220 } }),
        [0, 1],
        [1.06, 1.0]
      )
    : 1.0;

  return (
    <AbsoluteFill style={{ backgroundColor: '#050814', overflow: 'hidden', ...wrapperStyle }}>
      {/* 1. Camada Visual de Fundo (Vídeo HD ou Foto/IA com Motion 2.5D + Multi-Cut) */}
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
                  filter: videoFilterStr,
                  transform: computeVideoTransform(scene.cameraMotion, frame, splitFrame, hookPunchMult)
                }}
              />
            ) : (
              <CinematicPhotoLayer
                src={scene.visualUrl}
                durationFrames={splitFrame}
                cameraMotion={scene.cameraMotion}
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
                  filter: videoFilterStr,
                  transform: computeVideoTransform('zoom-out', Math.max(0, frame - splitFrame), audioDurFrames - splitFrame, cutPopMult)
                }}
              />
            ) : (
              <CinematicPhotoLayer
                src={scene.secondaryVisualUrl}
                durationFrames={Math.max(24, audioDurFrames - splitFrame)}
                cameraMotion={null}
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
            filter: videoFilterStr,
            transform: computeVideoTransform(scene.cameraMotion, frame, audioDurFrames, hookPunchMult)
          }}
        />
      ) : scene.visualUrl ? (
        <CinematicPhotoLayer
          src={scene.visualUrl}
          durationFrames={audioDurFrames}
          cameraMotion={scene.cameraMotion}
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

      {/* 2. LUT Tint + Scrim + Vinheta Óptica */}
      {lutSpec.cssTint && lutSpec.cssTint !== 'none' ? (
        <AbsoluteFill style={{ background: lutSpec.cssTint, pointerEvents: 'none' }} />
      ) : null}
      <AbsoluteFill
        style={{
          background: needsSoftBg
            ? 'linear-gradient(180deg, rgba(5,8,18,0.84) 0%, rgba(5,8,18,0.58) 28%, rgba(5,8,18,0.32) 48%, rgba(5,8,18,0.30) 62%, rgba(5,8,18,0.86) 100%)'
            : 'linear-gradient(180deg, rgba(5,8,18,0.84) 0%, rgba(5,8,18,0.24) 36%, rgba(5,8,18,0.22) 64%, rgba(5,8,18,0.90) 100%)',
          pointerEvents: 'none'
        }}
      />
      <AbsoluteFill
        style={{
          background: 'radial-gradient(ellipse at center, transparent 50%, rgba(2, 6, 18, 0.40) 100%)',
          pointerEvents: 'none'
        }}
      />
      {lightLeakOpacity > 0.01 ? (
        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 18% 15%, ${theme.accent}55, transparent 55%)`,
            opacity: lightLeakOpacity,
            pointerEvents: 'none'
          }}
        />
      ) : null}

      {/* 3. Arquétipo Visual Dedicado da Cena (12 layouts × 6 sistemas cardTheme) */}
      <SceneArchetypeRenderer
        layout={layout}
        scene={scene}
        ld={ld}
        sceneIndex={sceneIndex}
        brand={brand}
        theme={theme}
        cardThemeSpec={cardThemeSpec}
        captionStyle={captionStyle}
        brandPrimary={brandPrimary}
        brandAccent={brandAccent}
        safeTop={safeTop}
        contentBottom={contentBottom}
        padX={padX}
        headText={headText}
        headlineMaxChars={headlineMaxChars}
        compactHeadSize={compactHeadSize}
        heroHeadSize={heroHeadSize}
        audioDurFrames={audioDurFrames}
        isLandscape={isLandscape}
        isSquare={isSquare}
        isHookPunch={isHookPunch}
      />

      {/* 4. Legenda Karaokê Sincronizada */}
      <KineticKaraokeCaption
        narration={scene.narration}
        durationSec={scene.durationSec || (audioDurFrames / fps)}
        wordTimings={scene.wordTimings}
        theme={theme}
        captionStyle={captionStyle}
        captionMode={captionMode}
        isLandscape={isLandscape}
        safeBottom={safeBottom}
        brandAccent={brandAccent}
      />

      {/* Efeitos de Borda das Transições (Wipe Beam / Zoom Flash) */}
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
  cardTheme = 'auto',
  transition = 'smoothleft',
  baseWidth = null,
  baseHeight = null,
  safeTop = 210,
  safeBottom = 340,
  isDraft = false,
  scenes = []
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();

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

  let cursor = 0;
  const timelineScenes = scenes.map((sc, idx) => {
    const audioDurFrames = Math.max(30, Math.round((sc.durationSec || 5) * fps));
    const from = cursor;
    cursor += audioDurFrames;
    const isLast = idx === scenes.length - 1;
    const visualDurFrames = isLast ? audioDurFrames : audioDurFrames + transFrames;
    return { ...sc, from, audioDurFrames, visualDurFrames, sceneIndex: idx + 1 };
  });

  const currentSceneObj = timelineScenes.find(s => frame >= s.from && frame < s.from + s.audioDurFrames)
    || timelineScenes[timelineScenes.length - 1];
  const progressPct = Math.min(100, Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100));

  return (
    <AbsoluteFill style={{ backgroundColor: '#050814', overflow: 'hidden' }}>
      <div
        style={{
          position: 'relative',
          width: logicalW,
          height: logicalH,
          flexShrink: 0,
          transform: scaleFactor !== 1 ? `scale(${scaleFactor})` : 'none',
          transformOrigin: '0 0',
          fontFamily: "'Montserrat', 'Liberation Sans', sans-serif"
        }}
      >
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
              cardTheme={cardTheme}
              transition={transition}
              transFrames={transFrames}
              audioDurFrames={sc.audioDurFrames}
              safeTop={safeTop}
              safeBottom={safeBottom}
              logicalWidth={logicalW}
              logicalHeight={logicalH}
              isDraft={isDraft}
            />
          </Sequence>
        ))}

        <GlobalHud
          brand={brand}
          theme={theme}
          brandAccent={brandAccent}
          progressPct={progressPct}
          currentSceneIndex={currentSceneObj?.sceneIndex || 1}
          totalScenes={timelineScenes.length}
          currentLayout={currentSceneObj?.layout}
          safeTop={safeTop}
          safeBottom={safeBottom}
          padX={padX}
        />
      </div>
    </AbsoluteFill>
  );
};
