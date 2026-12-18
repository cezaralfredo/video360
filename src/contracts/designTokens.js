/**
 * Fonte Única de Verdade (Single Source of Truth) de Design Tokens do Video360 Studio.
 * Compartilhada entre API REST, Agente Diretor, MCP, Motor FFmpeg/SVG, Remotion Pro e Web Studio.
 * Compatível com CommonJS (Node) e Webpack/ESM (Remotion Bundler).
 */

const VIDEO_FORMATS = {
  '9:16': {
    id: '9:16',
    name: 'Vertical 9:16 (Reels / TikTok / Shorts)',
    shortLabel: '📱 9:16 Vertical',
    width: 1080,
    height: 1920,
    fps: 24,
    safeTop: 210,
    safeBottom: 340
  },
  '16:9': {
    id: '16:9',
    name: 'Horizontal 16:9 (YouTube / LinkedIn)',
    shortLabel: '🖥️ 16:9 Horizontal',
    width: 1920,
    height: 1080,
    fps: 24,
    safeTop: 76,
    safeBottom: 110
  },
  '4:5': {
    id: '4:5',
    name: 'Retrato 4:5 (Feed Instagram / LinkedIn)',
    shortLabel: '🖼️ 4:5 Retrato',
    width: 1080,
    height: 1350,
    fps: 24,
    safeTop: 110,
    safeBottom: 165
  },
  '1:1': {
    id: '1:1',
    name: 'Quadrado 1:1 (Threads / X / Feed)',
    shortLabel: '⬜ 1:1 Quadrado',
    width: 1080,
    height: 1080,
    fps: 24,
    safeTop: 88,
    safeBottom: 130
  }
};

function resolveScaledFormatSpec(formatId = '9:16', quality = 'final') {
  const baseSpec = VIDEO_FORMATS[formatId] || VIDEO_FORMATS['9:16'];
  const isDraft = quality === 'draft';
  const is720 = quality === 'hd720';
  const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
  const scaleRatio = isDraft ? 0.4 : (is720 ? (2 / 3) : 1.0);

  if (scaleRatio === 1.0) {
    return {
      ...baseSpec,
      fps: 24,
      baseWidth: baseSpec.width,
      baseHeight: baseSpec.height,
      baseSafeTop: baseSpec.safeTop,
      baseSafeBottom: baseSpec.safeBottom
    };
  }

  return {
    ...baseSpec,
    width: even(Math.round(baseSpec.width * scaleRatio)),
    height: even(Math.round(baseSpec.height * scaleRatio)),
    fps: isDraft ? 15 : 24,
    safeTop: Math.round(baseSpec.safeTop * scaleRatio),
    safeBottom: Math.round(baseSpec.safeBottom * scaleRatio),
    baseWidth: baseSpec.width,
    baseHeight: baseSpec.height,
    baseSafeTop: baseSpec.safeTop,
    baseSafeBottom: baseSpec.safeBottom
  };
}

const CAPTION_STYLES = [
  {
    id: 'hormozi-bold',
    name: 'Hormozi Impact',
    icon: '🔥',
    desc: 'Montserrat Black com destaque amarelo vibrante de alto CTR'
  },
  {
    id: 'editorial-clean',
    name: 'Editorial Dark',
    icon: '🌑',
    desc: 'Faixa translúcida elegante com acento executivo azul'
  },
  {
    id: 'news-alert',
    name: 'Breaking News',
    icon: '🚨',
    desc: 'Pílula jornalística vermelha + manchete de alto contraste'
  },
  {
    id: 'luxury-gold',
    name: 'Editorial Luxo',
    icon: '👑',
    desc: 'Playfair Display com destaque dourado champanhe'
  },
  {
    id: 'viral-hook',
    name: 'Gancho Viral',
    icon: '⚡',
    desc: 'Kicker fino + palavra-hero ciano elétrico centralizada'
  },
  {
    id: 'neon-cyber',
    name: 'Neon Tech / SaaS',
    icon: '🟣',
    desc: 'Estética futurista violeta & ciano neon ideal para IA e produtos digitais'
  },
  {
    id: 'minimal-apple',
    name: 'Minimal Keynote',
    icon: '🤍',
    desc: 'Design clean de lançamento com vidro fosco e tipografia refinada'
  },
  {
    id: 'cinema-sub',
    name: 'Cinema Editorial',
    icon: '🎞️',
    desc: 'Legenda clássica de cinema amarelo-âmbar com foco máximo na fotografia'
  },
  {
    id: 'clean-outline',
    name: 'Limpo Contorno (Sem Fundo)',
    icon: '✨',
    desc: 'Tipografia flutuante sem caixa com contorno escuro nítido e destaque amarelo na palavra ativa'
  },
  {
    id: 'pop-color',
    name: 'Pop Colorido (Sem Fundo)',
    icon: '🎯',
    desc: 'Estilo CapCut/TikTok sem fundo com salto dinâmico verde-esmeralda na palavra falada'
  },
  {
    id: 'serif-float',
    name: 'Editorial Flutuante (Sem Fundo)',
    icon: '🖋️',
    desc: 'Playfair Display flutuando direto sobre a imagem com brilho champanhe-dourado'
  },
  {
    id: 'neon-glow',
    name: 'Neon Glow (Sem Fundo)',
    icon: '💠',
    desc: 'Legenda futurista sem caixa com brilho neon ciano elétrico na palavra ativa'
  },
  {
    id: 'cinema-clean',
    name: 'Legenda Cinema (Sem Fundo)',
    icon: '🎬',
    desc: 'Legenda limpa estilo streaming/cinema em amarelo suave sem barra de fundo'
  }
];

const STYLE_THEMES = {
  'hormozi-bold': {
    accent: '#FACC15',
    badgeBg: '#FACC15',
    badgeText: '#090D16',
    activePillBg: '#FACC15',
    activePillText: '#090D16',
    captionBoxBg: 'rgba(6, 10, 22, 0.78)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: false,
    defaultGrade: 'teal-orange'
  },
  'editorial-clean': {
    accent: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.22)',
    badgeText: '#38BDF8',
    activePillBg: '#0284C7',
    activePillText: '#FFFFFF',
    captionBoxBg: 'rgba(8, 14, 28, 0.84)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#F8FAFC',
    uppercase: false,
    centered: false,
    defaultGrade: 'editorial-moody'
  },
  'news-alert': {
    accent: '#E11D48',
    badgeBg: '#E11D48',
    badgeText: '#FFFFFF',
    activePillBg: '#E11D48',
    activePillText: '#FFFFFF',
    captionBoxBg: 'rgba(12, 8, 16, 0.88)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: false,
    defaultGrade: 'clean-corporate'
  },
  'luxury-gold': {
    accent: '#F3E29B',
    badgeBg: 'rgba(243, 226, 155, 0.20)',
    badgeText: '#F3E29B',
    activePillBg: '#EAB308',
    activePillText: '#0B0906',
    captionBoxBg: 'rgba(12, 10, 8, 0.84)',
    headlineFont: "'Playfair Display', Georgia, serif",
    headlineColor: '#FFF8DC',
    uppercase: false,
    centered: true,
    defaultGrade: 'luxury-warm'
  },
  'viral-hook': {
    accent: '#38BDF8',
    badgeBg: '#38BDF8',
    badgeText: '#060A14',
    activePillBg: '#38BDF8',
    activePillText: '#060A14',
    captionBoxBg: 'rgba(5, 10, 22, 0.80)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: true,
    defaultGrade: 'teal-orange'
  },
  'neon-cyber': {
    accent: '#A855F7',
    badgeBg: 'rgba(168, 85, 247, 0.26)',
    badgeText: '#E9D5FF',
    activePillBg: '#A855F7',
    activePillText: '#FFFFFF',
    captionBoxBg: 'rgba(10, 6, 26, 0.84)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#F5F3FF',
    uppercase: true,
    centered: false,
    defaultGrade: 'cyber-neon'
  },
  'minimal-apple': {
    accent: '#FFFFFF',
    badgeBg: 'rgba(255, 255, 255, 0.16)',
    badgeText: '#FFFFFF',
    activePillBg: '#FFFFFF',
    activePillText: '#090D16',
    captionBoxBg: 'rgba(15, 23, 42, 0.68)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: false,
    centered: true,
    defaultGrade: 'clean-corporate'
  },
  'cinema-sub': {
    accent: '#FDE047',
    badgeBg: 'rgba(253, 224, 71, 0.18)',
    badgeText: '#FEF08A',
    activePillBg: 'rgba(253, 224, 71, 0.92)',
    activePillText: '#090D16',
    captionBoxBg: 'rgba(0, 0, 0, 0.62)',
    headlineFont: "'Playfair Display', Georgia, serif",
    headlineColor: '#FFFFFF',
    uppercase: false,
    centered: true,
    defaultGrade: 'vintage-film'
  },
  'clean-outline': {
    accent: '#FACC15',
    badgeBg: '#FACC15',
    badgeText: '#090D16',
    activePillBg: 'transparent',
    activePillText: '#FACC15',
    captionBoxBg: 'transparent',
    noBox: true,
    captionTextColor: '#FFFFFF',
    captionStrokeColor: '#050814',
    captionGlowColor: 'rgba(250, 204, 21, 0.55)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: true,
    defaultGrade: 'teal-orange'
  },
  'pop-color': {
    accent: '#34D399',
    badgeBg: '#34D399',
    badgeText: '#052E16',
    activePillBg: 'transparent',
    activePillText: '#34D399',
    captionBoxBg: 'transparent',
    noBox: true,
    captionTextColor: '#FFFFFF',
    captionStrokeColor: '#020617',
    captionGlowColor: 'rgba(52, 211, 153, 0.65)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: true,
    defaultGrade: 'clean-corporate'
  },
  'serif-float': {
    accent: '#F3E29B',
    badgeBg: 'rgba(243, 226, 155, 0.22)',
    badgeText: '#F3E29B',
    activePillBg: 'transparent',
    activePillText: '#F3E29B',
    captionBoxBg: 'transparent',
    noBox: true,
    captionTextColor: '#FAF6EC',
    captionStrokeColor: '#0B0906',
    captionGlowColor: 'rgba(243, 226, 155, 0.6)',
    headlineFont: "'Playfair Display', Georgia, serif",
    headlineColor: '#FFF8DC',
    uppercase: false,
    centered: true,
    defaultGrade: 'luxury-warm'
  },
  'neon-glow': {
    accent: '#00F0FF',
    badgeBg: 'rgba(0, 240, 255, 0.20)',
    badgeText: '#00F0FF',
    activePillBg: 'transparent',
    activePillText: '#00F0FF',
    captionBoxBg: 'transparent',
    noBox: true,
    captionTextColor: '#F8FAFC',
    captionStrokeColor: '#04081A',
    captionGlowColor: 'rgba(0, 240, 255, 0.85)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: true,
    centered: true,
    defaultGrade: 'cyber-neon'
  },
  'cinema-clean': {
    accent: '#FEF08A',
    badgeBg: 'rgba(254, 240, 138, 0.18)',
    badgeText: '#FEF08A',
    activePillBg: 'transparent',
    activePillText: '#FFFFFF',
    captionBoxBg: 'transparent',
    noBox: true,
    captionTextColor: '#FEF08A',
    captionStrokeColor: '#000000',
    captionGlowColor: 'rgba(255, 255, 255, 0.55)',
    headlineFont: "'Montserrat', 'Liberation Sans', sans-serif",
    headlineColor: '#FFFFFF',
    uppercase: false,
    centered: true,
    defaultGrade: 'vintage-film'
  }
};

const COLOR_GRADES = [
  {
    id: 'auto',
    name: 'Automático (pelo Estilo)',
    icon: '✨',
    cssFilter: 'none',
    cssTint: 'none',
    ffmpegFilter: ''
  },
  {
    id: 'teal-orange',
    name: 'Teal & Orange (Cinema)',
    icon: '🎬',
    cssFilter: 'contrast(1.18) saturate(1.30) sepia(0.14) hue-rotate(-10deg)',
    cssTint: 'linear-gradient(135deg, rgba(6, 182, 212, 0.26) 0%, rgba(15, 23, 42, 0.04) 48%, rgba(249, 115, 22, 0.26) 100%)',
    ffmpegFilter: ',eq=contrast=1.14:saturation=1.22:brightness=0.01,colorbalance=rs=-0.08:gs=0.04:bs=0.10:rh=0.12:gh=0.03:bh=-0.10'
  },
  {
    id: 'editorial-moody',
    name: 'Editorial Dark Moody',
    icon: '🌑',
    cssFilter: 'contrast(1.24) saturate(0.72) brightness(0.88)',
    cssTint: 'linear-gradient(180deg, rgba(15, 23, 42, 0.36) 0%, rgba(30, 58, 138, 0.18) 100%)',
    ffmpegFilter: ',eq=contrast=1.20:saturation=0.78:brightness=-0.05,colorbalance=rs=-0.06:gs=-0.02:bs=0.09'
  },
  {
    id: 'clean-corporate',
    name: 'Clean Corporate HD',
    icon: '💼',
    cssFilter: 'contrast(1.08) saturate(1.10) brightness(1.05)',
    cssTint: 'linear-gradient(135deg, rgba(56, 189, 248, 0.15) 0%, rgba(15, 23, 42, 0.04) 100%)',
    ffmpegFilter: ',eq=contrast=1.08:saturation=1.08:brightness=0.03,colorbalance=bs=0.05'
  },
  {
    id: 'luxury-warm',
    name: 'Luxury Warm Gold',
    icon: '👑',
    cssFilter: 'contrast(1.14) saturate(1.08) sepia(0.26) brightness(0.95)',
    cssTint: 'linear-gradient(135deg, rgba(234, 179, 8, 0.24) 0%, rgba(12, 10, 9, 0.22) 100%)',
    ffmpegFilter: ',eq=contrast=1.12:saturation=1.06:brightness=-0.02,colorbalance=rs=0.10:gs=0.05:bs=-0.10:rh=0.10:gh=0.06:bh=-0.08'
  },
  {
    id: 'cyber-neon',
    name: 'Cyber Neon (Tech & IA)',
    icon: '🟣',
    cssFilter: 'contrast(1.22) saturate(1.36) hue-rotate(8deg) brightness(0.96)',
    cssTint: 'linear-gradient(135deg, rgba(168, 85, 247, 0.28) 0%, rgba(15, 23, 42, 0.08) 50%, rgba(6, 182, 212, 0.26) 100%)',
    ffmpegFilter: ',eq=contrast=1.18:saturation=1.32:brightness=-0.01,colorbalance=rs=0.06:gs=-0.05:bs=0.14:rh=0.04:gh=-0.02:bh=0.12'
  },
  {
    id: 'vintage-film',
    name: 'Kodak 35mm Warm Film',
    icon: '🎞️',
    cssFilter: 'contrast(1.10) saturate(0.92) sepia(0.22) brightness(0.98)',
    cssTint: 'linear-gradient(180deg, rgba(217, 119, 6, 0.18) 0%, rgba(28, 25, 23, 0.24) 100%)',
    ffmpegFilter: ',eq=contrast=1.08:saturation=0.92:brightness=-0.01,colorbalance=rs=0.09:gs=0.04:bs=-0.07'
  },
  {
    id: 'mono-noir',
    name: 'Mono Noir (P&B Alto Contraste)',
    icon: '⚫',
    cssFilter: 'grayscale(1) contrast(1.20) brightness(1.04)',
    cssTint: 'linear-gradient(180deg, rgba(9, 13, 22, 0.12) 0%, rgba(9, 13, 22, 0.18) 100%)',
    ffmpegFilter: ',hue=s=0,eq=contrast=1.20:brightness=0.03'
  },
  {
    id: 'none',
    name: 'Natural (Sem LUT)',
    icon: '🚫',
    cssFilter: 'none',
    cssTint: 'none',
    ffmpegFilter: ''
  }
];

function resolveColorGradeSpec(colorGrade = 'auto', captionStyle = 'hormozi-bold') {
  const theme = STYLE_THEMES[captionStyle] || STYLE_THEMES['hormozi-bold'];
  const key = (!colorGrade || colorGrade === 'auto') ? (theme.defaultGrade || 'teal-orange') : colorGrade;
  return COLOR_GRADES.find(g => g.id === key) || COLOR_GRADES.find(g => g.id === 'teal-orange');
}

const SCENE_LAYOUTS = [
  { id: 'hero-broll', name: 'Hero B-Roll Cinemático', icon: '🎬', desc: 'Vídeo/Imagem full-bleed com tipografia cinética' },
  { id: 'big-stat', name: 'KPI / Número Gigante', icon: '📊', desc: 'Cartão de impacto com contador animado e barra de destaque' },
  { id: 'stat-duo', name: 'Duplo KPI Comparativo', icon: '⚖️', desc: 'Dois números gigantes lado a lado com divisor VS animado' },
  { id: 'bullet-checklist', name: 'Checklist Passo a Passo', icon: '✅', desc: 'Tópicos entrando sincronizados com checkmarks spring' },
  { id: 'split-compare', name: 'Antes × Depois (Split)', icon: '⚡', desc: 'Comparação visual de alto contraste (Dor vs Solução)' },
  { id: 'myth-vs-fact', name: 'Mito × Verdade', icon: '💥', desc: 'Mito riscado em alerta vermelho superado por card de Verdade' },
  { id: 'metric-bars', name: 'Gráfico de Barras Animado', icon: '📶', desc: '3 barras horizontais comparativas com preenchimento animado' },
  { id: 'numbered-pillars', name: '3 Pilares em Grade', icon: '🏛️', desc: 'Grade modular de 3 pilares numerados quebrando o fluxo vertical' },
  { id: 'quote-spotlight', name: 'Citação Editorial', icon: '💬', desc: 'Pausa visual elegante focada em frase de autoridade' },
  { id: 'timeline-steps', name: 'Linha do Tempo (Roadmap)', icon: '🧭', desc: 'Etapas numeradas 01 → 02 → 03 conectadas por trilha luminosa' },
  { id: 'feature-spotlight', name: 'Card Produto / Oferta', icon: '💎', desc: 'Vitrine premium com selo de benefício, destaque e subtexto' },
  { id: 'cta-endcard', name: 'End-Card de Marca (CTA)', icon: '🚀', desc: 'Tela final comercial com logo, botão pulsante e @handle' },
  { id: 'side-panel', name: 'Painel Lateral Assimétrico', icon: '📐', desc: 'Bloco vertical ancorado numa lateral alternada, deixando metade do B-roll aberta' },
  { id: 'bottom-sheet', name: 'Bottom Sheet Editorial', icon: '📥', desc: 'Painel que sobe da base com topo da cena limpo e tipografia alinhada à esquerda' },
  { id: 'corner-card', name: 'Cartão de Canto (Offset)', icon: '📌', desc: 'Card compacto fixado num canto superior com cantoneira de acento e selo em destaque' },
  { id: 'giant-number', name: 'Número Monumental em Fundo', icon: '🔢', desc: 'Métrica gigante vazada como tipografia de fundo + manchete ancorada no rodapé esquerdo' },
  { id: 'poster-collage', name: 'Pôster Editorial (Colagem)', icon: '🧩', desc: 'Manchete full-bleed no topo esquerdo + colagem de itens numerados no rodapé direito' },
  { id: 'ticker-band', name: 'Faixa Ticker Inclinada', icon: '🎞️', desc: 'Faixa horizontal com palavras-chave em movimento cruzando a cena + textos nas bordas' }
];

const CARD_THEMES = [
  { id: 'auto', name: 'Automático (pelo Estilo)', icon: '✨', desc: 'Combina automaticamente o sistema visual dos cards com o estilo de legenda' },
  { id: 'glass-dark', name: 'Glass Dark Clássico', icon: '🪟', desc: 'Vidro escuro translúcido com borda luminosa suave e brilho radial' },
  { id: 'neo-brutal', name: 'Neo-Brutalista Impacto', icon: '🧱', desc: 'Cartões sólidos de alto contraste, borda marcada 3px e sombra deslocada rígida' },
  { id: 'minimal-borderless', name: 'Editorial Sem Caixa', icon: '〰️', desc: 'Layout limpo sem paredes de caixa, com barra vertical de acento à esquerda' },
  { id: 'apple-frosted', name: 'Keynote Frosted', icon: '🤍', desc: 'Superfície translúcida clara estilo Apple Keynote com cantos generosos e brilho sutil' },
  { id: 'cyber-hud', name: 'Cyber HUD / Tech', icon: '💠', desc: 'Painel futurista angular com moldura neon dupla e detalhe de scanner no topo' },
  { id: 'warm-editorial', name: 'Revista / Luxo Editorial', icon: '📜', desc: 'Superfície espresso/champanhe com fio dourado refinado estilo editorial de luxo' },
  { id: 'outline-only', name: 'Somente Contorno (Sem Fundo)', icon: '◻️', desc: 'Interior 100% transparente com apenas borda fina luminosa deixando a cena visível' },
  { id: 'type-only', name: 'Somente Fonte (Zero Fundo/Borda)', icon: '🔤', desc: 'Tipografia pura flutuando direto sobre a imagem/vídeo sem nenhuma caixa ou borda' },
  { id: 'accent-line', name: 'Linha Lateral (Sem Fundo)', icon: '│', desc: 'Zero caixa fechada — apenas barra vertical luminosa à esquerda ancorando o texto' },
  { id: 'underline-clean', name: 'Sublinhado Editorial (Sem Fundo)', icon: '━', desc: 'Zero paredes de caixa — apenas divisórias horizontais finas com tipografia limpa' }
];

const CARD_THEME_SPECS = {
  'glass-dark': {
    id: 'glass-dark',
    bg: 'rgba(8, 13, 28, 0.80)',
    subtleBg: 'rgba(10, 15, 30, 0.78)',
    borderColor: null, // usa theme.accent + '66'
    borderWidth: 2,
    radius: 26,
    itemRadius: 18,
    shadowMode: 'soft-glow',
    isBorderless: false,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'neo-brutal': {
    id: 'neo-brutal',
    bg: '#0B1020',
    subtleBg: '#0E1428',
    borderColor: null, // usa theme.accent sólido
    borderWidth: 3,
    radius: 10,
    itemRadius: 8,
    shadowMode: 'hard-offset',
    isBorderless: false,
    isBrutal: true,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'minimal-borderless': {
    id: 'minimal-borderless',
    bg: 'rgba(5, 8, 20, 0.34)',
    subtleBg: 'transparent',
    borderColor: 'transparent',
    borderWidth: 0,
    radius: 6,
    itemRadius: 6,
    shadowMode: 'none',
    isBorderless: true,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'apple-frosted': {
    id: 'apple-frosted',
    bg: 'rgba(255, 255, 255, 0.13)',
    subtleBg: 'rgba(255, 255, 255, 0.10)',
    borderColor: 'rgba(255, 255, 255, 0.30)',
    borderWidth: 1.5,
    radius: 32,
    itemRadius: 22,
    shadowMode: 'frosted',
    isBorderless: false,
    isBrutal: false,
    isCyber: false,
    isFrosted: true,
    topBar: false
  },
  'cyber-hud': {
    id: 'cyber-hud',
    bg: 'rgba(4, 7, 20, 0.88)',
    subtleBg: 'rgba(6, 10, 26, 0.86)',
    borderColor: null,
    borderWidth: 2,
    radius: 6,
    itemRadius: 6,
    shadowMode: 'neon',
    isBorderless: false,
    isBrutal: false,
    isCyber: true,
    isFrosted: false,
    topBar: true
  },
  'warm-editorial': {
    id: 'warm-editorial',
    bg: 'rgba(18, 14, 10, 0.86)',
    subtleBg: 'rgba(22, 17, 12, 0.82)',
    borderColor: 'rgba(243, 226, 155, 0.45)',
    borderWidth: 1.5,
    radius: 16,
    itemRadius: 12,
    shadowMode: 'warm',
    isBorderless: false,
    isTransparent: false,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'outline-only': {
    id: 'outline-only',
    bg: 'transparent',
    subtleBg: 'transparent',
    borderColor: null,
    borderWidth: 2,
    radius: 18,
    itemRadius: 14,
    shadowMode: 'outline',
    isBorderless: false,
    isTransparent: true,
    isOutlineOnly: true,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'type-only': {
    id: 'type-only',
    bg: 'transparent',
    subtleBg: 'transparent',
    borderColor: 'transparent',
    borderWidth: 0,
    radius: 0,
    itemRadius: 0,
    shadowMode: 'none',
    isBorderless: true,
    isTransparent: true,
    isTypeOnly: true,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'accent-line': {
    id: 'accent-line',
    bg: 'transparent',
    subtleBg: 'transparent',
    borderColor: 'transparent',
    borderWidth: 0,
    radius: 0,
    itemRadius: 0,
    shadowMode: 'none',
    isBorderless: true,
    isTransparent: true,
    isAccentLine: true,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  },
  'underline-clean': {
    id: 'underline-clean',
    bg: 'transparent',
    subtleBg: 'transparent',
    borderColor: 'transparent',
    borderWidth: 0,
    radius: 0,
    itemRadius: 0,
    shadowMode: 'none',
    isBorderless: true,
    isTransparent: true,
    isUnderlineOnly: true,
    isBrutal: false,
    isCyber: false,
    isFrosted: false,
    topBar: false
  }
};

function resolveCardThemeSpec(cardTheme = 'auto', captionStyle = 'hormozi-bold') {
  const autoByStyle = {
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
  const key = (!cardTheme || cardTheme === 'auto')
    ? (autoByStyle[captionStyle] || 'glass-dark')
    : cardTheme;
  return CARD_THEME_SPECS[key] || CARD_THEME_SPECS['glass-dark'];
}

const CAMERA_MOTIONS = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'static'];

const TRANSITION_STYLES = [
  { id: 'smoothleft', name: 'Deslize Suave (Esquerda)', icon: '➡️' },
  { id: 'smoothright', name: 'Deslize Suave (Direita)', icon: '⬅️' },
  { id: 'zoom', name: 'Zoom Cinematográfico (Flash)', icon: '🚀' },
  { id: 'wipeleft', name: 'Wipe Editorial (Feixe Neon)', icon: '⚡' },
  { id: 'fade', name: 'Cross-Dissolve Suave', icon: '🎞️' },
  { id: 'circleopen', name: 'Abertura Circular (Íris)', icon: '⭕' },
  { id: 'dissolve', name: 'Dissolve Dinâmico', icon: '✨' },
  { id: 'cut', name: 'Corte Seco (Direto)', icon: '✂️' }
];

const MEDIA_STRATEGIES = [
  { id: 'smart', name: 'Inteligente (Vídeo → Foto Stock → IA 2.5D)', icon: '🤖' },
  { id: 'photo-ai-25d', name: 'Fotos Editoriais + IA Animadas 2.5D', icon: '📸' },
  { id: 'ai-only', name: 'Somente IA Visual Sob Medida (2.5D)', icon: '🎨' },
  { id: 'video-first', name: 'Priorizar Stock Vídeo HD', icon: '🎬' }
];

const MUSIC_MOODS = [
  { id: 'corporate-modern', name: 'Corporativo Moderno', icon: '💼', desc: 'Produção instrumental moderna e positiva' },
  { id: 'tech-energetic', name: 'Tech Dinâmico (120 BPM)', icon: '⚡', desc: 'Eletrônica ágil e envolvente para produtos/IA' },
  { id: 'cinematic-epic', name: 'Cinematográfico Épico', icon: '🎬', desc: 'Impacto e tensão de cinema' },
  { id: 'lofi-calm', name: 'Lo-Fi Editorial', icon: '☕', desc: 'Batida suave e moderna para storytelling' },
  { id: 'none', name: 'Sem Trilha Sonora', icon: '🔇', desc: 'Apenas locução limpa masterizada (-14 LUFS)' }
];

const CAPTION_MODES = [
  { id: 'karaoke', name: 'Karaokê Palavra-por-Palavra', icon: '🎤' },
  { id: 'block', name: 'Blocos Clássicos', icon: '💬' },
  { id: 'none', name: 'Sem Legenda', icon: '🚫' }
];

const VOICE_CATALOG = [
  { id: 'auto', provider: 'auto', name: 'Automático (Configuração Padrão do Estúdio)', gender: 'auto', icon: '✨' },
  { id: 'pt-BR-AntonioNeural', provider: 'edge-neural', name: 'Antônio Neural (Masculina Executiva · Gratuita)', gender: 'male', icon: '🎙️' },
  { id: 'pt-BR-FranciscaNeural', provider: 'edge-neural', name: 'Francisca Neural (Feminina Comercial · Gratuita)', gender: 'female', icon: '🎙️' },
  { id: 'pt-BR-ThalitaMultilingualNeural', provider: 'edge-neural', name: 'Thalita Neural (Feminina Dinâmica · Gratuita)', gender: 'female', icon: '⚡' },
  { id: 'openai:onyx', provider: 'openai', name: 'OpenAI Onyx (Masculina Grave · Requer Key)', gender: 'male', icon: '🧠' },
  { id: 'openai:nova', provider: 'openai', name: 'OpenAI Nova (Feminina Ágil · Requer Key)', gender: 'female', icon: '🧠' },
  { id: 'openai:alloy', provider: 'openai', name: 'OpenAI Alloy (Neutra Corporativa · Requer Key)', gender: 'neutral', icon: '🧠' },
  { id: 'elevenlabs:default', provider: 'elevenlabs', name: 'ElevenLabs Custom (Ultra-Realista · Requer Key)', gender: 'auto', icon: '🔥' }
];

const BRIEFING_PRESETS = [
  {
    id: 'reels-viral',
    name: '🔥 Reels Viral / Segredo (30s)',
    captionStyle: 'hormozi-bold',
    colorGrade: 'teal-orange',
    transition: 'zoom',
    musicMood: 'tech-energetic',
    captionMode: 'karaoke',
    targetDurationSec: 30,
    formats: ['9:16'],
    mediaStrategy: 'smart',
    voice: 'pt-BR-ThalitaMultilingualNeural',
    speed: 1.08,
    instructionTemplate: 'Comece com uma quebra de padrão forte nos 3 primeiros segundos, revele 3 verdades práticas com dados ou comparação antes/depois e feche com CTA direto para salvar e seguir.'
  },
  {
    id: 'product-launch',
    name: '💎 Oferta / Produto SaaS (35s)',
    captionStyle: 'neon-cyber',
    colorGrade: 'cyber-neon',
    transition: 'wipeleft',
    musicMood: 'tech-energetic',
    captionMode: 'karaoke',
    targetDurationSec: 35,
    formats: ['9:16', '4:5'],
    mediaStrategy: 'photo-ai-25d',
    voice: 'pt-BR-AntonioNeural',
    speed: 1.06,
    instructionTemplate: 'Apresente a dor principal do cliente, mostre a solução em card de destaque de produto, liste os diferenciais objetivos e finalize com convite para testar agora.'
  },
  {
    id: 'edu-roadmap',
    name: '🧭 Tutorial Passo a Passo (45s)',
    captionStyle: 'editorial-clean',
    colorGrade: 'clean-corporate',
    transition: 'smoothleft',
    musicMood: 'corporate-modern',
    captionMode: 'karaoke',
    targetDurationSec: 45,
    formats: ['9:16', '16:9'],
    mediaStrategy: 'smart',
    voice: 'pt-BR-FranciscaNeural',
    speed: 1.04,
    instructionTemplate: 'Estruture um guia didático com gancho claro, linha do tempo em 3 etapas numeradas, checklist de aplicação imediata e CTA para compartilhar com a equipe.'
  },
  {
    id: 'luxury-authority',
    name: '👑 Autoridade & Posicionamento (45s)',
    captionStyle: 'luxury-gold',
    colorGrade: 'luxury-warm',
    transition: 'dissolve',
    musicMood: 'lofi-calm',
    captionMode: 'karaoke',
    targetDurationSec: 45,
    formats: ['9:16', '4:5'],
    mediaStrategy: 'photo-ai-25d',
    voice: 'pt-BR-AntonioNeural',
    speed: 0.98,
    instructionTemplate: 'Tom sofisticado e consultivo de alto padrão. Use citação editorial de autoridade, prova de valor e encerramento elegante reforçando exclusividade da marca.'
  },
  {
    id: 'breaking-trend',
    name: '🚨 Notícia / Alerta de Mercado (25s)',
    captionStyle: 'news-alert',
    colorGrade: 'editorial-moody',
    transition: 'cut',
    musicMood: 'cinematic-epic',
    captionMode: 'karaoke',
    targetDurationSec: 25,
    formats: ['9:16', '1:1'],
    mediaStrategy: 'smart',
    voice: 'pt-BR-AntonioNeural',
    speed: 1.10,
    instructionTemplate: 'Ritmo urgente de plantão de mercado: destaque o fato ou mudança recente logo na abertura, explique o impacto em números e diga como agir imediatamente.'
  }
];

module.exports = {
  VIDEO_FORMATS,
  resolveScaledFormatSpec,
  CAPTION_STYLES,
  STYLE_THEMES,
  COLOR_GRADES,
  resolveColorGradeSpec,
  SCENE_LAYOUTS,
  CARD_THEMES,
  CARD_THEME_SPECS,
  resolveCardThemeSpec,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES,
  VOICE_CATALOG,
  BRIEFING_PRESETS
};
