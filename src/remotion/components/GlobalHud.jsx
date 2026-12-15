import React from 'react';
import { Img } from 'remotion';

export const GlobalHud = ({
  brand,
  theme,
  brandAccent,
  progressPct,
  currentSceneIndex,
  totalScenes,
  currentLayout,
  safeTop,
  safeBottom,
  padX
}) => {
  const logoPos = brand?.logoPosition || 'top-left';

  return (
    <>
      <div
        style={{
          position: 'absolute',
          top: safeTop - 24,
          left: padX,
          right: padX,
          pointerEvents: 'none',
          zIndex: 100
        }}
      >
        <div
          style={{
            width: '100%',
            height: 7,
            borderRadius: 999,
            backgroundColor: 'rgba(255, 255, 255, 0.20)',
            overflow: 'hidden',
            marginBottom: 14
          }}
        >
          <div
            style={{
              width: `${progressPct}%`,
              height: '100%',
              borderRadius: 999,
              background: `linear-gradient(90deg, ${brandAccent}, ${theme.accent})`,
              boxShadow: `0 0 14px ${theme.accent}`
            }}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {brand?.logoUrl && logoPos === 'top-left' ? (
              <Img src={brand.logoUrl} style={{ maxHeight: 46, maxWidth: 210, objectFit: 'contain' }} />
            ) : (
              <span
                style={{
                  fontWeight: 800,
                  fontSize: 21,
                  letterSpacing: 2.2,
                  color: '#FFFFFF',
                  textTransform: 'uppercase',
                  textShadow: '0 3px 12px rgba(0,0,0,0.85)'
                }}
              >
                {brand?.name || 'VIDEO360'}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {brand?.logoUrl && logoPos === 'top-right' ? (
              <Img src={brand.logoUrl} style={{ maxHeight: 46, maxWidth: 210, objectFit: 'contain' }} />
            ) : (
              <span
                style={{
                  fontWeight: 700,
                  fontSize: 19,
                  color: '#E2E8F0',
                  textShadow: '0 3px 12px rgba(0,0,0,0.85)'
                }}
              >
                {String(currentSceneIndex || 1).padStart(2, '0')} / {String(totalScenes || 1).padStart(2, '0')}
              </span>
            )}
          </div>
        </div>
      </div>

      {brand?.handle && currentLayout !== 'cta-endcard' ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: Math.max(46, safeBottom - 108),
            textAlign: 'center',
            fontWeight: 700,
            fontSize: 21,
            letterSpacing: 1,
            color: 'rgba(255, 255, 255, 0.88)',
            textShadow: '0 3px 12px rgba(0,0,0,0.85)',
            pointerEvents: 'none',
            zIndex: 100
          }}
        >
          {brand.handle}
        </div>
      ) : null}
    </>
  );
};
