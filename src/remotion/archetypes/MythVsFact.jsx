import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';

export const MythVsFact = ({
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
  isLandscape
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const mythSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 14, stiffness: 170 } });
  const strikeProgress = interpolate(frame, [14, 24], [0, 100], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp'
  });
  const factSp = spring({ frame: Math.max(0, frame - 18), fps, config: { damping: 13, stiffness: 165 } });

  const mythSurface = buildCardSurfaceStyle(cardThemeSpec, '#FB7185', { tone: 'danger' });
  const factSurface = buildCardSurfaceStyle(cardThemeSpec, '#34D399', { tone: 'success' });

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 58,
        bottom: contentBottom,
        left: padX,
        right: padX,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: isLandscape ? 20 : 24
      }}
    >
      {headText ? (
        <div
          style={{
            textAlign: 'center',
            fontFamily: theme.headlineFont,
            fontWeight: 900,
            fontSize: compactHeadSize,
            lineHeight: 1.14,
            color: theme.headlineColor || '#FFFFFF',
            textShadow: '0 4px 18px rgba(0,0,0,0.85)'
          }}
        >
          <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          flexDirection: isLandscape ? 'row' : 'column',
          gap: isLandscape ? 24 : 22
        }}
      >
        {/* Bloco MITO com risco animado */}
        <div
          style={{
            flex: 1,
            position: 'relative',
            padding: isLandscape ? '28px 32px' : '30px 28px',
            ...mythSurface,
            opacity: mythSp * (strikeProgress > 80 ? 0.84 : 1),
            transform: `translateY(${interpolate(mythSp, [0, 1], [-30, 0])}px)`,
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
              backgroundColor: 'rgba(244, 63, 94, 0.30)',
              color: '#FDA4AF',
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: 17,
              letterSpacing: 2,
              textTransform: 'uppercase'
            }}
          >
            ✕ {ld.mythLabel || 'MITO'}
          </span>
          <div
            style={{
              position: 'relative',
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 700,
              fontSize: isLandscape ? 28 : 32,
              lineHeight: 1.26,
              color: '#FFE4E6'
            }}
          >
            {ld.mythText || 'Crença comum sem evidência real'}
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: '50%',
                height: 5,
                width: `${strikeProgress}%`,
                backgroundColor: '#F43F5E',
                boxShadow: '0 0 14px rgba(244,63,94,0.9)',
                borderRadius: 999
              }}
            />
          </div>
        </div>

        {/* Bloco VERDADE em destaque */}
        <div
          style={{
            flex: 1,
            padding: isLandscape ? '30px 32px' : '32px 28px',
            ...factSurface,
            opacity: factSp,
            transform: `scale(${interpolate(factSp, [0, 1], [0.92, 1])}) translateY(${interpolate(factSp, [0, 1], [34, 0])}px)`,
            display: 'flex',
            flexDirection: 'column',
            gap: 14
          }}
        >
          <span
            style={{
              alignSelf: 'flex-start',
              padding: '6px 18px',
              borderRadius: 999,
              backgroundColor: '#10B981',
              color: '#042F2E',
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: 17,
              letterSpacing: 2,
              textTransform: 'uppercase'
            }}
          >
            ✓ {ld.factLabel || 'VERDADE'}
          </span>
          <div
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: isLandscape ? 30 : 34,
              lineHeight: 1.24,
              color: '#ECFDF5'
            }}
          >
            {ld.factText || scene.headline || 'Evidência prática comprovada'}
          </div>
        </div>
      </div>
    </div>
  );
};
