const express = require('express');
const { loadSettings } = require('../../config/settingsStore');
const { getProjectById } = require('../../engine/jobQueue');
const { requireApiKeyIfExternal } = require('../middlewares/security');

const router = express.Router();

router.get('/social360/clients', requireApiKeyIfExternal, async (req, res) => {
  const savedUrl = (loadSettings().integration?.social360Url || process.env.SOCIAL360_URL || 'https://social360.anauedesign.com.br').replace(/\/+$/, '');
  const candidates = [
    'http://pub_rs:3001/api/internal/brand-clients',
    `${savedUrl}/api/internal/brand-clients`,
    'http://pub_rs:3001/api/clients'
  ];
  const headers = {};
  const vKey = (loadSettings().integration?.apiKey || process.env.VIDEO360_API_KEY || '').trim();
  if (vKey) headers['X-Video360-Key'] = vKey;

  for (const url of candidates) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);
      const r = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(t);
      if (!r.ok) continue;
      const data = await r.json().catch(() => null);
      const list = Array.isArray(data) ? data : (Array.isArray(data?.clients) ? data.clients : []);
      if (list.length > 0) {
        const mapped = list.map(c => ({
          id: c.id || c.slug || c.name,
          name: c.name || c.brandName || c.id,
          handle: c.handle || c.instagramHandle || (c.social?.instagram ? `@${String(c.social.instagram).replace(/^@/, '')}` : ''),
          colors: Array.isArray(c.colors) && c.colors.length >= 2
            ? c.colors
            : [c.primaryColor || c.brandColors?.[0] || '#0052FF', '#0A0E17', c.accentColor || c.brandColors?.[1] || '#00D2FF']
        }));
        return res.json({ ok: true, source: url, clients: mapped });
      }
    } catch {}
  }

  res.json({ ok: false, clients: [], error: 'Não foi possível listar clientes do Social360 automaticamente.' });
});

router.post('/projects/:id/send-to-social360', requireApiKeyIfExternal, async (req, res) => {
  try {
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'Projeto não encontrado.' });

    const outputs = (project.outputs || []).filter(o => !o.isDraft);
    const chosenList = outputs.length > 0 ? outputs : (project.outputs || []);
    if (chosenList.length === 0) {
      return res.status(400).json({ ok: false, error: 'Nenhum MP4 renderizado neste projeto para enviar ao Social360.' });
    }

    const port = Number(process.env.PORT) || 3002;
    const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const internalBase = `http://video360_studio:${port}`;
    const fullOutputs = chosenList.map(o => ({
      ...o,
      absoluteUrl: `${baseUrl}${o.url}`,
      internalUrl: `${internalBase}${o.url}`,
      absoluteThumbUrl: o.thumbUrl ? `${baseUrl}${o.thumbUrl}` : null,
      internalThumbUrl: o.thumbUrl ? `${internalBase}${o.thumbUrl}` : null
    }));
    const primary = fullOutputs.find(o => o.format === '9:16') || fullOutputs[0];

    const savedUrl = (loadSettings().integration?.social360Url || process.env.SOCIAL360_URL || 'https://social360.anauedesign.com.br').replace(/\/+$/, '');
    const webhookTargets = [
      project.webhookUrl,
      'http://pub_rs:3001/api/video360/webhook',
      `${savedUrl}/api/video360/webhook`
    ].filter(Boolean);

    const payload = {
      event: 'video.rendered',
      projectId: project.id,
      social360PackageId: project.social360PackageId || null,
      clientId: project.clientId || null,
      title: project.title,
      primaryVideoUrl: primary.absoluteUrl,
      internalVideoUrl: primary.internalUrl,
      internalThumbUrl: primary.internalThumbUrl,
      blueprint: project.blueprint,
      outputs: fullOutputs,
      renderedAt: new Date().toISOString()
    };

    const reqHeaders = { 'Content-Type': 'application/json' };
    const vKey = (loadSettings().integration?.apiKey || process.env.VIDEO360_API_KEY || '').trim();
    if (vKey) reqHeaders['X-Video360-Key'] = vKey;

    let lastErr = '';
    for (const target of webhookTargets) {
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 15000);
        const r = await fetch(target, {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        clearTimeout(t);
        const rData = await r.json().catch(() => ({}));
        if (r.ok) {
          return res.json({
            ok: true,
            target,
            packageId: rData.packageId || null,
            primaryVideoUrl: primary.absoluteUrl,
            message: rData.message || '🚀 Vídeo enviado com sucesso para o Social360!'
          });
        }
        lastErr = `${target} retornou HTTP ${r.status}${rData?.error ? ` (${rData.error})` : ''}`;
      } catch (e) {
        lastErr = `${target}: ${e.message}`;
      }
    }

    res.status(502).json({
      ok: false,
      primaryVideoUrl: primary.absoluteUrl,
      error: `Não foi possível notificar o webhook do Social360 (${lastErr}). Você ainda pode copiar a URL do MP4: ${primary.absoluteUrl}`
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
