import { $, escapeHtml, showToast, debounce, playVoicePreview, stopVoicePreview } from './modules/uiHelpers.js';
import { renderLiveStoryboardStage } from './modules/livePreview.js';
import { collectScenesFromDom, renderScenesEditor } from './modules/sceneEditor.js';

(() => {
  const state = {
    projects: [],
    activeProject: null,
    activeOutputFormat: null,
    stageMode: 'live', // 'live' | 'mp4'
    previewSceneIndex: 0,
    eventSource: null,
    pollTimer: null,
    social360Clients: [],
    selectedBrandColors: null,
    configOptions: null,
    authActive: false,
    isDirty: false
  };

  function stopProgressWatchers() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function setSaveStatusPill(text, isDirty = false) {
    state.isDirty = isDirty;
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
    if (state.stageMode === 'live' && state.activeProject) {
      const liveBp = collectStudioBlueprintEdits();
      renderLiveStoryboardStage({
        project: state.activeProject,
        blueprint: liveBp,
        sceneIndex: state.previewSceneIndex,
        formatId: $('live-preview-format')?.value || liveBp.formats?.[0] || '9:16',
        configOptions: state.configOptions,
        onSelectScene: (idx) => {
          state.previewSceneIndex = idx;
          refreshStageArea(liveBp);
        }
      });
    }
  }

  const debouncedAutoSave = debounce(async () => {
    if (!state.activeProject || !state.isDirty) return;
    try {
      await syncStudioEditsToServer({ silent: true, rerender: false });
    } catch {
      // mantém estado dirty visível caso falhe rede
    }
  }, 700);

  async function flushPendingEditsBeforeAction() {
    debouncedAutoSave.cancel();
    if (state.activeProject && state.isDirty) {
      await syncStudioEditsToServer({ silent: true, rerender: false });
    }
  }

  async function checkAuthStatus() {
    try {
      const res = await fetch('/api/auth/status');
      const data = await res.json();
      state.authActive = Boolean(data.authActive);
      $('btn-logout')?.classList.toggle('hidden', !state.authActive);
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

  async function loadConfigOptions() {
    try {
      const res = await fetch('/api/config/options');
      const data = await res.json();
      if (data.ok) {
        state.configOptions = data;
        renderBriefingPresets(data.briefingPresets || []);
      }
    } catch {}
  }

  function renderBriefingPresets(presets = []) {
    const wrap = $('brief-presets-list');
    if (!wrap || presets.length === 0) return;
    wrap.innerHTML = presets.map((p, idx) =>
      `<button type="button" class="preset-chip" data-preset-idx="${idx}">${escapeHtml(p.name)}</button>`
    ).join('');

    wrap.querySelectorAll('.preset-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = presets[Number(btn.getAttribute('data-preset-idx'))];
        if (!p) return;
        wrap.querySelectorAll('.preset-chip').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        if ($('in-caption-style')) $('in-caption-style').value = p.captionStyle || 'hormozi-bold';
        if ($('in-color-grade')) $('in-color-grade').value = p.colorGrade || 'auto';
        if ($('in-transition')) $('in-transition').value = p.transition || 'smoothleft';
        if ($('in-music-mood')) $('in-music-mood').value = p.musicMood || 'corporate-modern';
        if ($('in-caption-mode')) $('in-caption-mode').value = p.captionMode || 'karaoke';
        if ($('in-media-strategy')) $('in-media-strategy').value = p.mediaStrategy || 'smart';
        if ($('in-voice') && p.voice) $('in-voice').value = p.voice;
        if ($('in-voice-speed') && p.speed) {
          $('in-voice-speed').value = String(p.speed);
          if ($('in-voice-speed-val')) $('in-voice-speed-val').textContent = `${Number(p.speed).toFixed(2)}×`;
        }
        if ($('in-target-duration') && p.targetDurationSec) {
          $('in-target-duration').value = String(p.targetDurationSec);
          const sel = $('in-target-duration-preset');
          if (sel) {
            const hasOpt = Array.from(sel.options).some(o => o.value === String(p.targetDurationSec));
            sel.value = hasOpt ? String(p.targetDurationSec) : 'custom';
          }
        }
        if (Array.isArray(p.formats)) {
          document.querySelectorAll('input[name="formats"]').forEach(cb => {
            cb.checked = p.formats.includes(cb.value);
          });
        }
        const instrEl = $('in-instruction');
        if (instrEl && !instrEl.value.trim() && p.instructionTemplate) {
          instrEl.value = p.instructionTemplate;
        }
        showToast(`✨ Template "${p.name}" aplicado!`, 'info');
      });
    });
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
      const edgeVoice = data.settings?.tts?.edgeVoice;
      if (edgeVoice && $('in-voice')) {
        $('in-voice').value = edgeVoice;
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
          : 'Diretor: Nativo Inteligente';
        const jevBadge = data.capabilities.jevActive ? ' · ⚡ Jev' : '';
        const remBadge = data.capabilities.remotionPro ? ' · ✨ Remotion Pro' : '';
        pill.textContent = `● v${data.version} · ${llmLabel}${jevBadge}${remBadge}`;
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

  function formatProjectStatus(status) {
    const labels = {
      completed: '✓ Renderizado',
      preview_ready: '⚡ Preview pronto',
      rendering: '⏳ Renderizando',
      queued: 'Na fila',
      error: '✕ Erro',
      draft: 'Rascunho'
    };
    return labels[status] || status || 'Rascunho';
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
            <span>${escapeHtml(formatProjectStatus(p.status))}</span>
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.project-item').forEach(el => {
      el.addEventListener('click', async () => {
        try { await flushPendingEditsBeforeAction(); } catch {}
        openProject(el.getAttribute('data-id'));
      });
    });
  }

  function setSidebarNavActive(tab) {
    $('nav-create')?.classList.toggle('active', tab === 'create');
    $('nav-autoclip')?.classList.toggle('active', tab === 'autoclip');
    $('nav-talkinghead')?.classList.toggle('active', tab === 'talkinghead');
    $('btn-open-settings')?.classList.toggle('active', tab === 'settings');
  }

  function updateLlmProviderHints() {
    const p = $('cfg-llm-provider')?.value || 'auto';
    const modelInput = $('cfg-llm-model');
    const keyInput = $('cfg-llm-apikey');
    const baseInput = $('cfg-llm-baseurl');
    if (!modelInput || !keyInput || !baseInput) return;

    const hints = {
      opencode: {
        model: 'Ex: big-pickle, deepseek-v4.1-flash-free, claude-sonnet-4-6',
        key: 'API Key OpenCode Zen (ou deixe vazio para modelos free)',
        base: 'Padrão: https://opencode.ai/zen/v1'
      },
      nvidia: {
        model: 'Ex: nvidia/nemotron-3.5-lightning-30b-a3b, qwen/qwen4-35b-a3b, nvidia/nemotron-3.5-super-vl-120b-a12b',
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
      model: 'Ex: gemini-2.0-flash, gpt-4o-mini...',
      key: 'Cole sua API Key (AIza..., sk-..., sk-or-..., gsk_...)',
      base: 'Ex: http://host.docker.internal:11434'
    };
    modelInput.placeholder = h.model;
    keyInput.placeholder = h.key;
    baseInput.placeholder = h.base;
  }

  async function switchMainView(target) {
    try { await flushPendingEditsBeforeAction(); } catch {}
    stopProgressWatchers();
    stopVoicePreview();
    if (target !== 'studio') state.activeProject = null;

    $('view-create').classList.toggle('hidden', target !== 'create');
    $('view-autoclip').classList.toggle('hidden', target !== 'autoclip');
    $('view-talkinghead')?.classList.toggle('hidden', target !== 'talkinghead');
    $('view-studio').classList.toggle('hidden', target !== 'studio');
    $('view-settings').classList.toggle('hidden', target !== 'settings');

    setSidebarNavActive(target);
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
    await switchMainView('settings');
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
        if ($('cfg-ai-video-provider')) $('cfg-ai-video-provider').value = s.media?.aiVideoProvider || 'auto';
        if ($('cfg-ai-video-max-clips')) $('cfg-ai-video-max-clips').value = s.media?.aiVideoMaxClips !== undefined && s.media?.aiVideoMaxClips !== null ? s.media.aiVideoMaxClips : 1;

        $('cfg-tts-provider').value = s.tts?.provider || 'auto';
        if ($('cfg-tts-edge-voice')) $('cfg-tts-edge-voice').value = s.tts?.edgeVoice || 'pt-BR-AntonioNeural';
        $('cfg-tts-openai-key').value = s.tts?.openaiApiKey || '';
        $('cfg-tts-openai-voice').value = s.tts?.openaiVoice || 'onyx';
        $('cfg-tts-eleven-key').value = s.tts?.elevenLabsApiKey || '';
        $('cfg-tts-eleven-voice').value = s.tts?.elevenLabsVoiceId || '';

        $('cfg-social360-url').value = s.integration?.social360Url || 'https://social360.anauedesign.com.br';
        $('cfg-api-key').value = s.integration?.apiKey || '';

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
      stopProgressWatchers();
      stopVoicePreview();
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Projeto não encontrado.');

      state.activeProject = data.project;
      state.previewSceneIndex = 0;
      state.isDirty = false;
      const hasOutputs = Array.isArray(data.project.outputs) && data.project.outputs.length > 0;
      state.stageMode = hasOutputs ? 'mp4' : 'live';

      const primaryFmt = data.project.blueprint?.formats?.[0] || '9:16';
      if ($('live-preview-format')) $('live-preview-format').value = primaryFmt;

      $('view-create').classList.add('hidden');
      $('view-autoclip').classList.add('hidden');
      $('view-talkinghead')?.classList.add('hidden');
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

  function updateHeaderAndHistoryPills(p) {
    const bp = p.blueprint || {};
    $('st-project-title').textContent = p.title;
    $('st-project-meta').textContent = `Formatos: ${(bp.formats || []).join(', ')} • Estilo: ${bp.captionStyle || 'hormozi-bold'} • Voz: ${(bp.audio?.voice || 'auto').replace('pt-BR-', '').replace('Neural', '')} • ${(bp.scenes || []).length} cenas`;

    const hist = Array.isArray(p.blueprintHistory) ? p.blueprintHistory : [];
    const cursor = typeof p.historyCursor === 'number' ? p.historyCursor : Math.max(0, hist.length - 1);
    if ($('btn-undo-bp')) $('btn-undo-bp').disabled = hist.length <= 1 || cursor <= 0;
    if ($('btn-redo-bp')) $('btn-redo-bp').disabled = hist.length <= 1 || cursor >= hist.length - 1;
    const verSel = $('st-version-select');
    if (verSel) {
      verSel.innerHTML = hist.length === 0
        ? `<option value="0">v1 · Atual</option>`
        : hist.map((h, i) =>
            `<option value="${i}" ${i === cursor ? 'selected' : ''}>v${h.version} · ${escapeHtml(h.label || 'Versão')}</option>`
          ).join('');
    }

    const musicBadge = $('project-music-badge');
    const rmMusicBtn = $('btn-remove-project-music');
    if (musicBadge && rmMusicBtn) {
      if (bp.audio?.customMusicName) {
        musicBadge.textContent = `🎵 MP3 próprio: ${bp.audio.customMusicName}`;
        rmMusicBtn.classList.remove('hidden');
      } else {
        const moodLabels = {
          'corporate-modern': 'Corporativo Moderno',
          'tech-energetic': 'Tech Dinâmico',
          'cinematic-epic': 'Cinematográfico Épico',
          'lofi-calm': 'Lo-Fi Editorial',
          none: 'Sem Trilha Sonora'
        };
        const m = bp.audio?.musicMood || 'corporate-modern';
        const volPct = Math.round((bp.audio?.musicVolume ?? 0.24) * 100);
        musicBadge.textContent = m === 'none'
          ? '🔇 Sem trilha de fundo (apenas voz + SFX)'
          : `🎵 ${moodLabels[m] || m} (${volPct}% · auto-ducking -14 LUFS)`;
        rmMusicBtn.classList.add('hidden');
      }
    }
  }

  function renderStudio() {
    const p = state.activeProject;
    if (!p) return;
    const bp = p.blueprint || {};

    updateHeaderAndHistoryPills(p);

    if ($('st-title-input')) $('st-title-input').value = bp.projectTitle || p.title || '';
    if ($('st-brand-name')) $('st-brand-name').value = bp.brand?.name || '';
    if ($('st-brand-handle')) $('st-brand-handle').value = bp.brand?.handle || '';
    if ($('st-brand-primary')) $('st-brand-primary').value = bp.brand?.colors?.[0] || '#0052FF';
    if ($('st-brand-accent')) $('st-brand-accent').value = bp.brand?.colors?.[2] || bp.brand?.colors?.[0] || '#00D2FF';

    const badge = $('st-status-badge');
    badge.className = `status-badge ${p.status}`;
    badge.textContent = formatProjectStatus(p.status);

    const nsBanner = $('studio-next-steps');
    if (nsBanner) {
      const hasOutputs = Array.isArray(p.outputs) && p.outputs.length > 0;
      nsBanner.classList.toggle('hidden', hasOutputs || p.status === 'rendering' || p.status === 'queued');
    }

    // Jev Audit
    const jevBox = $('jev-audit-content');
    if (jevBox) {
      const a = bp.jevAudit;
      if (a) {
        const hookCls = a.hookScore >= 7 ? 'good' : 'warn';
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

    // A/B Hooks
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
              await flushPendingEditsBeforeAction();
              const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/ab-hooks/apply`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hookId })
              });
              const data = await res.json();
              if (!res.ok || !data.ok) throw new Error(data.error);
              state.activeProject = data.project;
              state.previewSceneIndex = 0;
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

    // Chat
    $('chat-messages').innerHTML = (p.chatHistory || []).map(m =>
      `<div class="chat-msg ${m.role === 'user' ? 'user' : 'director'}"><strong>${m.role === 'user' ? 'Você' : '🎬 Diretor IA'}:</strong> ${escapeHtml(m.text)}</div>`
    ).join('');
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;

    // Controles de Acabamento completos (incluindo Estilo Visual, Voz, Velocidade e Volume!)
    if ($('st-caption-style')) $('st-caption-style').value = bp.captionStyle || 'hormozi-bold';
    if ($('st-transition')) $('st-transition').value = bp.transition || 'smoothleft';
    if ($('st-color-grade')) $('st-color-grade').value = bp.colorGrade || 'auto';
    if ($('st-card-theme')) $('st-card-theme').value = bp.cardTheme || 'auto';
    if ($('st-music-mood')) $('st-music-mood').value = bp.audio?.musicMood || 'corporate-modern';
    if ($('st-caption-mode')) $('st-caption-mode').value = bp.captionMode || 'karaoke';
    if ($('st-media-strategy')) $('st-media-strategy').value = bp.mediaStrategy || 'smart';
    if ($('st-render-engine')) $('st-render-engine').value = bp.renderEngine || 'remotion';
    if ($('st-sfx-enabled')) $('st-sfx-enabled').checked = bp.audio?.sfxEnabled !== false;
    if ($('st-vision-curation')) $('st-vision-curation').checked = bp.visionCuration !== false;
    if ($('st-multi-cut')) $('st-multi-cut').checked = bp.multiCut !== false;

    const voiceVal = bp.audio?.voiceProvider === 'openai' && !String(bp.audio?.voice || '').startsWith('openai:')
      ? `openai:${bp.audio.voice}`
      : (bp.audio?.voiceProvider === 'elevenlabs' ? 'elevenlabs:default' : (bp.audio?.voice || 'auto'));
    if ($('st-voice')) {
      const hasVoiceOpt = Array.from($('st-voice').options).some(o => o.value === voiceVal);
      $('st-voice').value = hasVoiceOpt ? voiceVal : 'auto';
    }

    const spVal = Number(bp.audio?.speed) || 1.04;
    if ($('st-voice-speed')) $('st-voice-speed').value = String(spVal);
    if ($('st-voice-speed-val')) $('st-voice-speed-val').textContent = `${spVal.toFixed(2)}×`;

    const volPct = Math.round((bp.audio?.musicVolume ?? 0.24) * 100);
    if ($('st-music-volume')) $('st-music-volume').value = String(volPct);
    if ($('st-music-volume-val')) $('st-music-volume-val').textContent = `${volPct}%`;

    const activeFmts = Array.isArray(bp.formats) && bp.formats.length > 0 ? bp.formats : ['9:16'];
    document.querySelectorAll('input[name="st-formats"]').forEach(cb => {
      cb.checked = activeFmts.includes(cb.value);
    });

    const errBox = $('render-error-box');
    if (errBox) {
      if (p.status === 'error' && p.error) {
        errBox.textContent = `✕ Erro no último render: ${p.error}`;
        errBox.classList.remove('hidden');
      } else {
        errBox.classList.add('hidden');
      }
    }

    // Editor de Cenas
    renderScenesEditor({
      project: p,
      activePreviewIdx: state.previewSceneIndex,
      onMarkDirty: markStudioDirty,
      onDebouncedSave: debouncedAutoSave,
      onImmediateSave: () => syncStudioEditsToServer({ silent: true, rerender: false }),
      onMutateScenesArray: async (mutatorFn, label) => {
        const draftBp = collectStudioBlueprintEdits();
        const nextPreviewIdx = mutatorFn(draftBp.scenes);
        draftBp.scenes.forEach((sc, i) => { sc.id = i + 1; });
        state.previewSceneIndex = typeof nextPreviewIdx === 'number' ? nextPreviewIdx : 0;
        await pushFullBlueprintUpdate(draftBp, label, true);
      },
      onProjectReplaced: (nextProj, focusIdx = 0) => {
        state.activeProject = nextProj;
        state.previewSceneIndex = focusIdx;
        renderStudio();
      },
      onFocusScenePreview: (idx, forceLiveTab = false) => {
        const changed = state.previewSceneIndex !== idx;
        state.previewSceneIndex = idx;
        if (forceLiveTab) state.stageMode = 'live';
        document.querySelectorAll('#scenes-editor-list .scene-card').forEach((c, ci) => {
          c.classList.toggle('active-preview', ci === idx);
        });
        if (changed || forceLiveTab) {
          refreshStageArea();
        }
      }
    });

    refreshStageArea();
    renderRenderInsights(p);
  }

  function formatCostsSummary(costs) {
    if (!costs || typeof costs !== 'object') return null;
    const total = Number(costs.estimatedTotal);
    if (!Number.isFinite(total)) return null;
    const currency = costs.currency || 'USD';
    const symbol = currency === 'USD' ? 'US$' : `${currency} `;
    const formatted = total < 1 ? total.toFixed(4) : total.toFixed(2);
    return `💰 Custo estimado: ${symbol} ${formatted}${costs.tracked === false ? ' (sem telemetria)' : ''}`;
  }

  function renderRenderInsights(project, eventData = {}) {
    const bar = $('render-insights-bar');
    if (!bar || !project || !project.id) return;
    const hasOutputs = Array.isArray(project.outputs) && project.outputs.length > 0;
    const qaScoreRaw = eventData.qaScore ?? project.renderQa?.overallScore ?? project.renderQa?.score ?? project.visualQa?.overallScore ?? null;
    const qaScore = qaScoreRaw !== null && qaScoreRaw !== undefined && Number.isFinite(Number(qaScoreRaw)) ? Number(qaScoreRaw) : null;
    const costs = eventData.costs || project.costs || null;
    const costsText = formatCostsSummary(costs);
    const manifestUrl = project.manifestUrl || eventData.manifestUrl || `/api/projects/${encodeURIComponent(project.id)}/manifest`;
    const artifactsUrl = project.artifactsUrl || eventData.artifactsUrl || `/api/projects/${encodeURIComponent(project.id)}/artifacts`;

    const qaEl = $('output-qa-score');
    if (qaEl) {
      if (qaScore !== null) {
        qaEl.textContent = `🎯 QA: ★ ${qaScore}/10`;
        qaEl.className = `jev-metric-pill ${qaScore >= 8 ? 'good' : 'warn'}`;
        qaEl.classList.remove('hidden');
      } else {
        qaEl.classList.add('hidden');
      }
    }
    const costEl = $('output-costs-info');
    if (costEl) {
      if (costsText) {
        costEl.textContent = costsText;
        costEl.classList.remove('hidden');
      } else {
        costEl.classList.add('hidden');
      }
    }
    const manifestEl = $('link-project-manifest');
    if (manifestEl) {
      manifestEl.href = manifestUrl;
      manifestEl.classList.toggle('hidden', !hasOutputs && !project.costs);
      if (!manifestEl.textContent) manifestEl.textContent = '🧾 Manifest';
    }
    const artifactsEl = $('link-project-artifacts');
    if (artifactsEl) {
      artifactsEl.href = artifactsUrl;
      artifactsEl.classList.toggle('hidden', !hasOutputs && !project.costs);
      if (!artifactsEl.textContent) artifactsEl.textContent = '📦 Artefatos';
    }
    const showBar = Boolean(qaScore !== null || costsText || hasOutputs);
    bar.classList.toggle('hidden', !showBar);
  }

  function collectStudioBlueprintEdits() {
    const bp = JSON.parse(JSON.stringify(state.activeProject.blueprint || {}));
    if ($('st-title-input') && $('st-title-input').value.trim()) {
      bp.projectTitle = $('st-title-input').value.trim();
    }
    bp.brand = bp.brand || {};
    if ($('st-brand-name')) bp.brand.name = $('st-brand-name').value.trim() || bp.brand.name;
    if ($('st-brand-handle')) bp.brand.handle = $('st-brand-handle').value.trim();
    if ($('st-brand-primary') && $('st-brand-accent')) {
      bp.brand.colors = [$('st-brand-primary').value, '#0A0E17', $('st-brand-accent').value];
    }

    if ($('st-caption-style')) bp.captionStyle = $('st-caption-style').value;
    if ($('st-transition')) bp.transition = $('st-transition').value;
    if ($('st-color-grade')) bp.colorGrade = $('st-color-grade').value;
    if ($('st-card-theme')) bp.cardTheme = $('st-card-theme').value;
    if ($('st-caption-mode')) bp.captionMode = $('st-caption-mode').value;
    if ($('st-media-strategy')) bp.mediaStrategy = $('st-media-strategy').value;
    if ($('st-render-engine')) bp.renderEngine = $('st-render-engine').value;

    const checkedFmts = Array.from(document.querySelectorAll('input[name="st-formats"]:checked')).map(el => el.value);
    bp.formats = checkedFmts.length > 0 ? checkedFmts : ['9:16'];

    bp.audio = bp.audio || {};
    if ($('st-voice')) {
      const v = $('st-voice').value;
      if (v.startsWith('openai:')) {
        bp.audio.voiceProvider = 'openai';
        bp.audio.voice = v.split(':')[1] || 'onyx';
      } else if (v.startsWith('elevenlabs:')) {
        bp.audio.voiceProvider = 'elevenlabs';
        bp.audio.voice = 'default';
      } else if (v === 'auto') {
        bp.audio.voiceProvider = 'auto';
        bp.audio.voice = 'auto';
      } else {
        bp.audio.voiceProvider = 'edge-neural';
        bp.audio.voice = v;
      }
    }
    if ($('st-voice-speed')) bp.audio.speed = Number($('st-voice-speed').value) || 1.04;
    if ($('st-music-mood')) bp.audio.musicMood = $('st-music-mood').value;
    if ($('st-music-volume')) bp.audio.musicVolume = Number((Number($('st-music-volume').value) / 100).toFixed(2));
    if ($('st-sfx-enabled')) bp.audio.sfxEnabled = $('st-sfx-enabled').checked;
    if ($('st-vision-curation')) bp.visionCuration = $('st-vision-curation').checked;
    if ($('st-multi-cut')) bp.multiCut = $('st-multi-cut').checked;

    bp.scenes = collectScenesFromDom(bp.scenes || []);
    return bp;
  }

  async function pushFullBlueprintUpdate(bp, label = 'Edição no Estúdio', rerender = false) {
    if (!state.activeProject) return null;
    const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/blueprint`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blueprint: bp, label })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Falha ao salvar alterações (HTTP ${res.status})`);
    }
    state.activeProject = data.project;
    setSaveStatusPill('✓ Salvo', false);
    if (rerender) {
      renderStudio();
    } else {
      updateHeaderAndHistoryPills(data.project);
      const totalSec = (data.project.blueprint?.scenes || []).reduce((acc, s) => acc + (Number(s.durationSec) || 5), 0);
      if ($('st-total-duration-pill')) {
        $('st-total-duration-pill').textContent = `⏱️ ${(data.project.blueprint?.scenes || []).length} cenas · Duração estimada: ~${Math.round(totalSec)}s`;
      }
      if (state.stageMode === 'live') refreshStageArea();
    }
    renderProjectsList();
    return data.project;
  }

  async function syncStudioEditsToServer({ silent = true, rerender = false, label = 'Edição no Estúdio' } = {}) {
    if (!state.activeProject) return null;
    debouncedAutoSave.cancel();
    const bp = collectStudioBlueprintEdits();
    const updated = await pushFullBlueprintUpdate(bp, label, rerender);
    if (!silent) showToast('💾 Cenas, voz, estilo e acabamento salvos!', 'success');
    return updated;
  }

  function refreshStageArea(overrideBp = null) {
    const p = state.activeProject;
    if (!p) return;
    const bp = overrideBp || p.blueprint || {};
    const outputs = p.outputs || [];
    const hasOutputs = outputs.length > 0;

    $('stage-mode-live')?.classList.toggle('active', state.stageMode === 'live');
    $('stage-mode-mp4')?.classList.toggle('active', state.stageMode === 'mp4');
    $('live-preview-format')?.classList.toggle('hidden', state.stageMode !== 'live');

    if (state.stageMode === 'live') {
      $('outputs-tabs').classList.add('hidden');
      $('output-download-bar').classList.toggle('hidden', !hasOutputs);
      renderLiveStoryboardStage({
        project: p,
        blueprint: bp,
        sceneIndex: state.previewSceneIndex,
        formatId: $('live-preview-format')?.value || bp.formats?.[0] || '9:16',
        configOptions: state.configOptions,
        onSelectScene: (nextIdx) => {
          state.previewSceneIndex = nextIdx;
          document.querySelectorAll('#scenes-editor-list .scene-card').forEach((c, ci) => {
            c.classList.toggle('active-preview', ci === nextIdx);
          });
          refreshStageArea();
        },
        onGenerateMedia: async (btnEl) => {
          if (!state.activeProject) return;
          const orig = btnEl.textContent;
          btnEl.disabled = true;
          btnEl.textContent = '⏳ Gerando mídias...';
          try {
            await syncStudioEditsToServer({ silent: true, rerender: false });
            const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/generate-media-previews`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' }
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao gerar mídias das cenas.');
            state.activeProject = data.project;
            refreshStageArea();
            showToast(data.message || '🎨 Mídias das cenas atualizadas!', 'success');
          } catch (err) {
            btnEl.disabled = false;
            btnEl.textContent = orig;
            showToast(`✕ ${err.message}`, 'error');
          }
        }
      });
    } else {
      renderOutputsPlayer();
    }

    renderVisualQaAndThumbnails(p);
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
      stageEl.innerHTML = `<div class="player-placeholder"><span>🎬</span><p>Nenhum MP4 renderizado ainda. Use a aba <strong>👁️ Storyboard Ao Vivo</strong> para pré-visualizar ou clique em <strong>⚡ Preview Rápido / 720p / 1080p</strong> acima!</p></div>`;
      return;
    }

    if (!state.activeOutputFormat || !outputs.some(o => o.fileName === state.activeOutputFormat)) {
      state.activeOutputFormat = outputs[0].fileName;
    }

    tabsEl.classList.remove('hidden');
    tabsEl.innerHTML = outputs.map(o => {
      const is720 = o.quality === 'hd720';
      const label = o.isDraft
        ? `⚡ Preview Rápido ${o.format}`
        : (o.abVariant ? `🎯 Hook ${o.abVariant} (${o.abAngle})` : (is720 ? `⚡ 720p HD ${o.format}` : `🎬 1080p HD ${o.format}`));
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
      ? '⚡ Preview Rápido'
      : (chosen.clipNumber
        ? `✂️ Corte #${chosen.clipNumber} (★ ${chosen.viralScore}/10)`
        : (chosen.quality === 'hd720'
          ? (chosen.renderEngine === 'remotion' ? '⚡ Remotion Pro 720p HD' : '⚡ Rápido 720p HD')
          : (chosen.renderEngine === 'remotion' ? '✨ Remotion Pro 1080p HD' : '🚀 Final 1080p HD')));
    $('output-meta-info').textContent = `${tagQual} · ${chosen.width}x${chosen.height} · ${chosen.durationSec}s · ${chosen.sizeMb} MB`;
  }

  function renderVisualQaAndThumbnails(p) {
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

        $('btn-auto-heal-now')?.addEventListener('click', async (e) => {
          if (!state.activeProject) return;
          const healBtn = e.currentTarget;
          healBtn.disabled = true;
          healBtn.textContent = '🤖 Corrigindo...';
          try {
            await flushPendingEditsBeforeAction();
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

        $('btn-apply-qa-fix')?.addEventListener('click', () => {
          $('in-chat-instruction').value = qa.recommendedFixPrompt;
          $('in-chat-instruction').focus();
          showToast('Sugestão copiada para o Chat Diretor!', 'info');
        });
      } else {
        qaBox.classList.add('hidden');
      }
    }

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

    const finishSuccess = async (project, quality, eventData = {}) => {
      stopProgressWatchers();
      box.classList.add('hidden');
      $('btn-render-now').disabled = false;
      if ($('btn-render-720')) $('btn-render-720').disabled = false;
      if ($('btn-render-draft')) $('btn-render-draft').disabled = false;
      if (project) {
        if (eventData.costs && !project.costs) project.costs = eventData.costs;
        if (eventData.manifestUrl) project.manifestUrl = eventData.manifestUrl;
        if (eventData.artifactsUrl) project.artifactsUrl = eventData.artifactsUrl;
        if (eventData.qaScore !== undefined && eventData.qaScore !== null && !project.renderQa) {
          project.renderQa = { overallScore: eventData.qaScore, approved: eventData.qaApproved ?? null };
        }
      }
      state.activeProject = project;
      state.activeOutputFormat = project?.outputs?.[0]?.fileName || null;
      state.stageMode = 'mp4';
      renderStudio();
      renderRenderInsights(project, eventData);
      await loadProjects();
      let msg = quality === 'draft'
        ? (project?.status === 'preview_ready'
          ? '⚡ Preview Rápido pronto! Renderize em HD (720p/1080p) para finalizar.'
          : '⚡ Preview Rápido pronto!')
        : (quality === 'hd720'
          ? '⚡ Vídeo(s) MP4 720p HD renderizado(s) com sucesso!'
          : '✨ Vídeo(s) MP4 Full HD 1080p renderizado(s) com sucesso!');
      const qaScore = eventData.qaScore ?? project?.renderQa?.overallScore ?? null;
      const costsText = formatCostsSummary(eventData.costs || project?.costs);
      if (qaScore !== null && qaScore !== undefined) msg += ` ★ QA ${qaScore}/10.`;
      if (costsText) msg += ` ${costsText}`;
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
        await finishSuccess(data.project, data.quality, data);
      } catch {}
    });

    es.addEventListener('render_failed', async (e) => {
      try {
        const data = JSON.parse(e.data);
        await finishError(data.error || 'Falha na renderização.', data.project);
      } catch {}
    });

    state.pollTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const proj = data.project;
        if (!proj) return;
        if (proj.progress) updateBar(proj.progress);
        if (proj.status === 'completed' || proj.status === 'preview_ready') {
          const outQ = proj.outputs?.[0]?.quality || (proj.outputs?.[0]?.isDraft ? 'draft' : 'final');
          await finishSuccess(proj, outQ, { qaScore: proj.renderQa?.overallScore ?? null, costs: proj.costs || null });
        } else if (proj.status === 'error') {
          await finishError(proj.error || 'Falha na renderização.', proj);
        }
      } catch {}
    }, 2500);
  }

  // Navegação principal
  $('btn-new-project').addEventListener('click', () => switchMainView('create'));
  $('nav-create')?.addEventListener('click', () => switchMainView('create'));
  $('nav-autoclip')?.addEventListener('click', () => switchMainView('autoclip'));
  $('nav-talkinghead')?.addEventListener('click', () => switchMainView('talkinghead'));
  $('btn-open-settings').addEventListener('click', showSettingsView);
  $('cfg-llm-provider').addEventListener('change', updateLlmProviderHints);
  $('btn-settings-back').addEventListener('click', () => {
    if (state.activeProject) {
      $('view-settings').classList.add('hidden');
      $('view-studio').classList.remove('hidden');
      setSidebarNavActive('project');
    } else {
      switchMainView('create');
    }
  });
  $('btn-refresh-list').addEventListener('click', loadProjects);

  // Sliders de velocidade e volume (Novo Briefing + Estúdio)
  $('in-voice-speed')?.addEventListener('input', (e) => {
    if ($('in-voice-speed-val')) $('in-voice-speed-val').textContent = `${Number(e.target.value).toFixed(2)}×`;
  });
  $('in-music-volume')?.addEventListener('input', (e) => {
    if ($('in-music-volume-val')) $('in-music-volume-val').textContent = `${e.target.value}%`;
  });
  $('st-voice-speed')?.addEventListener('input', (e) => {
    if ($('st-voice-speed-val')) $('st-voice-speed-val').textContent = `${Number(e.target.value).toFixed(2)}×`;
    markStudioDirty();
    debouncedAutoSave();
  });
  $('st-music-volume')?.addEventListener('input', (e) => {
    if ($('st-music-volume-val')) $('st-music-volume-val').textContent = `${e.target.value}%`;
    markStudioDirty();
    debouncedAutoSave();
  });

  // Botões de preview de voz (Novo Briefing e Estúdio)
  $('btn-preview-brief-voice')?.addEventListener('click', (e) => {
    const sample = $('in-instruction')?.value?.trim().slice(0, 180)
      || $('in-title')?.value?.trim()
      || 'Olá! Esta é a locução neural configurada para o seu novo vídeo no Video360 Studio.';
    playVoicePreview({
      text: sample,
      voice: $('in-voice')?.value || 'auto',
      speed: Number($('in-voice-speed')?.value) || 1.05,
      buttonEl: e.currentTarget
    });
  });

  $('btn-preview-studio-voice')?.addEventListener('click', (e) => {
    const sc = state.activeProject?.blueprint?.scenes?.[state.previewSceneIndex] || state.activeProject?.blueprint?.scenes?.[0];
    playVoicePreview({
      text: sc?.narration || state.activeProject?.title,
      voice: $('st-voice')?.value || 'auto',
      speed: Number($('st-voice-speed')?.value) || 1.05,
      buttonEl: e.currentTarget
    });
  });

  // Alternador Storyboard Ao Vivo vs Player MP4
  $('stage-mode-live')?.addEventListener('click', () => {
    state.stageMode = 'live';
    refreshStageArea(state.isDirty ? collectStudioBlueprintEdits() : null);
  });
  $('stage-mode-mp4')?.addEventListener('click', () => {
    state.stageMode = 'mp4';
    refreshStageArea();
  });
  $('live-preview-format')?.addEventListener('change', () => {
    refreshStageArea(state.isDirty ? collectStudioBlueprintEdits() : null);
  });

  // Adicionar Nova Cena no Estúdio
  $('btn-add-scene')?.addEventListener('click', async () => {
    if (!state.activeProject) return;
    const bp = collectStudioBlueprintEdits();
    if (bp.scenes.length >= 18) return showToast('Máximo de 18 cenas por projeto.', 'info');

    const insertIdx = Math.max(1, bp.scenes.length - 1);
    bp.scenes.splice(insertIdx, 0, {
      id: insertIdx + 1,
      role: 'insight',
      layout: 'feature-spotlight',
      layoutData: {
        featureTag: 'DESTAQUE',
        featureHighlight: '100% PRO',
        featureTitle: 'Novo Diferencial Estratégico',
        featureDesc: 'Edite o título e a narração desta cena.'
      },
      badge: `PONTO 0${insertIdx}`,
      headline: 'Novo Diferencial Estratégico',
      narration: 'Descreva aqui o ponto principal ou benefício que será narrado nesta cena.',
      visualQuery: 'modern creative studio lighting technology',
      visualMode: 'auto',
      cameraMotion: 'zoom-in',
      durationSec: 5
    });
    bp.scenes.forEach((s, i) => { s.id = i + 1; });
    state.previewSceneIndex = insertIdx;
    state.stageMode = 'live';
    try {
      await pushFullBlueprintUpdate(bp, `Nova cena adicionada (#${insertIdx + 1})`, true);
      showToast(`✓ Cena ${insertIdx + 1} adicionada!`, 'success');
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    }
  });

  // Duplicar Projeto
  $('btn-duplicate-project')?.addEventListener('click', async () => {
    if (!state.activeProject) return;
    try {
      await flushPendingEditsBeforeAction();
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/duplicate`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      showToast(data.message, 'success');
      await loadProjects();
      await openProject(data.project.id);
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    }
  });

  // Atalhos rápidos de comando no Chat Diretor
  document.querySelectorAll('#chat-quick-chips .chat-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const cmd = chip.getAttribute('data-cmd');
      if (!cmd) return;
      const input = $('in-chat-instruction');
      if (input) {
        input.value = cmd;
        input.focus();
      }
    });
  });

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
            useAiVisuals: $('cfg-ai-visual-provider') ? $('cfg-ai-visual-provider').value !== 'none' : true,
            aiVideoProvider: $('cfg-ai-video-provider') ? $('cfg-ai-video-provider').value : 'auto',
            aiVideoMaxClips: $('cfg-ai-video-max-clips') ? Number($('cfg-ai-video-max-clips').value) : undefined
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

  // Testes de Conexão em Configurações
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
      fb.className = `test-feedback ${data.ok ? 'success' : 'error'}`;
      fb.textContent = data.ok ? `✓ ${data.message}` : `✕ ${data.error}`;
      showToast(data.ok ? data.message : data.error, data.ok ? 'success' : 'error');
    } catch (err) {
      fb.className = 'test-feedback error';
      fb.textContent = `✕ Erro de rede: ${err.message}`;
    }
  });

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
      fb.className = `test-feedback ${data.ok ? 'success' : 'error'}`;
      fb.textContent = data.ok ? `✓ ${data.message}` : `✕ ${data.error}`;
      showToast(data.ok ? data.message : data.error, data.ok ? 'success' : 'error');
    } catch (err) {
      fb.className = 'test-feedback error';
      fb.textContent = `✕ Erro de rede: ${err.message}`;
    }
  });

  $('btn-run-jev-audit').addEventListener('click', async () => {
    if (!state.activeProject) return;
    const btn = $('btn-run-jev-audit');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⚡ Auditando...';
    try {
      await flushPendingEditsBeforeAction();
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

  const bindStockTest = (btnId, endpoint, bodyFn, label) => {
    $(btnId)?.addEventListener('click', async () => {
      const fb = $('pexels-test-feedback');
      fb.className = 'test-feedback loading';
      fb.textContent = `⏳ Testando ${label}...`;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyFn())
        });
        const data = await res.json();
        fb.className = `test-feedback ${data.ok ? 'success' : 'error'}`;
        fb.textContent = data.ok ? `✓ ${data.message}` : `✕ ${data.error}`;
        showToast(data.ok ? data.message : data.error, data.ok ? 'success' : 'error');
      } catch (err) {
        fb.className = 'test-feedback error';
        fb.textContent = `✕ Erro: ${err.message}`;
      }
    });
  };
  bindStockTest('btn-test-pixabay', '/api/settings/test-pixabay', () => ({ pixabayApiKey: $('cfg-pixabay-key').value.trim() }), 'Pixabay API');
  bindStockTest('btn-test-unsplash', '/api/settings/test-unsplash', () => ({ unsplashAccessKey: $('cfg-unsplash-key').value.trim() }), 'Unsplash API');
  bindStockTest('btn-test-pexels', '/api/settings/test-pexels', () => ({ pexelsApiKey: $('cfg-pexels-key').value.trim() }), 'Pexels API');
  bindStockTest('btn-test-ai-image', '/api/settings/test-ai-image', () => ({ provider: $('cfg-ai-visual-provider')?.value || 'auto' }), 'Geração de Imagem IA');

  // Submissão Novo Briefing
  $('form-direct-video').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-submit-direct');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '🧠 Agente Diretor criando roteiro...';

    const banner = $('direct-progress-banner');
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
          transition: $('in-transition')?.value || 'auto',
          colorGrade: $('in-color-grade')?.value || 'auto',
          cardTheme: $('in-card-theme')?.value || 'auto',
          voice: $('in-voice')?.value || 'auto',
          speed: Number($('in-voice-speed')?.value) || 1.05,
          musicMood: $('in-music-mood')?.value || 'corporate-modern',
          musicVolume: Number(((Number($('in-music-volume')?.value ?? 24)) / 100).toFixed(2)),
          sfxEnabled: $('in-sfx-enabled') ? $('in-sfx-enabled').checked : true,
          formats,
          autoRender: $('in-auto-render').checked
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao criar Blueprint.');

      showToast('🎬 Blueprint criado! Confira o Storyboard Ao Vivo e clique em Renderizar.', 'success');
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

  // Chat Diretor
  $('form-chat-director').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeProject) return;
    const input = $('in-chat-instruction');
    const instruction = input.value.trim();
    if (!instruction) return;

    const btn = $('btn-send-chat');
    btn.disabled = true;
    try {
      await flushPendingEditsBeforeAction();
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/revise`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao revisar Blueprint.');
      input.value = '';
      state.activeProject = data.project;
      if (state.previewSceneIndex >= (data.project.blueprint?.scenes?.length || 1)) {
        state.previewSceneIndex = 0;
      }
      renderStudio();
      showToast('✓ Diretor atualizou o Blueprint!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Salvar manual + auto-save nos controles de cabeçalho, marca e acabamento
  $('btn-save-blueprint').addEventListener('click', async () => {
    try {
      await syncStudioEditsToServer({ silent: false, rerender: true });
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    }
  });

  ['st-title-input', 'st-brand-name', 'st-brand-handle'].forEach(id => {
    $(id)?.addEventListener('input', () => {
      markStudioDirty();
      debouncedAutoSave();
    });
  });

  ['st-brand-primary', 'st-brand-accent'].forEach(id => {
    $(id)?.addEventListener('input', () => markStudioDirty());
    $(id)?.addEventListener('change', () => syncStudioEditsToServer({ silent: true, rerender: false }));
  });

  [
    'st-caption-style',
    'st-transition',
    'st-color-grade',
    'st-card-theme',
    'st-music-mood',
    'st-caption-mode',
    'st-voice',
    'st-media-strategy',
    'st-render-engine',
    'st-sfx-enabled',
    'st-vision-curation',
    'st-multi-cut'
  ].forEach(elId => {
    $(elId)?.addEventListener('change', async () => {
      try {
        await syncStudioEditsToServer({ silent: true, rerender: false });
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      }
    });
  });

  document.querySelectorAll('input[name="st-formats"]').forEach(cb => {
    cb.addEventListener('change', async (e) => {
      const checked = Array.from(document.querySelectorAll('input[name="st-formats"]:checked'));
      if (checked.length === 0) {
        e.target.checked = true;
        showToast('Mantenha ao menos 1 formato de saída selecionado.', 'info');
        return;
      }
      if ($('live-preview-format') && !checked.some(c => c.value === $('live-preview-format').value)) {
        $('live-preview-format').value = checked[0].value;
      }
      try {
        await syncStudioEditsToServer({ silent: true, rerender: false });
      } catch (err) {
        showToast(`✕ ${err.message}`, 'error');
      }
    });
  });

  // Undo / Redo / Restaurar Versão
  $('btn-undo-bp').addEventListener('click', async () => {
    if (!state.activeProject) return;
    try {
      await flushPendingEditsBeforeAction();
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/undo`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      state.activeProject = data.project;
      state.previewSceneIndex = 0;
      renderStudio();
      showToast(data.message || '↩️ Desfeito!', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-redo-bp').addEventListener('click', async () => {
    if (!state.activeProject) return;
    try {
      await flushPendingEditsBeforeAction();
      const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/redo`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error);
      state.activeProject = data.project;
      state.previewSceneIndex = 0;
      renderStudio();
      showToast(data.message || '↪️ Refeito!', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('st-version-select').addEventListener('change', async (e) => {
    if (!state.activeProject) return;
    try {
      debouncedAutoSave.cancel();
      state.isDirty = false;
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

  // Renderização (Preview Rápido / 720p / 1080p)
  async function triggerRender(quality = 'final') {
    if (!state.activeProject) return;
    stopVoicePreview();
    const btnFinal = $('btn-render-now');
    const btn720 = $('btn-render-720');
    const btnDraft = $('btn-render-draft');
    btnFinal.disabled = true;
    if (btn720) btn720.disabled = true;
    if (btnDraft) btnDraft.disabled = true;

    try {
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
  $('btn-render-720')?.addEventListener('click', () => triggerRender('hd720'));
  $('btn-render-draft')?.addEventListener('click', () => triggerRender('draft'));

  // Auto-Clipping
  $('form-autoclip')?.addEventListener('submit', async (e) => {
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

  // Fábrica A/B de Ganchos
  $('btn-gen-ab-hooks')?.addEventListener('click', async () => {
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

  $('btn-render-ab-hooks')?.addEventListener('click', async () => {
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

  // Capas CTR
  $('btn-gen-thumbnail')?.addEventListener('click', async () => {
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
      renderVisualQaAndThumbnails(state.activeProject);
      showToast(data.message, 'success');
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // Talking Head
  $('form-talkinghead')?.addEventListener('submit', async (e) => {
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

  // Auto-QA Visual
  $('btn-run-visual-qa')?.addEventListener('click', async () => {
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
      renderVisualQaAndThumbnails(state.activeProject);
      showToast(`👁️ Auto-QA Visual concluído: ★ ${data.visualQa.overallScore}/10`, 'success');
    } catch (err) {
      showToast(`✕ ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // Enviar ao Social360
  $('btn-send-social360')?.addEventListener('click', async () => {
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

  // Armazenamento & Limpeza
  $('btn-refresh-storage')?.addEventListener('click', loadStorageSummary);
  $('btn-run-cleanup')?.addEventListener('click', async () => {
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
    debouncedAutoSave.cancel();
    state.isDirty = false;
    await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}`, { method: 'DELETE' });
    showToast('Projeto excluído.', 'info');
    await loadProjects();
    await switchMainView('create');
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
    try {
      await flushPendingEditsBeforeAction();
      const fd = new FormData();
      fd.append('music', file);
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
    try { await flushPendingEditsBeforeAction(); } catch {}
    const res = await fetch(`/api/projects/${encodeURIComponent(state.activeProject.id)}/music`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.ok) {
      state.activeProject = data.project;
      renderStudio();
      showToast('Trilha MP3 removida.', 'info');
    }
  });

  // Preset de Duração e Campo Numérico Livre (10s a 300s)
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

  // Sincronização de Clientes do Social360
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
    await Promise.all([loadHealth(), loadConfigOptions()]);
    const ok = await checkAuthStatus();
    if (!ok) return;
    await Promise.all([
      loadProjects(),
      applyBrandKitDefaultsToBrief(),
      loadSocial360Clients(false)
    ]);
    const params = new URLSearchParams(window.location.search);
    const linkedId = params.get('project');
    if (linkedId) {
      await openProject(linkedId);
    }
  }

  bootstrapApp();
})();
