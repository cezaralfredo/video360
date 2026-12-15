export const $ = (id) => document.getElementById(id);

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

export function showToast(msg, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

export function debounce(fn, waitMs = 650) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };
  wrapped.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return wrapped;
}

let activeAudioPlayer = null;
let activeAudioUrl = null;

export function stopVoicePreview() {
  if (activeAudioPlayer) {
    try { activeAudioPlayer.pause(); } catch {}
    activeAudioPlayer = null;
  }
  if (activeAudioUrl) {
    try { URL.revokeObjectURL(activeAudioUrl); } catch {}
    activeAudioUrl = null;
  }
}

export async function playVoicePreview({ text, voice = 'auto', speed = 1.04, buttonEl = null }) {
  stopVoicePreview();
  const origLabel = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = '⏳...';
  }

  try {
    const res = await fetch('/api/tts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text || 'Olá! Esta é uma amostra da locução neural do Video360 Studio para o seu vídeo.',
        voice,
        speed: Number(speed) || 1.04
      })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Falha ao gerar áudio (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    activeAudioUrl = URL.createObjectURL(blob);
    const audio = new Audio(activeAudioUrl);
    activeAudioPlayer = audio;
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = '⏹️ Parar';
      const restore = () => {
        if (buttonEl) buttonEl.textContent = origLabel;
      };
      audio.addEventListener('ended', restore, { once: true });
      audio.addEventListener('pause', restore, { once: true });
    }
    await audio.play();
  } catch (err) {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = origLabel;
    }
    showToast(`✕ ${err.message}`, 'error');
  }
}
