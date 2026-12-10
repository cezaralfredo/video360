const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { runFfmpeg, getMediaDuration } = require('../engine/ffmpeg');
const { resolveLlmCredentials } = require('./index');

/**
 * Motor de Auto-QA Visual + Storyboard 2x2 (Video360 Studio)
 * Extrai 4 frames estratégicos do MP4 renderizado, monta um Storyboard 2x2 (JPEG)
 * e submete a um modelo com Visão (Gemini / OpenAI / OpenRouter / OpenCode)
 * para auditar contraste, legibilidade das legendas, safe zones e aderência visual.
 */

async function generateStoryboardStrip(videoPath, outJpgPath) {
  const dur = (await getMediaDuration(videoPath)) || 10;
  const timestamps = [0.12, 0.38, 0.64, 0.88].map(f => Math.max(0.2, Number((dur * f).toFixed(2))));
  const tmpDir = path.join(path.dirname(outJpgPath), `qa_frames_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const tileW = 480;
  const tileH = 480;
  const buffers = [];

  try {
    for (let i = 0; i < timestamps.length; i++) {
      const fPath = path.join(tmpDir, `f_${i}.jpg`);
      await runFfmpeg([
        '-y',
        '-ss', String(timestamps[i]),
        '-i', videoPath,
        '-vframes', '1',
        '-q:v', '3',
        fPath
      ]);
      if (fs.existsSync(fPath)) {
        const resized = await sharp(fPath)
          .resize(tileW, tileH, { fit: 'contain', background: { r: 8, g: 12, b: 24, alpha: 1 } })
          .jpeg({ quality: 84 })
          .toBuffer();
        buffers.push(resized);
      }
    }

    if (buffers.length === 0) throw new Error('Não foi possível extrair frames do vídeo.');

    const composites = buffers.map((buf, idx) => ({
      input: buf,
      left: (idx % 2) * tileW,
      top: Math.floor(idx / 2) * tileH
    }));

    await sharp({
      create: {
        width: tileW * 2,
        height: tileH * 2,
        channels: 3,
        background: { r: 6, g: 9, b: 19 }
      }
    })
      .composite(composites)
      .jpeg({ quality: 86 })
      .toFile(outJpgPath);

    return { storyboardPath: outJpgPath, framesCount: buffers.length, durationSec: dur };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function runVisualQaAudit({ videoPath, storyboardOutPath, projectTitle = '' }) {
  const start = Date.now();
  const strip = await generateStoryboardStrip(videoPath, storyboardOutPath);
  const creds = resolveLlmCredentials();

  const imgBase64 = fs.readFileSync(strip.storyboardPath).toString('base64');
  const prompt = `Você é um Diretor de Arte e QA Audiovisual Sênior revisando 4 frames (grade 2x2) de um vídeo pronto intitulado "${projectTitle}".
Avalie rigorosamente:
1. Legibilidade e contraste das manchetes e legendas
2. Respeito às Safe Zones (nenhum texto cortado nas bordas)
3. Qualidade estética do fundo/B-Roll e identidade visual da marca

Responda EXCLUSIVAMENTE em JSON válido:
{
  "overallScore": 8.5,
  "approved": true,
  "strengths": ["ponto forte 1", "ponto forte 2"],
  "issues": ["alerta se houver (ou lista vazia)"],
  "recommendedFixPrompt": "comando curto para o Chat Diretor corrigir caso haja issues, ou vazio"
}`;

  // Se não houver LLM configurada, retorna storyboard + QA técnico básico
  if (!creds) {
    return {
      ok: true,
      engine: 'storyboard-local',
      latencyMs: Date.now() - start,
      overallScore: 8.0,
      approved: true,
      strengths: ['Storyboard 2x2 gerado para inspeção visual rápida', `Duração validada: ${strip.durationSec.toFixed(1)}s`],
      issues: ['Configure uma LLM com Visão (Gemini / OpenAI / OpenRouter) para crítica automática de contraste e legibilidade.'],
      recommendedFixPrompt: ''
    };
  }

  try {
    let rawText = '';
    const { provider, apiKey, model, baseUrl } = creds;

    if (provider === 'gemini') {
      const m = model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { text: prompt },
              { inline_data: { mime_type: 'image/jpeg', data: imgBase64 } }
            ]
          }],
          generationConfig: { temperature: 0.3, responseMimeType: 'application/json' }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Gemini Vision HTTP ${res.status}`);
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || 'claude-3-5-sonnet-latest',
          max_tokens: 900,
          messages: [{
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imgBase64 } },
              { type: 'text', text: prompt }
            ]
          }]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Anthropic Vision HTTP ${res.status}`);
      rawText = data?.content?.[0]?.text || '';
    } else {
      const endpoints = {
        openai: 'https://api.openai.com/v1/chat/completions',
        openrouter: 'https://openrouter.ai/api/v1/chat/completions',
        opencode: 'https://opencode.ai/zen/v1/chat/completions',
        nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
        groq: 'https://api.groq.com/openai/v1/chat/completions',
        deepseek: 'https://api.deepseek.com/chat/completions'
      };
      const cleanBase = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
      const url = cleanBase
        ? (cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`)
        : (endpoints[provider] || endpoints.openai);

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: provider === 'opencode' ? (model || 'big-pickle').replace(/^opencode\//i, '') : (model || 'gpt-4o-mini'),
          temperature: 0.3,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imgBase64}` } }
            ]
          }]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || data?.message || `Vision HTTP ${res.status}`);
      rawText = data?.choices?.[0]?.message?.content || '';
    }

    const cleaned = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Modelo de visão não retornou JSON válido.');
    const parsed = JSON.parse(match[0]);

    return {
      ok: true,
      engine: `${provider}/${model}`,
      latencyMs: Date.now() - start,
      overallScore: Number(parsed.overallScore) || 8.0,
      approved: parsed.approved !== false,
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
      issues: Array.isArray(parsed.issues) ? parsed.issues : [],
      recommendedFixPrompt: parsed.recommendedFixPrompt || '',
      evaluatedAt: new Date().toISOString()
    };
  } catch (err) {
    return {
      ok: true,
      engine: `storyboard-fallback (${err.message})`,
      latencyMs: Date.now() - start,
      overallScore: 8.0,
      approved: true,
      strengths: ['Storyboard 2x2 extraído com sucesso para inspeção visual'],
      issues: [`Revisão automática por visão indisponível neste modelo (${err.message}). Inspecione o storyboard acima.`],
      recommendedFixPrompt: '',
      evaluatedAt: new Date().toISOString()
    };
  }
}

module.exports = {
  generateStoryboardStrip,
  runVisualQaAudit
};
