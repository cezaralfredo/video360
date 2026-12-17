import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

/**
 * NOVO ARQUÉTIPO VISUAL 8: FeatureSpotlight (Vitrine Premium de Produto / Diferencial / Oferta)
 */
export const FeatureSpotlight = ({
  scene,
  ld,
  theme,
  cardThemeSpec,
  brandPrimary,
  brandAccent,
  safeTop,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  isLandscape
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 14, stiffness: 155 } });
  const pillSp = spring({ frame: Math.max(0, frame - 12), fps, config: { damping: 12, stiffness: 190 } });
  const glowPulse = 0.85 + 0.15 * Math.sin((frame / fps) * Math.PI * 2);
  const pillGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });

  const tag = ld.featureTag || (scene.badge !== '' ? (scene.badge || 'DESTAQUE') : '');
  const title = ld.featureTitle || scene.headline || 'Diferencial Exclusivo';
  const highlight = ld.featureHighlight || '100% PRO';
  const desc = ld.featureDesc || scene.narration || '';

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 64,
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
          maxWidth: isLandscape ? 1020 : 920,
          padding: isLandscape ? '38px 48px' : '46px 38px',
          ...buildCardSurfaceStyle(cardThemeSpec, theme.accent),
          transform: `scale(${interpolate(cardSp, [0, 1], [0.9, 1])}) translateY(${interpolate(cardSp, [0, 1], [32, 0])}px)`,
          opacity: cardSp,
          display: 'flex',
          flexDirection: 'column',
          gap: isLandscape ? 18 : 22
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          {tag ? (
            <span
              style={{
                padding: '8px 18px',
                borderRadius: 999,
                backgroundColor: theme.badgeBg,
                color: theme.badgeText,
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 800,
                fontSize: 16,
                letterSpacing: 1.8,
                textTransform: 'uppercase'
              }}
            >
              ◆ {tag}
            </span>
          ) : <span />}

          <span
            style={{
              transform: `scale(${pillSp})`,
              padding: '8px 22px',
              borderRadius: 999,
              background: pillGradient.background,
              color: pillGradient.textColor,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: 20,
              letterSpacing: 1,
              boxShadow: `0 8px 24px ${theme.accent}55`
            }}
          >
            {highlight}
          </span>
        </div>

        <div
          style={{
            fontFamily: theme.headlineFont,
            fontWeight: 900,
            fontSize: isLandscape ? 46 : 50,
            lineHeight: 1.15,
            color: '#FFFFFF'
          }}
        >
          <BalancedHeadline text={title} maxChars={headlineMaxChars || 30} />
        </div>

        <div
          style={{
            height: 3,
            width: '100%',
            borderRadius: 999,
            background: `linear-gradient(90deg, ${theme.accent}, transparent)`
          }}
        />

        {desc ? (
          <div
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 600,
              fontSize: isLandscape ? 26 : 30,
              lineHeight: 1.35,
              color: '#CBD5E1'
            }}
          >
            {desc.length > 130 ? `${desc.slice(0, 127)}...` : desc}
          </div>
        ) : null}
      </div>
    </div>
  );
};
