const os = require('os');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { loadSettings } = require('../config/settingsStore');
const { selectBestBrollWithJev } = require('../director/jevDecider');
const { callVisionCriticJson } = require('../director/visualQa');
const { runFfmpeg } = require('../engine/ffmpeg');

/**
 * Buscador e Gerador de Mídia Agêntico por Cena (Video360 Studio v2.6.1)
 * - Upload Próprio + Pixabay HD (Vídeos & Fotos) + Pexels HD + Unsplash + Wikimedia + IA Visual 2.5D
 * - Cascata NVIDIA NIM 2026 ativa (FLUX.2 Klein 4B -> Stable Diffusion 3 Medium -> SDXL -> SDXL Turbo)
 * - Cascata OpenRouter Multimodal Image 2026 (Gemini 3.1 Flash Lite Image -> Nano Banana 3 -> Gemini 2.5 Flash Image)
 * - Pollinations com anti-burst + recorte automático de marca d'água inferior
 * - Simplificador progressivo de queries para Stock APIs + Rede de Segurança Real-Media (nunca cai em fundo vazio se houver mídia disponível)
 */

const STOCK_FILLER_WORDS = new Set([
  'a', 'an', 'the', 'on', 'in', 'at', 'of', 'with', 'and', 'or', 'for', 'to', 'from', 'by', 'into', 'over', 'under',
  'between', 'beside', 'near', 'around', 'across', 'against', 'while', 'during', 'after', 'before', 'through', 'without',
  'inside', 'outside', 'along', 'toward', 'towards', 'upon', 'per',
  'holding', 'using', 'typing', 'working', 'scrolling', 'looking', 'smiling', 'tapping', 'presenting', 'reviewing',
  'planning', 'choosing', 'standing', 'sitting', 'walking', 'talking', 'pointing', 'nodding', 'laughing', 'hovering',
  'glowing', 'alone', 'isolated', 'cutting', 'organized', 'ascending', 'descending', 'reflecting', 'reflected',
  'split', 'contrast', 'contrasting', 'bokeh', 'cinematic', 'dramatic', 'moody', 'dark', 'dim', 'light', 'bright',
  'beam', 'beams', 'wall', 'large', 'huge', 'small', 'modern', 'sleek', 'ultra', 'realistic', 'photorealistic',
  'editorial', 'shot', 'view', 'angle', 'wide', 'close', 'closeup', 'macro', 'background', 'backdrop', 'atmosphere',
  'aesthetic', 'vibe', 'style', 'floating', 'abstract', 'futuristic', 'neon', 'warm', 'cold', 'cool', 'soft', 'deep',
  'high', 'low', 'room', 'space', 'area', 'scene', 'showing', 'presenting', 'candid', 'documentary', 'photo',
  'photograph', 'portrait', 'image', 'footage', 'clip', 'detailed', 'focused', 'confident', 'young', 'professional',
  'happy', 'cozy', 'natural', 'daylight', 'open', 'screen', 'face',
  'shallow', 'depth', 'field', 'golden', 'hour', 'expression', 'ambient', 'lighting',
  'clean', 'tutorial', 'overhead', 'softly', 'candidly'
]);

// Termos genéricos (alta frequência em bancos stock) recebem peso reduzido no ranking.
const STOCK_GENERIC_TOKENS = new Set([
  'business', 'office', 'corporate', 'company', 'technology', 'tech', 'computer', 'laptop', 'screen',
  'digital', 'internet', 'software', 'app', 'application', 'modern', 'professional', 'person', 'people',
  'man', 'woman', 'women', 'men', 'adult', 'male', 'female', 'young', 'work', 'worker', 'lifestyle',
  'team', 'group', 'home', 'room', 'indoor', 'indoors', 'background', 'design', 'concept', 'idea',
  'solution', 'service', 'success', 'growth', 'strategy', 'marketing', 'data', 'analysis', 'analytic',
  'planning', 'management', 'communication', 'network', 'online', 'web', 'website', 'device', 'mobile',
  'media', 'social', 'content', 'creative', 'future', 'futuristic', 'abstract', 'graphic', 'wallpaper',
  'hand', 'hands', 'face', 'human', 'lady', 'guy', 'student', 'developer', 'programmer', 'employee',
  'entrepreneur', 'businessman', 'businesswoman', 'client', 'customer'
]);

// Nacionalidades/demônimos costumam poluir buscas stock (bandeiras, paisagens); baixa prioridade.
const STOCK_DEMONYM_TOKENS = new Set([
  'brazilian', 'brazil', 'portuguese', 'latin', 'latino', 'latina', 'american', 'usa', 'canadian', 'mexican',
  'european', 'african', 'asian', 'indian', 'chinese', 'japanese', 'korean', 'french', 'german', 'italian',
  'spanish', 'british', 'english', 'australian', 'arab'
]);

// Sujeitos/papéis e partes do corpo que ajudam a ancorar a cena em pessoas reais.
const STOCK_SUBJECT_TOKENS = new Set([
  'woman', 'women', 'man', 'men', 'person', 'people', 'girl', 'boy', 'lady', 'guy', 'student',
  'group', 'team', 'family', 'couple', 'child', 'kid', 'teen', 'teenager', 'worker',
  'developer', 'programmer', 'designer', 'entrepreneur', 'businessman', 'businesswoman', 'customer',
  'client', 'hand', 'hands', 'finger', 'fingers', 'face', 'mother', 'father', 'parent', 'teacher',
  'doctor', 'nurse', 'baby', 'friend', 'colleague', 'coworker', 'audience'
]);

// Objetos/ambientes concretos: melhores âncoras para queries de stock que adjetivos/emoções.
const STOCK_CONCRETE_TOKENS = new Set([
  'smartphone', 'phone', 'tablet', 'ipad', 'laptop', 'notebook', 'desktop', 'monitor', 'keyboard', 'mouse',
  'desk', 'table', 'chair', 'couch', 'sofa', 'bed', 'cafe', 'coffee', 'espresso', 'kitchen', 'book',
  'bookshelf', 'library', 'pen', 'paper', 'camera', 'microphone', 'headphone', 'gym', 'classroom',
  'school', 'community', 'street', 'park', 'garden', 'restaurant', 'shop', 'store', 'hospital',
  'bedroom', 'car', 'bicycle', 'bike', 'vehicle', 'road', 'city', 'beach', 'mountain', 'forest',
  'airport', 'train', 'bus', 'subway', 'museum', 'studio', 'stage'
]);

const STOCK_CONTEXT_TOKENS = new Set([
  'home', 'office', 'room', 'urban', 'center', 'floor', 'wall', 'building', 'interior', 'outdoor',
  'outdoors', 'nature', 'sky', 'background', 'environment', 'workspace', 'workplace', 'bright', 'cozy',
  'window', 'door', 'plant', 'living'
]);

// Sinônimos normalizados usados na comparação token-a-token (expande o recall sem afrouxar o gate).
const STOCK_SYNONYM_GROUPS = [
  ['smartphone', 'phone', 'mobile', 'cellphone', 'cell', 'iphone', 'android'],
  ['laptop', 'notebook', 'macbook', 'computer'],
  ['couch', 'sofa'],
  ['cafe', 'coffee', 'coffeehouse', 'espresso'],
  ['tablet', 'ipad'],
  ['woman', 'women', 'female', 'lady', 'girl'],
  ['man', 'men', 'male', 'guy', 'gentleman'],
  ['child', 'kid', 'children', 'kids'],
  ['car', 'automobile', 'vehicle'],
  ['bike', 'bicycle'],
  ['tv', 'television'],
  ['store', 'shop'],
  ['office', 'workplace', 'workspace'],
  ['reading', 'read'],
  ['learning', 'learn'],
  ['studying', 'study'],
  ['typing', 'type'],
  ['working', 'work'],
  ['writing', 'write'],
  ['talking', 'talk'],
  ['smiling', 'smile'],
  ['meeting', 'meet'],
  ['shopping', 'shop'],
  ['cooking', 'cook'],
  ['texting', 'text'],
  ['scrolling', 'scroll'],
  ['browsing', 'browse'],
  ['analysis', 'analytic', 'analytics']
];

const STOCK_SYNONYM_INDEX = (() => {
  const idx = new Map();
  for (const group of STOCK_SYNONYM_GROUPS) {
    for (const term of group) {
      if (!idx.has(term)) idx.set(term, new Set());
      for (const other of group) idx.get(term).add(other);
    }
  }
  return idx;
})();

const STOCK_ANIMATION_INTENT_RX = /\b(?:animation|animated|animate|cartoon|anime|illustration|illustrated|motion graphics|whiteboard|explainer|infographic|green screen|greenscreen|chroma key|3d render|2d animation|3d animation)\b/i;
const STOCK_HARD_ANIMATION_TAG_RX = /\b(?:green[- ]?screen|greenscreen|chroma[- ]?key|chromakey|motion[- ]?graphics|2d[- ]?animation|3d[- ]?animation|whiteboard[- ]?animation|cartoon)\b/i;
const STOCK_ILLUSTRATION_TAG_RX = /\b(?:animation|animated|illustration|illustrated|vector|flat[- ]?design|3d[- ]?render|infographic)\b/i;

const STOCK_NEGATIVE_TAG_RULES = [
  { id: 'blur', rx: /\b(?:blur|blurred|blurry|defocused|out[- ]of[- ]focus)\b/i, penalty: 0.22, allowRx: /\b(?:blur|blurred|bokeh|defocus|out of focus)\b/i },
  { id: 'monochrome', rx: /\b(?:monochrome|black[- ]and[- ]white|black[- ]white|grayscale|greyscale|b&w)\b/i, penalty: 0.28, allowRx: /\b(?:monochrome|black[- ]and[- ]white|black[- ]white|grayscale|greyscale|b&w|noir)\b/i },
  { id: 'silhouette', rx: /\b(?:silhouette|silhouetted)\b/i, penalty: 0.18, allowRx: /\b(?:silhouette|backlit|backlight)\b/i },
  { id: 'wallpaper', rx: /\b(?:wallpaper)\b/i, penalty: 0.22, allowRx: /\b(?:wallpaper|background)\b/i },
  { id: 'watermark', rx: /\b(?:watermark|watermarked)\b/i, penalty: 0.55, allowRx: /$^/ }
];

const PT_VISUAL_CONCEPT_MAP = [
  { rx: /\b(instagram|redes sociais|seguidores|feed|algoritmo|curtid[ao]s?|postar|stories)\b/i, en: 'person holding smartphone scrolling social media' },
  { rx: /\b(site|website|p[áa]gina|dom[íi]nio|google|busca|pesquisa|ranqueia|seo|tr[áa]fego)\b/i, en: 'person typing laptop website search desk' },
  { rx: /\b(dados|m[ée]tricas|analytics|relat[óo]rio|dashboard|convers[ãa]o|vendas|faturamento)\b/i, en: 'business analytics laptop screen modern office' },
  { rx: /\b(cliente|clientes|reuni[ãa]o|atendimento|equipe|time|neg[óo]cio|empresa|autoridade|marca)\b/i, en: 'confident business professional meeting modern office' },
  { rx: /\b(designer|design|est[úu]dio|portf[óo]lio|criativo|projeto|projetos|arquivo|organizado)\b/i, en: 'creative designer working monitor modern studio' },
  { rx: /\b(compra|comprador|loja|produto|oferta|e-?commerce|checkout|pagamento)\b/i, en: 'customer shopping online laptop credit card' },
  { rx: /\b(ia|intelig[êe]ncia artificial|automa[çc][ãa]o|rob[ôo]|tecnologia|software|app)\b/i, en: 'developer working computer screen modern tech office' },
  { rx: /\b(v[íi]deo|c[âa]mera|grava[çc][ãa]o|podcast|microfone|conte[úu]do)\b/i, en: 'creator filming studio camera microphone lighting' },
  { rx: /\b(dinheiro|lucro|investimento|pre[çc]o|custo|economia|financeiro)\b/i, en: 'entrepreneur reviewing finances laptop desk' },
  { rx: /\b(tempo|rel[óo]gio|produtividade|rotina|etapas|passo|processo)\b/i, en: 'focused professional planning notebook laptop office' }
];

function inferConcreteStockQueryFromScene(scene = {}) {
  const ptText = `${scene.headline || ''} ${scene.narration || ''}`.trim();
  if (!ptText) return '';
  for (const rule of PT_VISUAL_CONCEPT_MAP) {
    if (rule.rx.test(ptText)) return rule.en;
  }
  return '';
}

/**
 * Normaliza tokens para comparação semântica determinística (minúsculas, sem acentos, plural simples).
 */
function normalizeStockToken(word = '') {
  const w = String(word || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/**
 * Extrai apenas tokens de conteúdo (sem stopwords/fillers visuais) de uma query em inglês.
 */
function extractStockContentTokens(text = '') {
  const words = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const word of words) {
    if (word.length < 2 || /^\d+$/.test(word)) continue;
    const stem = normalizeStockToken(word);
    if (STOCK_FILLER_WORDS.has(word) || STOCK_FILLER_WORDS.has(stem)) continue;
    if (!stem || seen.has(stem)) continue;
    seen.add(stem);
    out.push(stem);
  }
  return out;
}

function tokenizeStockText(text = '') {
  const words = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const tokens = new Set();
  for (const word of words) {
    if (word.length < 2 || /^\d+$/.test(word)) continue;
    tokens.add(word);
    tokens.add(normalizeStockToken(word));
  }
  return tokens;
}

function slugTextFromStockUrl(url = '') {
  try {
    const parsed = new URL(String(url));
    const segment = parsed.pathname.split('/').filter(Boolean).pop() || '';
    return segment
      .replace(/-\d+$/, '')
      .replace(/[-_]+/g, ' ')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim();
  } catch {
    return String(url || '').replace(/[^a-zA-Z0-9]+/g, ' ').trim();
  }
}

function buildStockItemSearchText(item = {}) {
  const parts = [];
  if (typeof item.tags === 'string') {
    parts.push(item.tags);
  } else if (Array.isArray(item.tags)) {
    parts.push(item.tags.map(t => (typeof t === 'string' ? t : (t?.title || t?.name || ''))).join(' '));
  }
  for (const key of ['alt_description', 'alt', 'description', 'title', 'name', 'snippet']) {
    if (typeof item[key] === 'string' && item[key].trim()) parts.push(item[key]);
  }
  if (typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
    parts.push(slugTextFromStockUrl(item.url));
  }
  if (typeof item.links?.html === 'string') {
    parts.push(slugTextFromStockUrl(item.links.html));
  }
  return parts.join(' ').trim();
}

function buildStockRelevanceKeywords(rawQuery, scene = null) {
  const queryTokens = extractStockContentTokens(rawQuery);
  const sceneHint = scene ? inferConcreteStockQueryFromScene(scene) : '';
  const hintTokens = sceneHint ? extractStockContentTokens(sceneHint) : [];
  // Hint em PT-BR só entra quando a visualQuery é ausente/curta; acima de 3 termos ele polui a relevância.
  let merged;
  if (queryTokens.length === 0) merged = hintTokens;
  else if (queryTokens.length < 3) merged = [...queryTokens, ...hintTokens];
  else merged = queryTokens;
  if (merged.length === 0) merged = ['business', 'technology'];
  return [...new Set(merged)].slice(0, 14);
}

function stockTokenMatches(keyword, itemTokens) {
  if (!keyword || !itemTokens || itemTokens.size === 0) return false;
  const variants = [keyword];
  const syns = STOCK_SYNONYM_INDEX.get(keyword);
  if (syns) {
    for (const s of syns) if (s !== keyword) variants.push(s);
  }
  for (const v of variants) {
    if (itemTokens.has(v)) return true;
    if (v.length < 4) continue;
    for (const token of itemTokens) {
      if (token.length < 4) continue;
      if (token.includes(v) || v.includes(token)) return true;
    }
  }
  return false;
}

function stockItemOrientationBonus(item = {}, preferredOrientation = null) {
  if (!preferredOrientation) return 0;
  let width = 0;
  let height = 0;
  const videoVariant = item.videos?.large || item.videos?.medium || item.videos?.small || item.videos?.tiny;
  if (videoVariant) {
    width = Number(videoVariant.width) || 0;
    height = Number(videoVariant.height) || 0;
  }
  if ((!width || !height) && item.imageWidth && item.imageHeight) {
    width = Number(item.imageWidth) || 0;
    height = Number(item.imageHeight) || 0;
  }
  if ((!width || !height) && item.width && item.height) {
    width = Number(item.width) || 0;
    height = Number(item.height) || 0;
  }
  if ((!width || !height) && item.video_width && item.video_height) {
    width = Number(item.video_width) || 0;
    height = Number(item.video_height) || 0;
  }
  if (!width || !height || width === height) return 0;
  const isPortrait = height > width;
  const matches = preferredOrientation === 'portrait' ? isPortrait : !isPortrait;
  return matches ? 0.35 : -0.1;
}

function stockQueryTokenPriority(token) {
  if (!token) return 0;
  if (STOCK_DEMONYM_TOKENS.has(token)) return 0.2;
  if (STOCK_SUBJECT_TOKENS.has(token)) return 4.0;
  if (STOCK_CONCRETE_TOKENS.has(token)) return 3.4;
  if (STOCK_CONTEXT_TOKENS.has(token)) return 1.8;
  if (STOCK_GENERIC_TOKENS.has(token)) return 1.0;
  return 2.0;
}

function stockRelevanceBaseWeight(keyword) {
  if (STOCK_DEMONYM_TOKENS.has(keyword)) return 0.3;
  if (STOCK_CONCRETE_TOKENS.has(keyword)) return 1.15;
  if (STOCK_SUBJECT_TOKENS.has(keyword)) return 0.8;
  if (STOCK_GENERIC_TOKENS.has(keyword)) return 0.38;
  return 0.85;
}

function stockAllowsAnimation(keywords = [], intentText = '') {
  const txt = `${(Array.isArray(keywords) ? keywords.join(' ') : '')} ${intentText}`.toLowerCase();
  return STOCK_ANIMATION_INTENT_RX.test(txt);
}

/**
 * Ranking determinístico de hits stock por aderência ponderada (peso estático + IDF do pool),
 * com gate mínimo, rejeição de animações/ilustrações não solicitadas, penalidades de qualidade
 * (blur, monocromático, silhueta, wallpaper, watermark) e bônus de orientação para o formato final.
 */
function rankStockCandidatesByRelevance(items = [], keywords = [], options = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const kw = [...new Set((Array.isArray(keywords) ? keywords : []).filter(Boolean))];
  if (kw.length === 0) return items;

  const preferredOrientation = options.preferredOrientation || null;
  const intentText = `${options.intentText || options.rawQuery || ''}`.toLowerCase();
  const allowAnimation = options.allowAnimation === true || stockAllowsAnimation(kw, intentText);
  const minCoverage = Number.isFinite(options.minCoverage) ? options.minCoverage : 0.15;
  const minWeightedHits = Number.isFinite(options.minWeightedHits) ? options.minWeightedHits : 0.2;

  const prepared = items.map((item, idx) => {
    const rawText = buildStockItemSearchText(item);
    return {
      item,
      idx,
      rawText,
      tokens: tokenizeStockText(rawText),
      type: String(item?.type || '').toLowerCase()
    };
  });

  // Sem intenção explícita de animação/ilustração, descarta clipes Pixabay "animation" e gráficos/chroma.
  const candidatePool = allowAnimation ? prepared : prepared.filter(p => {
    if (p.type === 'animation') return false;
    if (STOCK_HARD_ANIMATION_TAG_RX.test(p.rawText)) return false;
    return true;
  });

  const N = Math.max(1, candidatePool.length);
  const maxIdf = Math.log(1 + N);
  const kwWeights = kw.map(keyword => {
    let df = 0;
    for (const p of candidatePool) {
      if (stockTokenMatches(keyword, p.tokens)) df++;
    }
    const idf = Math.log(1 + N / (1 + df));
    const normIdf = maxIdf > 0 ? idf / maxIdf : 1;
    const base = stockRelevanceBaseWeight(keyword);
    return { keyword, df, weight: base * (0.35 + 0.65 * normIdf) };
  });
  const totalWeight = kwWeights.reduce((sum, k) => sum + k.weight, 0) || 1;

  const scored = candidatePool.map(p => {
    if (!p.rawText) {
      return { ...p, hasMetadata: false, hitCount: 0, weightedHits: 0, coverage: 0, penalty: 0, score: 0 };
    }
    let hitCount = 0;
    let weightedHits = 0;
    for (const k of kwWeights) {
      if (stockTokenMatches(k.keyword, p.tokens)) {
        hitCount++;
        weightedHits += k.weight;
      }
    }
    let penalty = 0;
    for (const rule of STOCK_NEGATIVE_TAG_RULES) {
      if (rule.rx.test(p.rawText) && !rule.allowRx.test(intentText)) penalty += rule.penalty;
    }
    if (!allowAnimation && STOCK_ILLUSTRATION_TAG_RX.test(p.rawText)) penalty += 0.5;
    const orientationBonus = stockItemOrientationBonus(p.item, preferredOrientation);
    const coverage = weightedHits / totalWeight;
    return {
      ...p,
      hasMetadata: true,
      hitCount,
      weightedHits,
      coverage,
      penalty,
      score: coverage + orientationBonus - penalty
    };
  });

  const withMetadata = scored.filter(x => x.hasMetadata);
  if (withMetadata.length === 0) return [];

  const relevant = withMetadata.filter(x =>
    x.hitCount >= 1 &&
    x.weightedHits >= minWeightedHits &&
    x.coverage >= minCoverage &&
    x.score > 0.05
  );
  if (relevant.length === 0) return [];
  relevant.sort((a, b) =>
    (b.score - a.score) ||
    (b.weightedHits - a.weightedHits) ||
    (a.idx - b.idx)
  );
  return relevant.map(x => x.item);
}

/**
 * Converte descrições visuais longas da LLM em até 6 queries curtas de alta aderência
 * para APIs Stock (Pixabay, Pexels, Unsplash, Wikimedia).
 * Prioriza sujeito + objetos/ambientes concretos (ex.: "woman laptop", "hand tablet desk"),
 * remove demônimos que poluem o recall e usa o hint PT-BR apenas como fallback quando a query é curta.
 */
function buildStockQueryCandidates(rawQuery, scene = null) {
  const rawContent = extractStockContentTokens(rawQuery || '');
  const sceneHint = scene ? inferConcreteStockQueryFromScene(scene) : '';
  const hintTokens = sceneHint ? extractStockContentTokens(sceneHint) : [];
  const queryTokens = rawContent.length > 0
    ? rawContent
    : (hintTokens.length > 0 ? hintTokens : ['business', 'technology']);
  const fallbackHint = rawContent.length > 0 && rawContent.length < 3 ? hintTokens : [];

  const candidates = [];
  const pushUnique = (tokens) => {
    const list = (Array.isArray(tokens) ? tokens : [tokens]).filter(Boolean);
    const q = list.join(' ').trim().slice(0, 90);
    if (q.length >= 3 && !candidates.some(c => c.toLowerCase() === q.toLowerCase())) candidates.push(q);
  };
  const sortByPriority = (tokens) => tokens
    .map((token, idx) => ({ token, idx, priority: stockQueryTokenPriority(token) }))
    .sort((a, b) => (b.priority - a.priority) || (a.idx - b.idx))
    .map(x => x.token);

  const nonDemon = queryTokens.filter(t => !STOCK_DEMONYM_TOKENS.has(t));
  const usable = nonDemon.length >= 2 ? nonDemon : queryTokens;
  const sorted = sortByPriority(usable).slice(0, 4);
  if (sorted.length >= 3) pushUnique([sorted[0], sorted[1], sorted[2]]);
  if (sorted.length >= 2) {
    pushUnique([sorted[0], sorted[1]]);
    if (sorted[2]) {
      pushUnique([sorted[0], sorted[2]]);
      pushUnique([sorted[1], sorted[2]]);
    }
  }
  if (sorted[0]) pushUnique([sorted[0]]);
  if (sorted[1]) pushUnique([sorted[1]]);
  if (sorted[2]) pushUnique([sorted[2]]);

  if (candidates.length < 6 && fallbackHint.length > 0) {
    const hintSorted = sortByPriority(fallbackHint.filter(t => !STOCK_DEMONYM_TOKENS.has(t)));
    if (hintSorted.length >= 3) pushUnique(hintSorted.slice(0, 3));
    if (hintSorted.length >= 2) pushUnique(hintSorted.slice(0, 2));
    if (hintSorted.length >= 1) pushUnique([hintSorted[0]]);
  }
  if (candidates.length === 0) pushUnique(['business', 'technology']);

  return candidates.slice(0, 6);
}

function filterUnusedItems(items, usedAssetIds, prefix) {
  if (!usedAssetIds || !(usedAssetIds instanceof Set) || !Array.isArray(items) || items.length <= 1) return items;
  const fresh = items.filter(it => it && !usedAssetIds.has(`${prefix}:${it.id}`));
  return fresh.length > 0 ? fresh : items;
}

function markUsedItem(item, usedAssetIds, prefix) {
  if (item && item.id !== undefined && usedAssetIds instanceof Set) {
    usedAssetIds.add(`${prefix}:${item.id}`);
  }
}

/**
 * Agrega hits de 2–3 queries antes de decidir (IDF calculado sobre o pool combinado).
 * Nunca aceita a 1ª query só porque retornou algo: busca ao menos 2 queries (quando existem)
 * e encerra cedo apenas quando já há candidatos relevantes suficientes ou pool grande com relevância.
 */
async function collectRankedStockHits({
  queries = [],
  fetchPage,
  keywords = [],
  preferredOrientation = null,
  maxQueries = 3,
  minQueries = 2,
  minRelevant = 4,
  minRawPool = 18,
  intentText = '',
  allowAnimation = false
} = {}) {
  const list = Array.isArray(queries) ? queries.filter(Boolean) : [];
  if (list.length === 0 || typeof fetchPage !== 'function') {
    return { hits: [], matchedQuery: '', queriesUsed: 0, rawTotal: 0 };
  }
  const runLimit = Math.min(list.length, Math.max(1, maxQueries));
  const ensureMin = Math.min(runLimit, Math.max(1, minQueries));
  const seen = new Map();
  const used = [];
  let ranked = [];
  let rawTotal = 0;

  for (let i = 0; i < runLimit; i++) {
    const q = list[i];
    const raw = await fetchPage(q);
    const valid = Array.isArray(raw) ? raw.filter(Boolean) : [];
    used.push(q);
    rawTotal += valid.length;
    for (const item of valid) {
      const key = (item?.id !== undefined && item?.id !== null)
        ? String(item.id)
        : `${buildStockItemSearchText(item).slice(0, 90)}:${item?.url || item?.links?.html || ''}`;
      if (!seen.has(key)) seen.set(key, item);
    }
    const pool = [...seen.values()];
    ranked = rankStockCandidatesByRelevance(pool, keywords, {
      preferredOrientation,
      intentText: `${intentText} ${q}`,
      allowAnimation
    });
    const fetched = i + 1;
    if (fetched >= runLimit) break;
    if (fetched < ensureMin) continue;
    if (ranked.length >= minRelevant) break;
    if (rawTotal >= minRawPool && ranked.length > 0) break;
  }

  return {
    hits: ranked,
    matchedQuery: used.join(' + ') || list[0],
    queriesUsed: used.length,
    rawTotal,
    queries: used
  };
}

async function downloadBufferWithTimeout(url, timeoutMs = 8000, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Video360Studio/2.6; +https://video360.anauedesign.com.br)',
        ...headers
      },
      signal: controller.signal
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 1500 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Monta uma folha de contato 1xN numerada (1, 2, 3) com thumbnails dos clipes candidatos
 * e pede ao Crítico de Visão para ranquear aderência temática real (0..10).
 */
async function curateBrollCandidatesWithVision(scene, candidates = [], getThumbUrl) {
  const top = candidates.slice(0, 3);
  if (top.length === 0) return null;

  const tileW = 320;
  const tileH = 220;
  const loaded = [];

  await Promise.all(top.map(async (cand, idx) => {
    const tUrl = getThumbUrl(cand);
    if (!tUrl) return;
    const buf = await downloadBufferWithTimeout(tUrl, 5500);
    if (!buf) return;
    try {
      const badgeSvg = Buffer.from(
        `<svg width="46" height="46" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="4" width="38" height="38" rx="10" fill="#FACC15"/><text x="23" y="31" font-family="sans-serif" font-weight="900" font-size="24" text-anchor="middle" fill="#090D16">${idx + 1}</text></svg>`
      );
      const tile = await sharp(buf)
        .resize(tileW, tileH, { fit: 'cover', position: 'center' })
        .composite([{ input: badgeSvg, left: 10, top: 10 }])
        .jpeg({ quality: 78 })
        .toBuffer();
      loaded.push({ idx, tile, cand });
    } catch {}
  }));

  if (loaded.length === 0) return null;
  loaded.sort((a, b) => a.idx - b.idx);

  const totalW = tileW * loaded.length;
  const stripBuf = await sharp({
    create: { width: totalW, height: tileH, channels: 3, background: { r: 8, g: 12, b: 24 } }
  })
    .composite(loaded.map((item, pos) => ({ input: item.tile, left: pos * tileW, top: 0 })))
    .jpeg({ quality: 80 })
    .toBuffer();

  const prompt = `You are a Senior Video Director curating stock B-Roll for one scene.
Scene Headline (pt-BR): "${scene.headline || ''}"
Scene Narration (pt-BR): "${scene.narration || ''}"
Requested Visual: "${scene.visualQuery || ''}"

Look at the ${loaded.length} numbered frames (left to right: ${loaded.map(x => x.idx + 1).join(', ')}).
Evaluate STRICT semantic relevance to what is actually being spoken in the narration, visual quality, and absence of ugly text/watermarks.
Respond ONLY in valid JSON:
{
  "bestNumber": 1,
  "bestScore": 8,
  "secondNumber": 2,
  "useAiImage": false,
  "improvedAiPrompt": "concrete, literal physical/human scene in English (12-20 words) directly illustrating the narration — NO abstract grids or generic light beams, NO text"
}
Set "useAiImage": true if ALL frames score below 7.5/10 (generic, off-topic, cliché, or poor visual fit to the narration).`;

  try {
    const res = await callVisionCriticJson({
      imgBase64: stripBuf.toString('base64'),
      prompt,
      timeoutMs: 14000
    });
    const parsed = res?.parsed;
    if (!parsed) return null;

    const bestScore = Number(parsed.bestScore) || 7;
    const bestNum = Number(parsed.bestNumber) || (loaded[0].idx + 1);
    const secondNum = Number(parsed.secondNumber) || 0;
    const bestObj = loaded.find(x => x.idx + 1 === bestNum) || loaded[0];
    const secondObj = loaded.find(x => x.idx + 1 === secondNum && x.idx !== bestObj.idx)
      || loaded.find(x => x.idx !== bestObj.idx)
      || null;

    const rejectForAi = Boolean(parsed.useAiImage) || bestScore < 7.5;
    console.log(`👁️ [Curadoria B-Roll] Cena ${scene.id || 1}: #${bestObj.idx + 1} (★${bestScore}/10 · aiFallback=${rejectForAi})`);
    return {
      best: bestObj.cand,
      second: secondObj ? secondObj.cand : null,
      bestScore,
      useAiImage: rejectForAi,
      improvedAiPrompt: String(parsed.improvedAiPrompt || '').trim()
    };
  } catch (err) {
    console.warn(`⚠️ [Curadoria B-Roll] Visão indisponível na cena ${scene.id || 1} (${err.message}), usando seleção rápida.`);
    return null;
  }
}

async function fetchPixabayVideo(query, destPath, apiKey, scene = {}, options = {}) {
  const { preferFastTiny = false, enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const queriesToTry = buildStockQueryCandidates(query, scene);
  const relevanceKeywords = buildStockRelevanceKeywords(query, scene);
  const preferredOrientation = options.preferredOrientation || null;

  const collected = await collectRankedStockHits({
    queries: queriesToTry,
    keywords: relevanceKeywords,
    preferredOrientation,
    intentText: `${query} ${scene?.headline || ''} ${scene?.narration || ''}`,
    fetchPage: async (q) => {
      const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&per_page=20&safesearch=true`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Pixabay HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data?.hits) ? data.hits : [];
    }
  });
  let hits = collected.hits;
  const matchedQuery = collected.matchedQuery;

  if (hits.length === 0) throw new Error('Nenhum vídeo Pixabay relevante encontrado');
  hits = filterUnusedItems(hits, options.usedAssetIds, 'pxv');
  console.log(`🎯 [Curadoria Stock] Pixabay vídeo: "${matchedQuery}" · ${hits.length} candidato(s) aderente(s)`);

  const getPixabayThumb = (h) => h?.videos?.small?.thumbnail
    || h?.videos?.tiny?.thumbnail
    || h?.videos?.medium?.thumbnail
    || (h?.picture_id ? `https://i.vimeocdn.com/video/${h.picture_id}_640x360.jpg` : null);

  const pickUrl = (item) => {
    const vMap = item?.videos || {};
    return preferFastTiny
      ? (vMap.small?.url || vMap.tiny?.url || vMap.medium?.url || vMap.large?.url)
      : (vMap.large?.url || vMap.medium?.url || vMap.small?.url || vMap.tiny?.url);
  };

  const downloadChosenVideo = async (chosenItem, secItem, vScore = null) => {
    markUsedItem(chosenItem, options.usedAssetIds, 'pxv');
    markUsedItem(secItem, options.usedAssetIds, 'pxv');
    const videoUrl = pickUrl(chosenItem);
    if (!videoUrl) throw new Error('Sem link MP4 no Pixabay');
    const dlBuf = await downloadBufferWithTimeout(videoUrl, 22000);
    if (!dlBuf || dlBuf.length < 15000) throw new Error('Download Pixabay vazio ou falhou');
    fs.writeFileSync(destPath, dlBuf);

    let secondaryVisual = null;
    if (wantSecondaryClip && secItem && secondaryDestPath) {
      const secUrl = pickUrl(secItem);
      if (secUrl) {
        try {
          const secBuf = await downloadBufferWithTimeout(secUrl, 12000);
          if (secBuf && secBuf.length > 20000) {
            fs.writeFileSync(secondaryDestPath, secBuf);
            secondaryVisual = { type: 'video', path: secondaryDestPath, source: 'pixabay-multicut' };
          }
        } catch {}
      }
    }

    const srcTag = vScore
      ? `pixabay-vision ★${vScore}`
      : (preferFastTiny ? 'pixabay-preview' : 'pixabay-hd');
    return { type: 'video', path: destPath, source: srcTag, visionScore: vScore, secondaryVisual };
  };

  let chosen = null;
  let secondaryCand = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, hits, getPixabayThumb);
    if (curated) {
      if (curated.useAiImage) {
        const bestBackup = curated.best || hits[0];
        const secBackup = curated.second || hits[1] || null;
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore,
          backupDownload: () => downloadChosenVideo(bestBackup, secBackup, curated.bestScore)
        };
      }
      chosen = curated.best;
      secondaryCand = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) {
    chosen = (await selectBestBrollWithJev(scene, hits)) || hits[0];
  }
  if (!secondaryCand && hits.length >= 2) {
    secondaryCand = hits.find(h => h.id !== chosen.id) || null;
  }

  return await downloadChosenVideo(chosen, secondaryCand, visionScore);
}

async function fetchPexelsVideo(query, orientation = 'portrait', destPath, apiKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const queriesToTry = buildStockQueryCandidates(query, scene);
  const relevanceKeywords = buildStockRelevanceKeywords(query, scene);
  const preferredOrientation = options.preferredOrientation || orientation || null;

  const collected = await collectRankedStockHits({
    queries: queriesToTry,
    keywords: relevanceKeywords,
    preferredOrientation,
    intentText: `${query} ${scene?.headline || ''} ${scene?.narration || ''}`,
    fetchPage: async (q) => {
      const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&orientation=${orientation}&per_page=20&size=medium`;
      const res = await fetch(url, { headers: { 'Authorization': apiKey } });
      if (!res.ok) throw new Error(`Pexels HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data?.videos) ? data.videos : [];
    }
  });
  let videos = collected.hits;
  const matchedQuery = collected.matchedQuery;
  if (videos.length === 0) throw new Error('Nenhum vídeo Pexels relevante encontrado');
  videos = filterUnusedItems(videos, options.usedAssetIds, 'pev');
  console.log(`🎯 [Curadoria Stock] Pexels vídeo: "${matchedQuery}" · ${videos.length} candidato(s) aderente(s)`);

  const pickLink = (item) => {
    const files = (item?.video_files || [])
      .filter(f => f.file_type === 'video/mp4' && f.link)
      .sort((a, b) => Math.abs((a.width || 1080) - 1080) - Math.abs((b.width || 1080) - 1080));
    return files[0]?.link || null;
  };

  const downloadChosenPexels = async (chosenItem, secItem, vScore = null) => {
    markUsedItem(chosenItem, options.usedAssetIds, 'pev');
    markUsedItem(secItem, options.usedAssetIds, 'pev');
    const primaryLink = pickLink(chosenItem);
    if (!primaryLink) throw new Error('Sem link MP4 no Pexels');
    const dlBuf = await downloadBufferWithTimeout(primaryLink, 22000);
    if (!dlBuf || dlBuf.length < 15000) throw new Error('Download Pexels vazio');
    fs.writeFileSync(destPath, dlBuf);

    let secondaryVisual = null;
    if (wantSecondaryClip && secItem && secondaryDestPath) {
      const secLink = pickLink(secItem);
      if (secLink) {
        try {
          const secBuf = await downloadBufferWithTimeout(secLink, 12000);
          if (secBuf && secBuf.length > 20000) {
            fs.writeFileSync(secondaryDestPath, secBuf);
            secondaryVisual = { type: 'video', path: secondaryDestPath, source: 'pexels-multicut' };
          }
        } catch {}
      }
    }

    return {
      type: 'video',
      path: destPath,
      source: vScore ? `pexels-vision ★${vScore}` : 'pexels-hd',
      visionScore: vScore,
      secondaryVisual
    };
  };

  let chosen = null;
  let secondaryCand = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, videos, (v) => v?.image || v?.video_pictures?.[0]?.picture || null);
    if (curated) {
      if (curated.useAiImage) {
        const bestBackup = curated.best || videos[0];
        const secBackup = curated.second || videos[1] || null;
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore,
          backupDownload: () => downloadChosenPexels(bestBackup, secBackup, curated.bestScore)
        };
      }
      chosen = curated.best;
      secondaryCand = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) {
    chosen = (await selectBestBrollWithJev(scene, videos)) || videos[0];
  }
  if (!secondaryCand && videos.length >= 2) {
    secondaryCand = videos.find(v => v.id !== chosen.id) || null;
  }

  return await downloadChosenPexels(chosen, secondaryCand, visionScore);
}

async function saveStockPhotoWithOptionalSecondary({
  primaryUrl,
  secondaryUrl,
  destPath,
  secondaryDestPath,
  sourceTag,
  visionScore = null
}) {
  const buf = await downloadBufferWithTimeout(primaryUrl, 12000);
  if (!buf || buf.length < 4000) throw new Error('Foto stock vazia ou indisponível');
  await sharp(buf).jpeg({ quality: 91 }).toFile(destPath);

  let secondaryVisual = null;
  if (secondaryUrl && secondaryDestPath) {
    try {
      const secBuf = await downloadBufferWithTimeout(secondaryUrl, 9000);
      if (secBuf && secBuf.length > 4000) {
        await sharp(secBuf).jpeg({ quality: 90 }).toFile(secondaryDestPath);
        secondaryVisual = { type: 'image', path: secondaryDestPath, source: `${sourceTag}-multicut` };
      }
    } catch {}
  }

  return {
    type: 'image',
    path: destPath,
    source: visionScore ? `${sourceTag}-vision ★${visionScore}` : sourceTag,
    visionScore,
    secondaryVisual
  };
}

async function fetchUnsplashPhoto(query, destPath, accessKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const queriesToTry = buildStockQueryCandidates(query, scene);
  const relevanceKeywords = buildStockRelevanceKeywords(query, scene);
  const preferredOrientation = options.preferredOrientation || null;

  const collected = await collectRankedStockHits({
    queries: queriesToTry,
    keywords: relevanceKeywords,
    preferredOrientation,
    intentText: `${query} ${scene?.headline || ''} ${scene?.narration || ''}`,
    fetchPage: async (q) => {
      const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(q)}&per_page=20&content_filter=high`;
      const res = await fetch(url, {
        headers: { 'Authorization': `Client-ID ${accessKey}`, 'Accept-Version': 'v1' }
      });
      if (!res.ok) throw new Error(`Unsplash HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data?.results) ? data.results.filter(p => p?.urls?.regular) : [];
    }
  });
  let photos = collected.hits;
  const matchedQuery = collected.matchedQuery;
  if (photos.length === 0) throw new Error('Nenhuma foto Unsplash relevante encontrada');
  photos = filterUnusedItems(photos, options.usedAssetIds, 'uns');
  console.log(`🎯 [Curadoria Stock] Unsplash: "${matchedQuery}" · ${photos.length} candidato(s) aderente(s)`);

  const downloadUnsplashPair = async (primaryPhoto, secPhoto, vScore = null) => {
    markUsedItem(primaryPhoto, options.usedAssetIds, 'uns');
    markUsedItem(secPhoto, options.usedAssetIds, 'uns');
    if (primaryPhoto.links?.download_location) {
      fetch(primaryPhoto.links.download_location, { headers: { 'Authorization': `Client-ID ${accessKey}` } }).catch(() => {});
    }
    return await saveStockPhotoWithOptionalSecondary({
      primaryUrl: primaryPhoto.urls.regular || primaryPhoto.urls.full,
      secondaryUrl: wantSecondaryClip && secPhoto ? (secPhoto.urls.regular || secPhoto.urls.full) : null,
      destPath,
      secondaryDestPath,
      sourceTag: 'unsplash-2.5d',
      visionScore: vScore
    });
  };

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, photos, p => p?.urls?.small || p?.urls?.thumb);
    if (curated) {
      if (curated.useAiImage) {
        const b1 = curated.best || photos[0];
        const b2 = curated.second || photos[1] || null;
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore,
          backupDownload: () => downloadUnsplashPair(b1, b2, curated.bestScore)
        };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = photos[0];
  if (!secondary && photos.length >= 2) secondary = photos.find(p => p.id !== chosen.id) || null;

  return await downloadUnsplashPair(chosen, secondary, visionScore);
}

async function fetchPixabayPhoto(query, destPath, apiKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const queriesToTry = buildStockQueryCandidates(query, scene);
  const relevanceKeywords = buildStockRelevanceKeywords(query, scene);
  const preferredOrientation = options.preferredOrientation || null;

  const collected = await collectRankedStockHits({
    queries: queriesToTry,
    keywords: relevanceKeywords,
    preferredOrientation,
    intentText: `${query} ${scene?.headline || ''} ${scene?.narration || ''}`,
    fetchPage: async (q) => {
      const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&image_type=photo&per_page=20&safesearch=true&min_width=800`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Pixabay Photos HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data?.hits) ? data.hits.filter(h => h.largeImageURL || h.webformatURL) : [];
    }
  });
  let hits = collected.hits;
  const matchedQuery = collected.matchedQuery;
  if (hits.length === 0) throw new Error('Nenhuma foto Pixabay relevante encontrada');
  hits = filterUnusedItems(hits, options.usedAssetIds, 'pxp');
  console.log(`🎯 [Curadoria Stock] Pixabay foto: "${matchedQuery}" · ${hits.length} candidato(s) aderente(s)`);

  const downloadPixabayPair = (primaryHit, secHit, vScore = null) => {
    markUsedItem(primaryHit, options.usedAssetIds, 'pxp');
    markUsedItem(secHit, options.usedAssetIds, 'pxp');
    return saveStockPhotoWithOptionalSecondary({
      primaryUrl: primaryHit.largeImageURL || primaryHit.webformatURL,
      secondaryUrl: wantSecondaryClip && secHit ? (secHit.largeImageURL || secHit.webformatURL) : null,
      destPath,
      secondaryDestPath,
      sourceTag: 'pixabay-photo-2.5d',
      visionScore: vScore
    });
  };

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, hits, h => h?.webformatURL || h?.previewURL);
    if (curated) {
      if (curated.useAiImage) {
        const b1 = curated.best || hits[0];
        const b2 = curated.second || hits[1] || null;
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore,
          backupDownload: () => downloadPixabayPair(b1, b2, curated.bestScore)
        };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = hits[0];
  if (!secondary && hits.length >= 2) secondary = hits.find(h => h.id !== chosen.id) || null;

  return await downloadPixabayPair(chosen, secondary, visionScore);
}

async function fetchPexelsPhoto(query, destPath, apiKey, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const queriesToTry = buildStockQueryCandidates(query, scene);
  const relevanceKeywords = buildStockRelevanceKeywords(query, scene);
  const preferredOrientation = options.preferredOrientation || null;

  const collected = await collectRankedStockHits({
    queries: queriesToTry,
    keywords: relevanceKeywords,
    preferredOrientation,
    intentText: `${query} ${scene?.headline || ''} ${scene?.narration || ''}`,
    fetchPage: async (q) => {
      const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=20`;
      const res = await fetch(url, { headers: { 'Authorization': apiKey } });
      if (!res.ok) throw new Error(`Pexels Photos HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data?.photos) ? data.photos.filter(p => p?.src?.large || p?.src?.large2x) : [];
    }
  });
  let photos = collected.hits;
  const matchedQuery = collected.matchedQuery;
  if (photos.length === 0) throw new Error('Nenhuma foto Pexels relevante encontrada');
  photos = filterUnusedItems(photos, options.usedAssetIds, 'pep');
  console.log(`🎯 [Curadoria Stock] Pexels foto: "${matchedQuery}" · ${photos.length} candidato(s) aderente(s)`);

  const downloadPexelsPair = (primaryPhoto, secPhoto, vScore = null) => {
    markUsedItem(primaryPhoto, options.usedAssetIds, 'pep');
    markUsedItem(secPhoto, options.usedAssetIds, 'pep');
    return saveStockPhotoWithOptionalSecondary({
      primaryUrl: primaryPhoto.src.large2x || primaryPhoto.src.large,
      secondaryUrl: wantSecondaryClip && secPhoto ? (secPhoto.src.large2x || secPhoto.src.large) : null,
      destPath,
      secondaryDestPath,
      sourceTag: 'pexels-photo-2.5d',
      visionScore: vScore
    });
  };

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, photos, p => p?.src?.medium || p?.src?.small);
    if (curated) {
      if (curated.useAiImage) {
        const b1 = curated.best || photos[0];
        const b2 = curated.second || photos[1] || null;
        return {
          type: 'reject_for_ai',
          improvedAiPrompt: curated.improvedAiPrompt || query,
          visionScore: curated.bestScore,
          backupDownload: () => downloadPexelsPair(b1, b2, curated.bestScore)
        };
      }
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = photos[0];
  if (!secondary && photos.length >= 2) secondary = photos.find(p => p.id !== chosen.id) || null;

  return await downloadPexelsPair(chosen, secondary, visionScore);
}

async function fetchWikimediaCommonsPhoto(query, destPath, scene = {}, options = {}) {
  const { enableVisionCuration = false, wantSecondaryClip = false, secondaryDestPath = null } = options;
  const queriesToTry = buildStockQueryCandidates(query, scene);
  const relevanceKeywords = buildStockRelevanceKeywords(query, scene);
  const preferredOrientation = options.preferredOrientation || null;

  const collected = await collectRankedStockHits({
    queries: queriesToTry,
    keywords: relevanceKeywords,
    preferredOrientation,
    intentText: `${query} ${scene?.headline || ''} ${scene?.narration || ''}`,
    fetchPage: async (q) => {
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrlimit=15&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280&format=json&origin=*`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Video360Studio/2.6 (https://video360.anauedesign.com.br; contato@anauedesign.com.br)' }
      });
      if (!res.ok) return [];
      const data = await res.json().catch(() => ({}));
      const pages = Object.values(data?.query?.pages || {});
      return pages
        .map(p => {
          const info = p?.imageinfo?.[0];
          if (!info) return null;
          const title = String(p.title || '');
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(info.mime)) return null;
          if ((info.width || 0) < 720 || (info.height || 0) < 480) return null;
          if (/logo|icon|map|chart|diagram|flag|coat_of_arms|signature|pdf|page|scan|document|museum|sculpture|painting|century|historic|antique|medieval|artifact|exhibit|statue/i.test(title)) return null;
          return { id: `wm_${p.pageid}`, title, imageWidth: info.width, imageHeight: info.height, thumbUrl: info.thumburl || info.url, fullUrl: info.thumburl || info.url };
        })
        .filter(Boolean);
    }
  });

  let candidates = collected.hits;
  const matchedQuery = collected.matchedQuery;

  if (candidates.length === 0) throw new Error('Nenhuma foto Wikimedia adequada');
  candidates = filterUnusedItems(candidates, options.usedAssetIds, 'wm');
  console.log(`🎯 [Curadoria Stock] Wikimedia: "${matchedQuery}" · ${candidates.length} candidato(s) aderente(s)`);

  let chosen = null;
  let secondary = null;
  let visionScore = null;

  if (enableVisionCuration) {
    const curated = await curateBrollCandidatesWithVision(scene, candidates, c => c.thumbUrl);
    if (curated && !curated.useAiImage) {
      chosen = curated.best;
      secondary = curated.second;
      visionScore = curated.bestScore;
    }
  }

  if (!chosen) chosen = candidates[0];
  if (!secondary && candidates.length >= 2) secondary = candidates.find(c => c.id !== chosen.id) || null;
  markUsedItem(chosen, options.usedAssetIds, 'wm');
  markUsedItem(secondary, options.usedAssetIds, 'wm');

  return await saveStockPhotoWithOptionalSecondary({
    primaryUrl: chosen.fullUrl,
    secondaryUrl: wantSecondaryClip && secondary ? secondary.fullUrl : null,
    destPath,
    secondaryDestPath,
    sourceTag: 'wikimedia-2.5d',
    visionScore
  });
}

/**
 * Resolve dimensões nativas múltiplas de 64 compatíveis com FLUX.2 Klein / SD3 / Imagen / OpenAI.
 */
function resolveAiFormatDimensions(primaryFormat = '9:16') {
  if (primaryFormat === '16:9') {
    return { width: 1344, height: 768, aspect: '16:9', sd3Aspect: '16:9', openaiSize: '1792x1024', framing: 'widescreen 16:9 cinematic composition' };
  }
  if (primaryFormat === '4:5') {
    return { width: 896, height: 1152, aspect: '3:4', sd3Aspect: '4:5', openaiSize: '1024x1792', framing: 'vertical 4:5 editorial portrait composition' };
  }
  if (primaryFormat === '1:1') {
    return { width: 1024, height: 1024, aspect: '1:1', sd3Aspect: '1:1', openaiSize: '1024x1024', framing: 'balanced square 1:1 composition' };
  }
  return { width: 768, height: 1344, aspect: '9:16', sd3Aspect: '9:16', openaiSize: '1024x1792', framing: 'vertical 9:16 portrait composition with clean breathing room at top and bottom' };
}

/**
 * Direção de Arte Semântica Unificada (v2.6.3):
 * Ancora a imagem gerada DIRETAMENTE no texto real da cena (headline + narration + role + projectTitle),
 * exigindo narrativa visual concreta/humana, safe-zones limpas no topo/base para tipografia e ZERO texto desenhado!
 */
function buildArtDirectorPrompt(query, artContext = {}) {
  const {
    primaryFormat = '9:16',
    colorGrade = 'auto',
    captionStyle = 'hormozi-bold',
    brandColors = [],
    scene = null,
    projectTitle = ''
  } = artContext;
  const dims = resolveAiFormatDimensions(primaryFormat);
  const styleDefaultMap = {
    'hormozi-bold': 'teal-orange',
    'neon-cyber': 'cyber-neon',
    'minimal-apple': 'clean-corporate',
    'editorial-clean': 'editorial-moody',
    'news-alert': 'clean-corporate',
    'luxury-gold': 'luxury-warm',
    'cinema-sub': 'vintage-film',
    'viral-hook': 'teal-orange',
    'clean-outline': 'teal-orange',
    'pop-color': 'clean-corporate',
    'serif-float': 'luxury-warm',
    'neon-glow': 'cyber-neon',
    'cinema-clean': 'vintage-film'
  };
  const grade = (!colorGrade || colorGrade === 'auto') ? (styleDefaultMap[captionStyle] || 'teal-orange') : colorGrade;
  const moodDirections = {
    'teal-orange': 'cinematic anamorphic teal shadows and warm amber highlights, dramatic rim lighting',
    'cyber-neon': 'subtle modern electric cyan and violet ambient rim lighting on a real physical environment, sleek dark shadows, photorealistic (NOT abstract sci-fi wallpaper)',
    'editorial-moody': 'dark moody editorial studio atmosphere, deep slate shadows, sleek high-contrast lighting',
    'clean-corporate': 'crisp modern architectural lighting, sleek Apple-style executive aesthetic, ultra-sharp depth of field',
    'luxury-warm': 'warm golden-hour luxury editorial photography, refined champagne highlights, rich tactile textures',
    'vintage-film': 'authentic Kodak 35mm cinema film look, organic warm halation, rich cinematic contrast',
    'mono-noir': 'high-contrast monochrome film noir photography, dramatic chiaroscuro studio lighting',
    none: 'natural photorealistic studio lighting, authentic colors'
  };
  const moodStr = moodDirections[grade] || moodDirections['teal-orange'];
  const accentHint = (brandColors?.[2] || brandColors?.[0]) ? ', subtle ambient accent light harmony' : '';

  const headline = String(scene?.headline || '').trim();
  const narration = String(scene?.narration || '').trim();
  const roleHint = scene?.role === 'hook'
    ? 'high-impact visual storytelling opening frame'
    : (scene?.role === 'cta' ? 'confident welcoming professional closing frame' : 'clear editorial storytelling frame');

  const narrativeContextParts = [];
  if (projectTitle) narrativeContextParts.push(`Video topic: "${projectTitle}"`);
  if (headline) narrativeContextParts.push(`Scene headline (pt-BR): "${headline}"`);
  if (narration) narrativeContextParts.push(`Spoken narration (pt-BR) that this photo MUST visually illustrate: "${narration}"`);

  const safeZoneRule = primaryFormat === '9:16'
    ? 'Full-bleed edge-to-edge vertical 9:16 photograph filling 100% of the canvas (NO black bars, NO blurred letterbox borders, NO split panels), with the main subject centered naturally in the middle of the frame.'
    : 'Full-bleed edge-to-edge photograph filling 100% of the canvas (NO black bars, NO blurred borders), with the main subject cleanly balanced.';

  if (narrativeContextParts.length > 0) {
    return [
      'Create a single photorealistic editorial photograph that LITERALLY and CONCRETELY depicts the real-world situation described in this scene:',
      narrativeContextParts.join(' | '),
      `Base visual direction: ${query}.`,
      'Show real human actions, tangible objects, or authentic environments that directly match the spoken meaning (avoid generic abstract light grids, random floating icons, or empty neon wallpapers).',
      `Style & Composition: ${roleHint}, ${dims.framing}, ${safeZoneRule} ${moodStr}${accentHint}, shot on 35mm cinema lens, natural shallow depth of field, ultra-detailed editorial campaign photography.`,
      'STRICT NEGATIVE RULE: ZERO text, NO readable words, NO letters, NO numbers, NO logos, NO UI labels, NO watermarks anywhere in the image.'
    ].join(' ');
  }

  return `${query}, ${dims.framing}, ${safeZoneRule} ${moodStr}${accentHint}, shot on 35mm cinema lens, photorealistic editorial campaign photography, ultra-detailed, zero text, no letters, no words, no numbers, no logos, no watermark`;
}

/**
 * Cascata NVIDIA NIM Visual GenAI 2026 (substitui flux.1-dev/schnell descontinuados em 06/12/2026):
 * 1. black-forest-labs/flux.2-klein-4b (4 steps ultra-rápido, resoluções nativas 768x1344 / 1344x768 / 1024x1024)
 * 2. stabilityai/stable-diffusion-3-medium (alta fidelidade fotográfica com aspect_ratio nativo)
 * 3. stabilityai/stable-diffusion-xl (SDXL 1.0)
 * 4. stabilityai/sdxl-turbo (4 steps sub-segundo)
 */
let nvidiaGenAiUnavailableUntil = 0;

async function fetchNvidiaFluxImage(query, destPath, apiKey, variant = 'flux', seed = 0, artContext = {}) {
  if (Date.now() < nvidiaGenAiUnavailableUntil) {
    throw new Error('NVIDIA NIM Visual GenAI indisponível nesta conta (circuit-breaker ativo)');
  }
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const prompt = buildArtDirectorPrompt(query, artContext);
  const cleanSeed = Math.abs(Number(seed) || 0) % 100000;

  const invokeNvidiaEndpoint = async (slug, payload, timeoutMs = 30000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`https://ai.api.nvidia.com/v1/genai/${slug}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data?.detail || data?.title || data?.message || `NVIDIA ${slug} HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const b64 = data?.artifacts?.[0]?.base64 || data?.image || data?.data?.[0]?.b64_json;
      if (!b64) throw new Error(`NVIDIA ${slug} não retornou base64`);
      return Buffer.from(b64, 'base64');
    } finally {
      clearTimeout(timer);
    }
  };

  const candidates = variant === 'schnell'
    ? [
        { slug: 'black-forest-labs/flux.2-klein-4b', tag: 'nvidia-flux2-klein', payloads: [
          { prompt, width: dims.width, height: dims.height, steps: 4, seed: cleanSeed },
          { prompt, width: 1024, height: 1024, steps: 4, seed: cleanSeed }
        ]},
        { slug: 'stabilityai/sdxl-turbo', tag: 'nvidia-sdxl-turbo', payloads: [
          { text_prompts: [{ text: prompt, weight: 1 }], steps: 4, cfg_scale: 0, seed: cleanSeed }
        ]},
        { slug: 'stabilityai/stable-diffusion-3-medium', tag: 'nvidia-sd3-medium', payloads: [
          { prompt, cfg_scale: 5, aspect_ratio: dims.sd3Aspect, steps: 24, seed: cleanSeed, negative_prompt: 'text, letters, watermark, logo, blurry, ugly' }
        ]}
      ]
    : [
        { slug: 'black-forest-labs/flux.2-klein-4b', tag: 'nvidia-flux2-klein', payloads: [
          { prompt, width: dims.width, height: dims.height, steps: 4, seed: cleanSeed },
          { prompt, width: 1024, height: 1024, steps: 4, seed: cleanSeed }
        ]},
        { slug: 'stabilityai/stable-diffusion-3-medium', tag: 'nvidia-sd3-medium', payloads: [
          { prompt, cfg_scale: 5, aspect_ratio: dims.sd3Aspect, steps: 28, seed: cleanSeed, negative_prompt: 'text, letters, watermark, logo, blurry, deformed' },
          { prompt, cfg_scale: 5, aspect_ratio: '1:1', steps: 28, seed: cleanSeed }
        ]},
        { slug: 'stabilityai/stable-diffusion-xl', tag: 'nvidia-sdxl', payloads: [
          { text_prompts: [{ text: prompt, weight: 1 }, { text: 'text, watermark, blurry, deformed', weight: -1 }], steps: 25, cfg_scale: 6, seed: cleanSeed }
        ]},
        { slug: 'stabilityai/sdxl-turbo', tag: 'nvidia-sdxl-turbo', payloads: [
          { text_prompts: [{ text: prompt, weight: 1 }], steps: 4, cfg_scale: 0, seed: cleanSeed }
        ]}
      ];

  let lastErr = null;
  for (const cand of candidates) {
    for (let pIdx = 0; pIdx < cand.payloads.length; pIdx++) {
      try {
        const buf = await invokeNvidiaEndpoint(cand.slug, cand.payloads[pIdx]);
        if (!buf || buf.length < 4000) throw new Error(`Buffer vazio em ${cand.slug}`);
        await sharp(buf)
          .resize(dims.width, dims.height, { fit: 'cover', position: 'attention' })
          .jpeg({ quality: 91 })
          .toFile(destPath);
        return { type: 'image', path: destPath, source: cand.tag };
      } catch (err) {
        lastErr = err;
        const msg = String(err.message || '');
        if (err.status === 401 || err.status === 402 || err.status === 403 || /not found for account/i.test(msg)) {
          nvidiaGenAiUnavailableUntil = Date.now() + 15 * 60 * 1000;
          throw new Error(`NVIDIA NIM Visual indisponível na conta (${msg.slice(0, 90)})`);
        }
        // Se não for erro 422 de schema/dimensão, pula para o próximo modelo NVIDIA
        if (err.status !== 422 && err.status !== 400) break;
      }
    }
  }

  throw lastErr || new Error('Todos os endpoints visuais NVIDIA NIM falharam');
}

/**
 * Geração Nativa de Imagem via OpenRouter Multimodal 2026 (cascata: Gemini 3.1 Flash Lite Image -> Nano Banana 3 -> Gemini 2.5 Flash Image).
 */
async function fetchOpenRouterImage(query, destPath, apiKey, artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const prompt = buildArtDirectorPrompt(query, artContext);
  const models = [
    'google/gemini-3.1-flash-lite-image',
    'google/gemini-nano-banana-3',
    'google/gemini-2.5-flash-image'
  ];

  let lastErr = null;
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 32000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.BASE_URL || 'https://video360.anauedesign.com.br',
          'X-Title': 'Video360 Studio'
        },
        body: JSON.stringify({
          model,
          modalities: ['image', 'text'],
          image_config: { aspect_ratio: dims.aspect },
          messages: [{ role: 'user', content: `Generate a photorealistic image with NO text, letters, or watermarks: ${prompt}` }]
        }),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data?.error?.message || `OpenRouter (${model}) HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }

      const msg = data?.choices?.[0]?.message || {};
      let imgUrlOrData = msg.images?.[0]?.image_url?.url
        || msg.images?.[0]?.url
        || (typeof msg.images?.[0] === 'string' ? msg.images[0] : '');

      if (!imgUrlOrData && Array.isArray(msg.content)) {
        const imgPart = msg.content.find(c => (c?.type === 'image_url' && c?.image_url?.url) || c?.inline_data?.data);
        if (imgPart?.image_url?.url) imgUrlOrData = imgPart.image_url.url;
        else if (imgPart?.inline_data?.data) imgUrlOrData = `data:image/png;base64,${imgPart.inline_data.data}`;
      }
      if (!imgUrlOrData && typeof msg.content === 'string') {
        const m = msg.content.match(/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+/);
        if (m) imgUrlOrData = m[0];
      }
      if (!imgUrlOrData) throw new Error(`OpenRouter (${model}) não retornou imagem`);

      let buf;
      if (imgUrlOrData.startsWith('data:image')) {
        buf = Buffer.from(imgUrlOrData.split(',')[1], 'base64');
      } else if (imgUrlOrData.startsWith('http')) {
        buf = await downloadBufferWithTimeout(imgUrlOrData, 15000);
      }
      if (!buf || buf.length < 4000) throw new Error(`Imagem OpenRouter (${model}) vazia`);

      await sharp(buf)
        .resize(dims.width, dims.height, { fit: 'cover', position: 'attention' })
        .jpeg({ quality: 91 })
        .toFile(destPath);
      return { type: 'image', path: destPath, source: `openrouter-${model.split('/')[1]}` };
    } catch (err) {
      lastErr = err;
      if (err.status === 401 || err.status === 402) break;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr || new Error('OpenRouter Image falhou');
}

async function fetchGeminiNativeImage(query, destPath, apiKey, artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const prompt = buildArtDirectorPrompt(query, artContext);
  const models = ['gemini-2.5-flash-image', 'gemini-2.0-flash-exp-image-generation'];

  let lastErr = null;
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `Generate a photorealistic image with zero text: ${prompt}` }] }],
          generationConfig: { responseModalities: ['IMAGE', 'TEXT'] }
        }),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Gemini (${model}) HTTP ${res.status}`);
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find(p => p?.inlineData?.data || p?.inline_data?.data);
      const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
      if (!b64) throw new Error(`Gemini (${model}) não retornou base64`);
      await sharp(Buffer.from(b64, 'base64'))
        .resize(dims.width, dims.height, { fit: 'cover', position: 'attention' })
        .jpeg({ quality: 91 })
        .toFile(destPath);
      return { type: 'image', path: destPath, source: 'gemini-native-image' };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Gemini Native Image falhou');
}

async function fetchGoogleImagen(query, destPath, apiKey, artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: buildArtDirectorPrompt(query, artContext) }],
        parameters: { sampleCount: 1, aspectRatio: dims.aspect }
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Imagen HTTP ${res.status}`);
    const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) throw new Error('Google Imagen 3 não retornou base64');
    await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: 'google-imagen-3' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenAiImage(query, destPath, apiKey, artContext = {}) {
  const dims = resolveAiFormatDimensions(artContext.primaryFormat);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 32000);
  try {
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'dall-e-3',
        prompt: buildArtDirectorPrompt(query, artContext),
        n: 1,
        size: dims.openaiSize,
        response_format: 'b64_json'
      }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `OpenAI Image HTTP ${res.status}`);
    const b64 = data?.data?.[0]?.b64_json;
    if (!b64) throw new Error('OpenAI Image não retornou base64');
    await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 91 }).toFile(destPath);
    return { type: 'image', path: destPath, source: 'openai-dalle3' };
  } finally {
    clearTimeout(timer);
  }
}

// Fila leve + cooldown de rate-limit (45s) para evitar esperas redundantes no Pollinations gratuito
let pollinationsChain = Promise.resolve();
let lastPollinationsAt = 0;
let pollinationsCooldownUntil = 0;

function enqueuePollinationsSlot(taskFn) {
  if (Date.now() < pollinationsCooldownUntil) {
    return Promise.reject(new Error('Pollinations em cooldown temporário de rede (45s)'));
  }
  const next = pollinationsChain.then(async () => {
    if (Date.now() < pollinationsCooldownUntil) {
      throw new Error('Pollinations em cooldown temporário de rede (45s)');
    }
    const elapsed = Date.now() - lastPollinationsAt;
    if (elapsed < 1100) {
      await new Promise(r => setTimeout(r, 1100 - elapsed));
    }
    try {
      return await taskFn();
    } finally {
      lastPollinationsAt = Date.now();
    }
  });
  pollinationsChain = next.catch(() => {});
  return next;
}

async function fetchPollinationsImage(query, destPath, seed = 101, model = 'flux', artContext = {}) {
  return enqueuePollinationsSlot(async () => {
    const dims = resolveAiFormatDimensions(artContext.primaryFormat);
    const shortPrompt = `${String(query || 'modern dark studio desk').slice(0, 140)}, cinematic editorial photography, dramatic lighting, photorealistic, no text, no watermark`;
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(shortPrompt)}?width=${dims.width}&height=${dims.height}&seed=${seed}&nologo=true&model=${encodeURIComponent(model)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 24000);
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Video360Studio/2.6',
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        },
        signal: controller.signal
      });
      if (res.status === 402 || res.status === 429) {
        pollinationsCooldownUntil = Date.now() + 45000;
        throw new Error(`Pollinations (${model}) HTTP ${res.status} (limite gratuito por IP)`);
      }
      if (!res.ok) throw new Error(`Pollinations (${model}) HTTP ${res.status}`);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('image')) {
        throw new Error(`Pollinations (${model}) retornou ${ct || 'não-imagem'} (rate limit)`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 6000) throw new Error('Imagem Pollinations vazia');

      // Recorta 6.5% da base (e 3% nas laterais) para eliminar marca d'água inferior do Pollinations mantendo o aspect ratio!
      const meta = await sharp(buf).metadata();
      const srcW = meta.width || dims.width;
      const srcH = meta.height || dims.height;
      const cropLeft = Math.round(srcW * 0.03);
      const cropWidth = Math.max(200, srcW - cropLeft * 2);
      const cropHeight = Math.max(200, Math.round(srcH * 0.93));

      await sharp(buf)
        .extract({ left: cropLeft, top: 0, width: cropWidth, height: cropHeight })
        .resize(dims.width, dims.height, { fit: 'cover', position: 'center' })
        .jpeg({ quality: 90 })
        .toFile(destPath);

      return { type: 'image', path: destPath, source: `pollinations-${model}` };
    } finally {
      clearTimeout(timer);
    }
  });
}

function resolveInheritedImageKeys() {
  const s = loadSettings();
  const llm = s.llm || {};
  const jev = s.jev || {};
  const tts = s.tts || {};

  const nvidiaKey = (llm.apiKey && (llm.provider === 'nvidia' || llm.apiKey.startsWith('nvapi-')))
    ? llm.apiKey.trim()
    : (process.env.NVIDIA_API_KEY || '').trim();

  const geminiKey = (llm.apiKey && (llm.provider === 'gemini' || llm.apiKey.startsWith('AIza')))
    ? llm.apiKey.trim()
    : (process.env.GEMINI_API_KEY || '').trim();

  const openrouterKey = (llm.apiKey && (llm.provider === 'openrouter' || llm.apiKey.startsWith('sk-or-')))
    ? llm.apiKey.trim()
    : ((jev.apiKey && jev.apiKey.startsWith('sk-or-')) ? jev.apiKey.trim() : (process.env.OPENROUTER_API_KEY || '').trim());

  const openaiKey = tts.openaiApiKey
    || ((llm.apiKey && (llm.provider === 'openai' || (llm.apiKey.startsWith('sk-') && !llm.apiKey.startsWith('sk-or-') && !llm.apiKey.startsWith('sk-ant-')))) ? llm.apiKey.trim() : '')
    || (process.env.OPENAI_API_KEY || '').trim();

  return { nvidiaKey, geminiKey, openrouterKey, openaiKey };
}

/**
 * Executa a cascata de geração de imagem IA priorizando o motor escolhido pelo usuário,
 * mas aproveitando TODAS as chaves configuradas antes de cair no fallback público gratuito!
 */
async function generateAiSceneImageWithCascade(query, destPath, seed = 101, preferredProvider = 'auto', artContext = {}) {
  const keys = resolveInheritedImageKeys();
  const pref = (preferredProvider || 'auto').toLowerCase();
  if (pref === 'none') return null;

  const fastMode = Boolean(artContext.isDraft);
  const attempts = [];
  const usedTags = new Set();
  const pushOnce = (tag, fn) => {
    if (!usedTags.has(tag)) {
      usedTags.add(tag);
      attempts.push(fn);
    }
  };

  // 1. Motor preferido do usuário em 1º lugar
  if (pref === 'nvidia-schnell' && keys.nvidiaKey) {
    pushOnce('nvidia', () => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, 'schnell', seed, artContext));
  } else if (pref === 'nvidia-flux' && keys.nvidiaKey) {
    pushOnce('nvidia', () => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, fastMode ? 'schnell' : 'flux', seed, artContext));
  } else if (pref === 'openrouter-image' && keys.openrouterKey) {
    pushOnce('openrouter', () => fetchOpenRouterImage(query, destPath, keys.openrouterKey, artContext));
  } else if ((pref === 'gemini-image' || pref === 'google-imagen') && keys.geminiKey) {
    pushOnce('gemini', () => fetchGeminiNativeImage(query, destPath, keys.geminiKey, artContext));
    pushOnce('imagen', () => fetchGoogleImagen(query, destPath, keys.geminiKey, artContext));
  } else if (pref === 'openai-image' && keys.openaiKey) {
    pushOnce('openai', () => fetchOpenAiImage(query, destPath, keys.openaiKey, artContext));
  } else if (pref === 'pollinations-turbo') {
    pushOnce('poll-turbo', () => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
  } else if (pref === 'pollinations-flux') {
    pushOnce('poll-flux', () => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  }

  // 2. Demais chaves autenticadas disponíveis na conta como backup automático de alta confiabilidade
  if (keys.nvidiaKey) {
    pushOnce('nvidia', () => fetchNvidiaFluxImage(query, destPath, keys.nvidiaKey, fastMode ? 'schnell' : 'flux', seed, artContext));
  }
  if (keys.openrouterKey) {
    pushOnce('openrouter', () => fetchOpenRouterImage(query, destPath, keys.openrouterKey, artContext));
  }
  if (keys.geminiKey) {
    pushOnce('gemini', () => fetchGeminiNativeImage(query, destPath, keys.geminiKey, artContext));
    pushOnce('imagen', () => fetchGoogleImagen(query, destPath, keys.geminiKey, artContext));
  }
  if (keys.openaiKey) {
    pushOnce('openai', () => fetchOpenAiImage(query, destPath, keys.openaiKey, artContext));
  }

  // 3. Fallback público gratuito Pollinations (sem marca d'água)
  if (fastMode) {
    pushOnce('poll-turbo', () => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
    pushOnce('poll-flux', () => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
  } else {
    pushOnce('poll-flux', () => fetchPollinationsImage(query, destPath, seed, 'flux', artContext));
    pushOnce('poll-turbo', () => fetchPollinationsImage(query, destPath, seed, 'turbo', artContext));
  }

  let lastErr = null;
  for (const run of attempts) {
    try {
      return await run();
    } catch (err) {
      lastErr = err;
      console.warn(`⚠️ [IA Visual] Tentativa falhou (${err.message}). Tentando próximo motor na cascata...`);
    }
  }
  throw lastErr || new Error('Todos os motores de imagem IA falharam.');
}

async function createBrandedBackdropImage(destPath, colors = ['#0052FF', '#0A0E17', '#00D2FF'], sceneIdx = 1) {
  const c0 = colors[0] || '#0052FF';
  const c2 = colors[2] || colors[0] || '#00D2FF';
  const cx1 = 20 + ((sceneIdx * 19) % 65);
  const cy1 = 22 + ((sceneIdx * 17) % 55);
  const cx2 = 82 - ((sceneIdx * 13) % 55);
  const cy2 = 78 - ((sceneIdx * 15) % 45);

  const svg = Buffer.from(`
    <svg width="1440" height="1440" viewBox="0 0 1440 1440" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#050814" />
          <stop offset="50%" stop-color="#0B1328" />
          <stop offset="100%" stop-color="#0F1B38" />
        </linearGradient>
        <radialGradient id="g1" cx="${cx1}%" cy="${cy1}%" r="55%">
          <stop offset="0%" stop-color="${c2}" stop-opacity="0.45" />
          <stop offset="100%" stop-color="${c2}" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="g2" cx="${cx2}%" cy="${cy2}%" r="55%">
          <stop offset="0%" stop-color="${c0}" stop-opacity="0.42" />
          <stop offset="100%" stop-color="${c0}" stop-opacity="0" />
        </radialGradient>
        <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
          <circle cx="24" cy="24" r="1.4" fill="#ffffff" fill-opacity="0.07" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#bg)" />
      <rect width="100%" height="100%" fill="url(#grid)" />
      <rect width="100%" height="100%" fill="url(#g1)" />
      <rect width="100%" height="100%" fill="url(#g2)" />
      <line x1="0" y1="${340 + sceneIdx * 70}" x2="1440" y2="${520 + sceneIdx * 50}" stroke="${c2}" stroke-opacity="0.18" stroke-width="2" />
    </svg>
  `);

  await sharp(svg).jpeg({ quality: 92 }).toFile(destPath);
  return { type: 'image', path: destPath, source: 'branded-studio' };
}

/**
 * Extrai ou redimensiona um preview JPEG leve (540px) da mídia resolvida da cena
 * para alimentar imediatamente o Storyboard Ao Vivo e os cards de cenas no Estúdio.
 */
async function extractVisualPreviewJpeg(visualAsset, previewDestPath) {
  if (!visualAsset?.path || !fs.existsSync(visualAsset.path)) return false;
  try {
    fs.mkdirSync(path.dirname(previewDestPath), { recursive: true });
    if (visualAsset.type === 'video') {
      await runFfmpeg([
        '-y',
        '-ss', '0.4',
        '-i', visualAsset.path,
        '-frames:v', '1',
        '-vf', 'scale=540:-2',
        '-q:v', '4',
        previewDestPath
      ], 15000);
      return fs.existsSync(previewDestPath);
    }
    await sharp(visualAsset.path)
      .resize(540, null, { withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toFile(previewDestPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve e baixa/gera a mídia visual de uma cena específica com Rede de Segurança Real-Media.
 */
async function resolveSceneVisual(scene, workDir, options = {}) {
  const savedMedia = loadSettings().media || {};
  const {
    brandColors = ['#0052FF', '#0A0E17', '#00D2FF'],
    sourceImagePath = null,
    useAiVisuals = savedMedia.useAiVisuals !== false,
    pixabayApiKey = savedMedia.pixabayApiKey || process.env.PIXABAY_API_KEY,
    pexelsApiKey = savedMedia.pexelsApiKey || process.env.PEXELS_API_KEY,
    unsplashAccessKey = savedMedia.unsplashAccessKey || process.env.UNSPLASH_ACCESS_KEY,
    mediaStrategy = 'smart', // 'smart' | 'photo-ai-25d' | 'ai-only' | 'video-first'
    primaryFormat = '9:16',
    colorGrade = 'auto',
    captionStyle = 'hormozi-bold',
    projectSeed = 4200,
    preferFastTiny = false,
    isDraft = false,
    enableVisionCuration = false,
    wantSecondaryClip = false,
    usedAssetIds = null,
    projectTitle = ''
  } = options;
  const artContext = { primaryFormat, colorGrade, captionStyle, brandColors, isDraft, scene, projectTitle };

  const idx = scene.id || 1;
  const imgDest = path.join(workDir, `scene_${idx}_visual.jpg`);
  const secImgDest = path.join(workDir, `scene_${idx}_visual_b.jpg`);
  const vidDest = path.join(workDir, `scene_${idx}_broll.mp4`);
  const secVidDest = path.join(workDir, `scene_${idx}_broll_b.mp4`);
  let aiQueryOverride = null;
  let stockBackupDownloader = null;

  // 0. Mídia própria enviada pelo usuário para esta cena (prioridade absoluta!)
  if (scene.customMediaPath && fs.existsSync(scene.customMediaPath)) {
    const isVid = scene.customMediaType === 'video' || /\.(mp4|mov|webm|mkv)$/i.test(scene.customMediaPath);
    if (isVid) {
      fs.copyFileSync(scene.customMediaPath, vidDest);
      return { type: 'video', path: vidDest, source: 'user-upload-video' };
    }
    await sharp(scene.customMediaPath).jpeg({ quality: 92 }).toFile(imgDest);
    return { type: 'image', path: imgDest, source: 'user-upload-image' };
  }

  // 1. Se a cena 1 (hook) recebeu uma imagem de capa real do Social360 / usuário
  if (idx === 1 && sourceImagePath && fs.existsSync(sourceImagePath)) {
    fs.copyFileSync(sourceImagePath, imgDest);
    return { type: 'image', path: imgDest, source: 'source-cover' };
  }

  const query = scene.visualQuery || 'modern business technology';
  const sceneMode = scene.visualMode || 'auto';
  const stockOrientation = primaryFormat === '16:9' ? 'landscape' : 'portrait';
  const wantsAiFirst = mediaStrategy === 'ai-only' || sceneMode === 'ai_image';
  const skipVideos = mediaStrategy === 'photo-ai-25d' || wantsAiFirst || sceneMode === 'stock_photo' || sceneMode === 'source_image';
  const skipPhotos = wantsAiFirst || sceneMode === 'source_image';
  const videoVisionGate = enableVisionCuration && mediaStrategy !== 'video-first';

  // NÍVEL 1: Stock Vídeos HD (Pixabay Video -> Pexels Video) com Vision Relevance Gate
  if (!skipVideos) {
    let videoRejectedByVision = false;
    if (pixabayApiKey) {
      try {
        const pxRes = await fetchPixabayVideo(query, vidDest, pixabayApiKey, scene, {
          preferFastTiny,
          enableVisionCuration: videoVisionGate,
          wantSecondaryClip,
          secondaryDestPath: secVidDest,
          preferredOrientation: stockOrientation,
          usedAssetIds
        });
        if (pxRes.type === 'reject_for_ai') {
          videoRejectedByVision = true;
          aiQueryOverride = pxRes.improvedAiPrompt;
          if (!stockBackupDownloader && pxRes.backupDownload) stockBackupDownloader = pxRes.backupDownload;
          console.log(`📸 [Cascata Visual] Cena ${idx}: Vídeo Pixabay reprovado (★${pxRes.visionScore}/10) → buscando Foto Stock HD / IA 2.5D!`);
        } else {
          return pxRes;
        }
      } catch (err) {
        console.warn(`⚠️ [B-Roll] Pixabay Video falhou na cena ${idx} (${err.message}).`);
      }
    }

    if (!videoRejectedByVision && pexelsApiKey) {
      try {
        const peRes = await fetchPexelsVideo(query, stockOrientation, vidDest, pexelsApiKey, scene, {
          enableVisionCuration: videoVisionGate,
          wantSecondaryClip,
          secondaryDestPath: secVidDest,
          preferredOrientation: stockOrientation,
          usedAssetIds
        });
        if (peRes.type === 'reject_for_ai') {
          aiQueryOverride = peRes.improvedAiPrompt;
          if (!stockBackupDownloader && peRes.backupDownload) stockBackupDownloader = peRes.backupDownload;
          console.log(`📸 [Cascata Visual] Cena ${idx}: Vídeo Pexels reprovado (★${peRes.visionScore}/10) → buscando Foto Stock HD / IA 2.5D!`);
        } else {
          return peRes;
        }
      } catch (err) {
        console.warn(`⚠️ [B-Roll] Pexels Video falhou na cena ${idx} (${err.message}).`);
      }
    }
  }

  // NÍVEL 2: Stock Fotos HD Editoriais + Animação 2.5D (Unsplash -> Pixabay Photos -> Pexels Photos)
  if (!skipPhotos) {
    const photoQuery = aiQueryOverride || query;
    const photoOpts = {
      enableVisionCuration,
      wantSecondaryClip,
      secondaryDestPath: secImgDest,
      preferredOrientation: stockOrientation,
      usedAssetIds
    };

    const photoProviders = [];
    if (unsplashAccessKey) photoProviders.push({ name: 'Unsplash', run: () => fetchUnsplashPhoto(photoQuery, imgDest, unsplashAccessKey, scene, photoOpts) });
    if (pixabayApiKey) photoProviders.push({ name: 'Pixabay Photos', run: () => fetchPixabayPhoto(photoQuery, imgDest, pixabayApiKey, scene, photoOpts) });
    if (pexelsApiKey) photoProviders.push({ name: 'Pexels Photos', run: () => fetchPexelsPhoto(photoQuery, imgDest, pexelsApiKey, scene, photoOpts) });

    for (const prov of photoProviders) {
      try {
        const phRes = await prov.run();
        if (phRes.type === 'reject_for_ai') {
          aiQueryOverride = phRes.improvedAiPrompt || photoQuery;
          if (phRes.backupDownload) stockBackupDownloader = phRes.backupDownload;
          console.log(`🎨 [Cascata Visual] Cena ${idx}: Foto ${prov.name} reprovada (★${phRes.visionScore}/10 < 7.5) → gerando cena sob medida com IA Visual!`);
          break;
        }
        return phRes;
      } catch (err) {
        console.warn(`⚠️ [Foto Stock] ${prov.name} falhou na cena ${idx} (${err.message}).`);
      }
    }
  }

  // NÍVEL 3: Imagem conceitual dirigida pela LLM + Animação 2.5D (NVIDIA FLUX.2/SD3 / OpenRouter Nano Banana / Gemini / OpenAI / Pollinations)
  // Se o usuário pediu explicitamente 'ai-only' ou 'ai_image', garantimos a execução da IA mesmo se useAiVisuals estiver desmarcado!
  const configuredAiProvider = savedMedia.aiVisualProvider || (useAiVisuals ? 'auto' : 'none');
  const effectiveAiProvider = (wantsAiFirst && configuredAiProvider === 'none') ? 'auto' : configuredAiProvider;
  const shouldRunAi = (useAiVisuals || wantsAiFirst) && effectiveAiProvider !== 'none' && sceneMode !== 'source_image';

  if (shouldRunAi) {
    try {
      const seed1 = (Number(projectSeed) || 4200) + idx * 73;
      const aiRes = await generateAiSceneImageWithCascade(
        aiQueryOverride || query,
        imgDest,
        seed1,
        effectiveAiProvider,
        artContext
      );
      if (aiRes) {
        aiRes.source = aiQueryOverride ? `${aiRes.source} (direção-llm 2.5D)` : `${aiRes.source} (2.5D)`;
        if (wantSecondaryClip && !isDraft && wantsAiFirst) {
          try {
            const secAi = await generateAiSceneImageWithCascade(
              `${aiQueryOverride || query}, alternative wide camera angle`,
              secImgDest,
              seed1 + 19,
              effectiveAiProvider,
              artContext
            );
            if (secAi) aiRes.secondaryVisual = { type: 'image', path: secImgDest, source: `${secAi.source}-multicut` };
          } catch {}
        }
        return aiRes;
      }
    } catch (err) {
      console.warn(`⚠️ [B-Roll] IA Visual falhou na cena ${idx} (${err.message}). Ativando Rede de Segurança Real-Media...`);
    }
  }

  // NÍVEL 4: REDE DE SEGURANÇA REAL-MEDIA (nunca deixa a cena sem imagem/vídeo se houver backup Stock, Pixabay, Unsplash, Pexels ou Wikimedia!)
  if (stockBackupDownloader) {
    try {
      const backupAsset = await stockBackupDownloader();
      if (backupAsset) return backupAsset;
    } catch {}
  }

  // Se era ai-only (ou skipPhotos/skipVideos pulou as buscas acima) e a IA falhou, busca mídia real imediatamente!
  if (sceneMode !== 'source_image') {
    const fallbackPhotoProviders = [];
    if (unsplashAccessKey) fallbackPhotoProviders.push(() => fetchUnsplashPhoto(query, imgDest, unsplashAccessKey, scene, { enableVisionCuration: false, wantSecondaryClip: false, preferredOrientation: stockOrientation, usedAssetIds }));
    if (pixabayApiKey) fallbackPhotoProviders.push(() => fetchPixabayPhoto(query, imgDest, pixabayApiKey, scene, { enableVisionCuration: false, wantSecondaryClip: false, preferredOrientation: stockOrientation, usedAssetIds }));
    if (pexelsApiKey) fallbackPhotoProviders.push(() => fetchPexelsPhoto(query, imgDest, pexelsApiKey, scene, { enableVisionCuration: false, wantSecondaryClip: false, preferredOrientation: stockOrientation, usedAssetIds }));

    for (const runFallbackPhoto of fallbackPhotoProviders) {
      try {
        const fbPhoto = await runFallbackPhoto();
        if (fbPhoto && fbPhoto.type === 'image') return fbPhoto;
      } catch {}
    }

    if (pixabayApiKey) {
      try {
        const fbVid = await fetchPixabayVideo(query, vidDest, pixabayApiKey, scene, { preferFastTiny: true, enableVisionCuration: false, preferredOrientation: stockOrientation, usedAssetIds });
        if (fbVid && fbVid.type === 'video') return fbVid;
      } catch {}
    }
    if (pexelsApiKey) {
      try {
        const fbVid = await fetchPexelsVideo(query, stockOrientation, vidDest, pexelsApiKey, scene, { enableVisionCuration: false, preferredOrientation: stockOrientation, usedAssetIds });
        if (fbVid && fbVid.type === 'video') return fbVid;
      } catch {}
    }

    try {
      const wmRes = await fetchWikimediaCommonsPhoto(aiQueryOverride || query, imgDest, scene, {
        enableVisionCuration: false,
        wantSecondaryClip,
        secondaryDestPath: secImgDest,
        preferredOrientation: stockOrientation,
        usedAssetIds
      });
      if (wmRes && wmRes.type === 'image') return wmRes;
    } catch {}
  }

  // 5. Se existir sourceImagePath (ex: imagem do pacote Social360), reaproveita nas cenas se falhou download externo
  if (sourceImagePath && fs.existsSync(sourceImagePath)) {
    fs.copyFileSync(sourceImagePath, imgDest);
    return { type: 'image', path: imgDest, source: 'source-image' };
  }

  // 6. Último recurso estritamente offline: backdrop procedural da marca
  return await createBrandedBackdropImage(imgDest, brandColors, idx);
}

/**
 * Testa o motor de geração de imagens IA em 1 clique na tela de Configurações.
 */
async function testAiImageGeneration({ provider = 'auto' } = {}) {
  const startedAt = Date.now();
  const tmpFile = path.join(os.tmpdir(), `v360_ai_img_test_${Date.now()}.jpg`);
  try {
    const effective = provider === 'none' ? 'auto' : provider;
    const res = await generateAiSceneImageWithCascade(
      'glowing modern smartphone on sleek dark executive desk, subtle blue neon light',
      tmpFile,
      2026,
      effective,
      { primaryFormat: '9:16', colorGrade: 'cyber-neon', captionStyle: 'neon-cyber', isDraft: false }
    );
    const meta = await sharp(tmpFile).metadata();
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    return {
      ok: true,
      source: res.source,
      width: meta.width,
      height: meta.height,
      elapsedSec: Number(elapsedSec),
      message: `Imagem IA gerada com sucesso via ${res.source} (${meta.width}x${meta.height}px em ${elapsedSec}s)!`
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message
    };
  } finally {
    if (fs.existsSync(tmpFile)) {
      try { fs.unlinkSync(tmpFile); } catch {}
    }
  }
}

module.exports = {
  resolveSceneVisual,
  createBrandedBackdropImage,
  extractVisualPreviewJpeg,
  testAiImageGeneration,
  buildStockQueryCandidates,
  buildStockRelevanceKeywords,
  rankStockCandidatesByRelevance,
  collectRankedStockHits
};
