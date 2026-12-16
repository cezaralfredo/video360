const fs = require('fs');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const { runFfmpeg, probeDuration } = require('../engine/ffmpeg');
const { loadSettings } = require('../config/settingsStore');
const { VOICE_CATALOG } = require('../contracts/designTokens');

/**
 * Motor TTS Neural Multi-Provedor (pt-BR — Video360 Studio v2.6)
 * - Respeita 100% a voz escolhida no projeto (`pt-BR-AntonioNeural`, `pt-BR-FranciscaNeural`, `pt-BR-ThalitaMultilingualNeural`, OpenAI, ElevenLabs).
 * - Captura WordBoundaries reais para sincronia Karaokê exata.
 * - Suporta preview rápido em memória (`synthesizeVoicePreviewBuffer`) para o botão "🔊 Ouvir Voz" na UI.
 */

const EDGE_VOICES_PTBR = [
  { id: 'pt-BR-AntonioNeural', name: 'Antônio Neural (Masculina Executiva · Autoridade)' },
  { id: 'pt-BR-FranciscaNeural', name: 'Francisca Neural (Feminina Comercial · Natural)' },
  { id: 'pt-BR-ThalitaMultilingualNeural', name: 'Thalita Neural (Feminina Dinâmica · Moderna)' }
];

const OPENAI_VOICES = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];

function splitIntoChunks(text, maxLen = 175) {
  const clean = String(text || '').replace(/[*#_~`]/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [clean];
  const chunks = [];

  for (let s of sentences) {
    s = s.trim();
    if (!s) continue;
    if (s.length <= maxLen) {
      chunks.push(s);
    } else {
      const words = s.split(/\s+/);
      let cur = '';
      for (const w of words) {
        if ((cur + ' ' + w).trim().length <= maxLen) {
          cur = (cur + ' ' + w).trim();
        } else {
          if (cur) chunks.push(cur);
          cur = w;
        }
      }
      if (cur) chunks.push(cur);
    }
  }
  return chunks;
}

function resolveEffectiveVoiceOptions(options = {}) {
  const saved = loadSettings();
  const savedTts = saved.tts || {};
  const savedOpenAiFallback = saved.llm?.provider === 'openai' ? saved.llm?.apiKey : '';

  let rawVoice = String(options.voice || '').trim();
  let rawProvider = String(options.voiceProvider || '').trim().toLowerCase();

  if (rawVoice.startsWith('openai:')) {
    rawProvider = 'openai';
    rawVoice = rawVoice.split(':')[1] || 'onyx';
  } else if (rawVoice.startsWith('elevenlabs:')) {
    rawProvider = 'elevenlabs';
    rawVoice = rawVoice.split(':')[1] || '';
  } else if (/Neural$/i.test(rawVoice) && (!rawProvider || rawProvider === 'auto')) {
    rawProvider = 'edge-neural';
  }

  const voiceProvider = (rawProvider && rawProvider !== 'auto')
    ? rawProvider
    : (savedTts.provider || 'auto');

  const edgeVoice = /Neural$/i.test(rawVoice)
    ? rawVoice
    : (options.edgeVoice || savedTts.edgeVoice || 'pt-BR-AntonioNeural');

  const openaiVoice = OPENAI_VOICES.includes(rawVoice)
    ? rawVoice
    : (OPENAI_VOICES.includes(savedTts.openaiVoice) ? savedTts.openaiVoice : 'onyx');

  const elevenVoiceId = (voiceProvider === 'elevenlabs' && rawVoice && rawVoice !== 'default')
    ? rawVoice
    : (options.elevenLabsVoiceId || savedTts.elevenLabsVoiceId || process.env.ELEVENLABS_VOICE_ID);

  const speed = Math.max(0.8, Math.min(1.35, Number(options.speed) || 1.04));
  const openaiApiKey = options.openaiApiKey || savedTts.openaiApiKey || savedOpenAiFallback || process.env.OPENAI_API_KEY;
  const elevenLabsApiKey = options.elevenLabsApiKey || savedTts.elevenLabsApiKey || process.env.ELEVENLABS_API_KEY;

  return {
    voiceProvider,
    edgeVoice,
    openaiVoice,
    elevenVoiceId,
    speed,
    openaiApiKey,
    elevenLabsApiKey
  };
}

async function synthesizeEdgeNeural(text, voice = 'pt-BR-AntonioNeural', speed = 1.0) {
  const tts = new MsEdgeTTS();
  const ratePct = Math.round(((Math.max(0.8, Math.min(1.35, Number(speed) || 1.0)) - 1.0) * 100));
  const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;

  try {
    await tts.setMetadata(
      voice || 'pt-BR-AntonioNeural',
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      { wordBoundaryEnabled: true }
    );

    const { audioStream, metadataStream } = tts.toStream(text, { rate: rateStr });
    const audioChunks = [];
    const wordTimings = [];

    audioStream.on('data', (chunk) => audioChunks.push(chunk));
    if (metadataStream) {
      metadataStream.on('data', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString());
          const items = Array.isArray(parsed?.Metadata) ? parsed.Metadata : [];
          for (const item of items) {
            if (item?.Type === 'WordBoundary' && item?.Data?.text?.Text) {
              const startSec = Number(item.Data.Offset || 0) / 10000000;
              const durSec = Number(item.Data.Duration || 0) / 10000000;
              wordTimings.push({
                word: String(item.Data.text.Text).trim(),
                start: Number(startSec.toFixed(3)),
                end: Number((startSec + Math.max(0.08, durSec)).toFixed(3))
              });
            }
          }
        } catch {}
      });
    }

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Edge Neural TTS timeout (20s)')), 20000);
      audioStream.on('end', () => { clearTimeout(timer); resolve(); });
      audioStream.on('error', (e) => { clearTimeout(timer); reject(e); });
    });

    const buffer = Buffer.concat(audioChunks);
    if (buffer.length < 400) throw new Error('Áudio vazio do Edge Neural TTS');
    return { buffer, wordTimings };
  } finally {
    try { tts.close(); } catch {}
  }
}

async function synthesizeOpenAi(text, voice = 'onyx', speed = 1.0, apiKey) {
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'tts-1',
      input: text,
      voice: OPENAI_VOICES.includes(voice) ? voice : 'onyx',
      speed: Math.max(0.75, Math.min(1.5, Number(speed) || 1.0)),
      response_format: 'mp3'
    })
  });
  if (!res.ok) throw new Error(`OpenAI TTS HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function synthesizeElevenLabs(text, voiceId, apiKey) {
  const vId = voiceId || process.env.ELEVENLABS_VOICE_ID || 'pNInz6obpgDQGcFmaJgB';
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vId)}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      'Accept': 'audio/mpeg'
    },
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.5, similarity_boost: 0.75 }
    })
  });
  if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function synthesizeGoogleFree(text) {
  const chunks = splitIntoChunks(text, 175);
  const buffers = [];
  for (const chunk of chunks) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunk)}&tl=pt-BR&client=tw-ob`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      }
    });
    if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
    buffers.push(Buffer.from(await res.arrayBuffer()));
  }
  return Buffer.concat(buffers);
}

async function synthesizeRawBufferWithCascade(cleanText, resolved) {
  const {
    voiceProvider,
    edgeVoice,
    openaiVoice,
    elevenVoiceId,
    speed,
    openaiApiKey,
    elevenLabsApiKey
  } = resolved;

  let buffer = null;
  let providerUsed = 'silence';
  let wordTimings = [];
  let requests = 0;
  const attemptedProviders = [];

  if (!cleanText) return { buffer: null, providerUsed, wordTimings, requests };

  if (!buffer && (voiceProvider === 'elevenlabs' || (voiceProvider === 'auto' && elevenLabsApiKey)) && elevenLabsApiKey) {
    try {
      attemptedProviders.push('elevenlabs');
      requests += 1;
      buffer = await synthesizeElevenLabs(cleanText, elevenVoiceId, elevenLabsApiKey);
      providerUsed = 'elevenlabs';
    } catch (err) {
      console.warn(`⚠️ [TTS] ElevenLabs falhou (${err.message}). Tentando próximo motor...`);
    }
  }

  if (!buffer && (voiceProvider === 'openai' || (voiceProvider === 'auto' && openaiApiKey)) && openaiApiKey) {
    try {
      attemptedProviders.push('openai-tts');
      requests += 1;
      buffer = await synthesizeOpenAi(cleanText, openaiVoice, speed, openaiApiKey);
      providerUsed = `openai-tts (${openaiVoice})`;
    } catch (err) {
      console.warn(`⚠️ [TTS] OpenAI TTS falhou (${err.message}). Tentando Edge Neural PT-BR...`);
    }
  }

  if (!buffer && (voiceProvider === 'edge-neural' || voiceProvider === 'auto' || !buffer)) {
    if (voiceProvider !== 'none' && voiceProvider !== 'google-free') {
      try {
        attemptedProviders.push('edge-neural');
        requests += 1;
        const edgeRes = await synthesizeEdgeNeural(cleanText, edgeVoice, speed);
        buffer = edgeRes.buffer;
        wordTimings = edgeRes.wordTimings || [];
        providerUsed = `edge-neural (${edgeVoice})`;
      } catch (err) {
        console.warn(`⚠️ [TTS] Edge Neural (${edgeVoice}) falhou (${err.message}). Tentando Google TTS fallback...`);
      }
    }
  }

  if (!buffer && voiceProvider !== 'none') {
    try {
      attemptedProviders.push('google-tts');
      const chunks = splitIntoChunks(cleanText, 175);
      requests += Math.max(1, chunks.length);
      buffer = await synthesizeGoogleFree(cleanText);
      providerUsed = 'google-tts';
    } catch (err) {
      console.warn(`⚠️ [TTS] Google TTS falhou (${err.message}).`);
    }
  }

  return { buffer, providerUsed, wordTimings, requests: Math.max(1, requests), attemptedProviders };
}

/**
 * Preview rápido de voz em MP3 (em memória, ~1.2s) para o botão "🔊 Ouvir Voz" na UI.
 */
async function synthesizeVoicePreviewBuffer(text, options = {}) {
  const sampleText = String(text || 'Olá! Esta é uma amostra da locução neural do Video360 Studio para o seu vídeo.')
    .replace(/[*#_~`]/g, '')
    .trim()
    .slice(0, 280);
  const resolved = resolveEffectiveVoiceOptions(options);
  const { buffer, providerUsed } = await synthesizeRawBufferWithCascade(sampleText, resolved);
  if (!buffer || buffer.length < 400) {
    throw new Error('Não foi possível sintetizar amostra de voz no momento.');
  }
  return { buffer, provider: providerUsed };
}

/**
 * Gera narração em MP3 normalizado (48kHz stereo) e retorna caminho + duração exata + wordTimings reais.
 */
async function generateSceneVoiceover(text, outMp3Path, options = {}) {
  const resolved = resolveEffectiveVoiceOptions(options);
  const fallbackDurationSec = Number(options.fallbackDurationSec) || 4.5;
  const cleanText = String(text || '').replace(/[*#_~`]/g, '').trim();
  const rawPath = outMp3Path.replace(/\.mp3$/i, '_raw.mp3');
  const startedAt = Date.now();
  const { recordTtsCall } = require('../engine/telemetry');
  const finishTelemetry = (providerUsed, requests) => {
    recordTtsCall({
      provider: providerUsed,
      characters: cleanText.length,
      requests: requests || 1,
      durationMs: Date.now() - startedAt,
      sceneIndex: options.sceneIndex ?? null
    });
  };

  const { buffer, providerUsed, wordTimings, requests } = await synthesizeRawBufferWithCascade(cleanText, resolved);

  if (buffer && buffer.length > 400) {
    fs.writeFileSync(rawPath, buffer);
    const atempoVal = providerUsed === 'google-tts'
      ? Math.max(0.85, Math.min(1.35, resolved.speed))
      : 1.0;

    const filterChain = atempoVal !== 1.0
      ? `atempo=${atempoVal.toFixed(2)},apad=pad_dur=0.35`
      : 'apad=pad_dur=0.35';

    const rawDur = await probeDuration(rawPath);
    const targetDur = rawDur > 0 ? (rawDur / atempoVal) + 0.35 : fallbackDurationSec;

    await runFfmpeg([
      '-y',
      '-i', rawPath,
      '-af', filterChain,
      '-t', targetDur.toFixed(2),
      '-ar', '48000',
      '-ac', '2',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      outMp3Path
    ]);
    try { fs.unlinkSync(rawPath); } catch {}

    const duration = await probeDuration(outMp3Path);
    finishTelemetry(providerUsed, requests);
    return {
      audioPath: outMp3Path,
      durationSec: Math.max(2.6, duration || fallbackDurationSec),
      provider: providerUsed,
      wordTimings
    };
  }

  const dur = Math.max(3.0, fallbackDurationSec);
  await runFfmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', dur.toFixed(2),
    '-c:a', 'libmp3lame',
    '-b:a', '128k',
    outMp3Path
  ]);

  finishTelemetry('silence-fallback', requests || 1);
  return {
    audioPath: outMp3Path,
    durationSec: dur,
    provider: 'silence-fallback',
    wordTimings: []
  };
}

module.exports = {
  EDGE_VOICES_PTBR,
  VOICE_CATALOG,
  resolveEffectiveVoiceOptions,
  synthesizeVoicePreviewBuffer,
  generateSceneVoiceover
};
