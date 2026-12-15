import { Easing, interpolate } from 'remotion';

/**
 * Calcula estilos de entrada para transições cinematográficas reais (sem flash preto).
 */
export function computeTransitionStyle(transition, frame, transFrames, width, isFirst) {
  if (isFirst || transition === 'cut' || transFrames <= 0 || frame >= transFrames) {
    return { wrapperStyle: {}, wipeBarX: null, flashOpacity: 0 };
  }

  const p = interpolate(frame, [0, transFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic)
  });

  if (transition === 'smoothleft') {
    const tx = interpolate(p, [0, 1], [width, 0]);
    return {
      wrapperStyle: {
        transform: `translateX(${tx}px)`,
        boxShadow: '-24px 0 60px rgba(0, 0, 0, 0.72)'
      },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  if (transition === 'smoothright') {
    const tx = interpolate(p, [0, 1], [-width, 0]);
    return {
      wrapperStyle: {
        transform: `translateX(${tx}px)`,
        boxShadow: '24px 0 60px rgba(0, 0, 0, 0.72)'
      },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  if (transition === 'wipeleft') {
    const rightClip = Math.max(0, (1 - p) * 100);
    return {
      wrapperStyle: { clipPath: `inset(0 ${rightClip}% 0 0)` },
      wipeBarX: `${p * 100}%`,
      flashOpacity: 0
    };
  }
  if (transition === 'circleopen') {
    const radius = p * 150;
    return {
      wrapperStyle: { clipPath: `circle(${radius}% at 50% 50%)` },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  if (transition === 'zoom') {
    const sc = interpolate(p, [0, 1], [1.18, 1.0]);
    const flash = interpolate(frame, [0, 3, transFrames], [0.22, 0.08, 0], { extrapolateRight: 'clamp' });
    return {
      wrapperStyle: { opacity: p, transform: `scale(${sc})` },
      wipeBarX: null,
      flashOpacity: flash
    };
  }
  if (transition === 'dissolve') {
    const sc = interpolate(p, [0, 1], [1.05, 1.0]);
    return {
      wrapperStyle: { opacity: p, transform: `scale(${sc})` },
      wipeBarX: null,
      flashOpacity: 0
    };
  }
  return {
    wrapperStyle: { opacity: p },
    wipeBarX: null,
    flashOpacity: 0
  };
}
