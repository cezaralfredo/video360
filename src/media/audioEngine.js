const fs = require('fs');
const path = require('path');
const { runFfmpeg } = require('../engine/ffmpeg');

/**
 * Motor de Trilha Sonora, Auto-Ducking e SFX de Transição (Video360 Studio)
 * - Sintetiza e faz cache local (royalty-free, 100% offline) de 4 moods harmônicos + SFX whoosh
 * - Suporta também trilha MP3/WAV customizada enviada pelo usuário
 * - Mixa com auto-ducking real (sidechaincompress) para a música abaixar quando a narração entra
 */

const AUDIO_CACHE_DIR = path.join(__dirname, '..', '..', 'data', 'audio-assets');
const BUNDLED_MUSIC_DIR = path.join(__dirname, '..', '..', 'assets', 'music');
fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });

const MUSIC_MOODS = [
  { id: 'corporate-modern', name: 'Corporativo Moderno (Trilha Real)', icon: '💼', desc: 'Inspired — produção instrumental moderna e positiva' },
  { id: 'tech-energetic', name: 'Tech Dinâmico (Trilha Real)', icon: '⚡', desc: 'Cloud Dancer — eletrônica ágil e envolvente' },
  { id: 'cinematic-epic', name: 'Cinematográfico Épico (Trilha Real)', icon: '🎬', desc: 'Industrial Cinematic — tensão e impacto de cinema' },
  { id: 'lofi-calm', name: 'Lo-Fi Editorial (Trilha Real)', icon: '☕', desc: 'Chill Wave — batida suave e moderna para storytelling' },
  { id: 'none', name: 'Sem Trilha Sonora', icon: '🔇', desc: 'Apenas locução limpa (e SFX se ativado)' }
];

const TRANSITION_STYLES = [
  { id: 'fade', name: 'Fade Cinematográfico', icon: '🎞️' },
  { id: 'smoothleft', name: 'Deslize Suave (Esquerda)', icon: '➡️' },
  { id: 'smoothright', name: 'Deslize Suave (Direita)', icon: '⬅️' },
  { id: 'wipeleft', name: 'Wipe Editorial', icon: '⚡' },
  { id: 'dissolve', name: 'Dissolve Dinâmico', icon: '✨' },
  { id: 'circleopen', name: 'Abertura Circular', icon: '⭕' },
  { id: 'cut', name: 'Corte Seco (Direto)', icon: '✂️' }
];

const MOOD_EXPRESSIONS = {
  // Acordes suaves com modulação lenta (nunca estridentes, filtrados com lowpass)
  'corporate-modern': {
    expr: '0.24*sin(2*PI*130.81*t)*(0.75+0.25*sin(2*PI*0.25*t))+0.18*sin(2*PI*196.00*t)*(0.7+0.3*sin(2*PI*1.66*t))+0.14*sin(2*PI*293.66*t)*(0.6+0.4*sin(2*PI*0.5*t))+0.12*sin(2*PI*329.63*t)*(0.65+0.35*cos(2*PI*0.33*t))',
    filter: 'lowpass=f=880,aecho=0.8:0.75:45|90:0.25|0.15,afade=t=in:st=0:d=1.2,afade=t=out:st=18.5:d=1.5'
  },
  'tech-energetic': {
    expr: '0.25*sin(2*PI*110.00*t)*(0.65+0.35*sin(2*PI*2.0*t))+0.18*sin(2*PI*164.81*t)*(0.6+0.4*sin(2*PI*4.0*t))+0.14*sin(2*PI*220.00*t)+0.11*sin(2*PI*261.63*t)*(0.5+0.5*sin(2*PI*1.0*t))+0.09*sin(2*PI*392.00*t)*(0.5+0.5*cos(2*PI*2.0*t))',
    filter: 'lowpass=f=1150,aecho=0.8:0.7:60:0.22,afade=t=in:st=0:d=0.8,afade=t=out:st=18.5:d=1.5'
  },
  'cinematic-epic': {
    expr: '0.30*sin(2*PI*73.42*t)*(0.75+0.25*sin(2*PI*0.18*t))+0.22*sin(2*PI*110.00*t)*(0.7+0.3*sin(2*PI*0.28*t))+0.16*sin(2*PI*146.83*t)*(0.65+0.35*cos(2*PI*0.22*t))+0.12*sin(2*PI*174.61*t)*(0.6+0.4*sin(2*PI*0.4*t))',
    filter: 'lowpass=f=760,aecho=0.85:0.8:80|150:0.35|0.2,afade=t=in:st=0:d=1.5,afade=t=out:st=18.2:d=1.8'
  },
  'lofi-calm': {
    expr: '0.22*sin(2*PI*87.31*t)+0.18*sin(2*PI*130.81*t)*(0.8+0.2*sin(2*PI*0.4*t))+0.15*sin(2*PI*164.81*t)*(0.75+0.25*cos(2*PI*0.35*t))+0.12*sin(2*PI*220.00*t)*(0.7+0.3*sin(2*PI*0.6*t))',
    filter: 'lowpass=f=700,vibrato=f=3.5:d=0.15,aecho=0.8:0.75:55:0.25,afade=t=in:st=0:d=1.2,afade=t=out:st=18.5:d=1.5'
  }
};

async function ensureMoodTrack(moodId = 'corporate-modern') {
  if (!moodId || moodId === 'none') return null;
  const key = MOOD_EXPRESSIONS[moodId] ? moodId : 'corporate-modern';

  // 1. Prioriza trilha MP3 comercial real embutida em assets/music/
  const bundledMp3 = path.join(BUNDLED_MUSIC_DIR, `${key}.mp3`);
  if (fs.existsSync(bundledMp3) && fs.statSync(bundledMp3).size > 20000) {
    return bundledMp3;
  }

  // 2. Fallback sintetizado caso o arquivo não exista
  const outPath = path.join(AUDIO_CACHE_DIR, `mood_${key}.wav`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 20000) {
    return outPath;
  }

  const spec = MOOD_EXPRESSIONS[key];
  await runFfmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', `aevalsrc=${spec.expr}:s=48000:d=20:c=stereo`,
    '-af', spec.filter,
    '-ar', '48000',
    '-ac', '2',
    outPath
  ]);
  return outPath;
}

async function ensureTransitionWhoosh() {
  const outPath = path.join(AUDIO_CACHE_DIR, 'sfx_whoosh.wav');
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 2000) {
    return outPath;
  }

  await runFfmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=0.38:amplitude=0.35',
    '-af', 'bandpass=f=680:width_type=h:w=520,afade=t=in:st=0:d=0.16,afade=t=out:st=0.18:d=0.20,volume=0.55',
    '-ar', '48000',
    '-ac', '2',
    outPath
  ]);
  return outPath;
}

/**
 * Mixa trilha sonora (com auto-ducking via sidechaincompress) e SFX whoosh nas transições.
 * Copia o stream de vídeo (-c:v copy) sem re-encodar vídeo (super rápido!).
 */
async function mixBackgroundMusicAndSfx({
  inputVideoPath,
  outputVideoPath,
  durationSec,
  transitionOffsets = [],
  musicMood = 'corporate-modern',
  musicVolume = 0.16,
  sfxEnabled = true,
  customMusicPath = null
}) {
  const wantsMusic = (customMusicPath && fs.existsSync(customMusicPath)) || (musicMood && musicMood !== 'none' && musicVolume > 0.005);
  const validOffsets = sfxEnabled ? transitionOffsets.filter(o => Number.isFinite(o) && o > 0.4 && o < durationSec - 0.3) : [];

  if (!wantsMusic && validOffsets.length === 0) {
    fs.copyFileSync(inputVideoPath, outputVideoPath);
    return outputVideoPath;
  }

  let musicPath = null;
  if (wantsMusic) {
    musicPath = (customMusicPath && fs.existsSync(customMusicPath))
      ? customMusicPath
      : await ensureMoodTrack(musicMood);
  }

  let whooshPath = null;
  if (validOffsets.length > 0) {
    try {
      whooshPath = await ensureTransitionWhoosh();
    } catch {
      whooshPath = null;
    }
  }

  const inputs = ['-i', inputVideoPath];
  let musicIdx = -1;
  let whooshIdx = -1;

  if (musicPath) {
    musicIdx = inputs.filter(x => x === '-i').length;
    inputs.push('-stream_loop', '-1', '-t', durationSec.toFixed(2), '-i', musicPath);
  }
  if (whooshPath) {
    whooshIdx = inputs.filter(x => x === '-i').length;
    inputs.push('-i', whooshPath);
  }

  const fadeOutStart = Math.max(0.2, durationSec - 1.2).toFixed(2);
  const vol = Math.max(0.02, Math.min(0.45, Number(musicVolume) || 0.16)).toFixed(2);
  const filterParts = [];
  const mixInputs = [];

  if (musicIdx >= 0) {
    // Divide voz original em [vo_main] e [vo_sc] para acionar auto-ducking da trilha
    filterParts.push(`[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[vo_main][vo_sc]`);
    filterParts.push(`[${musicIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${vol},afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.2[bgm_raw]`);
    filterParts.push(`[bgm_raw][vo_sc]sidechaincompress=threshold=0.03:ratio=5:attack=40:release=320[bgm_ducked]`);
    mixInputs.push('[vo_main]', '[bgm_ducked]');
  } else {
    filterParts.push(`[0:a]aformat=sample_rates=48000:channel_layouts=stereo[vo_main]`);
    mixInputs.push('[vo_main]');
  }

  if (whooshIdx >= 0 && validOffsets.length > 0) {
    if (validOffsets.length === 1) {
      const ms = Math.max(0, Math.round((validOffsets[0] - 0.12) * 1000));
      filterParts.push(`[${whooshIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.22,adelay=${ms}|${ms}[sfx0]`);
      mixInputs.push('[sfx0]');
    } else {
      const splitLabels = validOffsets.map((_, i) => `[ws${i}]`).join('');
      filterParts.push(`[${whooshIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.22,asplit=${validOffsets.length}${splitLabels}`);
      validOffsets.forEach((off, i) => {
        const ms = Math.max(0, Math.round((off - 0.12) * 1000));
        filterParts.push(`[ws${i}]adelay=${ms}|${ms}[sfx${i}]`);
        mixInputs.push(`[sfx${i}]`);
      });
    }
  }

  filterParts.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`);

  try {
    await runFfmpeg([
      '-y',
      ...inputs,
      '-filter_complex', filterParts.join(';'),
      '-map', '0:v',
      '-map', '[aout]',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-movflags', '+faststart',
      outputVideoPath
    ]);
    return outputVideoPath;
  } catch (err) {
    console.warn(`⚠️ [AudioEngine] Mix avançado falhou (${err.message}), mantendo áudio original limpo.`);
    fs.copyFileSync(inputVideoPath, outputVideoPath);
    return outputVideoPath;
  }
}

module.exports = {
  MUSIC_MOODS,
  TRANSITION_STYLES,
  ensureMoodTrack,
  ensureTransitionWhoosh,
  mixBackgroundMusicAndSfx
};
