import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';

export const QuoteSpotlight = ({
  scene,
  ld,
  brand,
  theme,
  safeTop,
  contentBottom,
  padX,
  headText,
  headlineMaxChars,
  isLandscape
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const qSp = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 15, stiffness: 140 } });
  const quoteBody = headText || scene.narration || '';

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
        alignItems: 'center',
        textAlign: 'center'
      }}
    >
      <div
        style={{
          fontFamily: "'Playfair Display', Georgia, serif",
          fontSize: isLandscape ? 130 : 150,
          lineHeight: 0.65,
          color: theme.accent,
          opacity: 0.42 * qSp,
          marginBottom: 14
        }}
      >
        “
      </div>
      <div
        style={{
          transform: `scale(${interpolate(qSp, [0, 1], [0.93, 1])})`,
          opacity: qSp,
          fontFamily: theme.headlineFont,
          fontWeight: 900,
          fontSize: isLandscape ? 50 : 56,
          lineHeight: 1.18,
          color: '#FFFFFF',
          textShadow: '0 8px 30px rgba(0, 0, 0, 0.9)',
          maxWidth: '94%'
        }}
      >
        <BalancedHeadline text={quoteBody} maxChars={headlineMaxChars || 28} />
      </div>
      <div
        style={{
          marginTop: 28,
          width: `${interpolate(qSp, [0, 1], [0, 140])}px`,
          height: 4,
          borderRadius: 999,
          backgroundColor: theme.accent
        }}
      />
      <div
        style={{
          marginTop: 18,
          opacity: qSp,
          fontFamily: "'Montserrat', sans-serif",
          fontWeight: 700,
          fontSize: 22,
          letterSpacing: 2.2,
          textTransform: 'uppercase',
          color: theme.accent
        }}
      >
        — {ld.quoteAuthor || brand?.name || 'VIDEO360'}
      </div>
    </div>
  );
};
