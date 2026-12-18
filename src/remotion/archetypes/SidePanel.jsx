import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';

/**
 * Painel Lateral Assimétrico — ancora o conteúdo numa lateral (esquerda/direita
 * alternando automaticamente por paridade de cena), deixando a outra metade
 * do quadro aberta para o B-roll. Quebra a coluna central dos cards.
 */
export const SidePanel = ({
  scene,
  ld,
  sceneIndex,
  theme,
  cardThemeSpec,
  brandAccent,
  safeTop,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  audioDurFrames,
  isLandscape,
  isSquare
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const panelSide = (ld.side === 'left' || ld.side === 'right')
    ? ld.side
    : (sceneIndex % 2 === 0 ? 'right' : 'left');
  const isRight = panelSide === 'right';
  const points = Array.isArray(ld.sidePoints) && ld.sidePoints.length >= 2
    ? ld.sidePoints.slice(0, 3)
    : [scene.headline || 'Estratégia validada', 'Execução orientada por dados', 'Resultado mensurável'];
  const tag = ld.sideTag || (scene.badge !== undefined ? String(scene.badge).trim() : '') || 'PAINEL';
  const headSize = isLandscape ? 42 : (isSquare ? 40 : 44);

  const panelSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 15, stiffness: 150 } });
  const headSp = spring({ frame: Math.max(0, frame - 9), fps, config: { damping: 15, stiffness: 155 } });
  const railSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 13, stiffness: 180 } });
  const pointStep = Math.max(9, Math.min(18, Math.floor(((audioDurFrames || 120) - 24) / Math.max(1, points.length))));
  const surface = buildCardSurfaceStyle(cardThemeSpec, theme.accent);

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 56,
        bottom: contentBottom,
        left: padX,
        right: padX,
        display: 'flex',
        alignItems: 'center',
        justifyContent: isRight ? 'flex-end' : 'flex-start'
      }}
    >
      <div
        style={{
          position: 'relative',
          width: isLandscape ? '40%' : '60%',
          maxWidth: isLandscape ? 640 : 560,
          transform: `translateX(${interpolate(panelSp, [0, 1], [isRight ? 84 : -84, 0])}px)`,
          opacity: panelSp
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 14,
            bottom: 14,
            [isRight ? 'right' : 'left']: -22,
            width: 6,
            borderRadius: 999,
            background: `linear-gradient(180deg, ${theme.accent}, ${brandAccent || theme.accent})`,
            boxShadow: `0 0 20px ${theme.accent}88`,
            transform: `scaleY(${railSp})`,
            transformOrigin: isRight ? 'bottom' : 'top'
          }}
        />

        <div
          style={{
            ...surface,
            padding: isLandscape ? '30px 34px' : '34px 32px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            textAlign: 'left'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, opacity: headSp }}>
            <span
              style={{
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 900,
                fontSize: 15,
                letterSpacing: 1.6,
                color: theme.accent
              }}
            >
              {String(sceneIndex || 1).padStart(2, '0')}
            </span>
            <span style={{ width: 18, height: 2, backgroundColor: theme.accent, opacity: 0.7 }} />
            <span
              style={{
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 800,
                fontSize: 15,
                letterSpacing: 1.8,
                textTransform: 'uppercase',
                color: theme.accent
              }}
            >
              {tag}
            </span>
          </div>

          {headText ? (
            <div
              style={{
                marginTop: 16,
                transform: `translateY(${interpolate(headSp, [0, 1], [22, 0])}px)`,
                opacity: headSp,
                fontFamily: theme.headlineFont,
                fontWeight: 900,
                fontSize: headSize,
                lineHeight: 1.16,
                color: theme.headlineColor || '#FFFFFF',
                textShadow: '0 4px 18px rgba(0, 0, 0, 0.85)'
              }}
            >
              <BalancedHeadline text={headText} maxChars={headlineMaxChars || 20} />
            </div>
          ) : null}

          <div
            style={{
              height: 3,
              width: `${interpolate(headSp, [0, 1], [0, 86])}%`,
              maxWidth: 190,
              margin: '20px 0 18px',
              borderRadius: 999,
              background: `linear-gradient(90deg, ${theme.accent}, transparent)`
            }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: isLandscape ? 12 : 14, width: '100%' }}>
            {points.map((pt, pIdx) => {
              const sp = spring({
                frame: Math.max(0, frame - (14 + pIdx * pointStep)),
                fps,
                config: { damping: 14, stiffness: 170 }
              });
              return (
                <div
                  key={pIdx}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 12,
                    opacity: sp,
                    transform: `translateX(${interpolate(sp, [0, 1], [isRight ? 26 : -26, 0])}px)`
                  }}
                >
                  <span
                    style={{
                      minWidth: 28,
                      height: 28,
                      borderRadius: 8,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: `${theme.accent}24`,
                      border: `1.5px solid ${theme.accent}88`,
                      color: theme.accent,
                      fontFamily: "'Montserrat', sans-serif",
                      fontWeight: 900,
                      fontSize: 14,
                      marginTop: 2
                    }}
                  >
                    {String(pIdx + 1).padStart(2, '0')}
                  </span>
                  <span
                    style={{
                      fontFamily: "'Montserrat', sans-serif",
                      fontWeight: 600,
                      fontSize: isLandscape ? 22 : 24,
                      lineHeight: 1.3,
                      color: '#E2E8F0'
                    }}
                  >
                    {pt}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
