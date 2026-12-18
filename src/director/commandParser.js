const { cleanText } = require('../contracts/blueprint.schema');
const { buildEnglishVisualQueryFromPt } = require('./nativeDirector');

/**
 * Interpretador Determinístico de Comandos em Português do Chat Diretor (Video360 Studio v2.6).
 * Garante que comandos de formato, estilo, LUT, transição, voz, velocidade, volume, layouts,
 * adição/remoção/reordenação de cenas, edição de manchetes/falas/CTA e marca funcionem 100% das vezes
 * (mesmo sem LLM configurada, ou como pós-garantia sobre o retorno da LLM).
 */

function extractQuotedText(str = '') {
  const m = String(str).match(/["“”'‘’]([^"“”'‘’]{1,220})["“”'‘’]/);
  if (m) return m[1].trim();
  const afterColon = String(str).match(/(?:\bpara\b|:)\s+(.+)$/i);
  return afterColon ? afterColon[1].replace(/[.]+$/, '').trim() : '';
}

function applyDeterministicCommands(currentBlueprint = {}, rawInstruction = '') {
  const instruction = String(rawInstruction || '').trim();
  const lower = instruction.toLowerCase();
  const bp = JSON.parse(JSON.stringify(currentBlueprint));
  bp.audio = bp.audio || {};
  bp.brand = bp.brand || {};
  bp.scenes = Array.isArray(bp.scenes) ? bp.scenes : [];

  const changes = [];

  // 1. FORMATOS (9:16, 16:9, 4:5, 1:1)
  if (/\b(todos\s+os?\s+formatos|4\s+formatos)\b/i.test(lower)) {
    bp.formats = ['9:16', '16:9', '4:5', '1:1'];
    changes.push('ativados todos os 4 formatos (9:16, 16:9, 4:5, 1:1)');
  } else {
    const mentionedFormats = [];
    if (/\b(9[:x]16|reels|tiktok|shorts|vertical)\b/i.test(lower)) mentionedFormats.push('9:16');
    if (/\b(16[:x]9|youtube|horizontal|widescreen)\b/i.test(lower)) mentionedFormats.push('16:9');
    if (/\b(4[:x]5|retrato|feed\s+instagram)\b/i.test(lower)) mentionedFormats.push('4:5');
    if (/\b(1[:x]1|quadrado)\b/i.test(lower)) mentionedFormats.push('1:1');

    if (mentionedFormats.length > 0) {
      if (/\b(remov|tir|desativ|sem\s+formato)\w*/i.test(lower)) {
        const remaining = (bp.formats || ['9:16']).filter(f => !mentionedFormats.includes(f));
        bp.formats = remaining.length > 0 ? remaining : ['9:16'];
        changes.push(`formatos ajustados para ${bp.formats.join(', ')}`);
      } else if (/\b(adicion|inclu|tamb[ée]m|junto)\w*/i.test(lower)) {
        bp.formats = [...new Set([...(bp.formats || ['9:16']), ...mentionedFormats])];
        changes.push(`formatos ampliados para ${bp.formats.join(', ')}`);
      } else if (/\b(formato|mude|troque|apenas|s[óo]\s+)\b/i.test(lower) || mentionedFormats.length >= 1) {
        bp.formats = [...new Set(mentionedFormats)];
        changes.push(`formato definido para ${bp.formats.join(', ')}`);
      }
    }
  }

  // 2. ESTILOS VISUAIS & LEGENDAS (13 estilos: 8 com caixa + 5 flutuantes sem fundo)
  if (/\b(limpo\s+contorno|clean\s+outline|sem\s+fundo\s+amarelo|legenda\s+sem\s+fundo|sem\s+caixa|flutuante\s+limp)\b/i.test(lower)) {
    bp.captionStyle = 'clean-outline';
    changes.push('estilo Limpo Contorno (Sem Fundo)');
  } else if (/\b(pop\s+colorido|pop\s+color|sem\s+fundo\s+verde|capcut\s+sem\s+fundo)\b/i.test(lower)) {
    bp.captionStyle = 'pop-color';
    changes.push('estilo Pop Colorido (Sem Fundo)');
  } else if (/\b(editorial\s+flutuante|serif\s+float|serifado\s+sem\s+fundo|luxo\s+sem\s+fundo)\b/i.test(lower)) {
    bp.captionStyle = 'serif-float';
    changes.push('estilo Editorial Flutuante (Sem Fundo)');
  } else if (/\b(neon\s+glow|neon\s+sem\s+fundo|ciano\s+sem\s+fundo)\b/i.test(lower)) {
    bp.captionStyle = 'neon-glow';
    changes.push('estilo Neon Glow (Sem Fundo)');
  } else if (/\b(legenda\s+cinema|cinema\s+clean|cinema\s+sem\s+fundo|netflix|streaming)\b/i.test(lower)) {
    bp.captionStyle = 'cinema-clean';
    changes.push('estilo Legenda Cinema (Sem Fundo)');
  } else if (/\b(hormozi|impacto?\s+amarelo)\b/i.test(lower)) {
    bp.captionStyle = 'hormozi-bold';
    changes.push('estilo Hormozi Impact');
  } else if (/\b(neon|cyber|saas\s+neon|roxo)\b/i.test(lower) && !/\b(lut|color|cor\s+de\s+fundo|wipe\s+neon)\b/i.test(lower)) {
    bp.captionStyle = 'neon-cyber';
    changes.push('estilo Neon Tech / SaaS');
  } else if (/\b(minimal|apple|keynote)\b/i.test(lower)) {
    bp.captionStyle = 'minimal-apple';
    changes.push('estilo Minimal Keynote');
  } else if (/\b(cinema\s+editorial|legenda\s+de\s+cinema|cinema\s+sub)\b/i.test(lower)) {
    bp.captionStyle = 'cinema-sub';
    changes.push('estilo Cinema Editorial');
  } else if (/\b(luxo|luxury|dourado|playfair|serif)\b/i.test(lower) && !/\b(lut|grading)\b/i.test(lower)) {
    bp.captionStyle = 'luxury-gold';
    changes.push('estilo Editorial Luxo');
  } else if (/\b(breaking|news|jornal|plant[ãa]o|alerta\s+vermelho)\b/i.test(lower)) {
    bp.captionStyle = 'news-alert';
    changes.push('estilo Breaking News');
  } else if (/\b(gancho\s+viral|viral\s+hook|ciano\s+central)\b/i.test(lower)) {
    bp.captionStyle = 'viral-hook';
    changes.push('estilo Gancho Viral');
  } else if (/\b(editorial\s+dark|editorial\s+clean|estilo\s+editorial|estilo\s+clean)\b/i.test(lower)) {
    bp.captionStyle = 'editorial-clean';
    changes.push('estilo Editorial Dark');
  }

  // 3. MODO DE LEGENDA (karaoke, block, none)
  if (/\b(sem\s+legendas?|tirar\s+legendas?|remover\s+legendas?|ocultar\s+legendas?)\b/i.test(lower)) {
    bp.captionMode = 'none';
    changes.push('legendas desativadas');
  } else if (/\b(karaok[êe]|palavra\s+por\s+palavra)\b/i.test(lower)) {
    bp.captionMode = 'karaoke';
    changes.push('modo legenda Karaokê palavra-por-palavra');
  } else if (/\b(legenda\s+em\s+blocos?|blocos?\s+cl[áa]ssicos?|bloco\s+fixo)\b/i.test(lower)) {
    bp.captionMode = 'block';
    changes.push('modo legenda em Blocos');
  }

  // 4. COLOR GRADING / LUT (todos os 9 presets)
  if (/\b(teal\s*&?\s*orange|azul\s+e\s+laranja)\b/i.test(lower)) {
    bp.colorGrade = 'teal-orange';
    changes.push('Color Grading Teal & Orange');
  } else if (/\b(moody|dark\s+moody)\b/i.test(lower)) {
    bp.colorGrade = 'editorial-moody';
    changes.push('Color Grading Editorial Moody');
  } else if (/\b(clean\s+corporate|corporativo\s+limpo)\b/i.test(lower)) {
    bp.colorGrade = 'clean-corporate';
    changes.push('Color Grading Clean Corporate');
  } else if (/\b(luxury\s+warm|quente\s+dourado)\b/i.test(lower)) {
    bp.colorGrade = 'luxury-warm';
    changes.push('Color Grading Luxury Warm');
  } else if (/\b(cyber\s+neon|lut\s+neon|lut\s+cyber)\b/i.test(lower)) {
    bp.colorGrade = 'cyber-neon';
    changes.push('Color Grading Cyber Neon');
  } else if (/\b(vintage|kodak|35\s*mm|filme\s+antigo|retr[ôo])\b/i.test(lower)) {
    bp.colorGrade = 'vintage-film';
    changes.push('Color Grading Kodak 35mm Warm Film');
  } else if (/\b(preto\s+e\s+branco|p&b|mono\s*noir|monocrom[áa]tico)\b/i.test(lower)) {
    bp.colorGrade = 'mono-noir';
    changes.push('Color Grading Mono Noir (P&B)');
  } else if (/\b(sem\s+lut|sem\s+filtro|cor\s+natural|cor\s+original)\b/i.test(lower)) {
    bp.colorGrade = 'none';
    changes.push('Color Grading Natural (sem LUT)');
  }

  // 4B. DESIGN DOS CARDS CENTRAIS (cardTheme: 10 sistemas = 6 com superfície + 4 transparentes sem fundo)
  if (/\b(somente\s+contorno|s[óo]\s+contorno|outline[\s-]?only|contorno\s+sem\s+fundo)\b/i.test(lower)) {
    bp.cardTheme = 'outline-only';
    changes.push('design dos cards Somente Contorno (Sem Fundo)');
  } else if (/\b(somente\s+fonte|s[óo]\s+fonte|somente\s+texto|zero\s+fundo|type[\s-]?only|sem\s+fundo\s+e\s+sem\s+borda)\b/i.test(lower)) {
    bp.cardTheme = 'type-only';
    changes.push('design dos cards Somente Fonte (Zero Fundo/Borda)');
  } else if (/\b(linha\s+lateral|accent[\s-]?line|barra\s+lateral\s+sem\s+fundo)\b/i.test(lower)) {
    bp.cardTheme = 'accent-line';
    changes.push('design dos cards Linha Lateral (Sem Fundo)');
  } else if (/\b(sublinhado\s+editorial|underline[\s-]?clean|somente\s+linha\s+inferior)\b/i.test(lower)) {
    bp.cardTheme = 'underline-clean';
    changes.push('design dos cards Sublinhado Editorial (Sem Fundo)');
  } else if (/\b(neo[\s-]?brutal|brutalista|sombra\s+r[íi]gida)\b/i.test(lower)) {
    bp.cardTheme = 'neo-brutal';
    changes.push('design dos cards Neo-Brutalista');
  } else if (/\b(cards?\s+sem\s+caixa|editorial\s+sem\s+caixa|minimal[\s-]?borderless|borderless)\b/i.test(lower)) {
    bp.cardTheme = 'minimal-borderless';
    changes.push('design dos cards Editorial Sem Caixa');
  } else if (/\b(apple[\s-]?frosted|keynote\s+frosted|vidro\s+claro|frosted)\b/i.test(lower)) {
    bp.cardTheme = 'apple-frosted';
    changes.push('design dos cards Keynote Frosted');
  } else if (/\b(cyber[\s-]?hud|hud\s+tech|painel\s+neon)\b/i.test(lower)) {
    bp.cardTheme = 'cyber-hud';
    changes.push('design dos cards Cyber HUD');
  } else if (/\b(warm[\s-]?editorial|cards?\s+luxo|revista\s+editorial)\b/i.test(lower)) {
    bp.cardTheme = 'warm-editorial';
    changes.push('design dos cards Revista Editorial');
  } else if (/\b(glass[\s-]?dark|vidro\s+escuro)\b/i.test(lower)) {
    bp.cardTheme = 'glass-dark';
    changes.push('design dos cards Glass Dark');
  }

  // 5. TRANSIÇÕES (todas as 8)
  if (/\b(corte\s+seco|sem\s+transi[çc][ãa]o)\b/i.test(lower)) {
    bp.transition = 'cut';
    changes.push('transição Corte Seco');
  } else if (/\b(wipe|feixe\s+neon)\b/i.test(lower)) {
    bp.transition = 'wipeleft';
    changes.push('transição Wipe Editorial');
  } else if (/\b(desliz\w*\s+(?:para\s+)?direita|smooth\s*right)\b/i.test(lower)) {
    bp.transition = 'smoothright';
    changes.push('transição Deslize Direita');
  } else if (/\b(desliz\w*|slide|smooth\s*left)\b/i.test(lower)) {
    bp.transition = 'smoothleft';
    changes.push('transição Deslize Esquerda');
  } else if (/\b(transi[çc][ãa]o\s+(?:de\s+)?zoom|zoom\s+flash)\b/i.test(lower)) {
    bp.transition = 'zoom';
    changes.push('transição Zoom Cinematográfico');
  } else if (/\b(circular|[íi]ris|circle\s*open)\b/i.test(lower)) {
    bp.transition = 'circleopen';
    changes.push('transição Abertura Circular');
  } else if (/\b(cross[-\s]?dissolve|transi[çc][ãa]o\s+fade)\b/i.test(lower)) {
    bp.transition = 'fade';
    changes.push('transição Cross-Dissolve');
  } else if (/\b(dissolve)\b/i.test(lower)) {
    bp.transition = 'dissolve';
    changes.push('transição Dissolve Dinâmico');
  }

  // 6. VOZ / LOCUTOR / VELOCIDADE / TRILHA / VOLUME / SFX
  if (/\b(thalita|voz\s+feminina\s+din[âa]mica|feminina\s+jovem)\b/i.test(lower)) {
    bp.audio.voiceProvider = 'edge-neural';
    bp.audio.voice = 'pt-BR-ThalitaMultilingualNeural';
    changes.push('voz Thalita Neural (Feminina Dinâmica)');
  } else if (/\b(francisca|voz\s+feminina|locutora|mulher)\b/i.test(lower)) {
    bp.audio.voiceProvider = 'edge-neural';
    bp.audio.voice = 'pt-BR-FranciscaNeural';
    changes.push('voz Francisca Neural (Feminina Comercial)');
  } else if (/\b(ant[ôo]nio|voz\s+masculina|locutor|homem)\b/i.test(lower)) {
    bp.audio.voiceProvider = 'edge-neural';
    bp.audio.voice = 'pt-BR-AntonioNeural';
    changes.push('voz Antônio Neural (Masculina Executiva)');
  } else if (/\b(voz\s+onyx)\b/i.test(lower)) {
    bp.audio.voiceProvider = 'openai';
    bp.audio.voice = 'onyx';
    changes.push('voz OpenAI Onyx');
  } else if (/\b(voz\s+nova)\b/i.test(lower)) {
    bp.audio.voiceProvider = 'openai';
    bp.audio.voice = 'nova';
    changes.push('voz OpenAI Nova');
  }

  const speedMatch = lower.match(/velocidade\s*(?:da\s+voz|da\s+fala)?\s*(?:para|em|:)?\s*(\d+(?:[.,]\d+)?)\s*x?/i);
  if (speedMatch) {
    const sp = Math.max(0.8, Math.min(1.35, parseFloat(speedMatch[1].replace(',', '.'))));
    if (Number.isFinite(sp)) {
      bp.audio.speed = Number(sp.toFixed(2));
      changes.push(`velocidade da locução ajustada para ${bp.audio.speed}×`);
    }
  } else if (/\b(mais\s+r[áa]pid[oa]|aceler\w+|mais\s+din[âa]mic[oa]|ritmo\s+r[áa]pido)\b/i.test(lower)) {
    bp.pace = 'fast';
    bp.audio.speed = 1.12;
    bp.scenes.forEach(s => { s.durationSec = Math.max(2.6, Number(((s.durationSec || 5) * 0.86).toFixed(1))); });
    changes.push('ritmo acelerado (1.12×)');
  } else if (/\b(mais\s+lent[oa]|mais\s+calm[oa]|devagar|pausad[oa])\b/i.test(lower)) {
    bp.pace = 'calm';
    bp.audio.speed = 0.94;
    bp.scenes.forEach(s => { s.durationSec = Math.min(35, Number(((s.durationSec || 5) * 1.12).toFixed(1))); });
    changes.push('ritmo mais calmo (0.94×)');
  }

  if (/\b(sem\s+m[úu]sica|sem\s+trilha|tirar\s+m[úu]sica|remover\s+trilha|mudo\s+fundo)\b/i.test(lower)) {
    bp.audio.musicMood = 'none';
    changes.push('trilha sonora desativada');
  } else if (/\b(trilha\s+[ée]pica|m[úu]sica\s+[ée]pica|cinematogr[áa]fico\s+[ée]pico)\b/i.test(lower)) {
    bp.audio.musicMood = 'cinematic-epic';
    changes.push('trilha Cinematográfico Épico');
  } else if (/\b(trilha\s+tech|m[úu]sica\s+tech|eletr[ôo]nica)\b/i.test(lower)) {
    bp.audio.musicMood = 'tech-energetic';
    changes.push('trilha Tech Dinâmico');
  } else if (/\b(lofi|lo-fi|trilha\s+calma)\b/i.test(lower)) {
    bp.audio.musicMood = 'lofi-calm';
    changes.push('trilha Lo-Fi Editorial');
  } else if (/\b(trilha\s+corporativa|m[úu]sica\s+corporativa)\b/i.test(lower)) {
    bp.audio.musicMood = 'corporate-modern';
    changes.push('trilha Corporativo Moderno');
  }

  const volPctMatch = lower.match(/volume\s+(?:da\s+(?:m[úu]sica|trilha)\s+)?(?:para|em|:)?\s*(\d{1,2})\s*%/i);
  if (volPctMatch) {
    const pct = Math.max(0, Math.min(55, parseInt(volPctMatch[1], 10)));
    bp.audio.musicVolume = Number((pct / 100).toFixed(2));
    changes.push(`volume da trilha em ${pct}%`);
  } else if (/\b(abaix\w+|diminu\w+|reduz\w+)\s+(?:o\s+volume\s+d[ae]\s+|a\s+)?(?:m[úu]sica|trilha)\b/i.test(lower)) {
    bp.audio.musicVolume = Math.max(0.06, Number(((bp.audio.musicVolume ?? 0.24) - 0.10).toFixed(2)));
    changes.push(`volume da trilha reduzido para ${Math.round(bp.audio.musicVolume * 100)}%`);
  } else if (/\b(aument\w+|subir|suba)\s+(?:o\s+volume\s+d[ae]\s+|a\s+)?(?:m[úu]sica|trilha)\b/i.test(lower)) {
    bp.audio.musicVolume = Math.min(0.50, Number(((bp.audio.musicVolume ?? 0.24) + 0.10).toFixed(2)));
    changes.push(`volume da trilha aumentado para ${Math.round(bp.audio.musicVolume * 100)}%`);
  }

  if (/\b(sem\s+sfx|desativar\s+sfx|tirar\s+efeitos?\s+sonoros?|sem\s+whoosh)\b/i.test(lower)) {
    bp.audio.sfxEnabled = false;
    changes.push('efeitos sonoros (SFX) desativados');
  } else if (/\b(ativar\s+sfx|com\s+sfx|ligar\s+efeitos?\s+sonoros?)\b/i.test(lower)) {
    bp.audio.sfxEnabled = true;
    changes.push('efeitos sonoros (SFX) ativados');
  }

  // 7. MOTOR DE RENDER & ESTRATÉGIA VISUAL
  if (/\b(motor\s+ffmpeg|usar\s+ffmpeg|ffmpeg\s+cl[áa]ssico)\b/i.test(lower)) {
    bp.renderEngine = 'ffmpeg';
    changes.push('motor alterado para FFmpeg Clássico');
  } else if (/\b(motor\s+remotion|usar\s+remotion|remotion\s+pro)\b/i.test(lower)) {
    bp.renderEngine = 'remotion';
    changes.push('motor alterado para Remotion Pro');
  }

  if (/\b(somente\s+ia|apenas\s+ia|100%\s*ia|ai[-\s]?only)\b/i.test(lower)) {
    bp.mediaStrategy = 'ai-only';
    changes.push('estratégia visual Somente IA 2.5D');
  } else if (/\b(fotos?\s+2\.?5d|fotos?\s+editoriais?)\b/i.test(lower)) {
    bp.mediaStrategy = 'photo-ai-25d';
    changes.push('estratégia visual Fotos Editoriais + IA 2.5D');
  } else if (/\b(priorizar\s+v[íi]deos?|somente\s+v[íi]deos?\s+stock|video[-\s]?first)\b/i.test(lower)) {
    bp.mediaStrategy = 'video-first';
    changes.push('estratégia visual Priorizar Stock Vídeo HD');
  }

  // 8. MARCA, @HANDLE E TÍTULO DO PROJETO
  const handleMatch = instruction.match(/(?:handle|arroba|@)\s*(?:para|:)?\s*(@[a-zA-Z0-9._]{2,32})/i);
  if (handleMatch) {
    bp.brand.handle = handleMatch[1];
    changes.push(`@handle atualizado para ${bp.brand.handle}`);
  }
  const brandMatch = instruction.match(/(?:nome\s+da\s+marca|mude\s+a\s+marca)\s+(?:para|:)\s*["“']?([^"”'\n.,]{2,40})["”']?/i);
  if (brandMatch) {
    bp.brand.name = cleanText(brandMatch[1]);
    changes.push(`marca atualizada para ${bp.brand.name}`);
  }
  const titleMatch = instruction.match(/(?:t[íi]tulo\s+do\s+(?:v[íi]deo|projeto))\s+(?:para|:)\s*["“']?([^"”'\n]{3,80})["”']?/i);
  if (titleMatch) {
    bp.projectTitle = cleanText(titleMatch[1]);
    changes.push(`título do projeto alterado para "${bp.projectTitle}"`);
  }

  // 9. OPERAÇÕES DIRETAS EM CENAS (suporta múltiplas cenas no mesmo comando! Ex: "KPI na cena 2 e oculte a manchete da cena 1")
  const layoutAliases = [
    { rx: /\b(duplo\s+kpi|stat[-\s]?duo|dois\s+n[úu]meros)\b/i, id: 'stat-duo', label: 'Duplo KPI (VS)' },
    { rx: /\b(mito\s*(?:e|x|×|vs\.?)\s*verdade|myth[-\s]?vs[-\s]?fact)\b/i, id: 'myth-vs-fact', label: 'Mito × Verdade' },
    { rx: /\b(gr[áa]fico\s+de\s+barras?|barras?\s+animadas?|metric[-\s]?bars)\b/i, id: 'metric-bars', label: 'Gráfico de Barras' },
    { rx: /\b(3\s+pilares|tr[êe]s\s+pilares|pilares\s+em\s+grade|numbered[-\s]?pillars)\b/i, id: 'numbered-pillars', label: '3 Pilares em Grade' },
    { rx: /\b(giant[-\s]?number|n[úu]mero\s+gigante\s+(?:em|de)\s+fundo|n[úu]mero\s+monumental)\b/i, id: 'giant-number', label: 'Número Monumental em Fundo' },
    { rx: /\b(kpi|n[úu]mero\s+gigante|estat[íi]stica|big[-\s]?stat)\b/i, id: 'big-stat', label: 'KPI / Número Gigante' },
    { rx: /\b(checklist|lista\s+de\s+itens|bullet)\b/i, id: 'bullet-checklist', label: 'Checklist Animado' },
    { rx: /\b(antes\s*(?:e|x|×|vs\.?)\s*depois|comparac[ãa]o|split)\b/i, id: 'split-compare', label: 'Antes × Depois' },
    { rx: /\b(cita[çc][ãa]o|frase\s+de\s+impacto|quote)\b/i, id: 'quote-spotlight', label: 'Citação Editorial' },
    { rx: /\b(linha\s+do\s+tempo|roadmap|timeline|etapas?\s+numeradas?)\b/i, id: 'timeline-steps', label: 'Linha do Tempo' },
    { rx: /\b(card\s+de?\s*produto|vitrine|oferta|feature)\b/i, id: 'feature-spotlight', label: 'Card Produto / Oferta' },
    { rx: /\b(end[-\s]?card|tela\s+final)\b/i, id: 'cta-endcard', label: 'End-Card CTA' },
    { rx: /\b(painel\s+lateral|lateral\s+assim[ée]tric[oa]|side[-\s]?panel)\b/i, id: 'side-panel', label: 'Painel Lateral Assimétrico' },
    { rx: /\b(bottom[-\s]?sheet|painel\s+inferior|gaveta|faixa\s+inferior)\b/i, id: 'bottom-sheet', label: 'Bottom Sheet Editorial' },
    { rx: /\b(cart[ãa]o\s+de\s+canto|canto\s+superior|corner[-\s]?card)\b/i, id: 'corner-card', label: 'Cartão de Canto' },
    { rx: /\b(p[oô]ster|colagem|poster[-\s]?collage)\b/i, id: 'poster-collage', label: 'Pôster Editorial' },
    { rx: /\b(faixa\s+ticker|ticker|faixa\s+inclinada|ticker[-\s]?band)\b/i, id: 'ticker-band', label: 'Faixa Ticker Inclinada' },
    { rx: /\b(hero\s*b-?roll|fundo\s+limpo)\b/i, id: 'hero-broll', label: 'Hero B-Roll' }
  ];

  // Divide a instrução em sub-comandos por vírgula / ponto-e-vírgula / " e " antes de verbos de edição
  const clauses = instruction
    .split(/[,;]+|\s+e\s+(?=(?:coloque|mude|alter|troque|ocult|limp|remov|exclu|adicion|dupli|mov|invert|defina)\b)/i)
    .map(c => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const cLower = clause.toLowerCase();
    const scMatch = cLower.match(/cena\s*(\d{1,2})/);
    const scIdx = scMatch ? (parseInt(scMatch[1], 10) - 1) : -1;

    if (scIdx >= 0 && scIdx < bp.scenes.length) {
      for (const la of layoutAliases) {
        if (la.rx.test(cLower)) {
          bp.scenes[scIdx].layout = la.id;
          changes.push(`layout da Cena ${scIdx + 1} alterado para ${la.label}`);
          break;
        }
      }

      if (/\b(ocult\w+|limp\w+|remov\w+|sem)\s+(?:a\s+)?manchete\b/i.test(cLower)) {
        bp.scenes[scIdx].headline = '';
        changes.push(`manchete da Cena ${scIdx + 1} ocultada`);
      } else if (/\b(manchete|headline|t[íi]tulo)\b/i.test(cLower) && /\b(mude|alter|troque|coloque|defina)\b/i.test(cLower)) {
        const q = extractQuotedText(clause);
        if (q) {
          bp.scenes[scIdx].headline = cleanText(q).slice(0, 88);
          changes.push(`manchete da Cena ${scIdx + 1} atualizada`);
        }
      }

      if (/\b(fala|narra[çc][ãa]o|locu[çc][ãa]o|texto)\b/i.test(cLower) && /\b(mude|alter|troque|coloque|reescrev|defina)\b/i.test(cLower)) {
        const q = extractQuotedText(clause);
        if (q) {
          bp.scenes[scIdx].narration = cleanText(q);
          changes.push(`narração da Cena ${scIdx + 1} atualizada`);
        }
      }
    }

    if (/\b(bot[ãa]o\s+cta|cta\s+final|chamada\s+final|texto\s+do\s+bot[ãa]o)\b/i.test(cLower)) {
      const q = extractQuotedText(clause);
      const lastScene = bp.scenes[bp.scenes.length - 1];
      if (q && lastScene) {
        lastScene.layout = 'cta-endcard';
        lastScene.layoutData = { ...(lastScene.layoutData || {}), ctaButton: cleanText(q).slice(0, 32) };
        changes.push(`botão CTA final alterado para "${lastScene.layoutData.ctaButton}"`);
      }
    }
  }

  // Inverter / mover cenas (ex: "troque a cena 2 com a 3" ou "mova a cena 4 para 2")
  const swapMatch = lower.match(/(?:troqu|invert|mov)\w*\s+(?:a\s+)?cena\s*(\d{1,2})\s+(?:com|para|pela)\s+(?:a\s+)?(?:cena\s*)?(\d{1,2})/);
  if (swapMatch) {
    const a = parseInt(swapMatch[1], 10) - 1;
    const b = parseInt(swapMatch[2], 10) - 1;
    if (a >= 0 && b >= 0 && a < bp.scenes.length && b < bp.scenes.length && a !== b) {
      const [moved] = bp.scenes.splice(a, 1);
      bp.scenes.splice(b, 0, moved);
      bp.scenes.forEach((s, i) => { s.id = i + 1; });
      changes.push(`Cena ${a + 1} movida para a posição ${b + 1}`);
    }
  }

  // Duplicar cena (ex: "duplique a cena 2")
  const dupMatch = lower.match(/dupli\w+\s+(?:a\s+)?cena\s*(\d{1,2})/);
  if (dupMatch && bp.scenes.length < 18) {
    const idx = parseInt(dupMatch[1], 10) - 1;
    if (idx >= 0 && idx < bp.scenes.length) {
      const copy = JSON.parse(JSON.stringify(bp.scenes[idx]));
      bp.scenes.splice(idx + 1, 0, copy);
      bp.scenes.forEach((s, i) => { s.id = i + 1; });
      changes.push(`Cena ${idx + 1} duplicada`);
    }
  }

  // Adicionar nova cena (ex: "adicione uma cena sobre atendimento 24/7 com IA")
  const addSceneMatch = instruction.match(/(?:adicion|crie|insir)\w*\s+(?:mais\s+)?(?:uma\s+|nova\s+)?cena\s*(?:sobre|falando\s+de|com|:)?\s*(.*)$/i);
  if (addSceneMatch && bp.scenes.length < 18) {
    const topicRaw = cleanText(addSceneMatch[1] || 'Diferencial Estratégico');
    const topic = topicRaw.length >= 3 ? topicRaw : 'Novo Ponto Estratégico';
    const insertAt = Math.max(1, bp.scenes.length - 1); // antes do CTA final
    const newScene = {
      id: insertAt + 1,
      role: 'insight',
      layout: 'feature-spotlight',
      badge: `PONTO 0${insertAt}`,
      headline: topic.slice(0, 64),
      narration: topic.length > 35
        ? topic
        : `${topic}: um diferencial prático que eleva a percepção de valor e acelera seus resultados.`,
      visualQuery: buildEnglishVisualQueryFromPt(topic, 'insight', insertAt),
      visualMode: 'auto',
      cameraMotion: 'zoom-in',
      durationSec: 5.5
    };
    bp.scenes.splice(insertAt, 0, newScene);
    bp.scenes.forEach((s, i) => { s.id = i + 1; });
    changes.push(`nova cena adicionada na posição ${insertAt + 1} ("${newScene.headline}")`);
  }

  // Remover cena específica (ex: "remova a cena 4")
  const rmMatch = lower.match(/(?:remov|exclu|apag|cort|tir)\w*\s+(?:a\s+)?cena\s*(\d{1,2})/);
  if (rmMatch && bp.scenes.length > 2) {
    const idx = parseInt(rmMatch[1], 10) - 1;
    if (idx >= 0 && idx < bp.scenes.length) {
      bp.scenes.splice(idx, 1);
      bp.scenes.forEach((s, i) => { s.id = i + 1; });
      changes.push(`Cena ${rmMatch[1]} removida`);
    }
  }

  return {
    changed: changes.length > 0,
    changes,
    blueprint: bp
  };
}

module.exports = {
  applyDeterministicCommands
};
