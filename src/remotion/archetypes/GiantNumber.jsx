import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';

/**
 * Número Monumental em Fundo — métrica gigante em tipografia vazada (outline)
 * dominando o topo/direita como pôster, com a manchete ancorada no rodapé
 * esquerdo. Sem card central: a hierarquia é 100% tipográfica e assimétrica.
 */
export const GiantNumber = ({
  scene,
  ld,
  theme,
  safeTop,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  audioDurFrames,
  isLandscape,
  isSquare
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const numberValue = String(ld.numberValue || '+68%');
  const numberLabel = String(ld.numberLabel || scene.headline || 'Impacto comprovado');
  const numSp = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 16, stiffness: 120 } });
  const fgSp = spring({ frame: Math.max(0, frame - 8), fps, config: { damping: 15, stiffness: 150 } });
  const underlineSp = spring({ frame: Math.max(0, frame - 14), fps, config: { damping: 14, stiffness: 160 } });

  const numLen = numberValue.length;
  const baseNumSize = isLandscape ? 250 : (isSquare ? 250 : 320);
  const numSize = numLen > 6
    ? Math.round(baseNumSize * 0.56)
    : (numLen > 4 ? Math.round(baseNumSize * 0.74) : baseNumSize);
  const headSize = isLandscape ? 52 : (isSquare ? 46 : 54);
  const rawBadge = scene.badge !== undefined ? String(scene.badge).trim() : 'NÚMERO EM DESTAQUE';
  const showBadge = rawBadge !== '';
  const drift = interpolate(frame, [0, Math.max(24, audioDurFrames || 120)], [1, 1.06], {
    extrapolateRight: 'clamp'
  });

  return (
    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <div
        style={{
          position: 'absolute',
          top: safeTop + (isLandscape ? 22 : 38),
          right: isLandscape ? 46 : -18,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          transform: `translateX(${interpolate(numSp, [0, 1], [110, 0])}px) scale(${drift})`,
          transformOrigin: 'top right',
          opacity: numSp * 0.92,
          zIndex: 1,
          pointerEvents: 'none'
        }}
      >
        <div
          style={{
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 900,
            fontSize: numSize,
            lineHeight: 0.86,
            letterSpacing: -8,
            whiteSpace: 'nowrap',
            color: `${theme.accent}1C`,
            WebkitTextStroke: `3px ${theme.accent}D9`,
            filter: `drop-shadow(0 10px 34px rgba(0, 0, 0, 0.6)) drop-shadow(0 0 24px ${theme.accent}55)`
          }}
        >
          {numberValue}
        </div>

        {numberLabel ? (
          <div
            style={{
              marginTop: isLandscape ? 8 : 12,
              marginRight: padX,
              padding: '6px 16px',
              borderRadius: 999,
              border: `1.5px solid ${theme.accent}99`,
              backgroundColor: 'rgba(5, 8, 20, 0.62)',
              color: '#FFFFFF',
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: isLandscape ? 17 : 19,
              letterSpacing: 1.2,
              textTransform: 'uppercase',
              maxWidth: isLandscape ? 420 : 560,
              textAlign: 'right',
              textShadow: '0 2px 10px rgba(0, 0, 0, 0.9)'
            }}
          >
            {numberLabel}
          </div>
        ) : null}
      </div>

      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: isLandscape ? 280 : 420,
          background: 'linear-gradient(180deg, transparent 0%, rgba(5, 8, 18, 0.62) 55%, rgba(5, 8, 18, 0.9) 100%)',
          pointerEvents: 'none'
        }}
      />

      <div
        style={{
          position: 'absolute',
          left: padX,
          right: padX,
          bottom: contentBottom,
          maxWidth: isLandscape ? '58%' : '94%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          textAlign: 'left',
          zIndex: 2
        }}
      >
        {showBadge ? (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 9,
              padding: '6px 16px',
              borderRadius: 999,
              backgroundColor: theme.badgeBg,
              color: theme.badgeText,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 15,
              letterSpacing: 1.6,
              textTransform: 'uppercase',
              opacity: fgSp
            }}
          >
            {rawBadge}
          </div>
        ) : null}

        {headText ? (
          <div
            style={{
              marginTop: showBadge ? 14 : 0,
              transform: `translateY(${interpolate(fgSp, [0, 1], [26, 0])}px)`,
              opacity: fgSp,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: headSize,
              lineHeight: 1.12,
              color: '#FFFFFF',
              textShadow: '0 6px 24px rgba(0, 0, 0, 0.92)'
            }}
          >
            <BalancedHeadline text={headText} maxChars={headlineMaxChars || 26} />
          </div>
        ) : null}

        <div
          style={{
            marginTop: 16,
            height: 6,
            width: `${interpolate(underlineSp, [0, 1], [0, isLandscape ? 240 : 200])}px`,
            borderRadius: 999,
            background: `linear-gradient(90deg, ${theme.accent}, transparent)`,
            boxShadow: `0 0 18px ${theme.accent}66`
          }}
        />
      </div>
    </div>
  );
};
