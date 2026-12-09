(() => {
  const state = {
    projects: [],
    activeProject: null,
    activeOutputFormat: null,
    eventSource: null
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    $('toast-container').appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  async function loadHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      const pill = $('health-pill');
      if (data.ok) {
        pill.textContent = `● Motor Online · Diretor: ${data.capabilities.directorLlm === 'ai-llm' ? 'LLM Ativo' : 'Nativo'}`;
      } else {
        pill.textContent = '● FFmpeg indisponível';
        pill.style.color = '#f87171';
      }
    } catch {}
  }

  async function loadProjects() {
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      state.projects = data.projects || [];
      renderProjectsList();
    } catch (err) {
      $('projects-list').innerHTML = `<div class="empty-hint">Erro ao carregar: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderProjectsList() {
    const list = $('projects-list');
    if (state.projects.length === 0) {
      list.innerHTML = `<div class="meta-line" style="padding:8px;">Nenhum projeto ainda. Crie seu primeiro vídeo ao lado!</div>`;
      return;
    }

    list.innerHTML = state.projects.map(p => {
      const active = state.activeProject?.id === p.id ? 'active' : '';
      const fmts = (p.blueprint?.formats || []).join(', ');
      return `
        <div class="project-item ${active}" data-id="${escapeHtml(p.id)}">
          <div class="project-item-title">${escapeHtml(p.title)}</div>
          <div class="project-item-meta">
            <span>${escapeHtml(fmts)}</span>
            <span>${escapeHtml(p.status)}</span>
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.project-item').forEach(el => {
      el.addEventListener('click', () => openProject(el.getAttribute('data-id')));
    });
  }

  function showCreateView() {
    if (state.eventSource) { state.eventSource.close(); state.eventSource = null; }
    state.activeProject = null;
    $('view-create').classList.remove('hidden');
    $('view-studio').classList.add('hidden');
    renderProjectsList();
  }

  async function openProject(id) {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Projeto não encontrado.');
      state.activeProject = data.project;
      $('view-create').classList.add('hidden');
      $('view-studio').classList.remove('hidden');
      renderStudio();
      renderProjectsList();
      if (state.activeProject.status === 'queued' || state.activeProject.status === 'rendering') {
        subscribeToProjectEvents(state.activeProject.id);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderStudio() {
    const p = state.activeProject;
    if (!p) return;
    const bp = p.blueprint || {};

    $('st-project-title').textContent = p.title;
    $('st-project-meta').textContent = `Formatos: ${(bp.formats || []).join(', ')} • Estilo: ${bp.captionStyle || 'hormozi-bold'} • ${(bp.scenes || []).length} cenas`;

    const badge = $('st-status-badge');
    badge.className = `status-badge ${p.status}`;
    badge.textContent = p.status === 'completed' ? '✓ Renderizado' : (p.status === 'rendering' ? '⏳ Renderizando' : (p.status === 'queued' ? 'Na fila' : (p.status === 'error' ? '✕ Erro' : 'Rascunho')));

    // Chat history
    $('chat-messages').innerHTML = (p.chatHistory || []).map(m =>
      `<div class="chat-msg ${m.role === 'user' ? 'user' : 'director'}"><strong>${m.role === 'user' ? 'Você' : '🎬 Diretor IA'}:</strong> ${escapeHtml(m.text)}</div>`
    ).join('');
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;

    // Scenes editor
    $('scenes-editor-list').innerHTML = (bp.scenes || []).map((s, idx) => `
      <div class="scene-card" data-scene-idx="${idx}">
        <div class="scene-card-top">
          <span class="scene-tag">Cena ${String(idx + 1).padStart(2, '0')} · ${escapeHtml(s.badge || s.role)}</span>
          <span class="meta-line">Câmera: ${escapeHtml(s.cameraMotion)} · ~${s.durationSec}s</span>
        </div>
        <input type="text" class="sc-headline" value="${escapeHtml(s.headline)}" placeholder="Manchete na tela">
        <textarea class="sc-narration" rows="2" placeholder="Texto falado pela locução">${escapeHtml(s.narration)}</textarea>
        <input type="text" class="sc-visual" value="${escapeHtml(s.visualQuery)}" placeholder="Busca visual / B-roll (inglês)">
      </div>
    `).join('');

    renderOutputsPlayer();
  }

  function renderOutputsPlayer() {
    const p = state.activeProject;
    const outputs = p?.outputs || [];
    const tabsEl = $('outputs-tabs');
    const stageEl = $('video-player-stage');
    const dlBar = $('output-download-bar');

    if (outputs.length === 0) {
      tabsEl.classList.add('hidden');
      dlBar.classList.add('hidden');
      stageEl.innerHTML = `<div class="player-placeholder"><span>🎬</span><p>Revise o Blueprint ao lado ou clique em <strong>Renderizar Vídeo(s) MP4</strong> para gerar o preview final.</p></div>`;
      return;
    }

    if (!state.activeOutputFormat || !outputs.some(o => o.format === state.activeOutputFormat)) {
      state.activeOutputFormat = outputs[0].format;
    }

    tabsEl.classList.remove('hidden');
    tabsEl.innerHTML = outputs.map(o =>
      `<button type="button" class="output-tab ${o.format === state.activeOutputFormat ? 'active' : ''}" data-fmt="${escapeHtml(o.format)}">${escapeHtml(o.format)} (${o.sizeMb} MB)</button>`
    ).join('');

    tabsEl.querySelectorAll('.output-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeOutputFormat = btn.getAttribute('data-fmt');
        renderOutputsPlayer();
      });
    });

    const chosen = outputs.find(o => o.format === state.activeOutputFormat) || outputs[0];
    const videoUrl = `${chosen.url}?t=${Date.now()}`;
    stageEl.innerHTML = `<video controls playsinline poster="${chosen.thumbUrl || ''}" src="${videoUrl}"></video>`;

    dlBar.classList.remove('hidden');
    $('btn-download-mp4').href = chosen.url;
    $('btn-download-mp4').download = chosen.fileName;
    $('output-meta-info').textContent = `${chosen.width}x${chosen.height} · ${chosen.durationSec}s · ${chosen.sizeMb} MB`;
  }

  function subscribeToProjectEvents(projectId) {
    if (state.eventSource) state.eventSource.close();
    const box = $('render-progress-box');
    box.classList.remove('hidden');

    const es = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/events`);
    state.eventSource = es;

    es.addEventListener('progress', (e) => {
      const prog = JSON.parse(e.data);
      $('render-progress-fill').style.width = `${prog.percent || 0}%`;
      $('render-progress-pct').textContent = `${prog.percent || 0}%`;
      $('render-progress-msg').textContent = prog.message || 'Renderizando...';
    });

    es.addEventListener('done', async (e) => {
      const data = JSON.parse(e.data);
      es.close();
      state.eventSource = null;
      box.classList.add('hidden');
      $('btn-render-now').disabled = false;
      state.activeProject = data.project;
      renderStudio();
      await loadProjects();
      showToast('✨ Vídeo(s) MP4 renderizado(s) com sucesso!', 'success');
    });

    es.addEventListener('error', (e) => {
      try {
        const data = JSON.parse(e.data);
        showToast(`✕ Erro no render: ${data.error}`, 'error');
      } catch {}
      es.close();
      state.eventSource = null;
      box.classList.add('hidden');
      $('btn-render-now').disabled = false;
      loadProjects();
    });
  }

  // Event Listeners
  $('btn-new-project').addEventListener('click', showCreateView);
  $('btn-refresh-list').addEventListener('click', loadProjects);

  $('form-direct-video').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-submit-direct');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '🧠 Agente Diretor criando roteiro...';

    const formats = Array.from(document.querySelectorAll('input[name="formats"]:checked')).map(el => el.value);
    if (formats.length === 0) formats.push('9:16');

    try {
      const res = await fetch('/api/projects/direct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: $('in-title').value.trim(),
          instruction: $('in-instruction').value.trim(),
          brandName: $('in-brand-name').value.trim(),
          brandHandle: $('in-brand-handle').value.trim(),
          captionStyle: $('in-caption-style').value,
          formats,
          autoRender: $('in-auto-render').checked
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao criar Blueprint.');

      showToast('🎬 Blueprint criado pelo Agente Diretor!', 'success');
      await loadProjects();
      await openProject(data.project.id);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  $('form-chat-director').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeProject) return;
    const input = $('in-chat-instruction');
    const instruction = input.value.trim();
    if (!instruction) return;

    const btn = $('btn-send-chat');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/revise`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao revisar Blueprint.');
      input.value = '';
      state.activeProject = data.project;
      renderStudio();
      showToast('✓ Diretor atualizou o Blueprint!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-save-blueprint').addEventListener('click', async () => {
    if (!state.activeProject) return;
    const bp = JSON.parse(JSON.stringify(state.activeProject.blueprint));
    document.querySelectorAll('#scenes-editor-list .scene-card').forEach(card => {
      const idx = Number(card.getAttribute('data-scene-idx'));
      if (bp.scenes[idx]) {
        bp.scenes[idx].headline = card.querySelector('.sc-headline').value.trim();
        bp.scenes[idx].narration = card.querySelector('.sc-narration').value.trim();
        bp.scenes[idx].visualQuery = card.querySelector('.sc-visual').value.trim();
      }
    });

    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blueprint: bp })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      showToast('💾 Cenas do Blueprint salvas!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-render-now').addEventListener('click', async () => {
    if (!state.activeProject) return;
    const btn = $('btn-render-now');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useAiVisuals: true })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      subscribeToProjectEvents(state.activeProject.id);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message, 'error');
    }
  });

  $('btn-copy-video-url').addEventListener('click', async () => {
    const url = $('btn-download-mp4').href;
    try {
      await navigator.clipboard.writeText(url);
      showToast('🔗 URL do MP4 copiada!', 'success');
    } catch {
      showToast(url, 'info');
    }
  });

  $('btn-delete-project').addEventListener('click', async () => {
    if (!state.activeProject) return;
    if (!confirm('Deseja excluir este projeto e seus arquivos MP4?')) return;
    await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}`, { method: 'DELETE' });
    showToast('Projeto excluído.', 'info');
    await loadProjects();
    showCreateView();
  });

  loadHealth();
  loadProjects();
})();
