import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { buildWordTimeline, groupIntoCaptionWindows } from '../../contracts/captionTimeline';
import { wrapItemsBalanced } from '../../contracts/textLayout';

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
  // Janelas são contínuas no tempo: usa sempre a última janela já iniciada.
  // (Nunca "pula" para a última legenda da cena em pausas nem atrasa a próxima janela.)
  const startedWindows = windows.filter(w => w.start <= currentTimeSec);
  const activeWin = startedWindows.length > 0 ? startedWindows[startedWindows.length - 1] : windows[0];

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
  const isNoBox = Boolean(theme.noBox);
  const isMinimalOrCinema = captionStyle === 'cinema-sub' || captionStyle === 'minimal-apple';

  const displayWords = activeWin.words.map(item => ({
    ...item,
    displayWord: theme.uppercase ? item.word.toUpperCase() : item.word
  }));

  // Quebra balanceada das pílulas em linhas (evita palavras órfãs em janelas longas)
  const rows = wrapItemsBalanced(
    displayWords,
    w => w.displayWord,
    isLandscape ? 46 : 24,
    { preferPunctuation: true, penalizeStopwords: true }
  );

  // Uma única palavra ativa por vez (na fronteira entre palavras, vale a mais recente)
  let activeWordIdx = -1;
  if (captionMode === 'karaoke') {
    for (let i = 0; i < displayWords.length; i++) {
      const it = displayWords[i];
      if (currentTimeSec >= it.start - 0.03 && currentTimeSec <= it.end + 0.06) {
        activeWordIdx = i;
      }
    }
  }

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
          flexDirection: 'column',
          alignItems: 'center',
          gap: isNoBox ? 4 : 2,
          padding: isNoBox ? '6px 12px' : (isMinimalOrCinema ? '14px 24px' : '16px 26px'),
          borderRadius: isNoBox ? 0 : (isMinimalOrCinema ? 16 : 20),
          backgroundColor: isNoBox ? 'transparent' : (theme.captionBoxBg || 'rgba(7, 11, 22, 0.82)'),
          border: isNoBox
            ? 'none'
            : (captionStyle === 'cinema-sub' ? '1px solid rgba(253, 224, 71, 0.25)' : `2px solid ${theme.accent}66`),
          boxShadow: isNoBox
            ? 'none'
            : (captionStyle === 'neon-cyber'
              ? `0 16px 40px rgba(0, 0, 0, 0.72), 0 0 28px ${theme.accent}44`
              : '0 16px 40px rgba(0, 0, 0, 0.68)'),
          maxWidth: '100%'
        }}
      >
        {rows.map((row, rowIdx) => (
          <div
            key={`row-${rowIdx}`}
            style={{
              display: 'flex',
              flexWrap: 'nowrap',
              justifyContent: 'center',
              alignItems: 'center',
              gap: isNoBox ? '6px 18px' : '6px 12px'
            }}
          >
            {row.map((item, idx) => {
              const globalIdx = displayWords.indexOf(item);
              const isSpeaking = captionMode === 'karaoke' && activeWordIdx === globalIdx;
              const isPast = captionMode === 'karaoke' && !isSpeaking
                && (globalIdx < activeWordIdx || currentTimeSec > item.end + 0.06);
              const wordFrame = Math.max(0, frame - Math.round(item.start * fps));
              const pop = isSpeaking
                ? spring({ frame: wordFrame, fps, config: { damping: 12, stiffness: 280, mass: 0.5 } })
                : 0;
              const wScale = isSpeaking ? interpolate(pop, [0, 1], [1.0, isNoBox ? 1.14 : 1.1]) : 1;
              const wTranslateY = (isNoBox && isSpeaking) ? interpolate(pop, [0, 1], [0, -4]) : 0;
              const strokeCol = theme.captionStrokeColor || '#050814';
              const glowCol = theme.captionGlowColor || `${theme.accent}99`;
              const noBoxOutlineShadow = `0 4px 14px rgba(0,0,0,0.95), 0 2px 4px rgba(0,0,0,0.98), -2px -2px 0 ${strokeCol}, 2px -2px 0 ${strokeCol}, -2px 2px 0 ${strokeCol}, 2px 2px 0 ${strokeCol}`;

              return (
                <span
                  key={`${rowIdx}-${idx}-${item.word}`}
                  style={{
                    fontFamily: (captionStyle === 'cinema-sub' || captionStyle === 'cinema-clean')
                      ? "'Montserrat', 'Liberation Sans', sans-serif"
                      : theme.headlineFont,
                    fontWeight: captionStyle === 'minimal-apple' || captionStyle === 'cinema-clean' ? 800 : 900,
                    fontSize: isNoBox ? (captionStyle === 'cinema-clean' ? fontSize - 2 : fontSize + 2) : fontSize,
                    lineHeight: 1.18,
                    padding: isNoBox ? '2px 6px' : (isSpeaking ? '3px 13px' : '3px 4px'),
                    borderRadius: isNoBox ? 0 : 12,
                    backgroundColor: (!isNoBox && isSpeaking) ? activeBg : 'transparent',
                    color: isSpeaking
                      ? activeTxt
                      : (isPast || captionMode === 'block'
                        ? (theme.captionTextColor || (captionStyle === 'cinema-sub' ? '#FEF08A' : '#FFFFFF'))
                        : (isNoBox ? 'rgba(241, 245, 249, 0.78)' : 'rgba(226, 232, 240, 0.64)')),
                    transform: isNoBox
                      ? `translateY(${wTranslateY}px) scale(${wScale})`
                      : `scale(${wScale})`,
                    WebkitTextStroke: isNoBox ? `1.5px ${strokeCol}` : undefined,
                    paintOrder: isNoBox ? 'stroke fill' : undefined,
                    textShadow: isNoBox
                      ? (isSpeaking ? `${noBoxOutlineShadow}, 0 0 22px ${glowCol}` : noBoxOutlineShadow)
                      : (isSpeaking ? 'none' : '0 3px 10px rgba(0,0,0,0.92)'),
                    display: 'inline-block',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {item.displayWord}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};
