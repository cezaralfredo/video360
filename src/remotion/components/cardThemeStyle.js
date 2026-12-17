/**
 * Helper compartilhado de superfície visual para os 10 Sistemas de Design de Cards (cardTheme)
 * do Video360 Studio v2.9.2 (6 com superfície + 4 transparentes sem fundo).
 */
export function buildCardSurfaceStyle(cardThemeSpec, accent = '#FACC15', options = {}) {
  const spec = cardThemeSpec || {};
  const { isItem = false, tone = 'default' } = options;
  const radius = isItem ? (spec.itemRadius ?? 18) : (spec.radius ?? 26);

  const toneAccent = tone === 'danger'
    ? '#FB7185'
    : (tone === 'success' ? '#34D399' : accent);

  const legibilityTextShadow = '0 3px 16px rgba(0, 0, 0, 0.96), 0 1px 4px rgba(0, 0, 0, 0.98)';

  // ── 4 MODOS 100% SEM FUNDO / TRANSPARENTES ──────────────────────────────
  if (spec.isTypeOnly) {
    return {
      borderRadius: 0,
      backgroundColor: 'transparent',
      border: 'none',
      boxShadow: 'none',
      textShadow: legibilityTextShadow
    };
  }

  if (spec.isOutlineOnly) {
    return {
      borderRadius: radius,
      backgroundColor: 'transparent',
      border: `2.5px solid ${toneAccent}`,
      boxShadow: `0 0 18px ${toneAccent}33, inset 0 0 12px rgba(0, 0, 0, 0.25)`,
      textShadow: legibilityTextShadow
    };
  }

  if (spec.isAccentLine) {
    return {
      borderRadius: 0,
      backgroundColor: 'transparent',
      border: 'none',
      borderLeft: `${isItem ? 5 : 6}px solid ${toneAccent}`,
      boxShadow: 'none',
      textShadow: legibilityTextShadow
    };
  }

  if (spec.isUnderlineOnly) {
    return {
      borderRadius: 0,
      backgroundColor: 'transparent',
      border: 'none',
      borderBottom: `2.5px solid ${toneAccent}CC`,
      boxShadow: 'none',
      textShadow: legibilityTextShadow
    };
  }

  // ── 6 MODOS COM SUPERFÍCIE ──────────────────────────────────────────────
  if (tone === 'danger') {
    if (spec.isBorderless) {
      return {
        borderRadius: 6,
        backgroundColor: 'rgba(69, 10, 18, 0.42)',
        border: 'none',
        borderLeft: '6px solid #FB7185',
        boxShadow: 'none'
      };
    }
    if (spec.isBrutal) {
      return {
        borderRadius: 8,
        backgroundColor: '#2B0810',
        border: '3px solid #FB7185',
        boxShadow: '8px 8px 0 #FB7185'
      };
    }
    return {
      borderRadius: radius,
      backgroundColor: 'rgba(69, 10, 18, 0.78)',
      border: `${spec.borderWidth || 2}px solid rgba(251, 113, 133, 0.62)`,
      boxShadow: spec.isCyber ? '0 0 24px rgba(251,113,133,0.28)' : '0 16px 40px rgba(0, 0, 0, 0.55)'
    };
  }

  if (tone === 'success') {
    if (spec.isBorderless) {
      return {
        borderRadius: 6,
        backgroundColor: 'rgba(6, 78, 59, 0.42)',
        border: 'none',
        borderLeft: '6px solid #34D399',
        boxShadow: 'none'
      };
    }
    if (spec.isBrutal) {
      return {
        borderRadius: 8,
        backgroundColor: '#052E24',
        border: '3px solid #34D399',
        boxShadow: '8px 8px 0 #34D399'
      };
    }
    return {
      borderRadius: radius,
      backgroundColor: 'rgba(6, 78, 59, 0.78)',
      border: `${spec.borderWidth || 2}px solid rgba(52, 211, 153, 0.72)`,
      boxShadow: spec.isCyber ? '0 0 28px rgba(52,211,153,0.34)' : '0 16px 46px rgba(16, 185, 129, 0.25)'
    };
  }

  if (spec.isBorderless) {
    return {
      borderRadius: 6,
      backgroundColor: isItem ? 'rgba(5, 8, 20, 0.36)' : 'rgba(5, 8, 20, 0.30)',
      border: 'none',
      borderLeft: `${isItem ? 5 : 6}px solid ${accent}`,
      boxShadow: 'none'
    };
  }

  if (spec.isBrutal) {
    const offset = isItem ? 6 : 9;
    return {
      borderRadius: radius,
      backgroundColor: isItem ? '#0E1428' : '#0A0F1F',
      border: `3px solid ${accent}`,
      boxShadow: `${offset}px ${offset}px 0 ${accent}`
    };
  }

  if (spec.isFrosted) {
    return {
      borderRadius: radius,
      backgroundColor: isItem ? 'rgba(255, 255, 255, 0.11)' : 'rgba(255, 255, 255, 0.14)',
      border: '1.5px solid rgba(255, 255, 255, 0.32)',
      boxShadow: '0 18px 50px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.35)'
    };
  }

  if (spec.isCyber) {
    return {
      borderRadius: radius,
      backgroundColor: isItem ? 'rgba(5, 9, 24, 0.88)' : 'rgba(4, 7, 20, 0.90)',
      border: `2px solid ${accent}`,
      borderTop: `4px solid ${accent}`,
      boxShadow: `0 16px 46px rgba(0, 0, 0, 0.72), 0 0 28px ${accent}44, inset 0 0 18px ${accent}18`
    };
  }

  if (spec.id === 'warm-editorial') {
    return {
      borderRadius: radius,
      backgroundColor: isItem ? 'rgba(22, 17, 12, 0.84)' : 'rgba(18, 14, 10, 0.88)',
      border: '1.5px solid rgba(243, 226, 155, 0.48)',
      boxShadow: '0 20px 56px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(243, 226, 155, 0.22)'
    };
  }

  // glass-dark default
  return {
    borderRadius: radius,
    backgroundColor: isItem ? 'rgba(10, 16, 34, 0.80)' : 'rgba(8, 13, 28, 0.82)',
    border: `2px solid ${accent}66`,
    boxShadow: `0 22px 58px rgba(0, 0, 0, 0.68), 0 0 42px ${accent}22`
  };
}
