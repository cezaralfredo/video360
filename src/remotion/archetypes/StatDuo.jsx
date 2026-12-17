import React from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

function animateNumberStr(raw = '90%', progress = 1) {
  const str = String(raw || '').trim();
  const m = str.match(/^([^0-9]*)(\d+(?:[.,]\d+)?)(.*)$/);
  if (!m) return str;
  const [, pre, numStr, suf] = m;
  const comma = numStr.includes(',');
  const dec = numStr.includes('.') || comma ? (numStr.split(/[.,]/)[1]?.length || 0) : 0;
  const target = parseFloat(numStr.replace(',', '.'));
  if (!Number.isFinite(target)) return str;
  let f = dec > 0 ? (target * progress).toFixed(dec) : String(Math.round(target * progress));
  if (comma) f = f.replace('.', ',');
  return `${pre}${f}${suf}`;
}

export const StatDuo = ({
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

  const headSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 14, stiffness: 165 } });
  const leftSp = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 14, stiffness: 165 } });
  const rightSp = spring({ frame: Math.max(0, frame - 14), fps, config: { damping: 14, stiffness: 165 } });
  const vsSp = spring({ frame: Math.max(0, frame - 10), fps, config: { damping: 12, stiffness: 210 } });

  const countProg = interpolate(frame, [8, 30], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic)
  });

  const leftVal = animateNumberStr(ld.leftValue || '93%', countProg);
  const rightVal = animateNumberStr(ld.rightValue || '7%', countProg);
  const cardSurface = buildCardSurfaceStyle(cardThemeSpec, theme.accent);
  const rightSurface = buildCardSurfaceStyle(cardThemeSpec, brandPrimary || '#38BDF8');
  const dividerGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });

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
        gap: isLandscape ? 22 : 28
      }}
    >
      {headText ? (
        <div
          style={{
            textAlign: 'center',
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

      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: isLandscape ? 'row' : 'column',
          alignItems: 'stretch',
          gap: isLandscape ? 28 : 26
        }}
      >
        <div
          style={{
            flex: 1,
            padding: isLandscape ? '34px 30px' : '36px 28px',
            ...cardSurface,
            transform: `scale(${interpolate(leftSp, [0, 1], [0.88, 1])}) translateX(${interpolate(leftSp, [0, 1], [-40, 0])}px)`,
            opacity: leftSp,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 12
          }}
        >
          <div
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: isLandscape ? 92 : 104,
              lineHeight: 1,
              color: theme.accent,
              textShadow: `0 0 28px ${theme.accent}55`
            }}
          >
            {leftVal}
          </div>
          <div
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: isLandscape ? 26 : 30,
              lineHeight: 1.22,
              color: '#F8FAFC'
            }}
          >
            {ld.leftLabel || 'Método Validado'}
          </div>
        </div>

        {/* Divisor VS central */}
        <div
          style={{
            position: isLandscape ? 'relative' : 'static',
            alignSelf: 'center',
            transform: `scale(${vsSp})`,
            padding: '10px 22px',
            borderRadius: 999,
            background: dividerGradient.background,
            color: dividerGradient.textColor,
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 900,
            fontSize: 22,
            letterSpacing: 2,
            boxShadow: `0 10px 28px ${theme.accent}66`,
            zIndex: 4
          }}
        >
          {ld.dividerText || 'VS'}
        </div>

        <div
          style={{
            flex: 1,
            padding: isLandscape ? '34px 30px' : '36px 28px',
            ...rightSurface,
            transform: `scale(${interpolate(rightSp, [0, 1], [0.88, 1])}) translateX(${interpolate(rightSp, [0, 1], [40, 0])}px)`,
            opacity: rightSp,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 12
          }}
        >
          <div
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: isLandscape ? 92 : 104,
              lineHeight: 1,
              color: '#FFFFFF',
              textShadow: '0 4px 18px rgba(0,0,0,0.65)'
            }}
          >
            {rightVal}
          </div>
          <div
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: isLandscape ? 26 : 30,
              lineHeight: 1.22,
              color: '#CBD5E1'
            }}
          >
            {ld.rightLabel || 'Abordagem Comum'}
          </div>
        </div>
      </div>
    </div>
  );
};
