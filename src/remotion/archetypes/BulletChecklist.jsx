import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';

export const BulletChecklist = ({
  scene,
  ld,
  theme,
  cardThemeSpec,
  safeTop,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  compactHeadSize,
  audioDurFrames,
  isLandscape
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const badgeSpring = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 14, stiffness: 180 } });
  const badgeY = interpolate(badgeSpring, [0, 1], [-22, 0]);
  const headSpring = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 15, stiffness: 150 } });
  const headY = interpolate(headSpring, [0, 1], [28, 0]);

  const bullets = Array.isArray(ld.bullets) && ld.bullets.length >= 2
    ? ld.bullets.slice(0, 4)
    : [scene.headline || 'Estratégia validada', 'Execução ágil orientada por dados', 'Escala previsível de resultados'];
  const stepFrames = Math.max(10, Math.min(24, Math.floor((audioDurFrames - 18) / Math.max(1, bullets.length))));
  const showBadge = scene.badge !== '';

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
        {showBadge ? (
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
              marginBottom: headText ? 14 : 0
            }}
          >
            {scene.badge || 'PASSO A PASSO'}
          </div>
        ) : null}

        {headText ? (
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
            <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
          </div>
        ) : null}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: isLandscape ? 14 : 18 }}>
        {bullets.map((item, bIdx) => {
          const startF = 8 + bIdx * stepFrames;
          const sp = spring({ frame: Math.max(0, frame - startF), fps, config: { damping: 14, stiffness: 170 } });
          const itemSurface = buildCardSurfaceStyle(cardThemeSpec, theme.accent, { isItem: true });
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
                ...itemSurface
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
};
