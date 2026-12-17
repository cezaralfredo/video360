import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

export const NumberedPillars = ({
  scene,
  ld,
  theme,
  cardThemeSpec,
  brandPrimary,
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

  const headSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 14, stiffness: 165 } });
  const pillars = Array.isArray(ld.pillars) && ld.pillars.length >= 2
    ? ld.pillars.slice(0, 3)
    : [
        { num: '01', title: 'Base Científica', desc: 'Estudos replicáveis e revisão por pares' },
        { num: '02', title: 'Prática Clínica', desc: 'Protocolos reconhecidos de saúde mental' },
        { num: '03', title: 'Resultado Real', desc: 'Evolução mensurável no dia a dia' }
      ];

  const stepInterval = Math.max(8, Math.min(18, Math.floor((audioDurFrames - 20) / Math.max(1, pillars.length))));
  const itemSurface = buildCardSurfaceStyle(cardThemeSpec, theme.accent, { isItem: true });
  const numberGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });
  const showBadge = scene.badge !== '';

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 56,
        bottom: contentBottom,
        left: padX,
        right: padX,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: isLandscape ? 22 : 26
      }}
    >
      <div style={{ textAlign: 'center' }}>
        {showBadge ? (
          <div
            style={{
              opacity: headSp,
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
              marginBottom: headText ? 12 : 0
            }}
          >
            {scene.badge || '3 PILARES'}
          </div>
        ) : null}

        {headText ? (
          <div
            style={{
              opacity: headSp,
              transform: `translateY(${interpolate(headSp, [0, 1], [20, 0])}px)`,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: compactHeadSize,
              lineHeight: 1.15,
              color: theme.headlineColor || '#FFFFFF',
              textShadow: '0 4px 18px rgba(0,0,0,0.85)'
            }}
          >
            <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
          </div>
        ) : null}
      </div>

      {/* Grade modular: 3 colunas no horizontal, 2+1 no vertical 9:16 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: isLandscape ? `repeat(${pillars.length}, 1fr)` : '1fr 1fr',
          gap: isLandscape ? 20 : 18
        }}
      >
        {pillars.map((p, idx) => {
          const sp = spring({ frame: Math.max(0, frame - (8 + idx * stepInterval)), fps, config: { damping: 14, stiffness: 175 } });
          const isFullSpan = !isLandscape && pillars.length === 3 && idx === 2;
          return (
            <div
              key={idx}
              style={{
                gridColumn: isFullSpan ? '1 / -1' : 'auto',
                padding: isLandscape ? '28px 24px' : (isFullSpan ? '26px 28px' : '26px 22px'),
                ...itemSurface,
                opacity: sp,
                transform: `scale(${interpolate(sp, [0, 1], [0.88, 1])}) translateY(${interpolate(sp, [0, 1], [28, 0])}px)`,
                display: 'flex',
                flexDirection: isFullSpan ? 'row' : 'column',
                alignItems: isFullSpan ? 'center' : 'flex-start',
                gap: isFullSpan ? 20 : 12
              }}
            >
              <div
                style={{
                  padding: '6px 14px',
                  borderRadius: cardThemeSpec?.isBrutal ? 6 : 12,
                  background: numberGradient.background,
                  color: numberGradient.textColor,
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 900,
                  fontSize: 22,
                  letterSpacing: 1,
                  flexShrink: 0
                }}
              >
                {p.num || `0${idx + 1}`}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div
                  style={{
                    fontFamily: theme.headlineFont,
                    fontWeight: 900,
                    fontSize: isLandscape ? 28 : 30,
                    lineHeight: 1.15,
                    color: '#FFFFFF'
                  }}
                >
                  {p.title}
                </div>
                {p.desc ? (
                  <div
                    style={{
                      fontFamily: "'Montserrat', sans-serif",
                      fontWeight: 600,
                      fontSize: isLandscape ? 21 : 23,
                      lineHeight: 1.3,
                      color: '#CBD5E1'
                    }}
                  >
                    {p.desc}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
