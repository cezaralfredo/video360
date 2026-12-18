const {
  VIDEO_FORMATS,
  resolveScaledFormatSpec,
  CAPTION_STYLES,
  STYLE_THEMES,
  COLOR_GRADES,
  resolveColorGradeSpec,
  SCENE_LAYOUTS,
  CARD_THEMES,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES,
  VOICE_CATALOG,
  BRIEFING_PRESETS
} = require('../contracts/designTokens');
const {
  cleanText,
  sanitizeBlueprint,
  mergeBlueprintPreservingAssets,
  areBlueprintsEqual
} = require('../contracts/blueprint.schema');
const { loadSettings } = require('../config/settingsStore');
const { resolveJevConfig, isJevActive, evaluateBlueprintWithJev } = require('./jevDecider');
const {
  resolveLlmCredentials,
  callDirectorLlm,
  testDirectorLlmConnection,
  extractContextFromUrlsInBrief
} = require('./providers/llmClient');
const { computeTargetSceneCount, buildSmartNativeBlueprint } = require('./nativeDirector');
const { applyDeterministicCommands } = require('./commandParser');
const {
  VISUAL_ROTATION_SEQUENCE,
  classifyProjectVisualMode,
  pickNextVisualRotationSlot
} = require('./visualRotation');

/**
 * Agente Diretor de Vídeo IA (Video360 Studio v2.6)
 * - Criação de Video Blueprint JSON respeitando 100% das escolhas explícitas do usuário.
 * - Fallback Nativo Inteligente que lê de verdade o briefing/roteiro/URLs e escala duração/cenas.
 * - Chat Copiloto Híbrido: combina reescrita criativa via LLM (preservando uploads/assets) + parser determinístico em PT-BR.
 */

async function directVideoBlueprint(brief = {}, llmOptions = {}) {
  const savedSettings = loadSettings();
  const targetDur = Math.max(10, Math.min(300, Number(brief.targetDurationSec) || 30));
  const sceneCount = computeTargetSceneCount(targetDur);
  const avgSceneSec = Number((targetDur / sceneCount).toFixed(1));
  const targetWordsPerScene = Math.max(9, Math.round(avgSceneSec * 2.4));
  const minChars = Math.max(42, Math.round(targetWordsPerScene * 4.5));
  const maxChars = Math.max(95, Math.round(targetWordsPerScene * 7.2));

  const extractedWebContent = await extractContextFromUrlsInBrief(
    `${brief.instruction || ''} ${brief.script || ''} ${brief.sourceUrl || ''}`
  );

  // Sequência Anti-Repetição Visual (15 identidades alternando estritamente COM FUNDO <-> SEM FUNDO)
  const rotationSlot = pickNextVisualRotationSlot();
  const hasExplicitCaptionStyle = Boolean(brief.captionStyle && brief.captionStyle !== 'auto');
  const hasExplicitCardTheme = Boolean(brief.cardTheme && brief.cardTheme !== 'auto');
  const hasExplicitColorGrade = Boolean(brief.colorGrade && brief.colorGrade !== 'auto');
  const hasExplicitTransition = Boolean(brief.transition && brief.transition !== 'auto');
  const hasExplicitPace = Boolean(brief.pace && brief.pace !== 'auto');

  const resolvedCaptionStyle = hasExplicitCaptionStyle ? brief.captionStyle : rotationSlot.captionStyle;
  const resolvedCardTheme = hasExplicitCardTheme ? brief.cardTheme : rotationSlot.cardTheme;
  const resolvedColorGrade = hasExplicitColorGrade ? brief.colorGrade : rotationSlot.colorGrade;
  const resolvedTransition = hasExplicitTransition ? brief.transition : rotationSlot.transition;
  const resolvedPace = hasExplicitPace ? brief.pace : rotationSlot.pace;
  const resolvedMode = classifyProjectVisualMode({ cardTheme: resolvedCardTheme, captionStyle: resolvedCaptionStyle });
  const usedRotationIdentity = !hasExplicitCaptionStyle && !hasExplicitCardTheme;
  const resolvedIdentityLabel = usedRotationIdentity
    ? rotationSlot.label
    : (resolvedMode === 'frameless' ? 'Sem Fundo · Customizado' : 'Com Fundo · Customizado');

  const validStyleIds = CAPTION_STYLES.map(s => s.id).join(' | ');
  const validGradeIds = COLOR_GRADES.map(g => g.id).join(' | ');
  const validCardThemeIds = CARD_THEMES.filter(c => c.id !== 'auto').map(c => c.id).join(' | ');
  const validLayoutIds = SCENE_LAYOUTS.map(l => l.id).join(' | ');
  const validTransIds = TRANSITION_STYLES.map(t => t.id).join(' | ');

  const systemPrompt = `Você é um Diretor de Vídeo Sênior e Roteirista de Alta Retenção (Reels, TikTok, Shorts e LinkedIn/YouTube).
Sua missão é transformar o briefing abaixo em um Video Blueprint JSON impecável, com ritmo cinematográfico, gancho irresistível nos primeiros 3 segundos e narração natural em Português do Brasil (pt-BR).

REGRAS ESTRITAS:
- Se houver "extractedWebContent" (texto extraído de URL fornecida pelo usuário), use os fatos, serviços e diferenciais reais dessa página como base principal do roteiro.
- Respeite fielmente todas as instruções, tom e pontos pedidos em "instruction" e "script".
- DURAÇÃO TOTAL ALVO DO VÍDEO: aproximadamente ${targetDur} segundos (~${avgSceneSec}s por cena).
- Crie exatamente ${sceneCount} cenas (Cena 1: hook forte; Cenas intermediárias: insights concretos; Cena ${sceneCount}: CTA engajador).
- Cada "headline" deve ser curta e impactante (máx 65 caracteres, sem markdown).
- Cada "narration" deve ser natural para locução em voz alta (~${targetWordsPerScene} palavras, entre ${minChars} e ${maxChars} caracteres, sem emojis e sem links).
- DIREÇÃO VISUAL LITERAL POR CENA ("visualQuery"):
  * Escreva em INGLÊS (8 a 16 palavras) descrevendo uma CENA FÍSICA, HUMANA E CONCRETA que traduza literalmente o que está sendo dito na "headline" e "narration" daquela cena.
  * PROIBIDO metáforas abstratas genéricas ("glowing data grid", "light beam", "abstract network", "floating neon shapes", "ascending glowing steps").
  * SEMPRE especifique: [Sujeito real ou objeto concreto] + [Ação exata ligada à narração] + [Ambiente real] + [Enquadramento/clima]. Ex.: se a cena fala de "93% das decisões começam numa busca", use "person typing on laptop searching online at modern desk, focused expression, warm screen light, realistic candid photo"; se fala de "feed bagunçado vs site organizado", use "creative professional organizing sleek portfolio layout on wide studio monitor, clean desk, realistic photography".
  * Zero texto, letras, números ou logotipos desenhados na imagem (a tipografia será sobreposta pelo motor de vídeo).
- DESIGN DOS CARDS CENTRAIS ("cardTheme") E IDENTIDADE ANTI-REPETIÇÃO:
  * Este vídeo recebeu a identidade visual atribuída em "assignedVisualIdentity" (alternância estrita COM FUNDO ↔ SEM FUNDO entre criações consecutivas).
  * Respeite "requestedCardTheme", "requestedCaptionStyle", "requestedColorGrade" e "requestedTransition" e priorize os arquétipos listados em "assignedVisualIdentity.preferredMiddleLayouts", evitando repetir a mesma sequência de layouts de "avoidRecentMiddleLayouts".
  * Sistemas disponíveis — Com superfície: "glass-dark", "neo-brutal", "minimal-borderless", "apple-frosted", "cyber-hud", "warm-editorial". 100% SEM FUNDO / TRANSPARENTES: "outline-only" (somente contorno), "type-only" (somente fonte), "accent-line" (somente linha lateral), "underline-clean" (somente sublinhado).
- ARQUÉTIPOS VISUAIS POR CENA ("layout" + "layoutData") — REGRA ANTI-REPETIÇÃO: NUNCA repita o mesmo layout em cenas consecutivas e use ao menos 4 arquétipos diferentes nas cenas centrais! Escolha o formato ideal para cada argumento:
  * Cena 1 (hook): use "hero-broll".
  * Cenas intermediárias — escolha conforme o conteúdo:
    - "big-stat": 1 número/métrica gigante, layoutData: { "statValue": "+68%", "statLabel": "Rótulo curto", "statProgress": 85 }
    - "stat-duo": comparação de 2 números lado a lado, layoutData: { "leftValue": "93%", "leftLabel": "Lado A", "rightValue": "7%", "rightLabel": "Lado B", "dividerText": "VS" }
    - "myth-vs-fact": quebrar crença falsa vs realidade, layoutData: { "mythLabel": "MITO", "mythText": "Crença falsa curta", "factLabel": "VERDADE", "factText": "Fato real curto" }
    - "metric-bars": gráfico de 3 barras comparativas animadas, layoutData: { "bars": [{"label": "Item A", "value": "94%", "pct": 94}, {"label": "Item B", "value": "76%", "pct": 76}, {"label": "Item C", "value": "22%", "pct": 22}] }
    - "numbered-pillars": grade modular de 3 pilares numerados (quebra listas verticais), layoutData: { "pillars": [{"num": "01", "title": "Pilar 1", "desc": "Resumo curto"}, {"num": "02", "title": "Pilar 2", "desc": "Resumo curto"}, {"num": "03", "title": "Pilar 3", "desc": "Resumo curto"}] }
    - "bullet-checklist": checklist de benefícios/itens, layoutData: { "bullets": ["Item 1", "Item 2", "Item 3"] }
    - "timeline-steps": etapas em sequência/roadmap, layoutData: { "steps": ["Passo 1", "Passo 2", "Passo 3"] }
    - "feature-spotlight": destaque de produto/oferta/diferencial, layoutData: { "featureTag": "DIFERENCIAL", "featureTitle": "Título curto", "featureHighlight": "10× PRO", "featureDesc": "Resumo curto" }
    - "split-compare": Antes vs Depois / Dor vs Solução, layoutData: { "beforeLabel": "ANTES", "beforeText": "Dor curta", "afterLabel": "DEPOIS", "afterText": "Solução curta" }
    - "quote-spotlight": citação de autoridade, layoutData: { "quoteAuthor": "Nome/Marca" }
    - "side-panel": painel vertical ancorado numa lateral (alterna esquerda/direita), metade do B-roll aberta, layoutData: { "sideTag": "PAINEL", "side": "auto", "sidePoints": ["Ponto 1 curto", "Ponto 2 curto", "Ponto 3 curto"] }
    - "bottom-sheet": painel editorial que sobe da base (topo da cena limpo), layoutData: { "sheetTag": "DESTAQUE", "sheetStat": "3×", "sheetSub": "Frase curta de apoio (até 110 chars)" }
    - "corner-card": cartão compacto fixado no canto superior (alterna esquerda/direita), layoutData: { "cornerTag": "DICA", "cornerHighlight": "10× PRO", "cornerPosition": "auto" }
    - "giant-number": métrica gigante em tipografia vazada no fundo (topo/direita) + manchete ancorada no rodapé esquerdo, layoutData: { "numberValue": "+68%", "numberLabel": "Rótulo curto" }
    - "poster-collage": pôster editorial full-bleed com manchete gigante no topo esquerdo e colagem de itens numerados no rodapé direito, layoutData: { "posterKicker": "EDITORIAL", "posterItems": ["Item 1 curto", "Item 2 curto", "Item 3 curto"] }
    - "ticker-band": faixa horizontal inclinada com palavras-chave em movimento cruzando a cena + manchete no topo esquerdo e frase de apoio na base, layoutData: { "tickerWords": ["EFICIÊNCIA", "ESCALA", "IA"], "tickerSub": "Frase curta de apoio" }
    - "hero-broll": cena cinematográfica limpa sem card central.
  * VARIAÇÃO ESPACIAL OBRIGATÓRIA: além de trocar o layout, alterne a ÂNCORA ESPACIAL das cenas (lateral, base, canto superior, topo/fundo monumental, faixa inclinada, pôster full-bleed). Nunca use 3 cenas seguidas centralizadas no meio do quadro — privilegie side-panel, bottom-sheet, corner-card, giant-number, poster-collage e ticker-band para quebrar a monotonia visual.
  * Última cena (cta): use "cta-endcard" com layoutData: { "ctaButton": "Texto curto do botão", "ctaSub": "Ação complementar curta" }.
- Responda EXCLUSIVAMENTE com um objeto JSON válido seguindo o schema:
{
  "projectTitle": "Título do projeto",
  "formats": ["9:16"],
  "captionStyle": "${validStyleIds}",
  "colorGrade": "${validGradeIds}",
  "cardTheme": "${validCardThemeIds}",
  "transition": "${validTransIds}",
  "pace": "fast | dynamic | calm",
  "scenes": [
    {
      "role": "hook | insight | cta",
      "layout": "${validLayoutIds}",
      "layoutData": {},
      "badge": "TAG CURTA",
      "headline": "Manchete na tela",
      "narration": "Texto falado pela locução",
      "visualQuery": "concrete literal physical scene in English matching headline and narration (8-16 words, zero text)",
      "cameraMotion": "zoom-in | zoom-out | pan-left | pan-right",
      "durationSec": ${avgSceneSec}
    }
  ],
  "directorNotes": "Explicação breve das escolhas criativas do diretor."
}`;

  const userPrompt = JSON.stringify({
    title: brief.title || brief.article?.title || brief.topic || '',
    instruction: brief.instruction || brief.topic || '',
    extractedWebContent: extractedWebContent || undefined,
    description: brief.description || brief.article?.description || '',
    keyPoints: brief.keyPoints || brief.article?.bulletPoints || [],
    script: brief.script || '',
    brandName: brief.brandName || savedSettings.brandKit?.name || 'Anauê Design',
    brandHandle: brief.brandHandle || savedSettings.brandKit?.handle || '@anauedesign',
    requestedFormats: brief.formats || ['9:16'],
    requestedCaptionStyle: resolvedCaptionStyle,
    requestedCaptionMode: brief.captionMode || 'karaoke',
    requestedTransition: resolvedTransition,
    requestedColorGrade: resolvedColorGrade,
    requestedCardTheme: resolvedCardTheme,
    requestedPace: resolvedPace,
    requestedMusicMood: brief.musicMood || 'corporate-modern',
    requestedMediaStrategy: brief.mediaStrategy || 'smart',
    assignedVisualIdentity: {
      slot: rotationSlot.slot,
      totalIdentities: rotationSlot.totalIdentities,
      mode: resolvedMode,
      label: resolvedIdentityLabel,
      preferredMiddleLayouts: rotationSlot.preferredMiddleLayouts,
      previousVideoMode: rotationSlot.previousMode || 'none',
      avoidRecentMiddleLayouts: rotationSlot.lastMiddleLayouts || []
    },
    targetDurationSec: targetDur,
    targetScenesCount: sceneCount,
    goal: brief.goal || 'autoridade, retenção e conversão'
  }, null, 2);

  const llmResult = await callDirectorLlm(systemPrompt, userPrompt, llmOptions);
  let bp;

  if (llmResult?.parsed && Array.isArray(llmResult.parsed.scenes) && llmResult.parsed.scenes.length >= 2) {
    // Escolhas explícitas do usuário prevalecem; quando 'auto'/omitido, aplica a identidade alternada COM FUNDO <-> SEM FUNDO!
    const mergedFromUser = {
      ...llmResult.parsed,
      targetDurationSec: targetDur,
      formats: Array.isArray(brief.formats) && brief.formats.length > 0 ? brief.formats : llmResult.parsed.formats,
      captionStyle: resolvedCaptionStyle,
      captionMode: brief.captionMode || llmResult.parsed.captionMode,
      transition: resolvedTransition,
      colorGrade: resolvedColorGrade,
      cardTheme: resolvedCardTheme,
      pace: hasExplicitPace ? brief.pace : (rotationSlot.pace || llmResult.parsed.pace),
      visualIdentitySlot: usedRotationIdentity ? rotationSlot.slot : null,
      visualIdentityMode: resolvedMode,
      visualIdentityLabel: resolvedIdentityLabel,
      renderEngine: brief.renderEngine || llmResult.parsed.renderEngine,
      mediaStrategy: brief.mediaStrategy || llmResult.parsed.mediaStrategy,
      directorEngine: llmResult.engine,
      audio: {
        ...(llmResult.parsed.audio || {}),
        voice: brief.voice || llmResult.parsed.audio?.voice,
        voiceProvider: brief.voiceProvider || llmResult.parsed.audio?.voiceProvider,
        speed: brief.speed !== undefined ? Number(brief.speed) : llmResult.parsed.audio?.speed,
        musicMood: brief.musicMood !== undefined ? brief.musicMood : llmResult.parsed.audio?.musicMood,
        musicVolume: brief.musicVolume !== undefined ? Number(brief.musicVolume) : 0.24,
        sfxEnabled: brief.sfxEnabled !== undefined ? Boolean(brief.sfxEnabled) : true
      }
    };
    bp = sanitizeBlueprint(mergedFromUser, brief, savedSettings);
  } else {
    bp = buildSmartNativeBlueprint(brief, extractedWebContent, rotationSlot);
    bp.visualIdentityMode = resolvedMode;
    bp.visualIdentityLabel = resolvedIdentityLabel;
    if (usedRotationIdentity) bp.visualIdentitySlot = rotationSlot.slot;
  }

  if (usedRotationIdentity) {
    const modeTag = `🎨 Identidade #${rotationSlot.slot}/${rotationSlot.totalIdentities} (${rotationSlot.label})`;
    if (!String(bp.directorNotes || '').includes(`#${rotationSlot.slot}/`)) {
      bp.directorNotes = `${bp.directorNotes || ''} [${modeTag}]`.trim();
    }
  }

  // Camada opcional Jev System 1 (auditoria rápida de Gancho e Estilo)
  if (isJevActive()) {
    const jevCfg = resolveJevConfig();
    const audit = await evaluateBlueprintWithJev(bp, brief);
    if (audit) {
      if (jevCfg.autoStyleDirection) {
        if ((!brief.captionStyle || brief.captionStyle === 'auto') && audit.recommendedCaptionStyle) {
          const recIsFrameless = Boolean(STYLE_THEMES[audit.recommendedCaptionStyle]?.noBox);
          const curIsFrameless = bp.visualIdentityMode === 'frameless';
          // Só aplica sugestão do Jev se preservar a alternância COM FUNDO <-> SEM FUNDO
          if (recIsFrameless === curIsFrameless) {
            bp.captionStyle = audit.recommendedCaptionStyle;
          }
        }
        if (bp.scenes?.[0] && audit.openingCameraMotion) {
          bp.scenes[0].cameraMotion = audit.openingCameraMotion;
        }
      }

      if (jevCfg.hookQualityGate && audit.needsHookPolish && bp.directorEngine !== 'native-director' && bp.scenes?.[0]) {
        const polishRes = await callDirectorLlm(
          'Você é um especialista em ganchos virais para vídeos curtos (3 primeiros segundos). Reescreva APENAS a Cena 1 para maximizar curiosidade, impacto e retenção. Responda exclusivamente em JSON: {"headline":"máx 65 chars","narration":"90 a 160 chars natural em pt-BR"}',
          `Título: ${bp.projectTitle}\nCena 1 atual:\nHeadline: ${bp.scenes[0].headline}\nNarração: ${bp.scenes[0].narration}`,
          llmOptions
        );
        if (polishRes?.parsed?.headline && polishRes?.parsed?.narration) {
          bp.scenes[0].headline = cleanText(polishRes.parsed.headline).slice(0, 75);
          bp.scenes[0].narration = cleanText(polishRes.parsed.narration);
          audit.autoPolished = true;
          audit.status = 'auto_polished';
        }
      }

      bp.jevAudit = audit;
      const polishNote = audit.autoPolished ? ' · Cena 1 otimizada automaticamente!' : '';
      bp.directorNotes = `${bp.directorNotes || ''} [⚡ Jev System 1 (${audit.latencyMs}ms): Gancho ${audit.hookScore}/10 · CTA ${audit.ctaScore}/10${polishNote}]`.trim();
    }
  }

  return bp;
}

async function reviseVideoBlueprint(currentBlueprint, instruction, llmOptions = {}) {
  const savedSettings = loadSettings();
  const rawInstr = String(instruction || '').trim();
  if (!rawInstr) {
    return { blueprint: currentBlueprint, reply: 'Nenhuma instrução informada.', engine: 'none' };
  }

  // 1. Tenta revisão criativa completa via LLM (quando disponível), preservando todos os assets do usuário!
  const creds = resolveLlmCredentials(llmOptions);
  if (creds) {
    const validStyles = CAPTION_STYLES.map(s => s.id).join('", "');
    const validLayouts = SCENE_LAYOUTS.map(l => l.id).join('", "');
    const validGrades = COLOR_GRADES.map(g => g.id).join('", "');
    const validCardThemes = CARD_THEMES.map(c => c.id).join('", "');
    const validTrans = TRANSITION_STYLES.map(t => t.id).join('", "');

    const systemPrompt = `Você é o Agente Diretor do Video360 Studio. O usuário quer editar um Video Blueprint JSON existente.
Aplique EXATAMENTE todas as alterações solicitadas pelo usuário mantendo os demais campos e cenas intactos.
- Formatos aceitos em "formats": ["9:16", "16:9", "4:5", "1:1"]
- Estilos aceitos em "captionStyle": "${validStyles}"
- Modos de legenda em "captionMode": "karaoke", "block", "none"
- Arquétipos visuais por cena em "layout": "${validLayouts}" (com "layoutData" correspondente)
- Design dos cards centrais em "cardTheme": "${validCardThemes}"
- Color grading em "colorGrade": "${validGrades}"
- Transições em "transition": "${validTrans}"
- Estratégia de mídia em "mediaStrategy": "smart", "photo-ai-25d", "ai-only", "video-first"
- Motor de render em "renderEngine": "remotion", "ffmpeg"
- Vozes em "audio.voice": "pt-BR-AntonioNeural", "pt-BR-FranciscaNeural", "pt-BR-ThalitaMultilingualNeural", "onyx", "nova", "alloy"

Responda EXCLUSIVAMENTE em JSON válido:
{
  "directorReply": "Explicação curta e amigável em português do que foi alterado.",
  "blueprint": { ...objeto blueprint completo atualizado... }
}`;

    const userPrompt = `INSTRUÇÃO DO USUÁRIO:\n"${rawInstr}"\n\nBLUEPRINT ATUAL:\n${JSON.stringify(currentBlueprint, null, 2)}`;
    const llmResult = await callDirectorLlm(systemPrompt, userPrompt, llmOptions);

    if (llmResult?.parsed?.blueprint) {
      let merged = mergeBlueprintPreservingAssets(currentBlueprint, llmResult.parsed.blueprint, savedSettings);
      // Garantia extra: aplica comandos determinísticos explícitos (ex: voz, formato, LUT, remoção) caso a LLM tenha esquecido uma flag técnica
      const postCmd = applyDeterministicCommands(merged, rawInstr);
      if (postCmd.changed) {
        merged = mergeBlueprintPreservingAssets(merged, postCmd.blueprint, savedSettings);
      }
      merged.directorEngine = llmResult.engine;
      return {
        blueprint: merged,
        reply: llmResult.parsed.directorReply || (postCmd.changed ? `Alterações aplicadas: ${postCmd.changes.join(', ')}.` : 'Alterações aplicadas ao roteiro de direção!'),
        engine: llmResult.engine
      };
    }
  }

  // 2. Motor Determinístico Local em Português (instantâneo e funciona 100% offline/sem chave LLM!)
  const det = applyDeterministicCommands(currentBlueprint, rawInstr);
  if (det.changed) {
    const finalBp = mergeBlueprintPreservingAssets(currentBlueprint, det.blueprint, savedSettings);
    finalBp.directorEngine = 'native-command-parser';
    finalBp.directorNotes = `Revisão aplicada: ${det.changes.join('; ')}.`;
    return {
      blueprint: finalBp,
      reply: `Pronto! Apliquei no seu vídeo: ${det.changes.join(', ')}.`,
      engine: 'native-command-parser'
    };
  }

  // 3. Se foi pedido livre de reescrita de gancho/texto sem chave LLM configurada, melhora o gancho nativamente
  if (/\b(gancho|abertura|impactante|provocativ|curios|melhor\w+|reescrev\w+)\b/i.test(rawInstr) && currentBlueprint.scenes?.[0]) {
    const copy = JSON.parse(JSON.stringify(currentBlueprint));
    const title = copy.projectTitle || 'esse método';
    copy.scenes[0].badge = 'ATENÇÃO';
    copy.scenes[0].headline = `O erro silencioso que trava ${title.slice(0, 38)}`;
    copy.scenes[0].narration = `Quase todo mundo ignora esse detalhe em ${title}, mas é exatamente aqui que os maiores resultados acontecem. Veja como corrigir agora.`;
    const finalBp = mergeBlueprintPreservingAssets(currentBlueprint, copy, savedSettings);
    return {
      blueprint: finalBp,
      reply: 'Reescrevi a Cena 1 com um gancho de alta retenção! (Dica: configure uma chave LLM em ⚙️ Configurações para reescritas livres ilimitadas).',
      engine: 'native-director'
    };
  }

  return {
    blueprint: currentBlueprint,
    reply: 'Para comandos diretos sem LLM, você pode pedir: "adicione 16:9", "mude estilo para Neon Tech", "voz Francisca", "LUT Kodak 35mm", "coloque KPI na cena 2", "adicione uma cena sobre X" ou "remova a cena 3". Para reescritas abertas de roteiro, configure sua chave LLM em ⚙️ Configurações!',
    engine: 'native-director'
  };
}

module.exports = {
  VIDEO_FORMATS,
  resolveScaledFormatSpec,
  CAPTION_STYLES,
  STYLE_THEMES,
  COLOR_GRADES,
  resolveColorGradeSpec,
  SCENE_LAYOUTS,
  CARD_THEMES,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES,
  VOICE_CATALOG,
  BRIEFING_PRESETS,
  VISUAL_ROTATION_SEQUENCE,
  classifyProjectVisualMode,
  pickNextVisualRotationSlot,
  areBlueprintsEqual,
  callDirectorLlm,
  directVideoBlueprint,
  reviseVideoBlueprint,
  sanitizeBlueprint,
  mergeBlueprintPreservingAssets,
  resolveLlmCredentials,
  testDirectorLlmConnection
};
