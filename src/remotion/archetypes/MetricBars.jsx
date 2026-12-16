import React from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';

export const MetricBars = ({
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
  isLandscape
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 14, stiffness: 160 } });
  const bars = Array.isArray(ld.bars) && ld.bars.length >= 2
    ? ld.bars.slice(0, 4)
    : [
        { label: 'Método Científico', value: '94%', pct: 94 },
        { label: 'Prática Clínica', value: '86%', pct: 86 },
        { label: 'Hipótese Sem Prova', value: '18%', pct: 18 }
      ];

  const surface = buildCardSurfaceStyle(cardThemeSpec, theme.accent);
  const showBadge = scene.badge !== '';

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
        alignItems: 'center'
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: isLandscape ? 1040 : 940,
          padding: isLandscape ? '34px 44px' : '40px 34px',
          ...surface,
          opacity: cardSp,
          transform: `scale(${interpolate(cardSp, [0, 1], [0.92, 1])}) translateY(${interpolate(cardSp, [0, 1], [28, 0])}px)`,
          display: 'flex',
          flexDirection: 'column',
          gap: isLandscape ? 18 : 22
        }}
      >
        <div>
          {showBadge ? (
            <div
              style={{
                display: 'inline-flex',
                padding: '6px 16px',
                borderRadius: 999,
                backgroundColor: theme.badgeBg,
                color: theme.badgeText,
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 800,
                fontSize: 15,
                letterSpacing: 1.8,
                textTransform: 'uppercase',
                marginBottom: headText ? 12 : 0
              }}
            >
              {scene.badge || 'COMPARATIVO EM DADOS'}
            </div>
          ) : null}

          {headText ? (
            <div
              style={{
                fontFamily: theme.headlineFont,
                fontWeight: 900,
                fontSize: compactHeadSize,
                lineHeight: 1.15,
                color: '#FFFFFF'
              }}
            >
              <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
            </div>
          ) : null}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: isLandscape ? 18 : 22 }}>
          {bars.map((bar, idx) => {
            const startF = 10 + idx * 8;
            const grow = interpolate(frame, [startF, startF + 22], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.out(Easing.cubic)
            });
            const pct = Math.max(10, Math.min(100, Number(bar.pct) || 70)) * grow;
            const isTop = idx === 0;
            return (
              <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
                  <span
                    style={{
                      fontFamily: "'Montserrat', sans-serif",
                      fontWeight: 700,
                      fontSize: isLandscape ? 25 : 28,
                      color: isTop ? '#FFFFFF' : '#CBD5E1'
                    }}
                  >
                    {bar.label}
                  </span>
                  <span
                    style={{
                      fontFamily: "'Montserrat', sans-serif",
                      fontWeight: 900,
                      fontSize: isLandscape ? 28 : 32,
                      color: isTop ? theme.accent : '#F8FAFC'
                    }}
                  >
                    {bar.value || `${Math.round(bar.pct || 70)}%`}
                  </span>
                </div>
                <div
                  style={{
                    width: '100%',
                    height: isLandscape ? 18 : 22,
                    borderRadius: cardThemeSpec?.isBrutal ? 4 : 999,
                    backgroundColor: 'rgba(255, 255, 255, 0.13)',
                    overflow: 'hidden'
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      borderRadius: cardThemeSpec?.isBrutal ? 4 : 999,
                      background: isTop
                        ? `linear-gradient(90deg, ${brandPrimary}, ${theme.accent})`
                        : 'linear-gradient(90deg, rgba(148,163,184,0.65), rgba(226,232,240,0.9))',
                      boxShadow: isTop ? `0 0 18px ${theme.accent}88` : 'none'
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
