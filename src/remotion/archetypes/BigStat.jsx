import React from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

function formatAnimatedStat(rawStat = '+3×', progress = 1) {
  const str = String(rawStat || '+3×').trim();
  const m = str.match(/^([^0-9]*)(\d+(?:[.,]\d+)?)(.*)$/);
  if (!m) return str;
  const [, prefix, numStr, suffix] = m;
  const usesComma = numStr.includes(',');
  const decimals = numStr.includes('.') || usesComma ? (numStr.split(/[.,]/)[1]?.length || 0) : 0;
  const target = parseFloat(numStr.replace(',', '.'));
  if (!Number.isFinite(target)) return str;
  const current = target * Math.max(0, Math.min(1, progress));
  let formatted = decimals > 0 ? current.toFixed(decimals) : String(Math.round(current));
  if (usesComma) formatted = formatted.replace('.', ',');
  return `${prefix}${formatted}${suffix}`;
}

export const BigStat = ({
  scene,
  ld,
  theme,
  brandPrimary,
  safeTop,
  contentBottom,
  padX,
  isLandscape,
  isSquare
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardSpring = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 14, stiffness: 160 } });
  const countProgress = interpolate(frame, [5, 28], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic)
  });
  const displayStat = formatAnimatedStat(ld.statValue || '+3×', countProgress);
  const barPct = Math.max(15, Math.min(100, Number(ld.statProgress) || 82)) * countProgress;
  const showBadge = scene.badge !== '';

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 68,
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
          maxWidth: isLandscape ? 980 : 920,
          padding: isLandscape ? '38px 52px' : '46px 40px',
          borderRadius: 30,
          backgroundColor: 'rgba(8, 13, 28, 0.80)',
          border: `2px solid ${theme.accent}66`,
          boxShadow: `0 24px 64px rgba(0, 0, 0, 0.72), 0 0 50px ${theme.accent}22`,
          transform: `scale(${interpolate(cardSpring, [0, 1], [0.88, 1])}) translateY(${interpolate(cardSpring, [0, 1], [36, 0])}px)`,
          opacity: cardSpring,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center'
        }}
      >
        {showBadge ? (
          <div
            style={{
              padding: '8px 20px',
              borderRadius: 999,
              backgroundColor: theme.badgeBg,
              color: theme.badgeText,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 17,
              letterSpacing: 2,
              textTransform: 'uppercase',
              marginBottom: 18
            }}
          >
            {scene.badge || 'DADO DE IMPACTO'}
          </div>
        ) : null}

        <div
          style={{
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 900,
            fontSize: isLandscape ? 118 : (isSquare ? 108 : 132),
            lineHeight: 1.0,
            letterSpacing: -3,
            color: theme.accent,
            textShadow: `0 0 36px ${theme.accent}66`,
            marginBottom: 18
          }}
        >
          {displayStat}
        </div>

        <div
          style={{
            width: '82%',
            height: 12,
            borderRadius: 999,
            backgroundColor: 'rgba(255, 255, 255, 0.14)',
            overflow: 'hidden',
            marginBottom: 24
          }}
        >
          <div
            style={{
              width: `${barPct}%`,
              height: '100%',
              borderRadius: 999,
              background: `linear-gradient(90deg, ${brandPrimary}, ${theme.accent})`,
              boxShadow: `0 0 18px ${theme.accent}`
            }}
          />
        </div>

        {(ld.statLabel || scene.headline) ? (
          <div
            style={{
              fontFamily: theme.headlineFont,
              fontWeight: 800,
              fontSize: isLandscape ? 36 : 40,
              lineHeight: 1.2,
              color: '#FFFFFF',
              maxWidth: '92%'
            }}
          >
            {ld.statLabel || scene.headline}
          </div>
        ) : null}
      </div>
    </div>
  );
};
