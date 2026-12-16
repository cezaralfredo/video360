import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BalancedHeadline } from '../components/BalancedHeadline';

export const HeroBroll = ({
  scene,
  sceneIndex,
  theme,
  captionStyle,
  brandAccent,
  safeTop,
  padX,
  headText,
  headlineMaxChars,
  heroHeadSize,
  isLandscape,
  isHookPunch
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const badgeSpring = spring({ frame: Math.max(0, frame - 2), fps, config: { damping: 14, stiffness: 180 } });
  const badgeY = interpolate(badgeSpring, [0, 1], [-22, 0]);
  const headSpring = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 15, stiffness: 150 } });
  const headY = interpolate(headSpring, [0, 1], [28, 0]);

  const showBadge = scene.badge !== '' && Boolean(scene.badge !== undefined ? String(scene.badge).trim() : true);
  const badgeLabel = scene.badge !== undefined ? String(scene.badge).trim() : `CENA ${sceneIndex}`;
  const showHeadline = Boolean(headText && headText.trim());

  if (!showBadge && !showHeadline) return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: safeTop + 62,
        left: padX,
        right: padX,
        display: 'flex',
        flexDirection: 'column',
        alignItems: theme.centered ? 'center' : 'flex-start',
        textAlign: theme.centered ? 'center' : 'left'
      }}
    >
      {showBadge ? (
        <div
          style={{
            transform: `translateY(${badgeY}px)`,
            opacity: badgeSpring,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 20px',
            borderRadius: 999,
            backgroundColor: theme.badgeBg,
            color: theme.badgeText,
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 800,
            fontSize: 18,
            letterSpacing: 1.8,
            textTransform: 'uppercase',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            marginBottom: showHeadline ? 20 : 0
          }}
        >
          <span>{badgeLabel}</span>
        </div>
      ) : null}

      {showHeadline ? (
        <div
          style={{
            transform: `translateY(${headY}px)`,
            opacity: headSpring,
            fontFamily: theme.headlineFont,
            fontWeight: 900,
            fontSize: heroHeadSize,
            lineHeight: 1.12,
            letterSpacing: -1,
            color: theme.headlineColor,
            textShadow: '0 6px 24px rgba(0, 0, 0, 0.88)',
            borderLeft: !theme.centered && (captionStyle === 'editorial-clean' || captionStyle === 'neon-cyber')
              ? `6px solid ${theme.accent}`
              : 'none',
            paddingLeft: !theme.centered && (captionStyle === 'editorial-clean' || captionStyle === 'neon-cyber')
              ? 22
              : 0
          }}
        >
          <BalancedHeadline text={headText} maxChars={headlineMaxChars} />
        </div>
      ) : null}

      {isHookPunch && showHeadline ? (
        <div
          style={{
            marginTop: 22,
            height: 6,
            width: `${interpolate(spring({ frame: Math.max(0, frame - 9), fps, config: { damping: 16 } }), [0, 1], [0, isLandscape ? 220 : 180])}px`,
            borderRadius: 999,
            background: `linear-gradient(90deg, ${theme.accent}, ${brandAccent})`,
            boxShadow: `0 0 20px ${theme.accent}88`
          }}
        />
      ) : null}
    </div>
  );
};
