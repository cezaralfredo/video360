import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';

export const SplitCompare = ({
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

  const headSpring = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 15, stiffness: 150 } });
  const headY = interpolate(headSpring, [0, 1], [28, 0]);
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
      {headText ? (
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
          <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          flexDirection: isLandscape ? 'row' : 'column',
          alignItems: 'stretch',
          gap: isLandscape ? 24 : 20
        }}
      >
        <div
          style={{
            flex: 1,
            padding: isLandscape ? '30px 32px' : '32px 30px',
            ...buildCardSurfaceStyle(cardThemeSpec, '#FB7185', { tone: 'danger' }),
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

        <div
          style={{
            flex: 1,
            padding: isLandscape ? '30px 32px' : '32px 30px',
            ...buildCardSurfaceStyle(cardThemeSpec, '#34D399', { tone: 'success' }),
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
            {ld.afterText || scene.headline || 'Operação automatizada em alta escala'}
          </div>
        </div>
      </div>
    </div>
  );
};
