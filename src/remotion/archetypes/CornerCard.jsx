import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

/**
 * Cartão de Canto (Offset) — card compacto fixado no canto superior
 * (esquerda/direita alternando por paridade de cena) com cantoneira de acento
 * e selo em destaque. O restante do quadro fica 100% livre para o B-roll.
 */
export const CornerCard = ({
  scene,
  ld,
  sceneIndex,
  theme,
  cardThemeSpec,
  brandPrimary,
  safeTop,
  padX,
  headText,
  headlineMaxChars,
  isLandscape,
  isSquare
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const corner = (ld.cornerPosition === 'left' || ld.cornerPosition === 'right')
    ? ld.cornerPosition
    : (sceneIndex % 2 === 0 ? 'right' : 'left');
  const isRight = corner === 'right';
  const cardSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 15, stiffness: 160 } });
  const pillSp = spring({ frame: Math.max(0, frame - 13), fps, config: { damping: 12, stiffness: 190 } });
  const tag = ld.cornerTag || (scene.badge !== undefined ? String(scene.badge).trim() : '') || 'DESTAQUE';
  const highlight = ld.cornerHighlight || '';
  const headSize = isLandscape ? 34 : (isSquare ? 32 : 36);
  const pillGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });
  const surface = buildCardSurfaceStyle(cardThemeSpec, theme.accent);
  const bracketColor = theme.accent;

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 58,
        left: padX,
        right: padX,
        display: 'flex',
        justifyContent: isRight ? 'flex-end' : 'flex-start'
      }}
    >
      <div
        style={{
          position: 'relative',
          width: isLandscape ? '36%' : '66%',
          maxWidth: isLandscape ? 600 : 560,
          transform: `translateY(${interpolate(cardSp, [0, 1], [-34, 0])}px) translateX(${interpolate(cardSp, [0, 1], [isRight ? 38 : -38, 0])}px)`,
          opacity: cardSp
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -12,
            [isRight ? 'right' : 'left']: -12,
            width: 40,
            height: 40,
            borderTop: `4px solid ${bracketColor}`,
            ...(isRight
              ? { borderRight: `4px solid ${bracketColor}`, borderTopRightRadius: 10 }
              : { borderLeft: `4px solid ${bracketColor}`, borderTopLeftRadius: 10 }),
            opacity: 0.95,
            filter: `drop-shadow(0 0 8px ${bracketColor}88)`
          }}
        />

        <div
          style={{
            position: 'relative',
            ...surface,
            padding: isLandscape ? '22px 26px' : '26px 28px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            textAlign: 'left',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              position: 'absolute',
              right: isRight ? 14 : 16,
              bottom: 2,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: isLandscape ? 64 : 74,
              lineHeight: 1,
              color: theme.accent,
              opacity: 0.14,
              letterSpacing: -2
            }}
          >
            {String(sceneIndex || 1).padStart(2, '0')}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                backgroundColor: theme.accent,
                boxShadow: `0 0 12px ${theme.accent}`
              }}
            />
            <span
              style={{
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 800,
                fontSize: 14,
                letterSpacing: 1.7,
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
                marginTop: 10,
                fontFamily: theme.headlineFont,
                fontWeight: 900,
                fontSize: headSize,
                lineHeight: 1.16,
                color: theme.headlineColor || '#FFFFFF',
                textShadow: '0 4px 16px rgba(0, 0, 0, 0.8)'
              }}
            >
              <BalancedHeadline text={headText} maxChars={headlineMaxChars || 18} />
            </div>
          ) : null}

          {highlight ? (
            <span
              style={{
                transform: `scale(${interpolate(pillSp, [0, 1], [0.6, 1])})`,
                transformOrigin: isRight ? 'right center' : 'left center',
                opacity: pillSp,
                marginTop: 14,
                display: 'inline-flex',
                padding: '6px 16px',
                borderRadius: 999,
                background: pillGradient.background,
                color: pillGradient.textColor,
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 900,
                fontSize: isLandscape ? 18 : 20,
                letterSpacing: 0.6,
                textTransform: 'uppercase',
                boxShadow: `0 8px 22px ${theme.accent}55`
              }}
            >
              {highlight}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
};
