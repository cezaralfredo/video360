import React from 'react';
import { Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

export const CtaEndcard = ({
  ld,
  brand,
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

  const cardSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 14, stiffness: 150 } });
  const btnSp = spring({ frame: Math.max(0, frame - 12), fps, config: { damping: 12, stiffness: 180 } });
  const pulse = 1 + 0.032 * Math.sin((frame / fps) * Math.PI * 2.2);
  const ctaGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });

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
          ...buildCardSurfaceStyle(cardThemeSpec, theme.accent),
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

        {headText ? (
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
            <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
          </div>
        ) : null}

        <div
          style={{
            transform: `scale(${btnSp * pulse})`,
            opacity: btnSp,
            padding: isLandscape ? '18px 46px' : '22px 52px',
            borderRadius: 999,
            background: ctaGradient.background,
            color: ctaGradient.textColor,
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 900,
            fontSize: isLandscape ? 28 : 32,
            letterSpacing: 1,
            textTransform: 'uppercase',
            boxShadow: `0 12px 34px ${theme.accent}66`,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 14
          }}
        >
          <span>{ld.ctaButton || 'Comece Agora'}</span>
          <svg width={isLandscape ? 26 : 30} height={isLandscape ? 26 : 30} viewBox="0 0 24 24" fill="none" stroke={ctaGradient.textColor} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="12" x2="19" y2="12" />
            <polyline points="12 5 19 12 12 19" />
          </svg>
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
};
