import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';

/**
 * Pôster Editorial (Colagem) — manchete full-bleed no topo esquerdo, número
 * de cena em outline no rodapé esquerdo e colagem de itens numerados alinhada
 * à direita. Sem superfície de card: tipografia e linhas editorial.
 */
export const PosterCollage = ({
  scene,
  ld,
  sceneIndex,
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

  const headSp = spring({ frame: Math.max(0, frame - 3), fps, config: { damping: 15, stiffness: 145 } });
  const ruleSp = spring({ frame: Math.max(0, frame - 9), fps, config: { damping: 14, stiffness: 170 } });
  const numSp = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 15, stiffness: 150 } });

  const items = Array.isArray(ld.posterItems) && ld.posterItems.length >= 2
    ? ld.posterItems.slice(0, 3)
    : [scene.headline || 'Estratégia validada', 'Execução com consistência', 'Resultado mensurável'];
  const itemStep = Math.max(8, Math.min(16, Math.floor(((audioDurFrames || 120) - 20) / Math.max(1, items.length))));
  const kicker = ld.posterKicker || (scene.badge !== undefined ? String(scene.badge).trim() : '') || 'EDITORIAL';
  const headSize = isLandscape ? 54 : (isSquare ? 48 : 56);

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
        justifyContent: 'space-between',
        alignItems: 'stretch'
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', opacity: headSp }}>
          <span
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 900,
              fontSize: 16,
              letterSpacing: 2.4,
              textTransform: 'uppercase',
              color: theme.accent,
              whiteSpace: 'nowrap'
            }}
          >
            {kicker}
          </span>
          <span
            style={{
              flex: 1,
              height: 1.5,
              background: `linear-gradient(90deg, ${theme.accent}AA, transparent)`,
              transform: `scaleX(${ruleSp})`,
              transformOrigin: 'left center'
            }}
          />
          <span
            style={{
              fontFamily: "'Montserrat', sans-serif",
              fontWeight: 800,
              fontSize: 16,
              letterSpacing: 1.6,
              color: 'rgba(255, 255, 255, 0.72)',
              whiteSpace: 'nowrap'
            }}
          >
            N° {String(sceneIndex || 1).padStart(2, '0')}
          </span>
        </div>

        {headText ? (
          <div
            style={{
              marginTop: isLandscape ? 14 : 18,
              transform: `translateY(${interpolate(headSp, [0, 1], [-20, 0])}px)`,
              opacity: headSp,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: headSize,
              lineHeight: 1.1,
              letterSpacing: -0.8,
              color: '#FFFFFF',
              textShadow: '0 8px 28px rgba(0, 0, 0, 0.9)',
              maxWidth: '94%'
            }}
          >
            <BalancedHeadline text={headText} maxChars={headlineMaxChars || 26} />
          </div>
        ) : null}

        <div
          style={{
            marginTop: 18,
            height: 6,
            borderRadius: 999,
            width: `${interpolate(ruleSp, [0, 1], [0, 132])}px`,
            background: `linear-gradient(90deg, ${theme.accent}, ${theme.accent}00)`,
            boxShadow: `0 0 18px ${theme.accent}66`
          }}
        />
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: isLandscape ? 30 : 22,
          width: '100%'
        }}
      >
        <div
          style={{
            transform: `scale(${interpolate(numSp, [0, 1], [0.72, 1])}) rotate(-2deg)`,
            transformOrigin: 'bottom left',
            opacity: numSp * 0.95,
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 900,
            fontSize: isLandscape ? 100 : 118,
            lineHeight: 0.82,
            letterSpacing: -5,
            color: `${theme.accent}14`,
            WebkitTextStroke: `2.5px ${theme.accent}BB`,
            textShadow: `0 0 30px ${theme.accent}33`,
            flexShrink: 0
          }}
        >
          {String(sceneIndex || 1).padStart(2, '0')}
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: isLandscape ? 8 : 10,
            width: isLandscape ? '46%' : '62%',
            maxWidth: 620
          }}
        >
          {items.map((item, iIdx) => {
            const sp = spring({
              frame: Math.max(0, frame - (10 + iIdx * itemStep)),
              fps,
              config: { damping: 14, stiffness: 170 }
            });
            return (
              <div
                key={iIdx}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  paddingTop: isLandscape ? 8 : 10,
                  borderTop: '1.5px solid rgba(255, 255, 255, 0.22)',
                  opacity: sp,
                  transform: `translateX(${interpolate(sp, [0, 1], [36, 0])}px)`
                }}
              >
                <span
                  style={{
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 900,
                    fontSize: isLandscape ? 16 : 17,
                    letterSpacing: 1.2,
                    color: theme.accent,
                    minWidth: 26,
                    marginTop: 2
                  }}
                >
                  {String(iIdx + 1).padStart(2, '0')}
                </span>
                <span
                  style={{
                    fontFamily: "'Montserrat', sans-serif",
                    fontWeight: 700,
                    fontSize: isLandscape ? 22 : 24,
                    lineHeight: 1.28,
                    color: '#F1F5F9',
                    textShadow: '0 2px 10px rgba(0, 0, 0, 0.9)'
                  }}
                >
                  {item}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
