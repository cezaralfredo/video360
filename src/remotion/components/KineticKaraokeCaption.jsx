import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { buildWordTimeline, groupIntoCaptionWindows } from '../../contracts/captionTimeline';

export const KineticKaraokeCaption = ({
  narration,
  durationSec,
  wordTimings,
  theme,
  captionStyle,
  captionMode,
  isLandscape,
  safeBottom,
  brandAccent
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (captionMode === 'none') return null;

  const timedWords = React.useMemo(
    () => buildWordTimeline(narration, durationSec, wordTimings),
    [narration, durationSec, wordTimings]
  );
  const windows = React.useMemo(
    () => groupIntoCaptionWindows(timedWords, isLandscape ? 6 : 4),
    [timedWords, isLandscape]
  );

  if (windows.length === 0) return null;

  const currentTimeSec = frame / fps;
  let activeWin = windows.find(w => currentTimeSec >= w.start && currentTimeSec <= w.end + 0.08);
  if (!activeWin) {
    activeWin = currentTimeSec < windows[0].start ? windows[0] : windows[windows.length - 1];
  }

  const winStartFrame = Math.round(activeWin.start * fps);
  const entrance = spring({
    frame: Math.max(0, frame - winStartFrame),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.6 }
  });
  const popScale = interpolate(entrance, [0, 1], [0.92, 1]);
  const fontSize = isLandscape ? 42 : 46;
  const activeBg = theme.activePillBg || brandAccent || '#FACC15';
  const activeTxt = theme.activePillText || '#090D16';
  const isMinimalOrCinema = captionStyle === 'cinema-sub' || captionStyle === 'minimal-apple';

  return (
    <div
      style={{
        position: 'absolute',
        left: isLandscape ? 90 : 46,
        right: isLandscape ? 90 : 46,
        bottom: Math.max(96, safeBottom - 36),
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        pointerEvents: 'none',
        zIndex: 30
      }}
    >
      <div
        style={{
          transform: `scale(${popScale})`,
          display: 'inline-flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '8px 12px',
          padding: isMinimalOrCinema ? '14px 24px' : '16px 26px',
          borderRadius: isMinimalOrCinema ? 16 : 20,
          backgroundColor: theme.captionBoxBg || 'rgba(7, 11, 22, 0.82)',
          border: captionStyle === 'cinema-sub' ? '1px solid rgba(253, 224, 71, 0.25)' : `2px solid ${theme.accent}66`,
          boxShadow: captionStyle === 'neon-cyber'
            ? `0 16px 40px rgba(0, 0, 0, 0.72), 0 0 28px ${theme.accent}44`
            : '0 16px 40px rgba(0, 0, 0, 0.68)',
          maxWidth: '100%'
        }}
      >
        {activeWin.words.map((item, idx) => {
          const isSpeaking = captionMode === 'karaoke' && currentTimeSec >= item.start - 0.03 && currentTimeSec <= item.end + 0.06;
          const isPast = captionMode === 'karaoke' && currentTimeSec > item.end + 0.06;
          const wordFrame = Math.max(0, frame - Math.round(item.start * fps));
          const pop = isSpeaking
            ? spring({ frame: wordFrame, fps, config: { damping: 12, stiffness: 280, mass: 0.5 } })
            : 0;
          const wScale = isSpeaking ? interpolate(pop, [0, 1], [1.0, 1.1]) : 1;
          const displayWord = theme.uppercase ? item.word.toUpperCase() : item.word;

          return (
            <span
              key={`${idx}-${item.word}`}
              style={{
                fontFamily: captionStyle === 'cinema-sub' ? "'Montserrat', 'Liberation Sans', sans-serif" : theme.headlineFont,
                fontWeight: captionStyle === 'minimal-apple' ? 800 : 900,
                fontSize,
                lineHeight: 1.18,
                padding: isSpeaking ? '3px 13px' : '3px 4px',
                borderRadius: 12,
                backgroundColor: isSpeaking ? activeBg : 'transparent',
                color: isSpeaking
                  ? activeTxt
                  : (isPast || captionMode === 'block'
                    ? (captionStyle === 'cinema-sub' ? '#FEF08A' : '#FFFFFF')
                    : 'rgba(226, 232, 240, 0.64)'),
                transform: `scale(${wScale})`,
                textShadow: isSpeaking ? 'none' : '0 3px 10px rgba(0,0,0,0.92)',
                display: 'inline-block'
              }}
            >
              {displayWord}
            </span>
          );
        })}
      </div>
    </div>
  );
};
