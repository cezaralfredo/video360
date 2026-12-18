import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

/**
 * Bottom Sheet Editorial — o conteúdo sobe da base (como um bottom sheet),
 * deixando o terço superior inteiro aberto para o visual B-roll.
 */
export const BottomSheet = ({
  scene,
  ld,
  theme,
  cardThemeSpec,
  brandPrimary,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  isLandscape,
  isSquare
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const sheetSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 16, stiffness: 130 } });
  const contentSp = spring({ frame: Math.max(0, frame - 8), fps, config: { damping: 15, stiffness: 150 } });
  const tag = ld.sheetTag || (scene.badge !== undefined ? String(scene.badge).trim() : '') || 'DESTAQUE';
  const stat = ld.sheetStat || '';
  const sub = ld.sheetSub || scene.narration || '';
  const headSize = isLandscape ? 40 : (isSquare ? 38 : 42);
  const statGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });
  const surface = buildCardSurfaceStyle(cardThemeSpec, theme.accent);
  const sheetRadius = cardThemeSpec?.isBrutal
    ? '12px 12px 4px 4px'
    : (cardThemeSpec?.isCyber ? '8px 8px 2px 2px' : '30px 30px 12px 12px');

  return (
    <div
      style={{
        position: 'absolute',
        left: padX,
        right: padX,
        bottom: contentBottom,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch'
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          padding: isLandscape ? '24px 40px 28px' : '28px 34px 32px',
          ...surface,
          borderRadius: sheetRadius,
          transform: `translateY(${interpolate(sheetSp, [0, 1], [150, 0])}px)`,
          opacity: sheetSp,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          textAlign: 'left'
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            height: 4,
            width: `${interpolate(sheetSp, [0, 1], [0, 100])}%`,
            background: `linear-gradient(90deg, ${brandPrimary}, ${theme.accent})`,
            borderRadius: '30px 0 4px 0'
          }}
        />

        <div
          style={{
            alignSelf: 'center',
            width: 78,
            height: 6,
            borderRadius: 999,
            backgroundColor: 'rgba(255, 255, 255, 0.30)',
            marginBottom: isLandscape ? 14 : 18
          }}
        />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, width: '100%' }}>
          <span
            style={{
              display: 'inline-flex',
              padding: '6px 16px',
              borderRadius: 999,
              backgroundColor: theme.badgeBg,
              color: theme.badgeText,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 15,
              letterSpacing: 1.6,
              textTransform: 'uppercase'
            }}
          >
            {tag}
          </span>
          {stat ? (
            <span
              style={{
                transform: `scale(${interpolate(contentSp, [0, 1], [0.7, 1])})`,
                padding: '7px 18px',
                borderRadius: 999,
                background: statGradient.background,
                color: statGradient.textColor,
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 900,
                fontSize: isLandscape ? 19 : 21,
                letterSpacing: 0.6,
                boxShadow: `0 8px 22px ${theme.accent}55`,
                opacity: contentSp
              }}
            >
              {stat}
            </span>
          ) : null}
        </div>

        {headText ? (
          <div
            style={{
              marginTop: 14,
              transform: `translateY(${interpolate(contentSp, [0, 1], [18, 0])}px)`,
              opacity: contentSp,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: headSize,
              lineHeight: 1.16,
              color: '#FFFFFF',
              textShadow: '0 4px 18px rgba(0, 0, 0, 0.85)'
            }}
          >
            <BalancedHeadline text={headText} maxChars={headlineMaxChars || 24} />
          </div>
        ) : null}

        {sub ? (
          <div
            style={{
              marginTop: 12,
              paddingLeft: 14,
              borderLeft: `4px solid ${theme.accent}`,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 600,
              fontSize: isLandscape ? 21 : 24,
              lineHeight: 1.38,
              color: '#CBD5E1',
              opacity: contentSp
            }}
          >
            {sub.length > 130 ? `${sub.slice(0, 127)}...` : sub}
          </div>
        ) : null}
      </div>
    </div>
  );
};
