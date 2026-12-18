import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

/**
 * Faixa Ticker Inclinada — uma faixa horizontal levemente rotacionada cruza
 * o quadro com palavras-chave em movimento contínuo (ticker), enquanto a
 * manchete fica no topo esquerdo e a frase de apoio na base esquerda.
 */
export const TickerBand = ({
  scene,
  ld,
  theme,
  brandPrimary,
  safeTop,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  isLandscape,
  isSquare
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const topSp = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 15, stiffness: 160 } });
  const bandSp = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 14, stiffness: 150 } });
  const subSp = spring({ frame: Math.max(0, frame - 12), fps, config: { damping: 14, stiffness: 160 } });

  const words = Array.isArray(ld.tickerWords) && ld.tickerWords.length >= 2
    ? ld.tickerWords.slice(0, 5)
    : ['ESTRATÉGIA', 'RESULTADO', 'ESCALA'];
  const sub = ld.tickerSub || '';
  const headSize = isLandscape ? 46 : (isSquare ? 42 : 46);
  const tickerFontSize = isLandscape ? 25 : 29;
  const unit = `${words.join('  ✦  ')}  ✦  `;
  const wordChars = words.reduce((acc, w) => acc + String(w).length, 0);
  const period = Math.max(
    480,
    Math.round(wordChars * tickerFontSize * 0.68 + words.length * tickerFontSize * 2.0 + unit.length * 2.2)
  );
  const scrollSpeed = isLandscape ? 2.0 : 2.4;
  const offset = -((frame * scrollSpeed) % period);
  const bandGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '90deg' });
  const rawBadge = scene.badge !== undefined ? String(scene.badge).trim() : '';
  const showBadge = rawBadge !== '';

  return (
    <div style={{ position: 'absolute', top: safeTop + 56, bottom: contentBottom, left: 0, right: 0 }}>
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: padX,
          right: padX,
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
              opacity: topSp,
              display: 'inline-flex',
              padding: '6px 16px',
              borderRadius: 999,
              backgroundColor: theme.badgeBg,
              color: theme.badgeText,
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 15,
              letterSpacing: 1.7,
              textTransform: 'uppercase'
            }}
          >
            {rawBadge}
          </div>
        ) : null}

        {headText ? (
          <div
            style={{
              marginTop: showBadge ? 14 : 0,
              transform: `translateY(${interpolate(topSp, [0, 1], [-20, 0])}px)`,
              opacity: topSp,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: headSize,
              lineHeight: 1.15,
              color: '#FFFFFF',
              textShadow: '0 6px 24px rgba(0, 0, 0, 0.92)',
              maxWidth: isLandscape ? '72%' : '94%'
            }}
          >
            <BalancedHeadline text={headText} maxChars={headlineMaxChars || 24} />
          </div>
        ) : null}
      </div>

      <div
        style={{
          position: 'absolute',
          left: -90,
          right: -90,
          top: isLandscape ? '43%' : '48%',
          height: isLandscape ? 62 : 74,
          transform: `rotate(-3.5deg) scaleX(${interpolate(bandSp, [0, 1], [0.2, 1])})`,
          transformOrigin: 'center center',
          opacity: bandSp,
          background: bandGradient.background,
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          boxShadow: `0 16px 44px rgba(0, 0, 0, 0.62), 0 0 34px ${theme.accent}55`,
          zIndex: 1
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            whiteSpace: 'nowrap',
            willChange: 'transform',
            transform: `translateX(${offset}px)`,
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 900,
            fontSize: tickerFontSize,
            letterSpacing: 2.2,
            textTransform: 'uppercase',
            color: bandGradient.textColor
          }}
        >
          <span>{unit}{unit}{unit}</span>
          <span>{unit}{unit}{unit}</span>
        </div>
      </div>

      {sub ? (
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: padX,
            right: padX,
            opacity: subSp,
            transform: `translateY(${interpolate(subSp, [0, 1], [22, 0])}px)`,
            display: 'flex',
            alignItems: 'stretch',
            gap: 14,
            maxWidth: isLandscape ? '62%' : '94%',
            zIndex: 2
          }}
        >
          <span
            style={{
              width: 5,
              minWidth: 5,
              borderRadius: 999,
              background: theme.accent,
              boxShadow: `0 0 14px ${theme.accent}88`
            }}
          />
          <span
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 600,
              fontSize: isLandscape ? 22 : 25,
              lineHeight: 1.35,
              color: '#F1F5F9',
              textShadow: '0 3px 14px rgba(0, 0, 0, 0.94)'
            }}
          >
            {sub.length > 120 ? `${sub.slice(0, 117)}...` : sub}
          </span>
        </div>
      ) : null}
    </div>
  );
};
