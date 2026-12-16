const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

let dbInstance = null;
let activeDbPath = null;

function resolveDbPath() {
  return process.env.VIDEO360_DB_PATH
    ? path.resolve(process.env.VIDEO360_DB_PATH)
    : path.join(DATA_DIR, 'video360.db');
}

function tryLoadNodeSqlite() {
  try {
    return require('node:sqlite');
  } catch {
    return null;
  }
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      progress_json TEXT NOT NULL DEFAULT '{}',
      blueprint_json TEXT NOT NULL,
      history_cursor INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      outputs_json TEXT NOT NULL DEFAULT '[]',
      chat_json TEXT NOT NULL DEFAULT '[]',
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projects_created_at ON projects(created_at DESC);

    CREATE TABLE IF NOT EXISTS project_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      idx_order INTEGER NOT NULL,
      version INTEGER NOT NULL,
      label TEXT NOT NULL,
      blueprint_json TEXT NOT NULL,
      saved_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_project_versions_pid ON project_versions(project_id, idx_order ASC);

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      job_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      options_json TEXT NOT NULL DEFAULT '{}',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      error TEXT,
      error_code TEXT,
      error_json TEXT,
      priority INTEGER NOT NULL DEFAULT 0,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      retried_from TEXT,
      timeout_sec INTEGER,
      progress_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON jobs(status, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_jobs_project_created ON jobs(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS job_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_job_events_job ON job_events(job_id, id ASC);

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      body_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS job_metrics (
      job_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      job_type TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      costs_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_job_metrics_project ON job_metrics(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS library_items (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      current_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_library_kind ON library_items(kind, updated_at DESC);

    CREATE TABLE IF NOT EXISTS library_item_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      data_json TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      changelog TEXT NOT NULL DEFAULT '',
      checksum TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(item_id, version),
      FOREIGN KEY (item_id) REFERENCES library_items(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_library_versions_item ON library_item_versions(item_id, version DESC);

    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      url TEXT NOT NULL,
      secret TEXT NOT NULL,
      events_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_webhooks_active ON webhooks(active);
    CREATE INDEX IF NOT EXISTS idx_webhooks_project ON webhooks(project_id, active);

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      webhook_id TEXT,
      project_id TEXT,
      job_id TEXT,
      event TEXT NOT NULL,
      url TEXT NOT NULL,
      secret TEXT,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 6,
      next_attempt_at TEXT,
      last_attempt_at TEXT,
      last_status_code INTEGER,
      last_error TEXT,
      last_response_body TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (webhook_id) REFERENCES webhooks(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due ON webhook_deliveries(status, next_attempt_at);
    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_project ON webhook_deliveries(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      job_id TEXT,
      batch_id TEXT,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_agent_events_project ON agent_events(project_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_events_job ON agent_events(job_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_events_type ON agent_events(event_type, id DESC);
  `);

  // Migração incremental para bancos existentes (SQLite ALTER TABLE ADD COLUMN)
  const jobColumns = [
    ['max_attempts', 'INTEGER NOT NULL DEFAULT 3'],
    ['error_code', 'TEXT'],
    ['error_json', 'TEXT'],
    ['priority', 'INTEGER NOT NULL DEFAULT 0'],
    ['cancel_requested', 'INTEGER NOT NULL DEFAULT 0'],
    ['idempotency_key', 'TEXT'],
    ['retried_from', 'TEXT'],
    ['timeout_sec', 'INTEGER'],
    ['progress_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['result_json', 'TEXT'],
    ['started_at', 'TEXT'],
    ['finished_at', 'TEXT']
  ];
  try {
    const existingCols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map(r => r.name));
    for (const [col, def] of jobColumns) {
      if (!existingCols.has(col)) {
        db.exec(`ALTER TABLE jobs ADD COLUMN ${col} ${def}`);
      }
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_project_created ON jobs(project_id, created_at DESC)');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idempotency ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL');
  } catch (err) {
    console.warn('[SQLite WAL] Aviso ao migrar colunas da tabela jobs:', err.message);
  }
}

function migrateLegacyJsonFilesIfNeeded(db) {
  // Só migra automaticamente os JSONs legados quando estiver usando o banco padrão de produção/local
  if (process.env.VIDEO360_DB_PATH) return;

  try {
    const settingsPath = path.join(DATA_DIR, 'settings.json');
    const hasSettings = db.prepare('SELECT COUNT(*) AS cnt FROM settings WHERE key = ?').get('app_settings')?.cnt > 0;
    if (!hasSettings && fs.existsSync(settingsPath)) {
      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      const now = new Date().toISOString();
      db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
        'app_settings',
        JSON.stringify(raw),
        now
      );
      console.log('📦 [SQLite WAL] Configurações migradas automaticamente de data/settings.json.');
    }
  } catch (err) {
    console.warn('[SQLite WAL] Aviso ao migrar settings.json:', err.message);
  }

  try {
    const projectsPath = path.join(DATA_DIR, 'projects.json');
    const hasProjects = db.prepare('SELECT COUNT(*) AS cnt FROM projects').get()?.cnt > 0;
    if (!hasProjects && fs.existsSync(projectsPath)) {
      const list = JSON.parse(fs.readFileSync(projectsPath, 'utf8'));
      if (Array.isArray(list) && list.length > 0) {
        const insertProj = db.prepare(`
          INSERT OR REPLACE INTO projects (
            id, title, status, progress_json, blueprint_json, history_cursor,
            meta_json, outputs_json, chat_json, error, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insertVer = db.prepare(`
          INSERT INTO project_versions (project_id, idx_order, version, label, blueprint_json, saved_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `);

        db.exec('BEGIN IMMEDIATE');
        try {
          for (const p of list) {
            if (!p || !p.id || !p.blueprint) continue;
            const now = new Date().toISOString();
            const meta = {
              sourceImageUrl: p.sourceImageUrl || null,
              webhookUrl: p.webhookUrl || null,
              social360PackageId: p.social360PackageId || null,
              clientId: p.clientId || null,
              abHooks: p.abHooks || null,
              abHooksEngine: p.abHooksEngine || null,
              visualQa: p.visualQa || null,
              ctrThumbnails: p.ctrThumbnails || null,
              autoClipMeta: p.autoClipMeta || null,
              talkingHeadMeta: p.talkingHeadMeta || null,
              sceneMediaMeta: p.sceneMediaMeta || null,
              sceneTimings: p.sceneTimings || null,
              renderQa: p.renderQa || null,
              costs: p.costs || null,
              lastJobId: p.lastJobId || null,
              totalDurationSec: p.totalDurationSec || null
            };
            const hist = Array.isArray(p.blueprintHistory) && p.blueprintHistory.length > 0
              ? p.blueprintHistory
              : [{ version: 1, label: 'Versão inicial', savedAt: p.createdAt || now, blueprint: p.blueprint }];
            const cursor = typeof p.historyCursor === 'number'
              ? Math.max(0, Math.min(hist.length - 1, p.historyCursor))
              : (hist.length - 1);

            insertProj.run(
              p.id,
              p.title || p.blueprint.projectTitle || 'Projeto',
              p.status || 'draft',
              JSON.stringify(p.progress || { percent: 0, stage: 'draft', message: '' }),
              JSON.stringify(p.blueprint),
              cursor,
              JSON.stringify(meta),
              JSON.stringify(Array.isArray(p.outputs) ? p.outputs : []),
              JSON.stringify(Array.isArray(p.chatHistory) ? p.chatHistory : []),
              p.error || null,
              p.createdAt || now,
              p.updatedAt || now
            );

            hist.forEach((h, idx) => {
              insertVer.run(
                p.id,
                idx,
                Number(h.version) || (idx + 1),
                String(h.label || 'Versão').slice(0, 80),
                JSON.stringify(h.blueprint || p.blueprint),
                h.savedAt || p.createdAt || now
              );
            });
          }
          db.exec('COMMIT');
          console.log(`📦 [SQLite WAL] ${list.length} projeto(s) migrado(s) automaticamente de data/projects.json.`);
        } catch (txErr) {
          db.exec('ROLLBACK');
          throw txErr;
        }
      }
    }
  } catch (err) {
    console.warn('[SQLite WAL] Aviso ao migrar projects.json:', err.message);
  }
}

function getDb() {
  const targetPath = resolveDbPath();
  if (dbInstance && activeDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try { dbInstance.close(); } catch {}
    dbInstance = null;
  }

  const sqlite = tryLoadNodeSqlite();
  if (!sqlite || !sqlite.DatabaseSync) {
    throw new Error('Módulo nativo node:sqlite indisponível. Utilize Node.js 22.13+ (padrão do container Video360).');
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new sqlite.DatabaseSync(targetPath);
  initSchema(db);
  migrateLegacyJsonFilesIfNeeded(db);

  dbInstance = db;
  activeDbPath = targetPath;
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    try { dbInstance.close(); } catch {}
    dbInstance = null;
    activeDbPath = null;
  }
}

module.exports = {
  DATA_DIR,
  getDb,
  closeDb
};
