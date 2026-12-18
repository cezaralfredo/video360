const { cleanText, extractMetricFromText, sanitizeBlueprint } = require('../contracts/blueprint.schema');
const { loadSettings } = require('../config/settingsStore');

/**
 * Diretor Estruturado Nativo Inteligente (Video360 Studio v2.6)
 * - Lê FIELMENTE `brief.instruction`, `brief.script`, `brief.description`, `brief.keyPoints` e `extractedWebContent`.
 * - Escala dinamicamente a quantidade de cenas (3 a 15) de acordo com `targetDurationSec` (10s a 300s).
 * - Alterna arquétipos visuais (`hero-broll`, `big-stat`, `giant-number`, `timeline-steps`, `bullet-checklist`, `split-compare`, `feature-spotlight`, `quote-spotlight`, `side-panel`, `bottom-sheet`, `corner-card`, `poster-collage`, `ticker-band`, `cta-endcard`).
 * - Traduz conceitos em português para queries visuais cinematográficas em inglês para Stock/IA.
 */

const PT_TO_EN_VISUAL_MAP = [
  [/\b(ia|intelig[êe]ncia artificial|agentes?|automac[ãa]o|robo|chatgpt|llm)\b/i, 'futuristic artificial intelligence neural network holographic workspace'],
  [/\b(vendas?|comercial|clientes?|leads?|convers[ãa]o|funil|crm)\b/i, 'executive sales team closing deal modern glass office'],
  [/\b(marketing|an[úu]ncios?|tr[áa]fego|redes sociais|instagram|tiktok|reels)\b/i, 'creative digital marketing agency studio analytics screen'],
  [/\b(dinheiro|lucro|receita|faturamento|roi|custo|investimento|finan[çc]as?)\b/i, 'financial growth chart modern trading desk golden lighting'],
  [/\b(design|marca|branding|identidade|ux|ui|site|landing)\b/i, 'minimalist creative design studio monitor color palette'],
  [/\b(sa[úu]de|m[ée]dico|cl[íi]nica|est[ée]tica|bem-estar|treino|academia)\b/i, 'modern bright healthcare wellness clinic professional consultation'],
  [/\b(im[óo]veis?|arquitetura|casa|apartamento|decora[çc][ãa]o|engenharia)\b/i, 'luxury contemporary architecture interior warm sunlight'],
  [/\b(restaurante|comida|gastronomia|caf[ée]|culin[áa]ria|delivery)\b/i, 'gourmet chef plating dish warm cinematic restaurant lighting'],
  [/\b(direito|advogado|jur[íi]dico|lei|contrato)\b/i, 'executive law firm library confident professional portrait'],
  [/\b(educa[çc][ãa]o|curso|aula|aprendizado|mentoria|estudo)\b/i, 'modern mentor teaching studio desk warm cinematic light'],
  [/\b(loja|ecommerce|e-commerce|produto|entrega|varejo)\b/i, 'premium ecommerce product packaging modern studio lighting'],
  [/\b(tecnologia|software|saas|sistema|c[óo]digo|app|aplicativo)\b/i, 'software engineer coding dark neon dual monitor studio'],
  [/\b(equipe|lideran[çc]a|gest[ãa]o|empresa|neg[óo]cio)\b/i, 'diverse leadership team collaborating modern boardroom']
];

function buildEnglishVisualQueryFromPt(ptText = '', fallbackRole = 'insight', idx = 0) {
  const sample = String(ptText || '');
  for (const [regex, enPrompt] of PT_TO_EN_VISUAL_MAP) {
    if (regex.test(sample)) {
      const angles = ['cinematic close up', 'wide dynamic angle', 'dramatic studio lighting', 'depth of field bokeh'];
      return `${enPrompt} ${angles[idx % angles.length]}`;
    }
  }
  if (fallbackRole === 'hook') return 'dramatic modern studio spotlight executive looking at camera';
  if (fallbackRole === 'cta') return 'minimalist dark luxury brand spotlight geometric glow';
  const genericPool = [
    'modern business strategy analytics dashboard warm lighting',
    'creative professionals collaborating glass office sunrise',
    'high tech workspace sleek laptop productivity focus',
    'upward growth visualization modern corporate studio'
  ];
  return genericPool[idx % genericPool.length];
}

function computeTargetSceneCount(targetDurationSec = 30) {
  const d = Math.max(10, Math.min(300, Number(targetDurationSec) || 30));
  if (d <= 16) return 3;
  if (d <= 24) return 4;
  if (d <= 36) return 5;
  if (d <= 52) return 6;
  if (d <= 75) return 7;
  if (d <= 105) return 8;
  if (d <= 150) return 10;
  if (d <= 215) return 12;
  return 15;
}

function isMetaInstructionOnly(sentence = '') {
  const s = sentence.trim().toLowerCase();
  if (s.length < 12) return true;
  // Filtra frases que são puramente comandos de tom/direção em vez de conteúdo do roteiro
  return /^(tom\s+|use\s+tom|crie\s+um\s+gancho|feche\s+com|finalize\s+convidando|foco\s+em\s+roi$|fa[çc]a\s+um\s+v[íi]deo)/i.test(s)
    && s.split(/\s+/).length <= 10;
}

function extractContentSegmentsFromBrief(brief = {}, extractedWebContent = '', neededInsights = 3) {
  const segments = [];

  if (Array.isArray(brief.keyPoints)) {
    brief.keyPoints.forEach(p => {
      const c = cleanText(p);
      if (c.length >= 15) segments.push(c);
    });
  }
  if (Array.isArray(brief.article?.bulletPoints)) {
    brief.article.bulletPoints.forEach(p => {
      const c = cleanText(p);
      if (c.length >= 15) segments.push(c);
    });
  }

  // Lê roteiro, instruções do usuário, descrição e conteúdo web extraído!
  const rawSources = [
    brief.script,
    brief.instruction,
    brief.description,
    brief.article?.description,
    ...(Array.isArray(brief.article?.paragraphs) ? brief.article.paragraphs.slice(0, 6) : []),
    extractedWebContent ? extractedWebContent.replace(/^FONTE WEB[^\n]*\n/gm, '') : ''
  ].filter(Boolean);

  for (const src of rawSources) {
    // Quebra por linhas/tópicos numerados ou frases completas
    const lines = String(src)
      .split(/\n+|[•●▪]\s+|\d+[.)]\s+/)
      .map(s => s.trim())
      .filter(Boolean);

    for (const line of lines) {
      const sentences = line
        .split(/(?<=[.!?])\s+/)
        .map(cleanText)
        .filter(s => s.length >= 16 && !isMetaInstructionOnly(s));
      for (const sent of sentences) {
        if (!segments.some(existing => existing.toLowerCase() === sent.toLowerCase())) {
          segments.push(sent);
        }
      }
    }
  }

  const title = cleanText(brief.title || brief.topic || brief.article?.title || 'Estratégia Inteligente');
  const contextualFallbacks = [
    `O primeiro passo para dominar ${title.toLowerCase()} é eliminar gargalos manuais que travam sua consistência diária.`,
    `Quando você aplica um método estruturado em ${title.toLowerCase()}, a produtividade cresce até 3× com total previsibilidade.`,
    `As marcas que lideram esse mercado combinam execução rápida, posicionamento claro e foco absoluto na experiência do cliente.`,
    `Padronizar cada etapa do processo reduz erros operacionais e libera tempo para decisões realmente estratégicas.`,
    `Acompanhar indicadores reais toda semana permite escalar o que funciona e cortar desperdícios imediatamente.`,
    `Com a estrutura certa, cada conteúdo publicado trabalha 24/7 fortalecendo autoridade e atraindo novas oportunidades.`
  ];

  let fIdx = 0;
  while (segments.length < neededInsights) {
    segments.push(contextualFallbacks[fIdx % contextualFallbacks.length]);
    fIdx++;
  }

  return segments.slice(0, neededInsights);
}

function summarizeHeadline(sentence = '', maxLen = 62) {
  const clean = cleanText(sentence);
  if (clean.length <= maxLen) return clean;
  const clause = clean.split(/[:;,.!?—–-]/)[0].trim();
  if (clause.length >= 14 && clause.length <= maxLen) return clause;
  const words = clean.split(/\s+/);
  let out = '';
  for (const w of words) {
    if ((out + ' ' + w).trim().length > maxLen) break;
    out = (out + ' ' + w).trim();
  }
  return out || clean.slice(0, maxLen);
}

function pickDiverseMiddleLayout(text, idx, totalMiddle, preferredCycle = null) {
  const metric = extractMetricFromText(text);
  if (metric) {
    if (Array.isArray(preferredCycle) && preferredCycle.includes('giant-number') && (idx % 2 === 0 || !preferredCycle.includes('big-stat'))) {
      return 'giant-number';
    }
    return (Array.isArray(preferredCycle) && preferredCycle.includes('stat-duo') && idx % 2 === 1) ? 'stat-duo' : 'big-stat';
  }
  if (/\b(mito|mentira|verdade|engano|cren[çc]a)\b/i.test(text)) return 'myth-vs-fact';
  if (/\b(antes|depois|antigo|erro|manual|vs\.?|versus|sem\s+|com\s+)\b/i.test(text)) return 'split-compare';
  if (/\b(passo|etapa|fase|roteiro|jornada|sequ[êe]ncia)\b/i.test(text)) return 'timeline-steps';
  if (/\b(oferta|produto|plataforma|sistema|ferramenta|plano|solu[çc][ãa]o)\b/i.test(text)) return 'feature-spotlight';
  if (/\b(painel|lateral|duas\s+colunas|assim[ée]tric)\b/i.test(text)) return 'side-panel';
  if (/\b(canto|dica|alerta|aten[çc][ãa]o|aviso|lembrete)\b/i.test(text)) return 'corner-card';
  if (/\b(p[oô]ster|poster|editorial|manifesto|colagem)\b/i.test(text)) return 'poster-collage';
  if (/\b(faixa|ticker|tend[êe]ncia|mercado\s+em\s+movimento|palavras?[-\s]?chave)\b/i.test(text)) return 'ticker-band';
  if (/\b(resumo|s[íi]ntese|conclus[ãa]o|fechamento)\b/i.test(text)) return 'bottom-sheet';

  // Rotação editorial guiada pelo slot anti-repetição (ou ciclo padrão diversificado)
  const cycle = (Array.isArray(preferredCycle) && preferredCycle.length >= 3)
    ? preferredCycle
    : ['side-panel', 'giant-number', 'numbered-pillars', 'ticker-band', 'bottom-sheet', 'metric-bars', 'poster-collage', 'timeline-steps', 'bullet-checklist', 'corner-card', 'feature-spotlight', 'quote-spotlight', 'split-compare'];
  return cycle[idx % cycle.length];
}

function buildSmartNativeBlueprint(brief = {}, extractedWebContent = '', rotationSlot = null) {
  const savedSettings = loadSettings();
  const savedBk = savedSettings.brandKit || {};
  const title = cleanText(brief.title || brief.topic || brief.article?.title || 'Estratégia Digital de Alto Impacto');
  const brandName = cleanText(brief.brandName || savedBk.name || 'Anauê Design');
  const rawHandle = cleanText(brief.brandHandle || savedBk.handle || '@anauedesign');
  const brandHandle = rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : '@anauedesign';

  const targetDur = Math.max(10, Math.min(300, Number(brief.targetDurationSec) || 30));
  const sceneCount = computeTargetSceneCount(targetDur);
  const middleCount = Math.max(1, sceneCount - 2);
  const avgSceneSec = Number((targetDur / sceneCount).toFixed(1));

  const points = extractContentSegmentsFromBrief(brief, extractedWebContent, middleCount);
  const motions = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'];

  // Cena 1: Gancho forte conectado ao tema real
  const hookHeadline = title.slice(0, 72);
  const firstHint = points[0] ? summarizeHeadline(points[0], 70).toLowerCase() : 'os pontos decisivos para destravar seus resultados';
  const hookNarration = /\?$/.test(title)
    ? `${title} Veja agora o que realmente faz diferença na prática.`
    : `${title}. Descubra agora ${firstHint}.`;

  const scenes = [
    {
      id: 1,
      role: 'hook',
      layout: 'hero-broll',
      badge: 'DESTAQUE',
      headline: hookHeadline,
      narration: hookNarration,
      visualQuery: buildEnglishVisualQueryFromPt(`${title} ${brief.instruction || ''}`, 'hook', 0),
      visualMode: 'auto',
      cameraMotion: 'zoom-in',
      durationSec: Math.max(3.2, Math.min(6.5, Number((avgSceneSec * 0.9).toFixed(1))))
    }
  ];

  for (let i = 0; i < middleCount; i++) {
    const pt = points[i];
    const layout = pickDiverseMiddleLayout(pt, i, middleCount, rotationSlot?.preferredMiddleLayouts);
    const numTag = String(i + 1).padStart(2, '0');
    const headline = summarizeHeadline(pt, 64);

    scenes.push({
      id: i + 2,
      role: 'insight',
      layout,
      badge: `PONTO ${numTag}`,
      headline,
      narration: pt,
      visualQuery: buildEnglishVisualQueryFromPt(`${pt} ${title}`, 'insight', i + 1),
      visualMode: 'auto',
      cameraMotion: motions[(i + 1) % motions.length],
      durationSec: avgSceneSec
    });
  }

  // Última Cena: CTA comercial personalizado
  let ctaButton = 'Comece Agora';
  let ctaHeadline = `Salve e siga ${brandHandle}`;
  let ctaNarration = `Gostou desse conteúdo? Salve este vídeo para aplicar hoje mesmo e siga ${brandName} para mais estratégias práticas.`;

  const instrLower = String(brief.instruction || '').toLowerCase();
  if (instrLower.includes('comente') || instrLower.includes('comentar')) {
    ctaButton = 'Comente Aqui';
    ctaHeadline = `Comente e siga ${brandHandle}`;
    ctaNarration = `Deixe seu comentário abaixo com a sua dúvida e siga ${brandName} para acompanhar os próximos conteúdos.`;
  } else if (instrLower.includes('link na bio') || instrLower.includes('clique') || instrLower.includes('teste') || instrLower.includes('agende')) {
    ctaButton = 'Acesse o Link na Bio';
    ctaHeadline = `Fale com ${brandName} agora`;
    ctaNarration = `Quer aplicar isso na sua operação? Toque no link da bio de ${brandName} e dê o próximo passo agora mesmo.`;
  } else if (instrLower.includes('compartilh')) {
    ctaButton = 'Compartilhe Agora';
    ctaHeadline = `Envie para sua equipe`;
    ctaNarration = `Compartilhe este vídeo com quem precisa ver isso hoje e siga ${brandName}.`;
  }

  scenes.push({
    id: scenes.length + 1,
    role: 'cta',
    layout: 'cta-endcard',
    layoutData: {
      ctaButton,
      ctaSub: `${brandHandle} · ${brandName}`
    },
    badge: brandName.toUpperCase().slice(0, 22),
    headline: ctaHeadline,
    narration: ctaNarration,
    visualQuery: buildEnglishVisualQueryFromPt(title, 'cta', scenes.length),
    visualMode: 'auto',
    cameraMotion: 'zoom-in',
    durationSec: Math.max(3.5, Math.min(6.0, Number((avgSceneSec * 0.9).toFixed(1))))
  });

  const explicitCaptionStyle = brief.captionStyle && brief.captionStyle !== 'auto';
  const explicitCardTheme = brief.cardTheme && brief.cardTheme !== 'auto';
  const explicitColorGrade = brief.colorGrade && brief.colorGrade !== 'auto';
  const explicitTransition = brief.transition && brief.transition !== 'auto';

  const resolvedVisualMeta = rotationSlot
    ? {
        captionStyle: explicitCaptionStyle ? brief.captionStyle : rotationSlot.captionStyle,
        cardTheme: explicitCardTheme ? brief.cardTheme : rotationSlot.cardTheme,
        colorGrade: explicitColorGrade ? brief.colorGrade : rotationSlot.colorGrade,
        transition: explicitTransition ? brief.transition : rotationSlot.transition,
        pace: (brief.pace && brief.pace !== 'auto') ? brief.pace : rotationSlot.pace,
        visualIdentitySlot: (!explicitCaptionStyle && !explicitCardTheme) ? rotationSlot.slot : null,
        visualIdentityMode: (!explicitCaptionStyle && !explicitCardTheme) ? rotationSlot.mode : null,
        visualIdentityLabel: (!explicitCaptionStyle && !explicitCardTheme) ? rotationSlot.label : null
      }
    : {};

  return sanitizeBlueprint(
    {
      projectTitle: title,
      targetDurationSec: targetDur,
      ...resolvedVisualMeta,
      scenes,
      directorEngine: 'native-director',
      directorNotes: `Blueprint estruturado em ${scenes.length} cenas (~${targetDur}s) com variação dinâmica de arquétipos visuais a partir do seu briefing.`
    },
    brief,
    savedSettings
  );
}

module.exports = {
  computeTargetSceneCount,
  buildEnglishVisualQueryFromPt,
  buildSmartNativeBlueprint
};
