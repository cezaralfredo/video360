const fs = require('fs');
const path = require('path');

/**
 * Gestão de Armazenamento & Limpeza Automática (Video360 Studio)
 * - Mede uso real de disco de output/, uploads/ e audio-assets/
 * - Remove diretórios temporários work* órfãos e projetos/uploads mais antigos que retentionDays
 */

const ROOT_DIR = path.join(__dirname, '..', '..');
const OUTPUT_DIR = path.join(ROOT_DIR, 'output');
const UPLOADS_DIR = path.join(ROOT_DIR, 'data', 'uploads');
const AUDIO_DIR = path.join(ROOT_DIR, 'data', 'audio-assets');

function getDirStats(dirPath) {
  let bytes = 0;
  let files = 0;
  if (!fs.existsSync(dirPath)) return { bytes: 0, mb: 0, files: 0 };

  const walk = (p) => {
    let entries = [];
    try { entries = fs.readdirSync(p, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(p, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files++;
        } catch {}
      }
    }
  };
  walk(dirPath);
  return { bytes, mb: Number((bytes / (1024 * 1024)).toFixed(2)), files };
}

function getStorageSummary() {
  const outputs = getDirStats(OUTPUT_DIR);
  const uploads = getDirStats(UPLOADS_DIR);
  const audio = getDirStats(AUDIO_DIR);
  const totalBytes = outputs.bytes + uploads.bytes + audio.bytes;
  return {
    outputs,
    uploads,
    audio,
    totalMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    totalFiles: outputs.files + uploads.files + audio.files
  };
}

function runStorageCleanup({ retentionDays = 15, cleanOrphanWorkOnly = false } = {}) {
  const cutoffMs = Date.now() - Math.max(1, Number(retentionDays) || 15) * 24 * 60 * 60 * 1000;
  let removedDirs = 0;
  let freedBytes = 0;

  // 1. Limpar pastas work* temporárias dentro de output/<proj>/
  if (fs.existsSync(OUTPUT_DIR)) {
    for (const entry of fs.readdirSync(OUTPUT_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const projPath = path.join(OUTPUT_DIR, entry.name);
      for (const sub of fs.readdirSync(projPath, { withFileTypes: true })) {
        if (sub.isDirectory() && sub.name.startsWith('work')) {
          const full = path.join(projPath, sub.name);
          const st = fs.statSync(full);
          // Só limpa work* com mais de 2 horas para nunca interferir em render ativo
          if (Date.now() - st.mtimeMs > 2 * 60 * 60 * 1000) {
            freedBytes += getDirStats(full).bytes;
            fs.rmSync(full, { recursive: true, force: true });
            removedDirs++;
          }
        }
      }

      if (!cleanOrphanWorkOnly) {
        const st = fs.statSync(projPath);
        if (st.mtimeMs < cutoffMs) {
          freedBytes += getDirStats(projPath).bytes;
          fs.rmSync(projPath, { recursive: true, force: true });
          removedDirs++;
        }
      }
    }
  }

  // 2. Limpar uploads de projetos antigos (preservando brandkit/)
  const projUploads = path.join(UPLOADS_DIR, 'projects');
  if (!cleanOrphanWorkOnly && fs.existsSync(projUploads)) {
    for (const entry of fs.readdirSync(projUploads, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(projUploads, entry.name);
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoffMs) {
        freedBytes += getDirStats(full).bytes;
        fs.rmSync(full, { recursive: true, force: true });
        removedDirs++;
      }
    }
  }

  return {
    removedDirs,
    freedMb: Number((freedBytes / (1024 * 1024)).toFixed(2)),
    summaryAfter: getStorageSummary()
  };
}

module.exports = {
  getStorageSummary,
  runStorageCleanup
};
