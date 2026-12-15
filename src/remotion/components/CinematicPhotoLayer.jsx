import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

const PHOTO_CHOREOGRAPHIES = [
  'dolly-push-tilt',
  'dramatic-pullback',
  'parallax-drift',
  'handheld-float',
  'cinema-pan'
];

export const CinematicPhotoLayer = ({
  src,
  durationFrames,
  cameraMotion = null,
  choreographyIndex = 0,
  baseFilter = 'none',
  accentColor = '#00D2FF',
  isHookPunch = false,
  needsSoftBg = false
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const dur = Math.max(24, durationFrames || 120);
  const t = Math.min(1, Math.max(0, frame / dur));
  const eased = Easing.inOut(Easing.cubic)(t);

  // Respeita cameraMotion explícito escolhido pelo usuário para a cena, ou usa coreografia 2.5D alternada!
  let scale = 1.08;
  let tx = 0;
  let ty = 0;
  let rot = 0;

  if (cameraMotion === 'static') {
    scale = 1.02;
  } else if (cameraMotion === 'zoom-in') {
    scale = interpolate(eased, [0, 1], [1.04, 1.20]);
    ty = interpolate(eased, [0, 1], [8, -8]);
    rot = interpolate(eased, [0, 1], [-0.4, 0.4]);
  } else if (cameraMotion === 'zoom-out') {
    scale = interpolate(eased, [0, 1], [1.22, 1.05]);
    ty = interpolate(eased, [0, 1], [-6, 6]);
    rot = interpolate(eased, [0, 1], [0.5, -0.3]);
  } else if (cameraMotion === 'pan-left') {
    scale = 1.17;
    tx = interpolate(eased, [0, 1], [34, -34]);
    ty = interpolate(eased, [0, 1], [-5, 5]);
  } else if (cameraMotion === 'pan-right') {
    scale = 1.17;
    tx = interpolate(eased, [0, 1], [-34, 34]);
    ty = interpolate(eased, [0, 1], [5, -5]);
  } else {
    const mode = PHOTO_CHOREOGRAPHIES[Math.abs(choreographyIndex) % PHOTO_CHOREOGRAPHIES.length];
    if (mode === 'dolly-push-tilt') {
      scale = interpolate(eased, [0, 1], [1.05, 1.21]);
      tx = interpolate(eased, [0, 1], [-18, 18]);
      ty = interpolate(eased, [0, 1], [10, -10]);
      rot = interpolate(eased, [0, 1], [-0.85, 0.85]);
    } else if (mode === 'dramatic-pullback') {
      scale = interpolate(eased, [0, 1], [1.25, 1.06]);
      tx = interpolate(eased, [0, 1], [14, -14]);
      ty = interpolate(eased, [0, 1], [-8, 8]);
      rot = interpolate(eased, [0, 1], [1.0, -0.45]);
    } else if (mode === 'parallax-drift') {
      scale = interpolate(eased, [0, 1], [1.14, 1.22]);
      tx = interpolate(eased, [0, 1], [26, -26]);
      ty = interpolate(eased, [0, 1], [-14, 14]);
      rot = interpolate(eased, [0, 1], [-0.5, 0.6]);
    } else if (mode === 'handheld-float') {
      const sec = frame / fps;
      scale = interpolate(eased, [0, 1], [1.11, 1.18]);
      tx = Math.sin(sec * 1.15) * 14 + Math.cos(sec * 0.55) * 8;
      ty = Math.cos(sec * 0.95) * 10;
      rot = Math.sin(sec * 0.8) * 0.65;
    } else {
      const dir = choreographyIndex % 2 === 0 ? 1 : -1;
      scale = 1.19;
      tx = interpolate(eased, [0, 1], [-36 * dir, 36 * dir]);
      ty = interpolate(eased, [0, 1], [6, -6]);
      rot = interpolate(eased, [0, 1], [-0.3 * dir, 0.3 * dir]);
    }
  }

  if (isHookPunch) {
    const punch = spring({ frame, fps, config: { damping: 14, stiffness: 190 } });
    scale *= interpolate(punch, [0, 1], [1.10, 1.0]);
  }

  const rackBlur = (!needsSoftBg && frame < 10)
    ? interpolate(frame, [0, 9], [3.2, 0], { extrapolateRight: 'clamp' })
    : 0;

  const filterParts = [];
  if (baseFilter && baseFilter !== 'none') filterParts.push(baseFilter);
  if (rackBlur > 0.1) filterParts.push(`blur(${rackBlur.toFixed(2)}px)`);
  const finalFilter = filterParts.length > 0 ? filterParts.join(' ') : 'none';

  const sweepX = interpolate(t, [0, 1], [-45, 135]);
  const orbX = interpolate(t, [0, 1], [15, 82]);
  const orbY = interpolate(t, [0, 1], [72, 24]);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#050814' }}>
      <Img
        src={src}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          filter: finalFilter,
          transform: `scale(${scale.toFixed(4)}) translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(${rot.toFixed(3)}deg)`
        }}
      />
      {!needsSoftBg ? (
        <>
          <AbsoluteFill
            style={{
              background: `radial-gradient(circle at ${orbX.toFixed(1)}% ${orbY.toFixed(1)}%, ${accentColor}26 0%, transparent 44%)`,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: '-20%',
              bottom: '-20%',
              left: `${sweepX.toFixed(1)}%`,
              width: '28%',
              transform: 'skewX(-18deg)',
              background: 'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.08) 50%, transparent 100%)',
              pointerEvents: 'none'
            }}
          />
        </>
      ) : null}
    </AbsoluteFill>
  );
};
