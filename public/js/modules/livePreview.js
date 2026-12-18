import { $, escapeHtml, playVoicePreview } from './uiHelpers.js';

const FALLBACK_THEMES = {
  'hormozi-bold': { accent: '#FACC15', badgeBg: '#FACC15', badgeText: '#090D16', captionBoxBg: 'rgba(6,10,22,0.82)', uppercase: true, centered: false },
  'editorial-clean': { accent: '#38BDF8', badgeBg: 'rgba(56,189,248,0.22)', badgeText: '#38BDF8', captionBoxBg: 'rgba(8,14,28,0.85)', uppercase: false, centered: false },
  'news-alert': { accent: '#E11D48', badgeBg: '#E11D48', badgeText: '#FFFFFF', captionBoxBg: 'rgba(12,8,16,0.88)', uppercase: true, centered: false },
  'luxury-gold': { accent: '#F3E29B', badgeBg: 'rgba(243,226,155,0.20)', badgeText: '#F3E29B', captionBoxBg: 'rgba(12,10,8,0.84)', uppercase: false, centered: true },
  'viral-hook': { accent: '#38BDF8', badgeBg: '#38BDF8', badgeText: '#060A14', captionBoxBg: 'rgba(5,10,22,0.82)', uppercase: true, centered: true },
  'neon-cyber': { accent: '#A855F7', badgeBg: 'rgba(168,85,247,0.26)', badgeText: '#E9D5FF', captionBoxBg: 'rgba(10,6,26,0.85)', uppercase: true, centered: false },
  'minimal-apple': { accent: '#FFFFFF', badgeBg: 'rgba(255,255,255,0.16)', badgeText: '#FFFFFF', captionBoxBg: 'rgba(15,23,42,0.70)', uppercase: false, centered: true },
  'cinema-sub': { accent: '#FDE047', badgeBg: 'rgba(253,224,71,0.18)', badgeText: '#FEF08A', captionBoxBg: 'rgba(0,0,0,0.65)', uppercase: false, centered: true },
  'clean-outline': { accent: '#FACC15', badgeBg: '#FACC15', badgeText: '#090D16', captionBoxBg: 'transparent', noBox: true, captionTextColor: '#FFFFFF', uppercase: true, centered: true },
  'pop-color': { accent: '#34D399', badgeBg: '#34D399', badgeText: '#052E16', captionBoxBg: 'transparent', noBox: true, captionTextColor: '#FFFFFF', uppercase: true, centered: true },
  'serif-float': { accent: '#F3E29B', badgeBg: 'rgba(243,226,155,0.22)', badgeText: '#F3E29B', captionBoxBg: 'transparent', noBox: true, captionTextColor: '#FAF6EC', uppercase: false, centered: true },
  'neon-glow': { accent: '#00F0FF', badgeBg: 'rgba(0,240,255,0.20)', badgeText: '#00F0FF', captionBoxBg: 'transparent', noBox: true, captionTextColor: '#F8FAFC', uppercase: true, centered: true },
  'cinema-clean': { accent: '#FEF08A', badgeBg: 'rgba(254,240,138,0.18)', badgeText: '#FEF08A', captionBoxBg: 'transparent', noBox: true, captionTextColor: '#FEF08A', uppercase: false, centered: true }
};

function resolveLiveCardCss(cardTheme = 'auto', captionStyle = 'hormozi-bold', accent = '#FACC15') {
  const autoMap = {
    'hormozi-bold': 'neo-brutal',
    'news-alert': 'neo-brutal',
    'neon-cyber': 'cyber-hud',
    'neon-glow': 'cyber-hud',
    'minimal-apple': 'apple-frosted',
    'pop-color': 'apple-frosted',
    'luxury-gold': 'warm-editorial',
    'serif-float': 'warm-editorial',
    'cinema-sub': 'warm-editorial',
    'cinema-clean': 'warm-editorial',
    'clean-outline': 'minimal-borderless',
    'editorial-clean': 'glass-dark',
    'viral-hook': 'glass-dark'
  };
  const ct = (!cardTheme || cardTheme === 'auto') ? (autoMap[captionStyle] || 'glass-dark') : cardTheme;
  if (ct === 'outline-only') return `background:transparent; border:2px solid ${accent}; border-radius:10px; box-shadow:0 0 10px ${accent}33; text-shadow:0 2px 8px rgba(0,0,0,0.96);`;
  if (ct === 'type-only') return `background:transparent; border:none; border-radius:0; box-shadow:none; text-shadow:0 2px 10px rgba(0,0,0,0.98);`;
  if (ct === 'accent-line') return `background:transparent; border:none; border-left:4px solid ${accent}; border-radius:0; box-shadow:none; text-shadow:0 2px 8px rgba(0,0,0,0.96);`;
  if (ct === 'underline-clean') return `background:transparent; border:none; border-bottom:2px solid ${accent}CC; border-radius:0; box-shadow:none; text-shadow:0 2px 8px rgba(0,0,0,0.96);`;
  if (ct === 'neo-brutal') return `background:#0B1020; border:2px solid ${accent}; border-radius:6px; box-shadow:4px 4px 0 ${accent};`;
  if (ct === 'minimal-borderless') return `background:rgba(5,8,20,0.34); border:none; border-left:4px solid ${accent}; border-radius:4px; box-shadow:none;`;
  if (ct === 'apple-frosted') return `background:rgba(255,255,255,0.14); border:1px solid rgba(255,255,255,0.32); border-radius:16px;`;
  if (ct === 'cyber-hud') return `background:rgba(4,7,20,0.9); border:1.5px solid ${accent}; border-top:3px solid ${accent}; border-radius:4px; box-shadow:0 0 14px ${accent}44;`;
  if (ct === 'warm-editorial') return `background:rgba(18,14,10,0.88); border:1px solid rgba(243,226,155,0.48); border-radius:10px;`;
  return `border-color:${accent}66;`;
}

function renderArchetypeMiniHtml(scene, theme, brandPrimary, cardCss = '') {
  const ly = scene.layout || 'hero-broll';
  const ld = scene.layoutData || {};
  const accent = theme.accent;

  if (ly === 'big-stat') {
    return `<div class="live-card-box" style="text-align:center; ${cardCss}">
      <div style="font-size:1.75rem; font-weight:900; color:${accent}; line-height:1;">${escapeHtml(ld.statValue || '+3×')}</div>
      <div style="height:5px; width:80%; margin:8px auto; border-radius:99px; background:rgba(255,255,255,0.14); overflow:hidden;">
        <div style="width:82%; height:100%; background:linear-gradient(90deg,${brandPrimary},${accent});"></div>
      </div>
      <div style="font-weight:700; color:#fff;">${escapeHtml(ld.statLabel || scene.headline || 'Impacto')}</div>
    </div>`;
  }

  if (ly === 'stat-duo') {
    return `<div style="display:grid; grid-template-columns:1fr auto 1fr; align-items:center; gap:5px;">
      <div class="live-card-box" style="text-align:center; padding:8px 6px; ${cardCss}">
        <div style="font-size:1.3rem; font-weight:900; color:${accent};">${escapeHtml(ld.leftValue || '93%')}</div>
        <div style="font-size:0.65rem; color:#f8fafc;">${escapeHtml(ld.leftLabel || 'Lado A')}</div>
      </div>
      <span style="padding:3px 7px; border-radius:99px; background:${accent}; color:#050814; font-weight:900; font-size:0.62rem;">${escapeHtml(ld.dividerText || 'VS')}</span>
      <div class="live-card-box" style="text-align:center; padding:8px 6px; ${cardCss}">
        <div style="font-size:1.3rem; font-weight:900; color:#fff;">${escapeHtml(ld.rightValue || '7%')}</div>
        <div style="font-size:0.65rem; color:#cbd5e1;">${escapeHtml(ld.rightLabel || 'Lado B')}</div>
      </div>
    </div>`;
  }

  if (ly === 'myth-vs-fact') {
    return `<div style="display:flex; flex-direction:column; gap:6px;">
      <div class="live-card-box" style="background:rgba(69,10,18,0.8); border-color:rgba(251,113,133,0.55); padding:7px 10px;">
        <div style="font-size:0.6rem; font-weight:900; color:#fda4af;">✕ ${escapeHtml(ld.mythLabel || 'MITO')}</div>
        <div style="font-size:0.7rem; color:#ffe4e6; text-decoration:line-through; text-decoration-color:#f43f5e;">${escapeHtml((ld.mythText || 'Crença sem prova').slice(0, 56))}</div>
      </div>
      <div class="live-card-box" style="background:rgba(6,78,59,0.82); border-color:rgba(52,211,153,0.7); padding:7px 10px;">
        <div style="font-size:0.6rem; font-weight:900; color:#6ee7b7;">✓ ${escapeHtml(ld.factLabel || 'VERDADE')}</div>
        <div style="font-size:0.72rem; font-weight:700; color:#ecfdf5;">${escapeHtml((ld.factText || scene.headline || 'Evidência real').slice(0, 62))}</div>
      </div>
    </div>`;
  }

  if (ly === 'metric-bars') {
    const bars = Array.isArray(ld.bars) && ld.bars.length >= 2
      ? ld.bars.slice(0, 3)
      : [{ label: 'Método A', value: '94%', pct: 94 }, { label: 'Método B', value: '68%', pct: 68 }, { label: 'Comum', value: '22%', pct: 22 }];
    return `<div class="live-card-box" style="display:flex; flex-direction:column; gap:6px; ${cardCss}">
      ${bars.map((b, bi) => `<div>
        <div style="display:flex; justify-content:space-between; font-size:0.66rem; font-weight:700; margin-bottom:2px;">
          <span>${escapeHtml(b.label)}</span><span style="color:${bi === 0 ? accent : '#e2e8f0'};">${escapeHtml(b.value || `${b.pct || 70}%`)}</span>
        </div>
        <div style="height:5px; border-radius:99px; background:rgba(255,255,255,0.14); overflow:hidden;">
          <div style="width:${Math.max(10, Math.min(100, Number(b.pct) || 70))}%; height:100%; background:${bi === 0 ? `linear-gradient(90deg,${brandPrimary},${accent})` : '#94a3b8'};"></div>
        </div>
      </div>`).join('')}
    </div>`;
  }

  if (ly === 'numbered-pillars') {
    const pillars = Array.isArray(ld.pillars) && ld.pillars.length >= 2
      ? ld.pillars.slice(0, 3)
      : [{ num: '01', title: 'Pilar 1', desc: 'Base sólida' }, { num: '02', title: 'Pilar 2', desc: 'Execução' }, { num: '03', title: 'Pilar 3', desc: 'Resultado' }];
    return `<div style="display:grid; grid-template-columns:1fr 1fr; gap:5px;">
      ${pillars.map((p, pi) => `<div class="live-card-box" style="padding:6px 8px; ${pi === 2 ? 'grid-column:1 / -1;' : ''} ${cardCss}">
        <span style="padding:1px 5px; border-radius:4px; background:${accent}; color:#050814; font-weight:900; font-size:0.6rem;">${escapeHtml(p.num || `0${pi + 1}`)}</span>
        <div style="font-weight:800; font-size:0.72rem; color:#fff; margin-top:3px;">${escapeHtml(p.title)}</div>
        ${p.desc ? `<div style="font-size:0.63rem; color:#cbd5e1;">${escapeHtml(p.desc.slice(0, 42))}</div>` : ''}
      </div>`).join('')}
    </div>`;
  }

  if (ly === 'bullet-checklist') {
    const bullets = Array.isArray(ld.bullets) && ld.bullets.length > 0
      ? ld.bullets.slice(0, 3)
      : ['Estratégia validada', 'Execução com IA', 'Escala previsível'];
    return `<div style="display:flex; flex-direction:column; gap:5px;">
      ${bullets.map(b => `<div class="live-card-box" style="padding:6px 10px; display:flex; align-items:center; gap:7px; ${cardCss}">
        <span style="width:18px; height:18px; border-radius:99px; background:${accent}; color:#090D16; font-weight:900; font-size:0.68rem; display:inline-flex; align-items:center; justify-content:center;">✓</span>
        <span>${escapeHtml(b)}</span>
      </div>`).join('')}
    </div>`;
  }

  if (ly === 'timeline-steps') {
    const steps = Array.isArray(ld.steps) && ld.steps.length > 0
      ? ld.steps.slice(0, 3)
      : ['Diagnóstico rápido', 'Automação com IA', 'Escala contínua'];
    return `<div style="display:flex; flex-direction:column; gap:5px;">
      ${steps.map((st, i) => `<div class="live-card-box" style="padding:6px 10px; display:flex; align-items:center; gap:8px; ${cardCss}">
        <span style="padding:2px 6px; border-radius:6px; background:linear-gradient(135deg,${brandPrimary},${accent}); color:#050814; font-weight:900; font-size:0.66rem;">0${i + 1}</span>
        <span>${escapeHtml(st)}</span>
      </div>`).join('')}
    </div>`;
  }

  if (ly === 'feature-spotlight') {
    return `<div class="live-card-box" style="${cardCss}">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
        <span style="font-size:0.62rem; font-weight:800; color:${accent};">💎 ${escapeHtml(ld.featureTag || 'DESTAQUE')}</span>
        <span style="font-size:0.64rem; font-weight:900; padding:2px 8px; border-radius:99px; background:${accent}; color:#050814;">${escapeHtml(ld.featureHighlight || '100% PRO')}</span>
      </div>
      <div style="font-weight:800; font-size:0.86rem; color:#fff; margin-bottom:3px;">${escapeHtml(ld.featureTitle || scene.headline || 'Diferencial')}</div>
      <div style="font-size:0.7rem; color:#cbd5e1;">${escapeHtml((ld.featureDesc || scene.narration || '').slice(0, 75))}</div>
    </div>`;
  }

  if (ly === 'split-compare') {
    return `<div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
      <div class="live-card-box" style="background:rgba(69,10,18,0.8); border-color:rgba(251,113,133,0.5);">
        <div style="font-size:0.62rem; font-weight:800; color:#fda4af;">✕ ${escapeHtml(ld.beforeLabel || 'ANTES')}</div>
        <div style="font-size:0.7rem; color:#ffe4e6; margin-top:2px;">${escapeHtml((ld.beforeText || 'Manual e lento').slice(0, 44))}</div>
      </div>
      <div class="live-card-box" style="background:rgba(6,78,59,0.8); border-color:rgba(52,211,153,0.65);">
        <div style="font-size:0.62rem; font-weight:800; color:#6ee7b7;">✓ ${escapeHtml(ld.afterLabel || 'DEPOIS')}</div>
        <div style="font-size:0.7rem; color:#ecfdf5; margin-top:2px;">${escapeHtml((ld.afterText || scene.headline || 'Automático').slice(0, 44))}</div>
      </div>
    </div>`;
  }

  if (ly === 'quote-spotlight') {
    return `<div class="live-card-box" style="text-align:center; border-color:${accent}55;">
      <div style="font-size:1.3rem; color:${accent}; line-height:0.8;">“</div>
      <div style="font-weight:800; color:#fff; margin:4px 0;">${escapeHtml((scene.headline || scene.narration || '').slice(0, 70))}</div>
      <div style="font-size:0.66rem; color:${accent}; font-weight:700;">— ${escapeHtml(ld.quoteAuthor || 'Direção Editorial')}</div>
    </div>`;
  }

  if (ly === 'cta-endcard') {
    return `<div class="live-card-box" style="text-align:center; border-color:${accent}88;">
      <div style="font-weight:900; font-size:0.88rem; color:#fff; margin-bottom:7px;">${escapeHtml(scene.headline || 'Próximo Passo')}</div>
      <div style="display:inline-block; padding:6px 16px; border-radius:99px; background:linear-gradient(135deg,${brandPrimary},${accent}); color:#050814; font-weight:900; font-size:0.72rem; text-transform:uppercase;">
        🚀 ${escapeHtml(ld.ctaButton || 'Comece Agora')}
      </div>
      <div style="font-size:0.65rem; color:#cbd5e1; margin-top:5px;">${escapeHtml(ld.ctaSub || '')}</div>
    </div>`;
  }

  if (ly === 'side-panel') {
    const pts = Array.isArray(ld.sidePoints) && ld.sidePoints.length >= 2
      ? ld.sidePoints.slice(0, 3)
      : ['Estratégia validada', 'Execução orientada', 'Resultado real'];
    const isRight = ld.side === 'right';
    return `<div style="display:flex; justify-content:${isRight ? 'flex-end' : 'flex-start'}; width:100%;">
      <div class="live-card-box" style="width:64%; ${cardCss} padding:8px 10px; border-${isRight ? 'right' : 'left'}:3px solid ${accent};">
        <div style="font-size:0.58rem; font-weight:900; color:${accent}; letter-spacing:1.2px; text-transform:uppercase;">📐 ${escapeHtml(ld.sideTag || 'PAINEL')}</div>
        <div style="font-weight:800; font-size:0.76rem; color:#fff; margin:3px 0 5px;">${escapeHtml((scene.headline || 'Manchete').slice(0, 52))}</div>
        ${pts.map((p, pi) => `<div style="display:flex; gap:5px; font-size:0.62rem; color:#cbd5e1; margin-top:2px;"><span style="color:${accent}; font-weight:900;">0${pi + 1}</span><span>${escapeHtml(String(p).slice(0, 38))}</span></div>`).join('')}
      </div>
    </div>`;
  }

  if (ly === 'bottom-sheet') {
    return `<div class="live-card-box" style="width:100%; ${cardCss} padding:8px 10px; border-top:3px solid ${accent};">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
        <span style="font-size:0.58rem; font-weight:900; color:#050814; background:${accent}; padding:1px 7px; border-radius:99px;">📥 ${escapeHtml(ld.sheetTag || 'DESTAQUE')}</span>
        ${ld.sheetStat ? `<span style="font-size:0.64rem; font-weight:900; color:${accent};">${escapeHtml(ld.sheetStat)}</span>` : ''}
      </div>
      <div style="font-weight:800; font-size:0.78rem; color:#fff; margin:4px 0 2px;">${escapeHtml((scene.headline || 'Manchete').slice(0, 54))}</div>
      <div style="font-size:0.62rem; color:#cbd5e1; border-left:2px solid ${accent}; padding-left:6px;">${escapeHtml((ld.sheetSub || scene.narration || '').slice(0, 70))}</div>
    </div>`;
  }

  if (ly === 'corner-card') {
    const isRight = ld.cornerPosition === 'right';
    return `<div style="display:flex; justify-content:${isRight ? 'flex-end' : 'flex-start'}; width:100%;">
      <div class="live-card-box" style="width:58%; ${cardCss} padding:8px 10px; border-${isRight ? 'right' : 'left'}:3px solid ${accent};">
        <div style="font-size:0.58rem; font-weight:900; color:${accent}; text-transform:uppercase; letter-spacing:1px;">📌 ${escapeHtml(ld.cornerTag || 'DESTAQUE')}</div>
        <div style="font-weight:800; font-size:0.76rem; color:#fff; margin:3px 0 4px;">${escapeHtml((scene.headline || 'Manchete').slice(0, 46))}</div>
        ${ld.cornerHighlight ? `<span style="display:inline-block; font-size:0.6rem; font-weight:900; padding:1px 8px; border-radius:99px; background:${accent}; color:#050814;">${escapeHtml(ld.cornerHighlight)}</span>` : ''}
      </div>
    </div>`;
  }

  if (ly === 'giant-number') {
    return `<div style="width:100%; min-height:112px; display:flex; flex-direction:column; justify-content:space-between;">
      <div style="align-self:flex-end; font-family:'Montserrat',sans-serif; font-weight:900; font-size:2.3rem; line-height:0.9; letter-spacing:-2px; color:transparent; -webkit-text-stroke:1.6px ${accent}; opacity:0.92;">${escapeHtml(ld.numberValue || '+68%')}</div>
      <div style="margin-top:6px;">
        ${ld.numberLabel ? `<div style="font-size:0.58rem; font-weight:800; color:${accent}; text-transform:uppercase;">${escapeHtml(ld.numberLabel)}</div>` : ''}
        <div style="font-weight:800; font-size:0.8rem; color:#fff; margin-top:2px;">${escapeHtml((scene.headline || 'Manchete').slice(0, 56))}</div>
        <div style="height:3px; width:46%; background:${accent}; margin-top:5px; border-radius:99px;"></div>
      </div>
    </div>`;
  }

  if (ly === 'poster-collage') {
    const items = Array.isArray(ld.posterItems) && ld.posterItems.length >= 2
      ? ld.posterItems.slice(0, 3)
      : ['Estratégia validada', 'Execução com consistência', 'Resultado mensurável'];
    const num = `0${Math.max(1, Number(scene.id) || 1)}`;
    return `<div style="width:100%;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span style="font-size:0.58rem; font-weight:900; color:${accent}; letter-spacing:1.2px;">🧩 ${escapeHtml(ld.posterKicker || 'EDITORIAL')}</span>
        <span style="font-size:0.55rem; color:#94a3b8; font-weight:700;">N° ${num}</span>
      </div>
      <div style="font-weight:900; font-size:0.9rem; line-height:1.08; color:#fff; margin:5px 0 6px;">${escapeHtml((scene.headline || 'Manchete editorial').slice(0, 60))}</div>
      <div style="display:flex; gap:8px; align-items:flex-end;">
        <span style="font-weight:900; font-size:1.5rem; line-height:0.85; color:transparent; -webkit-text-stroke:1.2px ${accent};">${num}</span>
        <div style="flex:1; display:flex; flex-direction:column; gap:3px;">
          ${items.map((it, i) => `<div style="font-size:0.6rem; color:#f1f5f9; border-top:1px solid rgba(255,255,255,0.2); padding-top:2px;"><span style="color:${accent}; font-weight:900; margin-right:4px;">0${i + 1}</span>${escapeHtml(String(it).slice(0, 42))}</div>`).join('')}
        </div>
      </div>
    </div>`;
  }

  if (ly === 'ticker-band') {
    const words = Array.isArray(ld.tickerWords) && ld.tickerWords.length >= 2
      ? ld.tickerWords.slice(0, 5)
      : ['ESTRATÉGIA', 'RESULTADO', 'ESCALA'];
    const unit = words.join(' ✦ ');
    return `<div style="width:100%;">
      <div style="font-weight:800; font-size:0.82rem; color:#fff; margin-bottom:8px;">${escapeHtml((scene.headline || 'Manchete').slice(0, 54))}</div>
      <div style="transform:rotate(-3deg); margin:0 -14px 8px; padding:5px 10px; background:linear-gradient(90deg,${brandPrimary},${accent}); overflow:hidden; box-shadow:0 6px 16px rgba(0,0,0,0.45);">
        <div style="white-space:nowrap; font-weight:900; font-size:0.68rem; letter-spacing:1.5px; color:#fff; text-shadow:0 1px 4px rgba(0,0,0,0.65); text-transform:uppercase;">${escapeHtml(unit)} ✦ ${escapeHtml(unit)}</div>
      </div>
      ${ld.tickerSub ? `<div style="font-size:0.66rem; color:#f1f5f9; border-left:3px solid ${accent}; padding-left:7px;">${escapeHtml(ld.tickerSub.slice(0, 80))}</div>` : ''}
    </div>`;
  }

  return '';
}

export function renderLiveStoryboardStage({
  project,
  blueprint,
  sceneIndex = 0,
  formatId = '9:16',
  configOptions = null,
  onSelectScene = () => {},
  onGenerateMedia = null
}) {
  const stageEl = $('video-player-stage');
  if (!stageEl || !blueprint) return;

  const scenes = Array.isArray(blueprint.scenes) ? blueprint.scenes : [];
  if (scenes.length === 0) {
    stageEl.innerHTML = `<div class="player-placeholder"><span>🎬</span><p>Adicione ao menos 1 cena para visualizar o Storyboard Ao Vivo.</p></div>`;
    return;
  }

  const idx = Math.max(0, Math.min(scenes.length - 1, Number(sceneIndex) || 0));
  const sc = scenes[idx];
  const styleId = blueprint.captionStyle || 'hormozi-bold';
  const themesMap = configOptions?.styleThemes || FALLBACK_THEMES;
  const baseTheme = themesMap[styleId] || FALLBACK_THEMES['hormozi-bold'];

  const brandPrimary = blueprint.brand?.colors?.[0] || '#0052FF';
  const brandAccent = blueprint.brand?.colors?.[2] || blueprint.brand?.colors?.[0] || '#00D2FF';
  const theme = styleId === 'editorial-clean' ? { ...baseTheme, accent: brandAccent, badgeText: brandAccent } : baseTheme;

  const grades = configOptions?.colorGrades || [];
  const activeGradeId = (!blueprint.colorGrade || blueprint.colorGrade === 'auto')
    ? (baseTheme.defaultGrade || 'teal-orange')
    : blueprint.colorGrade;
  const gradeObj = grades.find(g => g.id === activeGradeId) || { cssFilter: 'none', cssTint: 'none' };

  const fmtClass = `fmt-${String(formatId || '9:16').replace(':', 'x')}`;
  const pct = Math.round(((idx + 1) / scenes.length) * 100);

  const sceneMeta = Array.isArray(project?.sceneMediaMeta)
    ? project.sceneMediaMeta.find(m => m && m.sceneIndex === idx) || project.sceneMediaMeta[idx]
    : null;
  const hasOutputs = Array.isArray(project?.outputs) && project.outputs.length > 0;
  const hasRealMediaPreview = Boolean(project?.id && (sc.customMediaName || sceneMeta?.hasPreview || hasOutputs));
  const fallbackGrad = `radial-gradient(circle at ${22 + (idx * 17) % 60}% 28%, ${brandAccent}55, transparent 58%), radial-gradient(circle at 80% 76%, ${brandPrimary}55, transparent 58%), linear-gradient(135deg, #060b1d, #0f1b38)`;
  const bgStyle = hasRealMediaPreview
    ? `background-image:url('/api/projects/${encodeURIComponent(project.id)}/scenes/${idx}/media-preview?t=${encodeURIComponent(project.updatedAt || Date.now())}') , ${fallbackGrad}; background-size:cover; background-position:center; filter:${gradeObj.cssFilter || 'none'};`
    : `background: ${fallbackGrad}; filter:${gradeObj.cssFilter || 'none'};`;
  const sourceBadge = sc.customMediaName
    ? `📎 ${sc.customMediaName}`
    : (sceneMeta?.source ? `🎨 ${sceneMeta.source}` : '');

  const showBadge = sc.badge !== '' && Boolean(sc.badge !== undefined ? String(sc.badge).trim() : true);
  const badgeText = sc.badge !== undefined ? String(sc.badge).trim() : `CENA ${idx + 1}`;
  const rawHead = String(sc.headline ?? '').trim();
  const displayHead = theme.uppercase ? rawHead.toUpperCase() : rawHead;

  const isNoBox = Boolean(theme.noBox);
  const words = String(sc.narration || '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  const capSample = words.map((w, wi) => {
    const dw = theme.uppercase ? w.toUpperCase() : w;
    if (blueprint.captionMode === 'karaoke' && wi === Math.min(1, words.length - 1)) {
      if (isNoBox) {
        return `<span style="color:${theme.activePillText || theme.accent}; text-shadow:0 2px 10px rgba(0,0,0,0.95), 0 0 12px ${theme.accent}88;">${escapeHtml(dw)}</span>`;
      }
      return `<span style="background:${theme.accent}; color:#090D16; padding:1px 6px; border-radius:6px;">${escapeHtml(dw)}</span>`;
    }
    return escapeHtml(dw);
  }).join(' ');

  stageEl.innerHTML = `
    <div class="live-canvas-wrap">
      <div class="live-canvas-frame ${fmtClass}">
        <div class="live-canvas-bg" style="${bgStyle}"></div>
        ${gradeObj.cssTint && gradeObj.cssTint !== 'none' ? `<div class="live-canvas-tint" style="background:${gradeObj.cssTint};"></div>` : ''}
        <div class="live-canvas-scrim"></div>

        <div class="live-canvas-top">
          <div class="live-progress-track">
            <div class="live-progress-fill" style="width:${pct}%; background:linear-gradient(90deg,${brandAccent},${theme.accent});"></div>
          </div>
          <div class="live-hud-row">
            <span>${escapeHtml(blueprint.brand?.name || 'VIDEO360')}</span>
            <span>${String(idx + 1).padStart(2, '0')} / ${String(scenes.length).padStart(2, '0')}</span>
          </div>
        </div>

        <div class="live-canvas-body" style="align-items:${theme.centered ? 'center' : 'stretch'}; text-align:${theme.centered ? 'center' : 'left'};">
          ${showBadge && !['cta-endcard', 'side-panel', 'bottom-sheet', 'corner-card', 'giant-number', 'poster-collage', 'ticker-band'].includes(sc.layout) ? `<span class="live-badge-pill" style="background:${theme.badgeBg}; color:${theme.badgeText}; ${theme.centered ? 'align-self:center;' : ''}">${escapeHtml(badgeText)}</span>` : ''}
          ${displayHead && !['quote-spotlight', 'cta-endcard', 'feature-spotlight', 'side-panel', 'bottom-sheet', 'corner-card', 'giant-number', 'poster-collage', 'ticker-band'].includes(sc.layout) ? `<div class="live-headline">${escapeHtml(displayHead)}</div>` : ''}
          ${renderArchetypeMiniHtml(sc, theme, brandPrimary, resolveLiveCardCss(blueprint.cardTheme, styleId, theme.accent))}
        </div>

        <div class="live-canvas-bottom">
          ${blueprint.captionMode !== 'none' && words.length > 0
            ? `<div class="live-caption-pill" style="${isNoBox
                ? `background:transparent; border:none; box-shadow:none; color:${theme.captionTextColor || '#FFFFFF'}; text-shadow:0 2px 6px rgba(0,0,0,0.98), -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;`
                : `background:${theme.captionBoxBg || 'rgba(7,11,22,0.82)'}; border:1.5px solid ${theme.accent}66;`}">${capSample}</div>`
            : ''}
          ${blueprint.brand?.handle && sc.layout !== 'cta-endcard'
            ? `<div class="live-handle">${escapeHtml(blueprint.brand.handle)}</div>`
            : ''}
        </div>
      </div>

      <div class="live-nav-bar">
        <button type="button" id="btn-live-prev" class="btn-ghost-sm" ${idx <= 0 ? 'disabled' : ''}>◀ Cena Anterior</button>
        <span class="meta-line">Cena <strong>${idx + 1}/${scenes.length}</strong> · ${escapeHtml(sc.layout || 'hero-broll')} · ~${sc.durationSec || 5}s${sourceBadge ? ` · <strong>${escapeHtml(sourceBadge)}</strong>` : ''}</span>
        <button type="button" id="btn-live-next" class="btn-ghost-sm" ${idx >= scenes.length - 1 ? 'disabled' : ''}>Próxima ▶</button>
        <button type="button" id="btn-live-speak" class="btn-ghost-sm" title="Ouvir locução neural desta cena">🔊 Ouvir Cena</button>
        ${onGenerateMedia ? `<button type="button" id="btn-live-gen-media" class="btn-ghost-sm" title="Gerar/atualizar imagens IA ou B-Roll reais para o Storyboard">${hasRealMediaPreview ? '🔄 Atualizar Mídias' : '🎨 Gerar Mídias'}</button>` : ''}
      </div>
    </div>
  `;

  $('btn-live-prev')?.addEventListener('click', () => onSelectScene(Math.max(0, idx - 1)));
  $('btn-live-next')?.addEventListener('click', () => onSelectScene(Math.min(scenes.length - 1, idx + 1)));
  $('btn-live-speak')?.addEventListener('click', (e) => {
    playVoicePreview({
      text: sc.narration,
      voice: blueprint.audio?.voice || 'auto',
      speed: blueprint.audio?.speed || 1.04,
      buttonEl: e.currentTarget
    });
  });
  $('btn-live-gen-media')?.addEventListener('click', (e) => {
    if (onGenerateMedia) onGenerateMedia(e.currentTarget);
  });
}
