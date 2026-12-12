(() => {
  const state = {
    projects: [],
    activeProject: null,
    activeOutputFormat: null,
    eventSource: null,
    pollTimer: null,
    social360Clients: [],
    selectedBrandColors: null,
    authActive: false
  };

  function stopProgressWatchers() {
    if (state.eventSource) { state.eventSource.close(); state.eventSource = null; }
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  }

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

  async function checkAuthStatus() {
    try {
      const res = await fetch('/api/auth/status');
      const data = await res.json();
      state.authActive = Boolean(data.authActive);
      const logoutBtn = $('btn-logout');
      if (logoutBtn) logoutBtn.classList.toggle('hidden', !state.authActive);
      if (data.authActive && !data.authenticated) {
        $('auth-gate-overlay').classList.remove('hidden');
        return false;
      }
      $('auth-gate-overlay').classList.add('hidden');
      return true;
    } catch {
      return true;
    }
  }

  async function loadSocial360Clients(showFeedback = false) {
    const sel = $('in-social360-client');
    if (!sel) return;
    try {
      const res = await fetch('/api/social360/clients');
      const data = await res.json();
      if (data.ok && Array.isArray(data.clients) && data.clients.length > 0) {
        state.social360Clients = data.clients;
        sel.innerHTML = `<option value="">✨ Usar Brand Kit padrão do Video360</option>` +
          data.clients.map((c, idx) => `<option value="${idx}">🏷️ ${escapeHtml(c.name)} ${c.handle ? `(${escapeHtml(c.handle)})` : ''}</option>`).join('');
        if (showFeedback) showToast(`✓ ${data.clients.length} cliente(s) importado(s) do Social360!`, 'success');
      } else if (showFeedback) {
        showToast(data.error || 'Nenhum cliente retornado pelo Social360.', 'info');
      }
    } catch (err) {
      if (showFeedback) showToast(`Erro ao sincronizar Social360: ${err.message}`, 'error');
    }
  }

  async function applyBrandKitDefaultsToBrief() {
    try {
      const res = await fetch('/api/settings');
      if (!res.ok) return;
      const data = await res.json();
      const bk = data.settings?.brandKit;
      if (bk) {
        if (bk.name) $('in-brand-name').value = bk.name;
        if (bk.handle) $('in-brand-handle').value = bk.handle;
        state.selectedBrandColors = [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF'];
      }
    } catch {}
  }

  async function loadHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      const pill = $('health-pill');
      if (data.ok) {
        const llmLabel = data.capabilities.directorLlmActive
          ? `Diretor IA: ${data.capabilities.directorLlm}`
          : 'Diretor: Nativo (Configure LLM em ⚙️)';
        const jevBadge = data.capabilities.jevActive ? ' · ⚡ Jev' : '';
        const remBadge = data.capabilities.remotionPro ? ' · ✨ Remotion Pro' : '';
        pill.textContent = `● Motor Online · ${llmLabel}${jevBadge}${remBadge}`;
      } else {
        pill.textContent = '● FFmpeg indisponível';
        pill.style.color = '#f87171';
      }
    } catch {}
  }

  async function loadProjects() {
    try {
      const res = await fetch('/api/projects');
      if (res.status === 401) {
        $('auth-gate-overlay')?.classList.remove('hidden');
        return;
      }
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

  function setSidebarNavActive(tab) {
    const navCreate = $('nav-create');
    const navAutoclip = $('nav-autoclip');
    const navTalkingHead = $('nav-talkinghead');
    const navSettings = $('btn-open-settings');
    if (navCreate) navCreate.classList.toggle('active', tab === 'create');
    if (navAutoclip) navAutoclip.classList.toggle('active', tab === 'autoclip');
    if (navTalkingHead) navTalkingHead.classList.toggle('active', tab === 'talkinghead');
    if (navSettings) navSettings.classList.toggle('active', tab === 'settings');
  }

  function updateLlmProviderHints() {
    const p = $('cfg-llm-provider')?.value || 'auto';
    const modelInput = $('cfg-llm-model');
    const keyInput = $('cfg-llm-apikey');
    const baseInput = $('cfg-llm-baseurl');
    if (!modelInput || !keyInput || !baseInput) return;

    const hints = {
      opencode: {
        model: 'Ex: big-pickle, deepseek-v4.1-flash-free, claude-sonnet-4-6, gemini-3.5-flash',
        key: 'API Key OpenCode Zen (ou deixe vazio para modelos free como big-pickle)',
        base: 'Padrão: https://opencode.ai/zen/v1'
      },
      nvidia: {
        model: 'Ex: meta/llama-3.3-70b-instruct, deepseek-ai/deepseek-r1, qwen/qwen2.5-72b-instruct',
        key: 'Cole sua NVIDIA NIM API Key (nvapi-...)',
        base: 'Padrão: https://integrate.api.nvidia.com/v1'
      },
      gemini: {
        model: 'Ex: gemini-2.0-flash, gemini-2.5-pro',
        key: 'Cole sua Gemini API Key (AIza...)',
        base: 'Opcional (padrão Google AI Studio)'
      },
      openai: {
        model: 'Ex: gpt-4o-mini, gpt-4o',
        key: 'Cole sua OpenAI API Key (sk-...)',
        base: 'Opcional (padrão api.openai.com/v1)'
      },
      openrouter: {
        model: 'Ex: openai/gpt-4o-mini, anthropic/claude-3.5-sonnet',
        key: 'Cole sua OpenRouter API Key (sk-or-...)',
        base: 'Padrão: https://openrouter.ai/api/v1'
      },
      anthropic: {
        model: 'Ex: claude-3-5-sonnet-latest',
        key: 'Cole sua Anthropic API Key (sk-ant-...)',
        base: 'Opcional (padrão api.anthropic.com)'
      },
      groq: {
        model: 'Ex: llama-3.3-70b-versatile',
        key: 'Cole sua Groq API Key (gsk_...)',
        base: 'Padrão: https://api.groq.com/openai/v1'
      },
      deepseek: {
        model: 'Ex: deepseek-chat, deepseek-reasoner',
        key: 'Cole sua DeepSeek API Key (sk-...)',
        base: 'Padrão: https://api.deepseek.com'
      },
      ollama: {
        model: 'Ex: llama3.2, qwen2.5:14b',
        key: 'Opcional para Ollama local',
        base: 'Ex: http://host.docker.internal:11434'
      }
    };
    const h = hints[p] || {
      model: 'Ex: big-pickle, gemini-2.0-flash, gpt-4o-mini...',
      key: 'Cole sua API Key (AIza..., sk-..., sk-or-..., gsk_...)',
      base: 'Ex: https://opencode.ai/zen/v1 ou http://host.docker.internal:11434'
    };
    modelInput.placeholder = h.model;
    keyInput.placeholder = h.key;
    baseInput.placeholder = h.base;
  }

  function showCreateView() {
    if (state.eventSource) { state.eventSource.close(); state.eventSource = null; }
    state.activeProject = null;
    $('view-create').classList.remove('hidden');
    $('view-autoclip').classList.add('hidden');
    if ($('view-talkinghead')) $('view-talkinghead').classList.add('hidden');
    $('view-studio').classList.add('hidden');
    $('view-settings').classList.add('hidden');
    setSidebarNavActive('create');
    renderProjectsList();
  }

  function showAutoClipView() {
    if (state.eventSource) { state.eventSource.close(); state.eventSource = null; }
    state.activeProject = null;
    $('view-create').classList.add('hidden');
    $('view-autoclip').classList.remove('hidden');
    if ($('view-talkinghead')) $('view-talkinghead').classList.add('hidden');
    $('view-studio').classList.add('hidden');
    $('view-settings').classList.add('hidden');
    setSidebarNavActive('autoclip');
    renderProjectsList();
  }

  function showTalkingHeadView() {
    if (state.eventSource) { state.eventSource.close(); state.eventSource = null; }
    state.activeProject = null;
    $('view-create').classList.add('hidden');
    $('view-autoclip').classList.add('hidden');
    if ($('view-talkinghead')) $('view-talkinghead').classList.remove('hidden');
    $('view-studio').classList.add('hidden');
    $('view-settings').classList.add('hidden');
    setSidebarNavActive('talkinghead');
    renderProjectsList();
  }

  async function loadStorageSummary() {
    const box = $('storage-summary-box');
    if (!box) return;
    try {
      const res = await fetch('/api/system/storage');
      const data = await res.json();
      if (data.ok && data.storage) {
        const s = data.storage;
        box.innerHTML = `
          <span class="jev-metric-pill info">💾 Total: ${s.totalMb} MB (${s.totalFiles} arquivos)</span>
          <span class="jev-metric-pill">🎬 Renders: ${s.outputs.mb} MB</span>
          <span class="jev-metric-pill">📤 Uploads: ${s.uploads.mb} MB</span>
          <span class="jev-metric-pill">🎵 Trilhas Cache: ${s.audio.mb} MB</span>
        `;
      }
    } catch {}
  }

  async function showSettingsView() {
    if (state.eventSource) { state.eventSource.close(); state.eventSource = null; }
    $('view-create').classList.add('hidden');
    $('view-autoclip').classList.add('hidden');
    if ($('view-talkinghead')) $('view-talkinghead').classList.add('hidden');
    $('view-studio').classList.add('hidden');
    $('view-settings').classList.remove('hidden');
    setSidebarNavActive('settings');
    $('cfg-mcp-endpoint-url').textContent = `${window.location.origin}/mcp`;
    loadStorageSummary();

    try {
      const res = await fetch('/api/settings');
      const data = await res.json();
      if (data.ok && data.settings) {
        const s = data.settings;
        $('cfg-llm-provider').value = s.llm?.provider || 'auto';
        $('cfg-llm-model').value = s.llm?.model || '';
        $('cfg-llm-apikey').value = s.llm?.apiKey || '';
        $('cfg-llm-baseurl').value = s.llm?.baseUrl || '';
        updateLlmProviderHints();

        $('cfg-jev-enabled').checked = Boolean(s.jev?.enabled);
        $('cfg-jev-model').value = s.jev?.model || 'typesafe/jev-1.14';
        $('cfg-jev-apikey').value = s.jev?.apiKey || '';
        $('cfg-jev-hook-gate').checked = s.jev?.hookQualityGate !== false;
        $('cfg-jev-auto-style').checked = s.jev?.autoStyleDirection !== false;
        $('cfg-jev-broll').checked = s.jev?.brollCurator !== false;

        if ($('cfg-pixabay-key')) $('cfg-pixabay-key').value = s.media?.pixabayApiKey || '';
        if ($('cfg-unsplash-key')) $('cfg-unsplash-key').value = s.media?.unsplashAccessKey || '';
        $('cfg-pexels-key').value = s.media?.pexelsApiKey || '';
        if ($('cfg-whisper-key')) $('cfg-whisper-key').value = s.media?.whisperApiKey || '';
        if ($('cfg-ai-visual-provider')) $('cfg-ai-visual-provider').value = s.media?.aiVisualProvider || (s.media?.useAiVisuals === false ? 'none' : 'auto');

        $('cfg-tts-provider').value = s.tts?.provider || 'auto';
        if ($('cfg-tts-edge-voice')) $('cfg-tts-edge-voice').value = s.tts?.edgeVoice || 'pt-BR-AntonioNeural';
        $('cfg-tts-openai-key').value = s.tts?.openaiApiKey || '';
        $('cfg-tts-openai-voice').value = s.tts?.openaiVoice || 'onyx';
        $('cfg-tts-eleven-key').value = s.tts?.elevenLabsApiKey || '';
        $('cfg-tts-eleven-voice').value = s.tts?.elevenLabsVoiceId || '';

        $('cfg-social360-url').value = s.integration?.social360Url || 'https://social360.anauedesign.com.br';
        $('cfg-api-key').value = s.integration?.apiKey || '';

        // Brand Kit
        $('cfg-bk-name').value = s.brandKit?.name || 'Anauê Design';
        $('cfg-bk-handle').value = s.brandKit?.handle || '@anauedesign';
        $('cfg-bk-primary').value = s.brandKit?.primaryColor || '#0052FF';
        $('cfg-bk-accent').value = s.brandKit?.accentColor || '#00D2FF';
        $('cfg-bk-logo-pos').value = s.brandKit?.logoPosition || 'top-left';
        const img = $('bk-logo-preview');
        const empty = $('bk-logo-empty');
        const rmBtn = $('btn-remove-bk-logo');
        if (s.brandKit?.hasLogo) {
          img.src = `${s.brandKit.logoUrl}?t=${Date.now()}`;
          img.classList.remove('hidden');
          empty.classList.add('hidden');
          rmBtn.classList.remove('hidden');
        } else {
          img.classList.add('hidden');
          empty.classList.remove('hidden');
          rmBtn.classList.add('hidden');
        }

        // Segurança & Auth
        $('cfg-auth-enabled').checked = Boolean(s.auth?.enabled);
        $('cfg-auth-user').value = s.auth?.username || 'admin';
        $('cfg-auth-pass').value = '';
      }
    } catch (err) {
      showToast(`Erro ao carregar configurações: ${err.message}`, 'error');
    }
  }

  async function openProject(id) {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Projeto não encontrado.');
      state.activeProject = data.project;
      $('view-create').classList.add('hidden');
      $('view-autoclip').classList.add('hidden');
      if ($('view-talkinghead')) $('view-talkinghead').classList.add('hidden');
      $('view-settings').classList.add('hidden');
      $('view-studio').classList.remove('hidden');
      setSidebarNavActive('project');
      renderStudio();
      renderProjectsList();
      window.scrollTo({ top: 0, behavior: 'smooth' });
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

    // Guia de Próximos Passos (visível enquanto ainda não renderizou nenhum MP4)
    const nsBanner = $('studio-next-steps');
    if (nsBanner) {
      const hasOutputs = Array.isArray(p.outputs) && p.outputs.length > 0;
      nsBanner.classList.toggle('hidden', hasOutputs || p.status === 'rendering' || p.status === 'queued');
    }

    // Auditoria Jev (System 1)
    const jevBox = $('jev-audit-content');
    if (jevBox) {
      const a = bp.jevAudit;
      if (a) {
        const hookCls = a.hookScore >= 7 ? 'good' : (a.hookScore >= 5 ? 'warn' : 'warn');
        const ctaCls = a.ctaScore >= 7 ? 'good' : 'warn';
        const polishTag = a.autoPolished
          ? '<span class="jev-metric-pill good">✨ Cena 1 Auto-Polida</span>'
          : (a.needsHookPolish ? `<span class="jev-metric-pill warn">⚠ Polir Gancho (${a.polishProbability}%)</span>` : '<span class="jev-metric-pill good">✓ Gancho Aprovado</span>');
        jevBox.innerHTML = `
          <span class="jev-metric-pill ${hookCls}">🔥 Gancho: ${a.hookScore}/10</span>
          <span class="jev-metric-pill ${ctaCls}">🎯 CTA: ${a.ctaScore}/10</span>
          <span class="jev-metric-pill info">🎨 Estilo: ${escapeHtml(a.recommendedCaptionStyle)} (${a.styleConfidence || 0}%)</span>
          <span class="jev-metric-pill info">🎥 Abertura: ${escapeHtml(a.openingCameraMotion || 'zoom-in')}</span>
          ${polishTag}
          <span class="meta-line">${escapeHtml(a.model || 'jev')} · ${a.latencyMs || 0}ms</span>
        `;
      } else {
        jevBox.innerHTML = `<span class="meta-line">Clique em "Auditar Gancho &amp; CTA" para pontuar retenção, CTA e estilo ideal com Jev via OpenRouter.</span>`;
      }
    }

    // Fábrica A/B de 3 Ganchos (Multi-Hook Agent)
    const abListEl = $('ab-hooks-list');
    const abRenderBtn = $('btn-render-ab-hooks');
    if (abListEl) {
      const hooks = Array.isArray(p.abHooks) ? p.abHooks : [];
      if (abRenderBtn) abRenderBtn.classList.toggle('hidden', hooks.length === 0);
      if (hooks.length > 0) {
        abListEl.innerHTML = hooks.map(h => `
          <div class="ab-hook-card">
            <div class="ab-hook-card-head">
              <div>
                <span class="jev-metric-pill info">Gancho ${escapeHtml(h.id)} · ${escapeHtml(h.angle)}</span>
                <span class="jev-metric-pill good">🔥 Retenção ★ ${escapeHtml(String(h.predictedRetention || 9.0))}/10</span>
              </div>
              <button type="button" class="btn-ghost-sm btn-apply-ab-hook" data-hook-id="${escapeHtml(h.id)}">✓ Usar na Cena 1</button>
            </div>
            <strong>${escapeHtml(h.headline)}</strong>
            <p>${escapeHtml(h.narration)}</p>
            ${h.reason ? `<span class="meta-line">💡 ${escapeHtml(h.reason)}</span>` : ''}
          </div>
        `).join('');
        abListEl.querySelectorAll('.btn-apply-ab-hook').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!state.activeProject) return;
            const hookId = btn.getAttribute('data-hook-id');
            try {
              const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/ab-hooks/apply`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hookId })
              });
              const data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error);
              state.activeProject = data.project;
              renderStudio();
              showToast(data.message, 'success');
            } catch (err) {
              showToast(`✕ ${err.message}`, 'error');
            }
          });
        });
      } else {
        abListEl.innerHTML = `<span class="meta-line">Gere 3 aberturas de alta retenção (Curiosidade, Alerta/Dor e Prova/Dado) mantendo as cenas 2..N intactas.</span>`;
      }
    }

    // Chat history
    $('chat-messages').innerHTML = (p.chatHistory || []).map(m =>
      `<div class="chat-msg ${m.role === 'user' ? 'user' : 'director'}"><strong>${m.role === 'user' ? 'Você' : '🎬 Diretor IA'}:</strong> ${escapeHtml(m.text)}</div>`
    ).join('');
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;

    // Controles de Acabamento (Transição, Color Grading, Trilha, Modo Legenda, Formatos, SFX e MP3 customizado)
    if ($('st-transition')) $('st-transition').value = bp.transition || 'smoothleft';
    if ($('st-color-grade')) $('st-color-grade').value = bp.colorGrade || 'auto';
    if ($('st-music-mood')) $('st-music-mood').value = bp.audio?.musicMood || 'corporate-modern';
    if ($('st-caption-mode')) $('st-caption-mode').value = bp.captionMode || 'karaoke';
    if ($('st-media-strategy')) $('st-media-strategy').value = bp.mediaStrategy || 'smart';
    if ($('st-render-engine')) $('st-render-engine').value = bp.renderEngine || 'remotion';
    if ($('st-sfx-enabled')) $('st-sfx-enabled').checked = bp.audio?.sfxEnabled !== false;
    if ($('st-vision-curation')) $('st-vision-curation').checked = bp.visionCuration !== false;
    if ($('st-multi-cut')) $('st-multi-cut').checked = bp.multiCut !== false;
    const activeFmts = Array.isArray(bp.formats) && bp.formats.length > 0 ? bp.formats : ['9:16'];
    document.querySelectorAll('input[name="st-formats"]').forEach(cb => {
      cb.checked = activeFmts.includes(cb.value);
    });

    // Erro visível caso o último render tenha falhado
    const errBox = $('render-error-box');
    if (errBox) {
      if (p.status === 'error' && p.error) {
        errBox.textContent = `✕ Erro no último render: ${p.error}`;
        errBox.classList.remove('hidden');
      } else {
        errBox.classList.add('hidden');
      }
    }

    // Toolbar de Versionamento (Undo / Redo / Histórico)
    const hist = Array.isArray(p.blueprintHistory) ? p.blueprintHistory : [];
    const cursor = typeof p.historyCursor === 'number' ? p.historyCursor : Math.max(0, hist.length - 1);
    const undoBtn = $('btn-undo-bp');
    const redoBtn = $('btn-redo-bp');
    const verSel = $('st-version-select');
    if (undoBtn) undoBtn.disabled = hist.length <= 1 || cursor <= 0;
    if (redoBtn) redoBtn.disabled = hist.length <= 1 || cursor >= hist.length - 1;
    if (verSel) {
      if (hist.length === 0) {
        verSel.innerHTML = `<option value="0">v1 · Atual</option>`;
      } else {
        verSel.innerHTML = hist.map((h, i) =>
          `<option value="${i}" ${i === cursor ? 'selected' : ''}>v${h.version} · ${escapeHtml(h.label || 'Versão')}</option>`
        ).join('');
      }
    }
    const musicBadge = $('project-music-badge');
    const rmMusicBtn = $('btn-remove-project-music');
    if (musicBadge && rmMusicBtn) {
      if (bp.audio?.customMusicName) {
        musicBadge.textContent = `🎵 MP3 próprio ativo: ${bp.audio.customMusicName}`;
        rmMusicBtn.classList.remove('hidden');
      } else {
        const moodLabels = {
          'corporate-modern': 'Corporativo Moderno',
          'tech-energetic': 'Tech Dinâmico',
          'cinematic-epic': 'Cinematográfico Épico',
          'lofi-calm': 'Lo-Fi Editorial',
          none: 'Sem Trilha Sonora'
        };
        const mLabel = moodLabels[bp.audio?.musicMood] || bp.audio?.musicMood || 'Corporativo Moderno';
        musicBadge.textContent = bp.audio?.musicMood === 'none'
          ? '🔇 Sem trilha de fundo (apenas voz + SFX)'
          : `🎵 Trilha ativa: ${mLabel} (auto-ducking · -14 LUFS)`;
        rmMusicBtn.classList.add('hidden');
      }
    }

    const renderLayoutFieldsHtml = (layout, ld = {}) => {
      if (layout === 'big-stat') {
        return `<div class="scene-layout-fields">
          <div>
            <span class="scene-field-label">📊 Valor KPI (número gigante)</span>
            <input type="text" class="sc-ld-stat-val" value="${escapeHtml(ld.statValue || '+3×')}" placeholder="Ex: +68%, 3×, R$ 500">
          </div>
          <div>
            <span class="scene-field-label">Texto do Card KPI</span>
            <input type="text" class="sc-ld-stat-label" value="${escapeHtml(ld.statLabel || '')}" placeholder="Ex: Mais conversão">
          </div>
        </div>`;
      }
      if (layout === 'bullet-checklist') {
        const bulletsText = Array.isArray(ld.bullets) ? ld.bullets.join('\n') : '';
        return `<div class="scene-layout-fields single-col">
          <span class="scene-field-label">✅ Itens do Checklist (1 por linha)</span>
          <textarea class="sc-ld-bullets" rows="3" placeholder="1 item por linha (2 a 4 tópicos curtos do checklist)">${escapeHtml(bulletsText)}</textarea>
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
    };

    // Scenes editor (com Arquétipo Visual dinâmico + Badge + rótulos claros + upload de Foto/Vídeo próprio)
    $('scenes-editor-list').innerHTML = (bp.scenes || []).map((s, idx) => {
      const ly = s.layout || 'hero-broll';
      return `
      <div class="scene-card" data-scene-idx="${idx}">
        <div class="scene-card-top">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="scene-tag">Cena ${String(idx + 1).padStart(2, '0')}</span>
            <input type="text" class="sc-badge sc-badge-inline" value="${escapeHtml(s.badge || '')}" placeholder="TAG / BADGE" title="Tag superior da cena">
          </div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <select class="sc-layout scene-layout-select" title="Arquétipo Visual desta cena no Remotion Pro">
              <option value="hero-broll" ${ly === 'hero-broll' ? 'selected' : ''}>🎬 Hero B-Roll</option>
              <option value="big-stat" ${ly === 'big-stat' ? 'selected' : ''}>📊 KPI / Número Gigante</option>
              <option value="bullet-checklist" ${ly === 'bullet-checklist' ? 'selected' : ''}>✅ Checklist Animado</option>
              <option value="split-compare" ${ly === 'split-compare' ? 'selected' : ''}>⚡ Antes × Depois</option>
              <option value="quote-spotlight" ${ly === 'quote-spotlight' ? 'selected' : ''}>💬 Citação Editorial</option>
              <option value="cta-endcard" ${ly === 'cta-endcard' ? 'selected' : ''}>🚀 End-Card CTA</option>
            </select>
            <span class="meta-line">~${s.durationSec}s</span>
          </div>
        </div>
        <span class="scene-field-label">Manchete na tela</span>
        <input type="text" class="sc-headline" data-orig-headline="${escapeHtml(s.headline)}" value="${escapeHtml(s.headline)}" placeholder="Manchete na tela (deixe vazio para ocultar)">
        <div class="sc-layout-extra">${renderLayoutFieldsHtml(ly, s.layoutData || {})}</div>
        <span class="scene-field-label">Locução / Narração (falada pela voz neural e legenda)</span>
        <textarea class="sc-narration" rows="2" placeholder="Texto falado pela locução">${escapeHtml(s.narration)}</textarea>
        <span class="scene-field-label">Busca Visual B-Roll / Prompt IA (inglês)</span>
        <input type="text" class="sc-visual" value="${escapeHtml(s.visualQuery)}" placeholder="Busca visual / B-roll (inglês)">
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

    // Listeners de Arquétipo Visual, sincronia de manchete e upload/remoção de mídia própria por cena
    document.querySelectorAll('#scenes-editor-list .scene-card').forEach(card => {
      const idx = Number(card.getAttribute('data-scene-idx'));
      const layoutSel = card.querySelector('.sc-layout');
      const extraWrap = card.querySelector('.sc-layout-extra');
      const headInput = card.querySelector('.sc-headline');

      // Marca estado "não salvo" ao digitar qualquer texto na cena
      card.querySelectorAll('input, textarea').forEach(el => {
        el.addEventListener('input', () => markStudioDirty());
      });

      // Se a cena for big-stat ou split-compare e o rótulo espelhava a manchete anterior, sincroniza automaticamente!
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
          headInput.setAttribute('data-orig-headline', headInput.value);
        });
      }

      if (layoutSel && extraWrap) {
        layoutSel.addEventListener('change', () => {
          const curScene = bp.scenes?.[idx] || {};
          const mergedLd = { ...(curScene.layoutData || {}) };
          if (layoutSel.value === 'big-stat' && !mergedLd.statLabel && headInput) mergedLd.statLabel = headInput.value;
          if (layoutSel.value === 'split-compare' && !mergedLd.afterText && headInput) mergedLd.afterText = headInput.value;
          extraWrap.innerHTML = renderLayoutFieldsHtml(layoutSel.value, mergedLd);
          extraWrap.querySelectorAll('input, textarea').forEach(el => el.addEventListener('input', () => markStudioDirty()));
          syncStudioEditsToServer({ silent: true, rerender: false });
        });
      }
      const visModeSel = card.querySelector('.sc-visual-mode');
      if (visModeSel) {
        visModeSel.addEventListener('change', () => syncStudioEditsToServer({ silent: true, rerender: false }));
      }
      const fileInput = card.querySelector('.sc-media-file');
      const upBtn = card.querySelector('.btn-upload-scene-media');
      const rmBtn = card.querySelector('.btn-remove-scene-media');

      if (upBtn && fileInput) {
        upBtn.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file || !state.activeProject) return;
          upBtn.disabled = true;
          upBtn.textContent = '⏳ Enviando...';
          try {
            await syncStudioEditsToServer({ silent: true, rerender: false });
            const fd = new FormData();
            fd.append('media', file);
            const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/scenes/${idx}/media`, {
              method: 'POST',
              body: fd
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao enviar mídia.');
            state.activeProject = data.project;
            renderStudio();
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
          if (!state.activeProject) return;
          try {
            const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/scenes/${idx}/media`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error);
            state.activeProject = data.project;
            renderStudio();
            showToast('Mídia própria removida da cena.', 'info');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    });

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

    if (!state.activeOutputFormat || !outputs.some(o => o.fileName === state.activeOutputFormat)) {
      state.activeOutputFormat = outputs[0].fileName;
    }

    tabsEl.classList.remove('hidden');
    tabsEl.innerHTML = outputs.map(o => {
      const is720 = o.quality === 'hd720';
      const label = o.isDraft
        ? `⚡ 480p Draft ${o.format}`
        : (is720 ? `⚡ 720p HD ${o.format}` : `🎬 1080p HD ${o.format}`);
      const qualCls = o.isDraft ? 'draft-tab' : (is720 ? 'hd720-tab' : '');
      return `<button type="button" class="output-tab ${qualCls} ${o.fileName === state.activeOutputFormat ? 'active' : ''}" data-file="${escapeHtml(o.fileName)}">${escapeHtml(label)} (${o.sizeMb} MB)</button>`;
    }).join('');

    tabsEl.querySelectorAll('.output-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeOutputFormat = btn.getAttribute('data-file');
        renderOutputsPlayer();
      });
    });

    const chosen = outputs.find(o => o.fileName === state.activeOutputFormat) || outputs[0];
    const cacheTs = Date.now();
    const videoUrl = `${chosen.url}?t=${cacheTs}`;
    const posterUrl = chosen.thumbUrl ? `${chosen.thumbUrl}?t=${cacheTs}` : '';
    stageEl.innerHTML = `<video controls playsinline poster="${posterUrl}" src="${videoUrl}"></video>`;

    dlBar.classList.remove('hidden');
    $('btn-download-mp4').href = `${chosen.url}?t=${cacheTs}`;
    $('btn-download-mp4').download = chosen.fileName;
    const zipBtn = $('btn-download-all-zip');
    if (zipBtn) {
      zipBtn.href = `/api/projects/${encodeURIComponent(p.id)}/download-all.zip`;
      zipBtn.classList.toggle('hidden', outputs.length < 2);
      zipBtn.textContent = `📦 Baixar Todos (${outputs.length} · .zip)`;
    }
    const tagQual = chosen.isDraft
      ? '⚡ Preview 480p'
      : (chosen.clipNumber
        ? `✂️ Corte #${chosen.clipNumber} (★ ${chosen.viralScore}/10)`
        : (chosen.quality === 'hd720'
          ? (chosen.renderEngine === 'remotion' ? '⚡ Remotion Pro 720p HD' : '⚡ Rápido 720p HD')
          : (chosen.renderEngine === 'remotion' ? '✨ Remotion Pro 1080p HD' : '🚀 Final 1080p HD')));
    $('output-meta-info').textContent = `${tagQual} · ${chosen.width}x${chosen.height} · ${chosen.durationSec}s · ${chosen.sizeMb} MB`;

    // Auto-QA Visual & Storyboard 2x2 (se já rodou neste projeto)
    const qaBox = $('visual-qa-box');
    if (qaBox) {
      const qa = p.visualQa;
      if (qa && qa.storyboardUrl) {
        qaBox.classList.remove('hidden');
        const scoreEl = $('visual-qa-score');
        scoreEl.className = `jev-metric-pill ${qa.approved ? 'good' : 'warn'}`;
        scoreEl.textContent = `${qa.approved ? '✓ Aprovado' : '⚠ Ajustes'} · ★ ${qa.overallScore}/10`;
        const strengthsHtml = (qa.strengths || []).map(x => `<div>✅ ${escapeHtml(x)}</div>`).join('');
        const issuesHtml = (qa.issues || []).map(x => `<div>⚠️ ${escapeHtml(x)}</div>`).join('');
        const healBadgeHtml = qa.autoHeal?.status === 'healed'
          ? `<div class="qa-heal-badge">🤖 Self-Healing concluído: ★ ${qa.autoHeal.initialScore}/10 → ★ ${qa.autoHeal.finalScore}/10</div>`
          : '';
        const needsFixActions = Boolean(qa.recommendedFixPrompt || (qa.issues && qa.issues.length > 0) || (qa.overallScore && qa.overallScore < 8.5));
        const actionBtns = needsFixActions
          ? `<div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:6px;">
              <button type="button" id="btn-auto-heal-now" class="btn-primary-sm" style="background:linear-gradient(135deg,#6366f1,#10b981);">🤖 Auto-Corrigir &amp; Re-Renderizar</button>
              ${qa.recommendedFixPrompt ? `<button type="button" id="btn-apply-qa-fix" class="btn-ghost-sm">⚡ Copiar p/ Chat Diretor</button>` : ''}
            </div>`
          : '';
        $('visual-qa-details').innerHTML = `${healBadgeHtml}${strengthsHtml}${issuesHtml}<div class="meta-line">Motor: ${escapeHtml(qa.engine || 'vision')} · ${qa.latencyMs || 0}ms</div>${actionBtns}`;
        $('visual-qa-storyboard').src = qa.storyboardUrl;
        $('visual-qa-img-link').href = qa.storyboardUrl;
        const healBtn = $('btn-auto-heal-now');
        if (healBtn) {
          healBtn.addEventListener('click', async () => {
            if (!state.activeProject) return;
            healBtn.disabled = true;
            healBtn.textContent = '🤖 Corrigindo...';
            try {
              const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/auto-heal`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({})
              });
              const data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error || 'Falha na auto-correção.');
              state.activeProject = data.project;
              renderStudio();
              subscribeToProjectEvents(state.activeProject.id);
              showToast('🤖 Agente Diretor aplicou correções e iniciou novo render!', 'success');
            } catch (err) {
              healBtn.disabled = false;
              healBtn.textContent = '🤖 Auto-Corrigir & Re-Renderizar';
              showToast(`✕ ${err.message}`, 'error');
            }
          });
        }
        const applyBtn = $('btn-apply-qa-fix');
        if (applyBtn) {
          applyBtn.addEventListener('click', () => {
            $('in-chat-instruction').value = qa.recommendedFixPrompt;
            $('in-chat-instruction').focus();
            showToast('Sugestão copiada para o Chat Diretor — clique em Enviar!', 'info');
          });
        }
      } else {
        qaBox.classList.add('hidden');
      }
    }

    // Painel de Capas / Thumbnails CTR (9:16 Reels + 16:9 YouTube)
    const ctrBox = $('ctr-thumb-box');
    if (ctrBox) {
      const ct = p.ctrThumbnails;
      if (ct && ct.cover9x16 && ct.cover16x9) {
        const ts = Date.now();
        ctrBox.classList.remove('hidden');
        if ($('ctr-thumb-title-pill')) $('ctr-thumb-title-pill').textContent = ct.ctrTitle || 'CTR HD';
        $('ctr-img-9x16').src = `${ct.cover9x16.url}?t=${ts}`;
        $('ctr-link-9x16').href = ct.cover9x16.url;
        $('ctr-dl-9x16').href = ct.cover9x16.url;
        $('ctr-dl-9x16').download = ct.cover9x16.fileName;
        $('ctr-img-16x9').src = `${ct.cover16x9.url}?t=${ts}`;
        $('ctr-link-16x9').href = ct.cover16x9.url;
        $('ctr-dl-16x9').href = ct.cover16x9.url;
        $('ctr-dl-16x9').download = ct.cover16x9.fileName;
      } else {
        ctrBox.classList.add('hidden');
      }
    }
  }

  function subscribeToProjectEvents(projectId) {
    stopProgressWatchers();
    const box = $('render-progress-box');
    const errBox = $('render-error-box');
    box.classList.remove('hidden');
    if (errBox) errBox.classList.add('hidden');

    const updateBar = (prog) => {
      $('render-progress-fill').style.width = `${prog?.percent || 0}%`;
      $('render-progress-pct').textContent = `${prog?.percent || 0}%`;
      $('render-progress-msg').textContent = prog?.message || 'Renderizando...';
    };

    const finishSuccess = async (project, quality) => {
      stopProgressWatchers();
      box.classList.add('hidden');
      $('btn-render-now').disabled = false;
      if ($('btn-render-720')) $('btn-render-720').disabled = false;
      if ($('btn-render-draft')) $('btn-render-draft').disabled = false;
      state.activeProject = project;
      state.activeOutputFormat = project?.outputs?.[0]?.fileName || null;
      renderStudio();
      await loadProjects();
      const msg = quality === 'draft'
        ? '⚡ Preview Rápido 480p pronto!'
        : (quality === 'hd720'
          ? '⚡ Vídeo(s) MP4 720p HD (modo rápido) renderizado(s) com sucesso!'
          : '✨ Vídeo(s) MP4 Full HD 1080p renderizado(s) com sucesso!');
      showToast(msg, 'success');
    };

    const finishError = async (errMsg, project) => {
      stopProgressWatchers();
      box.classList.add('hidden');
      $('btn-render-now').disabled = false;
      if ($('btn-render-720')) $('btn-render-720').disabled = false;
      if ($('btn-render-draft')) $('btn-render-draft').disabled = false;
      if (project) {
        state.activeProject = project;
        renderStudio();
      } else if (errBox) {
        errBox.textContent = `✕ Erro no render: ${errMsg}`;
        errBox.classList.remove('hidden');
      }
      showToast(`✕ Erro no render: ${errMsg}`, 'error');
      await loadProjects();
    };

    const es = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/events`);
    state.eventSource = es;

    es.addEventListener('progress', (e) => {
      try { updateBar(JSON.parse(e.data)); } catch {}
    });

    es.addEventListener('done', async (e) => {
      try {
        const data = JSON.parse(e.data);
        await finishSuccess(data.project, data.quality);
      } catch {}
    });

    es.addEventListener('render_failed', async (e) => {
      try {
        const data = JSON.parse(e.data);
        await finishError(data.error || 'Falha na renderização.', data.project);
      } catch {}
    });

    // Polling de segurança a cada 2.5s (garante progresso mesmo se Nginx/proxy bufferizar SSE)
    state.pollTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const proj = data.project;
        if (!proj) return;
        if (proj.progress) updateBar(proj.progress);
        if (proj.status === 'completed') {
          const outQ = proj.outputs?.[0]?.quality || (proj.outputs?.[0]?.isDraft ? 'draft' : 'final');
          await finishSuccess(proj, outQ);
        } else if (proj.status === 'error') {
          await finishError(proj.error || 'Falha na renderização.', proj);
        }
      } catch {}
    }, 2500);
  }

  // Event Listeners
  $('btn-new-project').addEventListener('click', showCreateView);
  if ($('nav-create')) $('nav-create').addEventListener('click', showCreateView);
  if ($('nav-autoclip')) $('nav-autoclip').addEventListener('click', showAutoClipView);
  if ($('nav-talkinghead')) $('nav-talkinghead').addEventListener('click', showTalkingHeadView);
  $('btn-open-settings').addEventListener('click', showSettingsView);
  $('cfg-llm-provider').addEventListener('change', updateLlmProviderHints);
  $('btn-settings-back').addEventListener('click', () => {
    if (state.activeProject) {
      $('view-settings').classList.add('hidden');
      $('view-studio').classList.remove('hidden');
      setSidebarNavActive('project');
    } else {
      showCreateView();
    }
  });
  $('btn-refresh-list').addEventListener('click', loadProjects);

  // Botões olho (mostrar/ocultar API Keys)
  document.querySelectorAll('.btn-eye').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = $(btn.getAttribute('data-target'));
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
    });
  });

  // Copiar Endpoint MCP
  $('btn-copy-mcp-url').addEventListener('click', async () => {
    const url = $('cfg-mcp-endpoint-url').textContent;
    try {
      await navigator.clipboard.writeText(url);
      showToast('🔗 Endpoint MCP copiado!', 'success');
    } catch {
      showToast(url, 'info');
    }
  });

  // Salvar Configurações
  $('form-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-save-settings');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Salvando...';

    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llm: {
            provider: $('cfg-llm-provider').value,
            model: $('cfg-llm-model').value.trim(),
            apiKey: $('cfg-llm-apikey').value.trim(),
            baseUrl: $('cfg-llm-baseurl').value.trim()
          },
          jev: {
            enabled: $('cfg-jev-enabled').checked,
            model: $('cfg-jev-model').value,
            apiKey: $('cfg-jev-apikey').value.trim(),
            hookQualityGate: $('cfg-jev-hook-gate').checked,
            autoStyleDirection: $('cfg-jev-auto-style').checked,
            brollCurator: $('cfg-jev-broll').checked
          },
          media: {
            pixabayApiKey: $('cfg-pixabay-key') ? $('cfg-pixabay-key').value.trim() : undefined,
            unsplashAccessKey: $('cfg-unsplash-key') ? $('cfg-unsplash-key').value.trim() : undefined,
            pexelsApiKey: $('cfg-pexels-key').value.trim(),
            whisperApiKey: $('cfg-whisper-key') ? $('cfg-whisper-key').value.trim() : undefined,
            aiVisualProvider: $('cfg-ai-visual-provider') ? $('cfg-ai-visual-provider').value : 'auto',
            useAiVisuals: $('cfg-ai-visual-provider') ? $('cfg-ai-visual-provider').value !== 'none' : true
          },
          tts: {
            provider: $('cfg-tts-provider').value,
            edgeVoice: $('cfg-tts-edge-voice') ? $('cfg-tts-edge-voice').value : 'pt-BR-AntonioNeural',
            openaiApiKey: $('cfg-tts-openai-key').value.trim(),
            openaiVoice: $('cfg-tts-openai-voice').value,
            elevenLabsApiKey: $('cfg-tts-eleven-key').value.trim(),
            elevenLabsVoiceId: $('cfg-tts-eleven-voice').value.trim()
          },
          integration: {
            social360Url: $('cfg-social360-url').value.trim(),
            apiKey: $('cfg-api-key').value.trim()
          },
          brandKit: {
            name: $('cfg-bk-name').value.trim(),
            handle: $('cfg-bk-handle').value.trim(),
            primaryColor: $('cfg-bk-primary').value,
            accentColor: $('cfg-bk-accent').value,
            logoPosition: $('cfg-bk-logo-pos').value
          }
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao salvar configurações.');
      showToast(`✓ ${data.message}`, 'success');
      await loadHealth();
      await showSettingsView();
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // Testar Conexão LLM ao vivo
  $('btn-test-llm').addEventListener('click', async () => {
    const fb = $('llm-test-feedback');
    fb.className = 'test-feedback loading';
    fb.textContent = '⏳ Enviando ping para o motor LLM configurado...';
    try {
      const res = await fetch('/api/settings/test-llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: $('cfg-llm-provider').value,
          model: $('cfg-llm-model').value.trim(),
          apiKey: $('cfg-llm-apikey').value.trim(),
          baseUrl: $('cfg-llm-baseurl').value.trim()
        })
      });
      const data = await res.json();
      if (data.ok) {
        fb.className = 'test-feedback success';
        fb.textContent = `✓ ${data.message}`;
        showToast(data.message, 'success');
      } else {
        fb.className = 'test-feedback error';
        fb.textContent = `✕ ${data.error}`;
        showToast(data.error, 'error');
      }
    } catch (err) {
      fb.className = 'test-feedback error';
      fb.textContent = `✕ Erro de rede: ${err.message}`;
    }
  });

  // Testar Motor de Decisão Jev (OpenRouter Decisions API) ao vivo
  $('btn-test-jev').addEventListener('click', async () => {
    const fb = $('jev-test-feedback');
    fb.className = 'test-feedback loading';
    fb.textContent = '⏳ Enviando decisão de teste para OpenRouter Decisions API (Jev)...';
    try {
      const res = await fetch('/api/settings/test-jev', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: $('cfg-jev-model').value,
          apiKey: $('cfg-jev-apikey').value.trim()
        })
      });
      const data = await res.json();
      if (data.ok) {
        fb.className = 'test-feedback success';
        fb.textContent = `✓ ${data.message}`;
        showToast(data.message, 'success');
      } else {
        fb.className = 'test-feedback error';
        fb.textContent = `✕ ${data.error}`;
        showToast(data.error, 'error');
      }
    } catch (err) {
      fb.className = 'test-feedback error';
      fb.textContent = `✕ Erro de rede: ${err.message}`;
    }
  });

  // Auditar projeto aberto no Estúdio com Jev (sob demanda)
  $('btn-run-jev-audit').addEventListener('click', async () => {
    if (!state.activeProject) return;
    const btn = $('btn-run-jev-audit');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⚡ Auditando...';
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/jev-audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applyRecommended: false })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha na auditoria Jev.');
      state.activeProject = data.project;
      renderStudio();
      showToast(`⚡ Jev auditou em ${data.audit.latencyMs}ms — Gancho ${data.audit.hookScore}/10 · CTA ${data.audit.ctaScore}/10`, 'success');
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // Testar Pixabay B-Roll ao vivo
  if ($('btn-test-pixabay')) {
    $('btn-test-pixabay').addEventListener('click', async () => {
      const fb = $('pexels-test-feedback');
      fb.className = 'test-feedback loading';
      fb.textContent = '⏳ Testando chave da Pixabay Video API...';
      try {
        const res = await fetch('/api/settings/test-pixabay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pixabayApiKey: $('cfg-pixabay-key').value.trim() })
        });
        const data = await res.json();
        if (data.ok) {
          fb.className = 'test-feedback success';
          fb.textContent = `✓ ${data.message}`;
          showToast(data.message, 'success');
        } else {
          fb.className = 'test-feedback error';
          fb.textContent = `✕ ${data.error}`;
          showToast(data.error, 'error');
        }
      } catch (err) {
        fb.className = 'test-feedback error';
        fb.textContent = `✕ Erro: ${err.message}`;
      }
    });
  }

  // Testar Unsplash Fotos Editoriais ao vivo
  if ($('btn-test-unsplash')) {
    $('btn-test-unsplash').addEventListener('click', async () => {
      const fb = $('pexels-test-feedback');
      fb.className = 'test-feedback loading';
      fb.textContent = '⏳ Testando Access Key da Unsplash API...';
      try {
        const res = await fetch('/api/settings/test-unsplash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unsplashAccessKey: $('cfg-unsplash-key').value.trim() })
        });
        const data = await res.json();
        if (data.ok) {
          fb.className = 'test-feedback success';
          fb.textContent = `✓ ${data.message}`;
          showToast(data.message, 'success');
        } else {
          fb.className = 'test-feedback error';
          fb.textContent = `✕ ${data.error}`;
          showToast(data.error, 'error');
        }
      } catch (err) {
        fb.className = 'test-feedback error';
        fb.textContent = `✕ Erro: ${err.message}`;
      }
    });
  }

  // Testar Pexels B-Roll ao vivo
  $('btn-test-pexels').addEventListener('click', async () => {
    const fb = $('pexels-test-feedback');
    fb.className = 'test-feedback loading';
    fb.textContent = '⏳ Testando chave da Pexels Video API...';
    try {
      const res = await fetch('/api/settings/test-pexels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pexelsApiKey: $('cfg-pexels-key').value.trim() })
      });
      const data = await res.json();
      if (data.ok) {
        fb.className = 'test-feedback success';
        fb.textContent = `✓ ${data.message}`;
        showToast(data.message, 'success');
      } else {
        fb.className = 'test-feedback error';
        fb.textContent = `✕ ${data.error}`;
        showToast(data.error, 'error');
      }
    } catch (err) {
      fb.className = 'test-feedback error';
      fb.textContent = `✕ Erro: ${err.message}`;
    }
  });

  $('form-direct-video').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-submit-direct');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '🧠 Agente Diretor criando roteiro...';

    const banner = $('direct-progress-banner');
    const timerEl = $('direct-timer');
    const subEl = $('direct-progress-sub');
    let sec = 0;
    let tick = null;
    if (banner) {
      banner.classList.remove('hidden');
      const hasUrl = /https?:\/\//i.test($('in-instruction').value);
      if (subEl) {
        subEl.innerHTML = `${hasUrl ? '🌐 Lendo conteúdo da URL fornecida, ' : ''}estruturando cenas, ritmo e prompts visuais... (<span id="direct-timer">0s</span>)`;
      }
      tick = setInterval(() => {
        sec++;
        const t = $('direct-timer');
        if (t) t.textContent = `${sec}s`;
      }, 1000);
    }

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
          brandColors: state.selectedBrandColors || undefined,
          captionStyle: $('in-caption-style').value,
          captionMode: $('in-caption-mode')?.value || 'karaoke',
          targetDurationSec: Math.max(10, Math.min(300, Number($('in-target-duration')?.value) || 30)),
          renderEngine: $('in-render-engine')?.value || 'remotion',
          mediaStrategy: $('in-media-strategy')?.value || 'smart',
          transition: $('in-transition')?.value || 'smoothleft',
          colorGrade: $('in-color-grade')?.value || 'auto',
          musicMood: $('in-music-mood')?.value || 'corporate-modern',
          sfxEnabled: $('in-sfx-enabled') ? $('in-sfx-enabled').checked : true,
          formats,
          autoRender: $('in-auto-render').checked
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao criar Blueprint.');

      showToast('🎬 Blueprint criado! Revise as cenas e clique em Preview ou Render Final.', 'success');
      await loadProjects();
      await openProject(data.project.id);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (tick) clearInterval(tick);
      if (banner) banner.classList.add('hidden');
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
      await syncStudioEditsToServer({ silent: true, rerender: false });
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

  function setSaveStatusPill(text, isDirty = false) {
    const el = $('studio-save-status');
    if (!el) return;
    if (!text) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = text;
    el.classList.toggle('dirty', isDirty);
    el.classList.remove('hidden');
  }

  function markStudioDirty() {
    setSaveStatusPill('● Não salvo', true);
  }

  function collectStudioBlueprintEdits() {
    const bp = JSON.parse(JSON.stringify(state.activeProject.blueprint));
    if ($('st-transition')) bp.transition = $('st-transition').value;
    if ($('st-color-grade')) bp.colorGrade = $('st-color-grade').value;
    if ($('st-caption-mode')) bp.captionMode = $('st-caption-mode').value;
    if ($('st-media-strategy')) bp.mediaStrategy = $('st-media-strategy').value;
    if ($('st-render-engine')) bp.renderEngine = $('st-render-engine').value;
    const checkedFmts = Array.from(document.querySelectorAll('input[name="st-formats"]:checked')).map(el => el.value);
    if (checkedFmts.length > 0) bp.formats = checkedFmts;
    bp.audio = bp.audio || {};
    if ($('st-music-mood')) bp.audio.musicMood = $('st-music-mood').value;
    if ($('st-sfx-enabled')) bp.audio.sfxEnabled = $('st-sfx-enabled').checked;
    if ($('st-vision-curation')) bp.visionCuration = $('st-vision-curation').checked;
    if ($('st-multi-cut')) bp.multiCut = $('st-multi-cut').checked;

    document.querySelectorAll('#scenes-editor-list .scene-card').forEach(card => {
      const idx = Number(card.getAttribute('data-scene-idx'));
      if (bp.scenes[idx]) {
        const badgeEl = card.querySelector('.sc-badge');
        if (badgeEl) bp.scenes[idx].badge = badgeEl.value.trim();
        bp.scenes[idx].headline = card.querySelector('.sc-headline').value.trim();
        bp.scenes[idx].narration = card.querySelector('.sc-narration').value.trim();
        bp.scenes[idx].visualQuery = card.querySelector('.sc-visual').value.trim();
        const vmEl = card.querySelector('.sc-visual-mode');
        if (vmEl && !bp.scenes[idx].customMediaPath) bp.scenes[idx].visualMode = vmEl.value;
        const layoutSel = card.querySelector('.sc-layout');
        if (layoutSel) {
          const ly = layoutSel.value;
          bp.scenes[idx].layout = ly;
          const ld = { ...(bp.scenes[idx].layoutData || {}) };
          if (ly === 'big-stat') {
            const sv = card.querySelector('.sc-ld-stat-val');
            const sl = card.querySelector('.sc-ld-stat-label');
            if (sv) ld.statValue = sv.value.trim();
            if (sl) ld.statLabel = sl.value.trim();
          } else if (ly === 'bullet-checklist') {
            const bl = card.querySelector('.sc-ld-bullets');
            if (bl) ld.bullets = bl.value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 4);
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
          bp.scenes[idx].layoutData = ld;
        }
      }
    });
    return bp;
  }

  async function syncStudioEditsToServer({ silent = true, rerender = false } = {}) {
    if (!state.activeProject) return null;
    const bp = collectStudioBlueprintEdits();
    const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/blueprint`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blueprint: bp })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Falha ao salvar alterações (HTTP ${res.status})`);
    }
    state.activeProject = data.project;
    // Atualiza barra de versões e badge de trilha sem destruir foco de texto se rerender=false
    if (rerender) {
      renderStudio();
    } else {
      const p = data.project;
      const hist = Array.isArray(p.blueprintHistory) ? p.blueprintHistory : [];
      const cursor = typeof p.historyCursor === 'number' ? p.historyCursor : Math.max(0, hist.length - 1);
      if ($('btn-undo-bp')) $('btn-undo-bp').disabled = hist.length <= 1 || cursor <= 0;
      if ($('btn-redo-bp')) $('btn-redo-bp').disabled = hist.length <= 1 || cursor >= hist.length - 1;
      if ($('st-version-select') && hist.length > 0) {
        $('st-version-select').innerHTML = hist.map((h, i) =>
          `<option value="${i}" ${i === cursor ? 'selected' : ''}>v${h.version} · ${escapeHtml(h.label || 'Versão')}</option>`
        ).join('');
      }
      const moodLabels = {
        'corporate-modern': 'Corporativo Moderno',
        'tech-energetic': 'Tech Dinâmico',
        'cinematic-epic': 'Cinematográfico Épico',
        'lofi-calm': 'Lo-Fi Editorial',
        none: 'Sem Trilha Sonora'
      };
      const mb = $('project-music-badge');
      if (mb && !p.blueprint?.audio?.customMusicName) {
        const m = p.blueprint?.audio?.musicMood || 'corporate-modern';
        mb.textContent = m === 'none'
          ? '🔇 Sem trilha de fundo (apenas voz + SFX)'
          : `🎵 Trilha ativa: ${moodLabels[m] || m} (auto-ducking · -14 LUFS)`;
      }
    }
    setSaveStatusPill('✓ Salvo', false);
    if (!silent) showToast('💾 Cenas, formatos e acabamento salvos!', 'success');
    return data.project;
  }

  $('btn-save-blueprint').addEventListener('click', async () => {
    try {
      await syncStudioEditsToServer({ silent: false, rerender: true });
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    }
  });

  // Auto-save imediato ao alterar qualquer controle em "Cenas & Acabamento" (Transição, LUT, Trilha, Legenda, Formatos, Motor, SFX, Curadoria, Multi-Cut)
  [
    'st-transition',
    'st-color-grade',
    'st-music-mood',
    'st-caption-mode',
    'st-media-strategy',
    'st-render-engine',
    'st-sfx-enabled',
    'st-vision-curation',
    'st-multi-cut'
  ].forEach(elId => {
    const el = $(elId);
    if (el) {
      el.addEventListener('change', async () => {
        try {
          await syncStudioEditsToServer({ silent: true, rerender: false });
        } catch (err) {
          showToast(`✕ ${err.message}`, 'error');
        }
      });
    }
  });
  document.querySelectorAll('input[name="st-formats"]').forEach(cb => {
    cb.addEventListener('change', async () => {
      try {
        await syncStudioEditsToServer({ silent: true, rerender: false });
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      }
    });
  });

  // Undo / Redo / Restaurar Versão do Blueprint
  $('btn-undo-bp').addEventListener('click', async () => {
    if (!state.activeProject) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/undo`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      showToast(data.message || '↩️ Desfeito!', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-redo-bp').addEventListener('click', async () => {
    if (!state.activeProject) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/redo`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      showToast(data.message || '↪️ Refeito!', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('st-version-select').addEventListener('change', async (e) => {
    if (!state.activeProject) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/restore-version`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index: Number(e.target.value) })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      showToast(data.message || '🕒 Versão restaurada!', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  async function triggerRender(quality = 'final') {
    if (!state.activeProject) return;
    const btnFinal = $('btn-render-now');
    const btn720 = $('btn-render-720');
    const btnDraft = $('btn-render-draft');
    btnFinal.disabled = true;
    if (btn720) btn720.disabled = true;
    if (btnDraft) btnDraft.disabled = true;
    try {
      // Salva e valida obrigatoriamente todas as edições de texto/acabamento antes de disparar o render
      await syncStudioEditsToServer({ silent: true, rerender: false });

      const autoHeal = quality !== 'draft' && Boolean($('st-auto-heal')?.checked);
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useAiVisuals: true, quality, autoHeal })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      subscribeToProjectEvents(state.activeProject.id);
    } catch (err) {
      btnFinal.disabled = false;
      if (btn720) btn720.disabled = false;
      if (btnDraft) btnDraft.disabled = false;
      showToast(err.message, 'error');
    }
  }

  $('btn-render-now').addEventListener('click', () => triggerRender('final'));
  if ($('btn-render-720')) $('btn-render-720').addEventListener('click', () => triggerRender('hd720'));
  if ($('btn-render-draft')) $('btn-render-draft').addEventListener('click', () => triggerRender('draft'));

  // Formulário Modo Auto-Clipping (OpusClip: Vídeo Longo -> Cortes Virais)
  if ($('form-autoclip')) {
    $('form-autoclip').addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = $('ac-video-file').files?.[0];
      if (!file) return showToast('Selecione um vídeo longo primeiro.', 'error');

      const btn = $('btn-submit-autoclip');
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Enviando vídeo e iniciando Auto-Clipper...';

      try {
        const fd = new FormData();
        fd.append('video', file);
        fd.append('title', $('ac-title').value.trim());
        fd.append('maxClips', $('ac-max-clips').value);
        fd.append('targetDurationSec', $('ac-duration').value);
        fd.append('format', $('ac-format').value);
        fd.append('captionStyle', $('ac-caption-style').value);
        fd.append('removeSilences', String($('ac-remove-silences').checked));

        const res = await fetch('/api/autoclip', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao iniciar Auto-Clipping.');

        $('form-autoclip').reset();
        showToast('✂️ Auto-Clipping iniciado! Acompanhe os cortes em tempo real.', 'success');
        await loadProjects();
        await openProject(data.project.id);
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // Gerar 3 Ganchos A/B (Multi-Hook Agent)
  if ($('btn-gen-ab-hooks')) {
    $('btn-gen-ab-hooks').addEventListener('click', async () => {
      if (!state.activeProject) return;
      const btn = $('btn-gen-ab-hooks');
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '🎯 Criando 3 Ganchos...';
      try {
        await syncStudioEditsToServer({ silent: true, rerender: false });
        const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/ab-hooks`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao gerar ganchos A/B.');
        state.activeProject = data.project;
        renderStudio();
        showToast(data.message, 'success');
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // Renderizar 3 Vídeos A/B em lote (720p)
  if ($('btn-render-ab-hooks')) {
    $('btn-render-ab-hooks').addEventListener('click', async () => {
      if (!state.activeProject) return;
      const btn = $('btn-render-ab-hooks');
      btn.disabled = true;
      try {
        await syncStudioEditsToServer({ silent: true, rerender: false });
        const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/ab-hooks/render`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quality: 'hd720' })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao enfileirar lote A/B.');
        state.activeProject = data.project;
        renderStudio();
        subscribeToProjectEvents(state.activeProject.id);
        showToast('🎯 Lote de 3 vídeos A/B (720p) iniciado!', 'success');
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Gerar Capas / Thumbnails de Alto CTR (9:16 + 16:9)
  if ($('btn-gen-thumbnail')) {
    $('btn-gen-thumbnail').addEventListener('click', async () => {
      if (!state.activeProject) return;
      const btn = $('btn-gen-thumbnail');
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '🖼️ Gerando Capas...';
      try {
        await syncStudioEditsToServer({ silent: true, rerender: false });
        const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/thumbnail`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao gerar capas CTR.');
        state.activeProject = data.project;
        renderOutputsPlayer();
        showToast(data.message, 'success');
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // Formulário Modo Talking Head + B-Roll IA
  if ($('form-talkinghead')) {
    $('form-talkinghead').addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = $('th-video-file').files?.[0];
      if (!file) return showToast('Selecione um vídeo gravado primeiro.', 'error');

      const btn = $('btn-submit-talkinghead');
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Enviando vídeo para edição IA...';

      try {
        const fd = new FormData();
        fd.append('video', file);
        fd.append('title', $('th-title').value.trim());
        fd.append('format', $('th-format').value);
        fd.append('captionStyle', $('th-caption-style').value);
        fd.append('captionMode', $('th-caption-mode').value);
        fd.append('colorGrade', $('th-color-grade').value);
        fd.append('musicMood', $('th-music-mood').value);
        fd.append('removeSilences', String($('th-remove-silences').checked));
        fd.append('injectBroll', String($('th-inject-broll').checked));

        const res = await fetch('/api/talking-head', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao iniciar Talking Head IA.');

        $('form-talkinghead').reset();
        showToast('🎙️ Talking Head + B-Roll IA iniciado! Acompanhe em tempo real.', 'success');
        await loadProjects();
        await openProject(data.project.id);
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // Auto-QA Visual + Storyboard 2x2
  if ($('btn-run-visual-qa')) {
    $('btn-run-visual-qa').addEventListener('click', async () => {
      if (!state.activeProject) return;
      const btn = $('btn-run-visual-qa');
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '👁️ Auditando...';
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/visual-qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: state.activeOutputFormat })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha no Auto-QA Visual.');
        state.activeProject = data.project;
        renderOutputsPlayer();
        showToast(`👁️ Auto-QA Visual concluído: ★ ${data.visualQa.overallScore}/10`, 'success');
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // Envio direto do MP4 finalizado para o Social360
  if ($('btn-send-social360')) {
    $('btn-send-social360').addEventListener('click', async () => {
      if (!state.activeProject) return;
      const btn = $('btn-send-social360');
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Enviando...';
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/send-to-social360`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao enviar para o Social360.');
        showToast(data.message, 'success');
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // Armazenamento & Limpeza de Disco
  if ($('btn-refresh-storage')) $('btn-refresh-storage').addEventListener('click', loadStorageSummary);
  if ($('btn-run-cleanup')) {
    $('btn-run-cleanup').addEventListener('click', async () => {
      if (!confirm('Limpar arquivos temporários e projetos/uploads mais antigos que 15 dias?')) return;
      try {
        const res = await fetch('/api/system/cleanup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ retentionDays: 15 })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error);
        showToast(data.message, 'success');
        await loadStorageSummary();
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      }
    });
  }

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

  // Login / Logout / Segurança
  $('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('login-error');
    errEl.classList.add('hidden');
    const btn = $('btn-login-submit');
    btn.disabled = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: $('login-user').value.trim(),
          password: $('login-pass').value
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha no login.');
      $('login-pass').value = '';
      $('auth-gate-overlay').classList.add('hidden');
      await bootstrapApp();
      showToast('🔐 Login realizado com sucesso!', 'success');
    } catch (err) {
      errEl.textContent = `✕ ${err.message}`;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-logout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    $('auth-gate-overlay').classList.remove('hidden');
    showToast('Sessão encerrada.', 'info');
  });

  $('btn-save-auth').addEventListener('click', async () => {
    const fb = $('auth-save-feedback');
    fb.className = 'test-feedback loading';
    fb.textContent = '⏳ Salvando configurações de segurança...';
    try {
      const res = await fetch('/api/auth/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: $('cfg-auth-enabled').checked,
          username: $('cfg-auth-user').value.trim(),
          newPassword: $('cfg-auth-pass').value
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao salvar segurança.');
      $('cfg-auth-pass').value = '';
      fb.className = 'test-feedback success';
      fb.textContent = `✓ ${data.message}`;
      showToast(data.message, 'success');
      await checkAuthStatus();
    } catch (err) {
      fb.className = 'test-feedback error';
      fb.textContent = `✕ ${err.message}`;
      showToast(err.message, 'error');
    }
  });

  // Upload / Remoção de Logo PNG do Brand Kit
  $('btn-upload-bk-logo').addEventListener('click', () => $('in-bk-logo').click());
  $('in-bk-logo').addEventListener('change', async () => {
    const file = $('in-bk-logo').files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('logo', file);
    try {
      const res = await fetch('/api/brandkit/logo', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      showToast(`✓ ${data.message}`, 'success');
      await showSettingsView();
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    } finally {
      $('in-bk-logo').value = '';
    }
  });

  $('btn-remove-bk-logo').addEventListener('click', async () => {
    const res = await fetch('/api/brandkit/logo', { method: 'DELETE' });
    if (res.ok) {
      showToast('Logo do Brand Kit removido.', 'info');
      await showSettingsView();
    }
  });

  // Upload / Remoção de Trilha MP3 customizada do Projeto
  $('btn-upload-project-music').addEventListener('click', () => $('in-project-music').click());
  $('in-project-music').addEventListener('change', async () => {
    const file = $('in-project-music').files?.[0];
    if (!file || !state.activeProject) return;
    const fd = new FormData();
    fd.append('music', file);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/music`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      state.activeProject = data.project;
      renderStudio();
      showToast(`✓ ${data.message}`, 'success');
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    } finally {
      $('in-project-music').value = '';
    }
  });

  $('btn-remove-project-music').addEventListener('click', async () => {
    if (!state.activeProject) return;
    const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/music`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.ok) {
      state.activeProject = data.project;
      renderStudio();
      showToast('Trilha MP3 removida.', 'info');
    }
  });

  // Sincronização entre Preset de Duração e Campo Numérico Livre (10s a 300s)
  if ($('in-target-duration-preset') && $('in-target-duration')) {
    $('in-target-duration-preset').addEventListener('change', (e) => {
      if (e.target.value !== 'custom') {
        $('in-target-duration').value = e.target.value;
      } else {
        $('in-target-duration').focus();
      }
    });
    $('in-target-duration').addEventListener('input', (e) => {
      const val = String(e.target.value || '').trim();
      const sel = $('in-target-duration-preset');
      const hasOption = Array.from(sel.options).some(o => o.value === val);
      sel.value = hasOption ? val : 'custom';
    });
  }

  // Sincronização de Clientes do Social360 no Novo Briefing
  $('btn-sync-social360-clients').addEventListener('click', () => loadSocial360Clients(true));
  $('in-social360-client').addEventListener('change', (e) => {
    const idx = e.target.value;
    if (idx === '') {
      applyBrandKitDefaultsToBrief();
      return;
    }
    const c = state.social360Clients[Number(idx)];
    if (c) {
      $('in-brand-name').value = c.name || '';
      $('in-brand-handle').value = c.handle || '';
      state.selectedBrandColors = c.colors || null;
      showToast(`🏷️ Marca "${c.name}" aplicada ao briefing!`, 'info');
    }
  });

  async function bootstrapApp() {
    await loadHealth();
    const ok = await checkAuthStatus();
    if (!ok) return;
    await Promise.all([
      loadProjects(),
      applyBrandKitDefaultsToBrief(),
      loadSocial360Clients(false)
    ]);
    // Deep-link vindo do Social360 (?project=vid_...)
    const params = new URLSearchParams(window.location.search);
    const linkedId = params.get('project');
    if (linkedId) {
      await openProject(linkedId);
    }
  }

  bootstrapApp();
})();
