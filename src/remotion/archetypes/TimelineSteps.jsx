import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';
import { buildCardSurfaceStyle } from '../components/cardThemeStyle';
import { resolveAccessibleGradient } from '../../contracts/colorContrast';

/**
 * NOVO ARQUÉTIPO VISUAL 7: TimelineSteps (Linha do Tempo / Roadmap Numerado 01 -> 02 -> 03)
 * Ideal para tutoriais, processos, jornadas e metodologias passo a passo.
 */
export const TimelineSteps = ({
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

  const headSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 15, stiffness: 160 } });
  const steps = Array.isArray(ld.steps) && ld.steps.length >= 2
    ? ld.steps.slice(0, 4)
    : (Array.isArray(ld.bullets) && ld.bullets.length >= 2
      ? ld.bullets.slice(0, 4)
      : ['Diagnóstico rápido do cenário', 'Execução automatizada com IA', 'Escala contínua de resultados']);

  const stepInterval = Math.max(10, Math.min(22, Math.floor((audioDurFrames - 18) / Math.max(1, steps.length))));
  const lineProgress = interpolate(frame, [6, 6 + stepInterval * steps.length], [0, 100], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp'
  });
  const stepBadgeGradient = resolveAccessibleGradient([brandPrimary, theme.accent], { angle: '135deg' });
  const showBadge = scene.badge !== '';

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 60,
        bottom: contentBottom,
        left: padX,
        right: padX,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center'
      }}
    >
      <div style={{ marginBottom: isLandscape ? 20 : 28 }}>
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
            {scene.badge || 'ROTEIRO EM ETAPAS'}
          </div>
        ) : null}

        {headText ? (
          <div
            style={{
              opacity: headSp,
              transform: `translateY(${interpolate(headSp, [0, 1], [22, 0])}px)`,
              fontFamily: theme.headlineFont,
              fontWeight: 900,
              fontSize: compactHeadSize,
              lineHeight: 1.15,
              color: theme.headlineColor,
              textShadow: '0 4px 18px rgba(0,0,0,0.85)'
            }}
          >
            <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
          </div>
        ) : null}
      </div>

      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: isLandscape ? 14 : 18, paddingLeft: 18 }}>
        {/* Linha vertical condutora iluminada */}
        <div
          style={{
            position: 'absolute',
            left: 44,
            top: 26,
            bottom: 26,
            width: 4,
            borderRadius: 999,
            backgroundColor: 'rgba(255,255,255,0.14)',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              width: '100%',
              height: `${lineProgress}%`,
              background: `linear-gradient(180deg, ${brandPrimary}, ${theme.accent})`,
              boxShadow: `0 0 16px ${theme.accent}`
            }}
          />
        </div>

        {steps.map((stepText, idx) => {
          const startF = 8 + idx * stepInterval;
          const sp = spring({ frame: Math.max(0, frame - startF), fps, config: { damping: 14, stiffness: 175 } });
          return (
            <div
              key={idx}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 22,
                opacity: sp,
                transform: `translateX(${interpolate(sp, [0, 1], [38, 0])}px)`
              }}
            >
              <div
                style={{
                  width: 56,
                  height: 56,
                  minWidth: 56,
                  borderRadius: 18,
                  background: stepBadgeGradient.background,
                  color: stepBadgeGradient.textColor,
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 900,
                  fontSize: 22,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: `0 8px 24px ${theme.accent}55`,
                  zIndex: 2
                }}
              >
                {String(idx + 1).padStart(2, '0')}
              </div>
              <div
                style={{
                  flex: 1,
                  padding: isLandscape ? '16px 24px' : '20px 24px',
                  ...buildCardSurfaceStyle(cardThemeSpec, theme.accent, { isItem: true }),
                  fontFamily: "'Montserrat', sans-serif",
                  fontWeight: 700,
                  fontSize: isLandscape ? 27 : 31,
                  lineHeight: 1.24,
                  color: '#F8FAFC'
                }}
              >
                {stepText}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
