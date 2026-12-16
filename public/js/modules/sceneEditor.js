import { $, escapeHtml, showToast, playVoicePreview } from './uiHelpers.js';

export function renderLayoutFieldsHtml(layout, ld = {}) {
  if (layout === 'big-stat') {
    return `<div class="scene-layout-fields">
      <div>
        <span class="scene-field-label">📊 Valor KPI (número gigante)</span>
        <input type="text" class="sc-ld-stat-val" value="${escapeHtml(ld.statValue || '+3×')}" placeholder="Ex: +68%, 3×, R$ 500">
      </div>
      <div>
        <span class="scene-field-label">Rótulo do Card KPI</span>
        <input type="text" class="sc-ld-stat-label" value="${escapeHtml(ld.statLabel || '')}" placeholder="Ex: Mais conversão">
      </div>
    </div>`;
  }
  if (layout === 'stat-duo') {
    return `<div class="scene-layout-fields">
      <div>
        <span class="scene-field-label">⚖️ Valor Esquerdo</span>
        <input type="text" class="sc-ld-left-val" value="${escapeHtml(ld.leftValue || '93%')}" placeholder="Ex: 93%">
      </div>
      <div>
        <span class="scene-field-label">Rótulo Esquerdo</span>
        <input type="text" class="sc-ld-left-label" value="${escapeHtml(ld.leftLabel || '')}" placeholder="Ex: Método Científico">
      </div>
      <div>
        <span class="scene-field-label">⚖️ Valor Direito</span>
        <input type="text" class="sc-ld-right-val" value="${escapeHtml(ld.rightValue || '7%')}" placeholder="Ex: 7%">
      </div>
      <div>
        <span class="scene-field-label">Rótulo Direito</span>
        <input type="text" class="sc-ld-right-label" value="${escapeHtml(ld.rightLabel || '')}" placeholder="Ex: Sem Comprovação">
      </div>
    </div>`;
  }
  if (layout === 'myth-vs-fact') {
    return `<div class="scene-layout-fields">
      <div>
        <span class="scene-field-label">✕ Texto do MITO (riscado)</span>
        <input type="text" class="sc-ld-myth" value="${escapeHtml(ld.mythText || '')}" placeholder="Crença falsa comum">
      </div>
      <div>
        <span class="scene-field-label">✓ Texto da VERDADE</span>
        <input type="text" class="sc-ld-fact" value="${escapeHtml(ld.factText || '')}" placeholder="Realidade comprovada">
      </div>
    </div>`;
  }
  if (layout === 'metric-bars') {
    const barsText = Array.isArray(ld.bars)
      ? ld.bars.map(b => `${b.label} | ${b.value || `${b.pct || 70}%`} | ${b.pct || 70}`).join('\n')
      : 'Método Validado | 94% | 94\nPrática Clínica | 80% | 80\nAbordagem Comum | 24% | 24';
    return `<div class="scene-layout-fields single-col">
      <span class="scene-field-label">📶 Barras Animadas (1 por linha: Rótulo | Valor | Porcentagem 10..100)</span>
      <textarea class="sc-ld-bars" rows="3">${escapeHtml(barsText)}</textarea>
    </div>`;
  }
  if (layout === 'numbered-pillars') {
    const pillarsText = Array.isArray(ld.pillars)
      ? ld.pillars.map((p, i) => `${p.title || `Pilar ${i + 1}`} | ${p.desc || ''}`).join('\n')
      : 'Base Científica | Estudos replicáveis\nPrática Clínica | Saúde mental real\nResultado | Evolução mensurável';
    return `<div class="scene-layout-fields single-col">
      <span class="scene-field-label">🏛️ 3 Pilares em Grade (1 por linha: Título | Descrição curta)</span>
      <textarea class="sc-ld-pillars" rows="3">${escapeHtml(pillarsText)}</textarea>
    </div>`;
  }
  if (layout === 'bullet-checklist') {
    const bulletsText = Array.isArray(ld.bullets) ? ld.bullets.join('\n') : '';
    return `<div class="scene-layout-fields single-col">
      <span class="scene-field-label">✅ Itens do Checklist (1 por linha · 2 a 4 itens)</span>
      <textarea class="sc-ld-bullets" rows="3" placeholder="1 item por linha">${escapeHtml(bulletsText)}</textarea>
    </div>`;
  }
  if (layout === 'timeline-steps') {
    const stepsText = Array.isArray(ld.steps) ? ld.steps.join('\n') : (Array.isArray(ld.bullets) ? ld.bullets.join('\n') : '');
    return `<div class="scene-layout-fields single-col">
      <span class="scene-field-label">🧭 Etapas Numeradas 01 → 02 → 03 (1 por linha)</span>
      <textarea class="sc-ld-steps" rows="3" placeholder="Etapa 1&#10;Etapa 2&#10;Etapa 3">${escapeHtml(stepsText)}</textarea>
    </div>`;
  }
  if (layout === 'feature-spotlight') {
    return `<div class="scene-layout-fields">
      <div>
        <span class="scene-field-label">💎 Tag Superior</span>
        <input type="text" class="sc-ld-feat-tag" value="${escapeHtml(ld.featureTag || 'DESTAQUE')}" placeholder="DESTAQUE">
      </div>
      <div>
        <span class="scene-field-label">Selo / Valor (Pill)</span>
        <input type="text" class="sc-ld-feat-hi" value="${escapeHtml(ld.featureHighlight || '100% PRO')}" placeholder="Ex: 10× PRO">
      </div>
      <div style="grid-column: 1 / -1;">
        <span class="scene-field-label">Título do Card Produto / Oferta</span>
        <input type="text" class="sc-ld-feat-title" value="${escapeHtml(ld.featureTitle || '')}" placeholder="Ex: Automação Comercial 24/7">
      </div>
      <div style="grid-column: 1 / -1;">
        <span class="scene-field-label">Descrição Curta do Benefício</span>
        <input type="text" class="sc-ld-feat-desc" value="${escapeHtml(ld.featureDesc || '')}" placeholder="Resumo objetivo do diferencial">
      </div>
    </div>`;
  }
  if (layout === 'split-compare') {
    return `<div class="scene-layout-fields">
      <div>
        <span class="scene-field-label">✕ Painel ANTES</span>
        <input type="text" class="sc-ld-before" value="${escapeHtml(ld.beforeText || '')}" placeholder="Dor / Problema">
      </div>
      <div>
        <span class="scene-field-label">✓ Painel DEPOIS</span>
        <input type="text" class="sc-ld-after" value="${escapeHtml(ld.afterText || '')}" placeholder="Solução / Ganho">
      </div>
    </div>`;
  }
  if (layout === 'quote-spotlight') {
    return `<div class="scene-layout-fields single-col">
      <span class="scene-field-label">💬 Autor / Assinatura da Citação</span>
      <input type="text" class="sc-ld-quote-author" value="${escapeHtml(ld.quoteAuthor || '')}" placeholder="Ex: Anauê Design">
    </div>`;
  }
  if (layout === 'cta-endcard') {
    return `<div class="scene-layout-fields">
      <div>
        <span class="scene-field-label">🚀 Texto do Botão CTA</span>
        <input type="text" class="sc-ld-cta-btn" value="${escapeHtml(ld.ctaButton || 'Comece Agora')}" placeholder="Texto do Botão CTA">
      </div>
      <div>
        <span class="scene-field-label">Subtítulo / @handle / Link</span>
        <input type="text" class="sc-ld-cta-sub" value="${escapeHtml(ld.ctaSub || '')}" placeholder="Subtítulo / @handle / link">
      </div>
    </div>`;
  }
  return '';
}

export function collectScenesFromDom(existingScenes = []) {
  const nextScenes = [];
  document.querySelectorAll('#scenes-editor-list .scene-card').forEach((card, newIdx) => {
    const origIdx = Number(card.getAttribute('data-scene-idx'));
    const base = existingScenes[origIdx] ? JSON.parse(JSON.stringify(existingScenes[origIdx])) : {};

    const badgeEl = card.querySelector('.sc-badge');
    const headEl = card.querySelector('.sc-headline');
    const narrEl = card.querySelector('.sc-narration');
    const visEl = card.querySelector('.sc-visual');
    const vmEl = card.querySelector('.sc-visual-mode');
    const camEl = card.querySelector('.sc-camera-motion');
    const durEl = card.querySelector('.sc-duration');
    const layoutSel = card.querySelector('.sc-layout');

    base.id = newIdx + 1;
    if (badgeEl) base.badge = badgeEl.value.trim();
    if (headEl) base.headline = headEl.value.trim();
    if (narrEl) base.narration = narrEl.value.trim();
    if (visEl) base.visualQuery = visEl.value.trim();
    if (vmEl && !base.customMediaPath) base.visualMode = vmEl.value;
    if (camEl) base.cameraMotion = camEl.value;
    if (durEl) {
      const d = parseFloat(durEl.value);
      if (Number.isFinite(d) && d >= 2 && d <= 45) base.durationSec = Number(d.toFixed(1));
    }

    if (layoutSel) {
      const ly = layoutSel.value;
      base.layout = ly;
      const ld = { ...(base.layoutData || {}) };
      if (ly === 'big-stat') {
        const sv = card.querySelector('.sc-ld-stat-val');
        const sl = card.querySelector('.sc-ld-stat-label');
        if (sv) ld.statValue = sv.value.trim();
        if (sl) ld.statLabel = sl.value.trim();
      } else if (ly === 'stat-duo') {
        const lv = card.querySelector('.sc-ld-left-val');
        const ll = card.querySelector('.sc-ld-left-label');
        const rv = card.querySelector('.sc-ld-right-val');
        const rl = card.querySelector('.sc-ld-right-label');
        if (lv) ld.leftValue = lv.value.trim();
        if (ll) ld.leftLabel = ll.value.trim();
        if (rv) ld.rightValue = rv.value.trim();
        if (rl) ld.rightLabel = rl.value.trim();
      } else if (ly === 'myth-vs-fact') {
        const mt = card.querySelector('.sc-ld-myth');
        const ft = card.querySelector('.sc-ld-fact');
        if (mt) ld.mythText = mt.value.trim();
        if (ft) ld.factText = ft.value.trim();
      } else if (ly === 'metric-bars') {
        const bt = card.querySelector('.sc-ld-bars');
        if (bt) {
          ld.bars = bt.value.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 4).map(line => {
            const [lbl, val, pct] = line.split('|').map(x => x.trim());
            const numPct = Math.max(10, Math.min(100, parseInt(pct || val, 10) || 70));
            return { label: lbl || 'Item', value: val || `${numPct}%`, pct: numPct };
          });
        }
      } else if (ly === 'numbered-pillars') {
        const pt = card.querySelector('.sc-ld-pillars');
        if (pt) {
          ld.pillars = pt.value.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 3).map((line, pi) => {
            const [title, desc] = line.split('|').map(x => x.trim());
            return { num: `0${pi + 1}`, title: title || `Pilar ${pi + 1}`, desc: desc || '' };
          });
        }
      } else if (ly === 'bullet-checklist') {
        const bl = card.querySelector('.sc-ld-bullets');
        if (bl) ld.bullets = bl.value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 4);
      } else if (ly === 'timeline-steps') {
        const st = card.querySelector('.sc-ld-steps');
        if (st) ld.steps = st.value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 4);
      } else if (ly === 'feature-spotlight') {
        const ft = card.querySelector('.sc-ld-feat-tag');
        const fh = card.querySelector('.sc-ld-feat-hi');
        const fti = card.querySelector('.sc-ld-feat-title');
        const fd = card.querySelector('.sc-ld-feat-desc');
        if (ft) ld.featureTag = ft.value.trim();
        if (fh) ld.featureHighlight = fh.value.trim();
        if (fti) ld.featureTitle = fti.value.trim();
        if (fd) ld.featureDesc = fd.value.trim();
      } else if (ly === 'split-compare') {
        const bf = card.querySelector('.sc-ld-before');
        const af = card.querySelector('.sc-ld-after');
        if (bf) ld.beforeText = bf.value.trim();
        if (af) ld.afterText = af.value.trim();
      } else if (ly === 'quote-spotlight') {
        const qa = card.querySelector('.sc-ld-quote-author');
        if (qa) ld.quoteAuthor = qa.value.trim();
      } else if (ly === 'cta-endcard') {
        const cb = card.querySelector('.sc-ld-cta-btn');
        const cs = card.querySelector('.sc-ld-cta-sub');
        if (cb) ld.ctaButton = cb.value.trim();
        if (cs) ld.ctaSub = cs.value.trim();
      }
      base.layoutData = ld;
    }

    nextScenes.push(base);
  });
  return nextScenes;
}

export function renderScenesEditor({
  project,
  activePreviewIdx = 0,
  onMarkDirty,
  onDebouncedSave,
  onImmediateSave,
  onMutateScenesArray,
  onProjectReplaced,
  onFocusScenePreview
}) {
  const listEl = $('scenes-editor-list');
  if (!listEl || !project?.blueprint) return;
  const bp = project.blueprint;
  const scenes = bp.scenes || [];

  const totalSec = scenes.reduce((acc, s) => acc + (Number(s.durationSec) || 5), 0);
  if ($('st-total-duration-pill')) {
    $('st-total-duration-pill').textContent = `⏱️ ${scenes.length} cenas · Duração estimada: ~${Math.round(totalSec)}s`;
  }

  listEl.innerHTML = scenes.map((s, idx) => {
    const ly = s.layout || 'hero-broll';
    const cam = s.cameraMotion || 'zoom-in';
    const isPreviewActive = idx === activePreviewIdx ? 'active-preview' : '';

    return `
      <div class="scene-card ${isPreviewActive}" data-scene-idx="${idx}">
        <div class="scene-card-top">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="scene-tag" style="cursor:pointer;" title="Clique para ver no Storyboard Ao Vivo">Cena ${String(idx + 1).padStart(2, '0')}</span>
            <input type="text" class="sc-badge sc-badge-inline" value="${escapeHtml(s.badge ?? '')}" placeholder="Sem badge" title="Tag superior da cena (deixe vazio para ocultar)">
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <select class="sc-layout scene-layout-select" title="Arquétipo Visual desta cena no Remotion Pro">
              <option value="hero-broll" ${ly === 'hero-broll' ? 'selected' : ''}>🎬 Hero B-Roll</option>
              <option value="big-stat" ${ly === 'big-stat' ? 'selected' : ''}>📊 KPI / Número Gigante</option>
              <option value="stat-duo" ${ly === 'stat-duo' ? 'selected' : ''}>⚖️ Duplo KPI (VS)</option>
              <option value="myth-vs-fact" ${ly === 'myth-vs-fact' ? 'selected' : ''}>💥 Mito × Verdade</option>
              <option value="metric-bars" ${ly === 'metric-bars' ? 'selected' : ''}>📶 Gráfico de Barras</option>
              <option value="numbered-pillars" ${ly === 'numbered-pillars' ? 'selected' : ''}>🏛️ 3 Pilares em Grade</option>
              <option value="bullet-checklist" ${ly === 'bullet-checklist' ? 'selected' : ''}>✅ Checklist Animado</option>
              <option value="timeline-steps" ${ly === 'timeline-steps' ? 'selected' : ''}>🧭 Linha do Tempo (01→03)</option>
              <option value="feature-spotlight" ${ly === 'feature-spotlight' ? 'selected' : ''}>💎 Card Produto / Oferta</option>
              <option value="split-compare" ${ly === 'split-compare' ? 'selected' : ''}>⚡ Antes × Depois</option>
              <option value="quote-spotlight" ${ly === 'quote-spotlight' ? 'selected' : ''}>💬 Citação Editorial</option>
              <option value="cta-endcard" ${ly === 'cta-endcard' ? 'selected' : ''}>🚀 End-Card CTA</option>
            </select>
            <div class="scene-actions-group">
              <button type="button" class="btn-xs btn-sc-speak" title="Ouvir locução desta cena">🔊</button>
              <button type="button" class="btn-xs btn-sc-up" title="Mover cena para cima" ${idx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="btn-xs btn-sc-down" title="Mover cena para baixo" ${idx === scenes.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="btn-xs btn-sc-dup" title="Duplicar cena">📋</button>
              <button type="button" class="btn-xs danger btn-sc-del" title="Excluir cena" ${scenes.length <= 2 ? 'disabled' : ''}>✕</button>
            </div>
          </div>
        </div>

        <span class="scene-field-label">Manchete na tela (deixe vazio para cena limpa)</span>
        <input type="text" class="sc-headline" data-orig-headline="${escapeHtml(s.headline ?? '')}" value="${escapeHtml(s.headline ?? '')}" placeholder="Manchete na tela (deixe vazio para ocultar)">

        <div class="sc-layout-extra">${renderLayoutFieldsHtml(ly, s.layoutData || {})}</div>

        <span class="scene-field-label">Locução / Narração (falada pela voz neural e legenda)</span>
        <textarea class="sc-narration" rows="2" placeholder="Texto falado pela locução">${escapeHtml(s.narration || '')}</textarea>

        <div class="scene-sub-controls">
          <div>
            <span class="scene-field-label">Busca Visual B-Roll / Prompt IA (inglês)</span>
            <input type="text" class="sc-visual" value="${escapeHtml(s.visualQuery || '')}" placeholder="Busca visual / B-roll (inglês)">
          </div>
          <div>
            <span class="scene-field-label">Duração (seg)</span>
            <input type="number" class="sc-duration" min="2" max="45" step="0.5" value="${escapeHtml(String(s.durationSec || 5))}">
          </div>
          <div>
            <span class="scene-field-label">Câmera 2.5D</span>
            <select class="sc-camera-motion">
              <option value="zoom-in" ${cam === 'zoom-in' ? 'selected' : ''}>🔍 Zoom In</option>
              <option value="zoom-out" ${cam === 'zoom-out' ? 'selected' : ''}>🔭 Zoom Out</option>
              <option value="pan-right" ${cam === 'pan-right' ? 'selected' : ''}>➡️ Pan Dir.</option>
              <option value="pan-left" ${cam === 'pan-left' ? 'selected' : ''}>⬅️ Pan Esq.</option>
              <option value="static" ${cam === 'static' ? 'selected' : ''}>⏹️ Estática</option>
            </select>
          </div>
        </div>

        <div class="scene-media-bar">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <input type="file" class="sc-media-file hidden" accept="video/*,image/*">
            <button type="button" class="btn-ghost-sm btn-upload-scene-media">📎 Enviar Foto/Vídeo Próprio</button>
            ${s.customMediaName
              ? `<span class="scene-media-badge">${s.customMediaType === 'video' ? '📹' : '🖼️'} ${escapeHtml(s.customMediaName)}</span>
                 <button type="button" class="btn-danger-sm btn-remove-scene-media" title="Remover mídia própria">✕</button>`
              : `<select class="sc-visual-mode version-select" title="Fonte de fundo preferida para esta cena">
                   <option value="auto" ${(s.visualMode || 'auto') === 'auto' ? 'selected' : ''}>🤖 Fundo Automático</option>
                   <option value="broll" ${s.visualMode === 'broll' ? 'selected' : ''}>🎬 Stock Vídeo</option>
                   <option value="stock_photo" ${s.visualMode === 'stock_photo' ? 'selected' : ''}>📸 Foto Stock (2.5D)</option>
                   <option value="ai_image" ${s.visualMode === 'ai_image' ? 'selected' : ''}>🎨 IA Visual (2.5D)</option>
                 </select>`}
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.scene-card').forEach(card => {
    const idx = Number(card.getAttribute('data-scene-idx'));
    const layoutSel = card.querySelector('.sc-layout');
    const extraWrap = card.querySelector('.sc-layout-extra');
    const headInput = card.querySelector('.sc-headline');

    card.addEventListener('focusin', () => onFocusScenePreview(idx));
    card.querySelector('.scene-tag')?.addEventListener('click', () => onFocusScenePreview(idx, true));

    const bindInputs = (root) => {
      root.querySelectorAll('input[type="text"], input[type="number"], textarea').forEach(el => {
        el.addEventListener('input', () => {
          onMarkDirty();
          onDebouncedSave();
        });
      });
    };
    bindInputs(card);

    if (headInput) {
      headInput.addEventListener('input', () => {
        const prevOrig = headInput.getAttribute('data-orig-headline') || '';
        const statLbl = card.querySelector('.sc-ld-stat-label');
        if (statLbl && (statLbl.value === '' || statLbl.value === prevOrig)) {
          statLbl.value = headInput.value;
        }
        const splitAfter = card.querySelector('.sc-ld-after');
        if (splitAfter && (splitAfter.value === '' || splitAfter.value === prevOrig)) {
          splitAfter.value = headInput.value;
        }
        const featTitle = card.querySelector('.sc-ld-feat-title');
        if (featTitle && (featTitle.value === '' || featTitle.value === prevOrig)) {
          featTitle.value = headInput.value;
        }
        headInput.setAttribute('data-orig-headline', headInput.value);
      });
    }

    if (layoutSel && extraWrap) {
      layoutSel.addEventListener('change', () => {
        const curScene = bp.scenes?.[idx] || {};
        const mergedLd = { ...(curScene.layoutData || {}) };
        if (layoutSel.value === 'big-stat' && !mergedLd.statLabel && headInput) mergedLd.statLabel = headInput.value;
        if (layoutSel.value === 'split-compare' && !mergedLd.afterText && headInput) mergedLd.afterText = headInput.value;
        if (layoutSel.value === 'feature-spotlight' && !mergedLd.featureTitle && headInput) mergedLd.featureTitle = headInput.value;
        extraWrap.innerHTML = renderLayoutFieldsHtml(layoutSel.value, mergedLd);
        bindInputs(extraWrap);
        onImmediateSave();
      });
    }

    card.querySelector('.sc-visual-mode')?.addEventListener('change', () => onImmediateSave());
    card.querySelector('.sc-camera-motion')?.addEventListener('change', () => onImmediateSave());

    // Ouvir locução da cena
    card.querySelector('.btn-sc-speak')?.addEventListener('click', (e) => {
      const narr = card.querySelector('.sc-narration')?.value?.trim() || '';
      const voice = $('st-voice')?.value || bp.audio?.voice || 'auto';
      const speed = Number($('st-voice-speed')?.value) || bp.audio?.speed || 1.04;
      playVoicePreview({ text: narr, voice, speed, buttonEl: e.currentTarget });
    });

    // Mover, Duplicar e Excluir cena
    card.querySelector('.btn-sc-up')?.addEventListener('click', () => {
      if (idx <= 0) return;
      onMutateScenesArray((arr) => {
        const [item] = arr.splice(idx, 1);
        arr.splice(idx - 1, 0, item);
        return idx - 1;
      }, `Cena ${idx + 1} movida para cima`);
    });

    card.querySelector('.btn-sc-down')?.addEventListener('click', () => {
      if (idx >= scenes.length - 1) return;
      onMutateScenesArray((arr) => {
        const [item] = arr.splice(idx, 1);
        arr.splice(idx + 1, 0, item);
        return idx + 1;
      }, `Cena ${idx + 1} movida para baixo`);
    });

    card.querySelector('.btn-sc-dup')?.addEventListener('click', () => {
      onMutateScenesArray((arr) => {
        const clone = JSON.parse(JSON.stringify(arr[idx]));
        arr.splice(idx + 1, 0, clone);
        return idx + 1;
      }, `Cena ${idx + 1} duplicada`);
    });

    card.querySelector('.btn-sc-del')?.addEventListener('click', () => {
      if (scenes.length <= 2) return showToast('O vídeo precisa ter ao menos 2 cenas.', 'info');
      onMutateScenesArray((arr) => {
        arr.splice(idx, 1);
        return Math.max(0, idx - 1);
      }, `Cena ${idx + 1} removida`);
    });

    // Upload e remoção de mídia própria da cena
    const fileInput = card.querySelector('.sc-media-file');
    const upBtn = card.querySelector('.btn-upload-scene-media');
    const rmBtn = card.querySelector('.btn-remove-scene-media');

    if (upBtn && fileInput) {
      upBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        upBtn.disabled = true;
        upBtn.textContent = '⏳ Enviando...';
        try {
          await onImmediateSave();
          const fd = new FormData();
          fd.append('media', file);
          const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/scenes/${idx}/media`, {
            method: 'POST',
            body: fd
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao enviar mídia.');
          onProjectReplaced(data.project, idx);
          showToast(`✓ ${data.message}`, 'success');
        } catch (err) {
          showToast(`✕ ${err.message}`, 'error');
          upBtn.disabled = false;
          upBtn.textContent = '📎 Enviar Foto/Vídeo Próprio';
        }
      });
    }

    if (rmBtn) {
      rmBtn.addEventListener('click', async () => {
        try {
          await onImmediateSave();
          const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/scenes/${idx}/media`, { method: 'DELETE' });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error);
          onProjectReplaced(data.project, idx);
          showToast('Mídia própria removida da cena.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  });
}
