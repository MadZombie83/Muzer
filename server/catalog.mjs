import { openNative } from './native-catalog.mjs';
// Persistent SQLite catalog, modelled on the Waveforms edition catalog.
// It keeps source folders, file stamps and hashes for incremental scans, cover art,
// decoded-audio and acoustic-fingerprint caches, user choices, problems and events.
// sql.js is SQLite compiled to WebAssembly. It runs on Node 20+ and inside the
// single-file executable without a native module.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';
import { ensurePrivateDirSync } from './safety.mjs';

const MODULE_DIR = (() => {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();

let SQL = null;
let db = null;
let DB_PATH = '';
let DB_DIR = '';
let loadedStateDir = '';
let loadingPromise = null;

function findWasmBinary() {
  const candidates = [];
  if (process.env.MUZER_ROOT) candidates.push(path.join(path.resolve(process.env.MUZER_ROOT), 'bin', 'sql-wasm.wasm'));
  candidates.push(path.join(MODULE_DIR, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
  candidates.push(path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return fs.readFileSync(candidate);
    } catch {
      // Keep looking.
    }
  }
  throw new Error('The SQLite engine file (sql-wasm.wasm) was not found. Run "npm ci" to restore it.');
}

async function loadSql() {
  if (SQL) return SQL;
  if (!loadingPromise) {
    loadingPromise = initSqlJs({ wasmBinary: findWasmBinary() }).then((module) => {
      SQL = module;
      return module;
    });
  }
  return loadingPromise;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS roots (
  path TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  added_at TEXT NOT NULL,
  sort_order INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  root_path TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  stamp TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  parse_error TEXT,
  data TEXT NOT NULL,
  revision TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS files_root ON files(root_path);
CREATE INDEX IF NOT EXISTS files_hash ON files(hash);
CREATE TABLE IF NOT EXISTS problems (
  path TEXT PRIMARY KEY,
  root_path TEXT,
  rel_path TEXT,
  reason TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS problems_root ON problems(root_path);
CREATE TABLE IF NOT EXISTS covers (
  key TEXT PRIMARY KEY,
  format TEXT NOT NULL,
  data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS wave_cache (
  file_hash TEXT NOT NULL,
  method TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (file_hash, method)
);
CREATE TABLE IF NOT EXISTS fingerprint_cache (
  file_hash TEXT NOT NULL,
  method TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (file_hash, method)
);
CREATE TABLE IF NOT EXISTS choices (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  path TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, key)
);
CREATE INDEX IF NOT EXISTS choices_path ON choices(path);
CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  root_name TEXT,
  roots TEXT NOT NULL,
  demo INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  warnings TEXT NOT NULL DEFAULT '[]',
  stats TEXT NOT NULL DEFAULT '{}',
  track_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT
);
`;

function query(sql, params = []) {
  if (!db) throw new Error('The catalog is not open.');
  if (db.native) return db.all(sql, params);
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function run(sql, params = []) {
  if (!db) throw new Error('The catalog is not open.');
  db.run(sql, params);
}

function transaction(fn) {
  db.run('BEGIN');
  try {
    fn();
    db.run('COMMIT');
  } catch (error) {
    try { db.run('ROLLBACK'); } catch { /* already closed */ }
    throw error;
  }
}

function persistNow() {
  if (!db || !DB_PATH || db.native) return;
  const bytes = Buffer.from(db.export());
  const tmp = `${DB_PATH}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  try {
    ensurePrivateDirSync(DB_DIR);
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, DB_PATH);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(DB_PATH, 0o600); } catch { /* best effort */ }
    }
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

export function saveCatalog() {
  persistNow();
}

export async function configureCatalog({ stateDir }) {
  const resolved = path.resolve(stateDir);
  if (loadedStateDir === resolved && db) return getCatalogPath();
  if (db) {
    try { db.close(); } catch { /* ignore */ }
    db = null;
  }
  loadedStateDir = resolved;
  DB_DIR = resolved;
  DB_PATH = path.join(resolved, 'catalog.sqlite3');
  await fsp.mkdir(resolved, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try { await fsp.chmod(resolved, 0o700); } catch { /* best effort */ }
  }
  if (process.env.MUZER_NATIVE_DB === '1') {
    db = openNative(DB_PATH);
  } else {
    const sql = await loadSql();
    let bytes = null;
    try {
      bytes = await fsp.readFile(DB_PATH);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (bytes && bytes.length) {
      try {
        db = new sql.Database(new Uint8Array(bytes));
        // Verify it is a readable SQLite catalog, not a truncated or unrelated file.
        db.exec('SELECT count(*) FROM sqlite_master');
      } catch (error) {
        try { db?.close(); } catch { /* ignore */ }
        db = null;
        const aside = `${DB_PATH}.corrupt-${Date.now()}`;
        try { await fsp.rename(DB_PATH, aside); } catch { /* ignore */ }
        if (process.platform !== 'win32') {
          try { await fsp.chmod(aside, 0o600); } catch { /* best effort */ }
        }
      }
    }
    if (!db) db = new sql.Database();
  }
  db.run('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  run("INSERT OR IGNORE INTO meta(key, value) VALUES('schema_version', '1')");
  persistNow();
  return DB_PATH;
}

export function getCatalogPath() {
  return DB_PATH;
}

export function listRoots() {
  if (!db) return [];
  return query('SELECT path, name, added_at AS addedAt FROM roots ORDER BY sort_order, path').map((row) => ({
    path: String(row.path),
    name: String(row.name),
    addedAt: row.addedAt ? String(row.addedAt) : undefined,
  }));
}

function pathUnderAny(candidate, roots) {
  const value = String(candidate);
  return roots.some((root) => value === root || value.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
}

export function replaceRoots(roots, { save = true } = {}) {
  if (!db) return [];
  const now = new Date().toISOString();
  const normalized = roots.map((root, index) => ({
    path: path.resolve(root.path),
    name: String(root.name || path.basename(path.resolve(root.path)) || 'Music'),
    order: index,
  }));
  transaction(() => {
    run('DELETE FROM roots');
    for (const root of normalized) {
      run('INSERT INTO roots(path, name, added_at, sort_order) VALUES (?, ?, ?, ?)', [root.path, root.name, now, root.order]);
    }
    const keepPaths = normalized.map((root) => root.path);
    const existingFiles = query('SELECT path, root_path FROM files');
    for (const row of existingFiles) {
      if (!keepPaths.includes(String(row.root_path))) run('DELETE FROM files WHERE path = ?', [String(row.path)]);
    }
    const existingProblems = query('SELECT path, root_path FROM problems');
    for (const row of existingProblems) {
      if (!keepPaths.includes(String(row.root_path))) run('DELETE FROM problems WHERE path = ?', [String(row.path)]);
    }
    const choices = query('SELECT kind, key, path FROM choices');
    for (const row of choices) {
      if (!pathUnderAny(row.path, keepPaths)) run('DELETE FROM choices WHERE kind = ? AND key = ?', [String(row.kind), String(row.key)]);
    }
    // Keep the latest saved scan header in step with the roots and files so
    // reopening the catalog never shows a removed root or stale count.
    const latestRows = query('SELECT id, roots FROM scans WHERE demo = 0 ORDER BY completed_at DESC LIMIT 1');
    if (latestRows.length) {
      let headerRoots = [];
      try { headerRoots = JSON.parse(String(latestRows[0].roots || '[]')); } catch { headerRoots = []; }
      const headerNames = new Map();
      for (const entry of Array.isArray(headerRoots) ? headerRoots : []) {
        const headerPath = typeof entry === 'string' ? path.resolve(entry) : path.resolve(entry?.path || '');
        const headerName = typeof entry === 'object' && entry?.name ? String(entry.name) : '';
        if (headerPath) headerNames.set(headerPath, headerName);
      }
      const updatedRoots = normalized.map((root) => ({ path: root.path, name: headerNames.get(root.path) || root.name }));
      if (!updatedRoots.length) {
        // With no roots left there is no catalog snapshot to restore.
        run('DELETE FROM scans WHERE demo = 0');
      } else {
        const countRow = query(`SELECT count(*) AS n FROM files WHERE root_path IN (${keepPaths.map(() => '?').join(',')})`, keepPaths)[0];
        const headerName = updatedRoots.length > 1 ? `${updatedRoots.length} music folders` : updatedRoots[0].name;
        run('UPDATE scans SET roots = ?, root_name = ?, track_count = ? WHERE id = ?', [
          JSON.stringify(updatedRoots), headerName, Number(countRow?.n) || 0, String(latestRows[0].id),
        ]);
      }
    }
  });
  if (save) persistNow();
  return listRoots();
}

export function removeRoot(rootPath, { save = true } = {}) {
  if (!db) return [];
  const target = path.resolve(rootPath);
  const roots = listRoots().filter((root) => root.path !== target);
  replaceRoots(roots, { save });
  return listRoots();
}

export function getFileRecord(filePath) {
  if (!db) return null;
  const rows = query('SELECT * FROM files WHERE path = ? LIMIT 1', [String(filePath)]);
  if (!rows.length) return null;
  const row = rows[0];
  let data = {};
  try { data = JSON.parse(String(row.data || '{}')); } catch { data = {}; }
  return {
    path: String(row.path),
    rootPath: String(row.root_path),
    relPath: String(row.rel_path),
    stamp: String(row.stamp),
    size: Number(row.size),
    mtimeMs: Number(row.mtime_ms),
    hash: String(row.hash),
    kind: String(row.kind),
    parseError: row.parse_error ? String(row.parse_error) : null,
    data,
    revision: String(row.revision),
    updatedAt: String(row.updated_at),
  };
}

export function upsertFileRecord(record, { save = false } = {}) {
  const now = new Date().toISOString();
  run(
    `INSERT INTO files(path, root_path, rel_path, stamp, size, mtime_ms, hash, kind, parse_error, data, revision, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET
       root_path=excluded.root_path, rel_path=excluded.rel_path, stamp=excluded.stamp,
       size=excluded.size, mtime_ms=excluded.mtime_ms, hash=excluded.hash, kind=excluded.kind,
       parse_error=excluded.parse_error, data=excluded.data, revision=excluded.revision, updated_at=excluded.updated_at`,
    [
      record.path, record.rootPath, record.relPath, record.stamp, Number(record.size) || 0,
      Number(record.mtimeMs) || 0, record.hash, record.kind || 'Music', record.parseError || null,
      JSON.stringify(record.data || {}), String(record.revision), now,
    ],
  );
  if (save) persistNow();
}

export function markFileRevision(filePath, revision, { save = false } = {}) {
  run('UPDATE files SET revision = ?, updated_at = ? WHERE path = ?', [String(revision), new Date().toISOString(), String(filePath)]);
  if (save) persistNow();
}

export function deleteStaleFiles(rootPaths, revision, { save = false } = {}) {
  const keepRoots = rootPaths.map((root) => path.resolve(root));
  const files = query('SELECT path, root_path, revision FROM files');
  transaction(() => {
    for (const row of files) {
      const root = String(row.root_path);
      if (keepRoots.includes(root) && String(row.revision) !== String(revision)) {
        run('DELETE FROM files WHERE path = ?', [String(row.path)]);
      } else if (!keepRoots.includes(root)) {
        run('DELETE FROM files WHERE path = ?', [String(row.path)]);
      }
    }
    const problems = query('SELECT path, root_path, at FROM problems');
    for (const row of problems) {
      const root = String(row.root_path);
      if (!keepRoots.includes(root)) run('DELETE FROM problems WHERE path = ?', [String(row.path)]);
    }
  });
  if (save) persistNow();
}

export function clearProblemsForRoots(rootPaths, { save = false } = {}) {
  const roots = rootPaths.map((root) => path.resolve(root));
  const rows = query('SELECT path, root_path FROM problems');
  for (const row of rows) {
    if (roots.includes(String(row.root_path))) run('DELETE FROM problems WHERE path = ?', [String(row.path)]);
  }
  if (save) persistNow();
}

export function setProblem({ path: filePath, rootPath, relPath, reason }, { save = false } = {}) {
  run(
    `INSERT INTO problems(path, root_path, rel_path, reason, at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET root_path=excluded.root_path, rel_path=excluded.rel_path, reason=excluded.reason, at=excluded.at`,
    [String(filePath), rootPath ? String(rootPath) : null, relPath ? String(relPath) : null, String(reason).slice(0, 1000), new Date().toISOString()],
  );
  if (save) persistNow();
}

export function listProblems() {
  if (!db) return [];
  return query('SELECT path, root_path AS rootPath, rel_path AS relPath, reason, at FROM problems ORDER BY at DESC').map((row) => ({
    path: String(row.path), rootPath: row.rootPath ? String(row.rootPath) : '', relPath: row.relPath ? String(row.relPath) : '', reason: String(row.reason), at: String(row.at),
  }));
}

export function saveCover(key, format, data, { save = false } = {}) {
  if (!db || !key || !data) return;
  const buffer = data instanceof Uint8Array ? data : Buffer.from(data);
  run('INSERT OR IGNORE INTO covers(key, format, data) VALUES (?, ?, ?)', [String(key), String(format || 'image/jpeg'), buffer]);
  if (save) persistNow();
}

export function getCover(key) {
  if (!db || !key) return null;
  const rows = query('SELECT format, data FROM covers WHERE key = ? LIMIT 1', [String(key)]);
  if (!rows.length) return null;
  return { format: String(rows[0].format || 'image/jpeg'), data: Buffer.from(rows[0].data) };
}

export function hasCover(key) {
  if (!db || !key) return false;
  return query('SELECT 1 AS ok FROM covers WHERE key = ? LIMIT 1', [String(key)]).length > 0;
}

export function getCovers(keys) {
  const covers = new Map();
  for (const key of new Set(keys.filter(Boolean))) {
    const cover = getCover(key);
    if (cover) covers.set(key, cover);
  }
  return covers;
}

export function getFilesForRoots(rootPaths) {
  if (!db) return [];
  const roots = rootPaths.map((root) => path.resolve(root));
  const order = new Map(roots.map((root, index) => [root, index]));
  return query('SELECT * FROM files')
    .filter((row) => order.has(String(row.root_path)))
    .map((row) => {
      let data = {};
      try { data = JSON.parse(String(row.data || '{}')); } catch { data = {}; }
      return {
        path: String(row.path), rootPath: String(row.root_path), localRel: String(row.rel_path), stamp: String(row.stamp),
        size: Number(row.size), mtimeMs: Number(row.mtime_ms), hash: String(row.hash), kind: String(row.kind),
        parseError: row.parse_error ? String(row.parse_error) : null, data, revision: String(row.revision), updatedAt: String(row.updated_at),
        rootOrder: order.get(String(row.root_path)),
      };
    });
}

export function getWaveCache(fileHash, method) {
  if (!db) return null;
  const rows = query('SELECT data FROM wave_cache WHERE file_hash = ? AND method = ? LIMIT 1', [String(fileHash), String(method)]);
  if (!rows.length) return null;
  try { return JSON.parse(String(rows[0].data)); } catch { return null; }
}

export function setWaveCache(fileHash, method, data, { save = true } = {}) {
  if (!db) return;
  run(
    `INSERT INTO wave_cache(file_hash, method, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(file_hash, method) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`,
    [String(fileHash), String(method), JSON.stringify(data), new Date().toISOString()],
  );
  if (save) persistNow();
}

export function getFingerprintCache(fileHash, method) {
  if (!db) return null;
  const rows = query('SELECT data FROM fingerprint_cache WHERE file_hash = ? AND method = ? LIMIT 1', [String(fileHash), String(method)]);
  if (!rows.length) return null;
  try { return JSON.parse(String(rows[0].data)); } catch { return null; }
}

export function setFingerprintCache(fileHash, method, data, { save = true } = {}) {
  if (!db) return;
  run(
    `INSERT INTO fingerprint_cache(file_hash, method, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(file_hash, method) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`,
    [String(fileHash), String(method), JSON.stringify(data), new Date().toISOString()],
  );
  if (save) persistNow();
}

export function listChoices(kind) {
  if (!db) return [];
  const rows = kind
    ? query('SELECT kind, key, path, updated_at AS updatedAt FROM choices WHERE kind = ?', [String(kind)])
    : query('SELECT kind, key, path, updated_at AS updatedAt FROM choices');
  return rows.map((row) => ({ kind: String(row.kind), key: String(row.key), path: String(row.path), updatedAt: row.updatedAt ? String(row.updatedAt) : '' }));
}

export function setChoice(kind, key, chosenPath, { save = true } = {}) {
  if (!db) return;
  run(
    `INSERT INTO choices(kind, key, path, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(kind, key) DO UPDATE SET path=excluded.path, updated_at=excluded.updated_at`,
    [String(kind), String(key), String(chosenPath), new Date().toISOString()],
  );
  if (save) persistNow();
}

export function deleteChoice(kind, key, { save = true } = {}) {
  if (!db) return;
  run('DELETE FROM choices WHERE kind = ? AND key = ?', [String(kind), String(key)]);
  if (save) persistNow();
}

export function saveScanMeta(meta, { save = true } = {}) {
  if (!db) return;
  const now = new Date().toISOString();
  run(
    `INSERT INTO scans(id, created_at, completed_at, root_name, roots, demo, duration_ms, warnings, stats, track_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET completed_at=excluded.completed_at, root_name=excluded.root_name, roots=excluded.roots,
       demo=excluded.demo, duration_ms=excluded.duration_ms, warnings=excluded.warnings, stats=excluded.stats, track_count=excluded.track_count`,
    [
      String(meta.id), meta.createdAt || meta.scannedAt || now, meta.completedAt || now, meta.rootName || '',
      JSON.stringify(meta.roots || []), meta.demo ? 1 : 0, Number(meta.durationMs) || 0,
      JSON.stringify(meta.warnings || []), JSON.stringify(meta.stats || {}), Number(meta.trackCount) || 0,
    ],
  );
  // Keep the most recent 20 scan headers; file records hold the latest snapshot.
  const old = query('SELECT id FROM scans ORDER BY completed_at DESC LIMIT -1 OFFSET 20');
  for (const row of old) run('DELETE FROM scans WHERE id = ?', [String(row.id)]);
  if (save) persistNow();
}

function mapScanRow(row) {
  if (!row) return null;
  let roots = [];
  let warnings = [];
  let stats = {};
  try { roots = JSON.parse(String(row.roots || '[]')); } catch { roots = []; }
  try { warnings = JSON.parse(String(row.warnings || '[]')); } catch { warnings = []; }
  try { stats = JSON.parse(String(row.stats || '{}')); } catch { stats = {}; }
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    completedAt: String(row.completed_at),
    scannedAt: String(row.created_at),
    rootName: String(row.root_name || ''),
    roots: Array.isArray(roots) ? roots : [],
    rootPaths: (Array.isArray(roots) ? roots : []).map((root) => (typeof root === 'string' ? root : root.path)),
    demo: Boolean(row.demo),
    durationMs: Number(row.duration_ms) || 0,
    warnings,
    stats,
    trackCount: Number(row.track_count) || 0,
  };
}

export function getLatestScanMeta() {
  if (!db) return null;
  const rows = query("SELECT * FROM scans WHERE demo = 0 ORDER BY completed_at DESC LIMIT 1");
  return rows.length ? mapScanRow(rows[0]) : null;
}

export function logCatalogEvent(type, message, detail = '', { save = true } = {}) {
  if (!db) return;
  run('INSERT INTO events(at, type, message, detail) VALUES (?, ?, ?, ?)', [new Date().toISOString(), String(type), String(message), String(detail || '')]);
  run('DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT 500)');
  if (save) persistNow();
}

export function listCatalogEvents(limit = 100) {
  if (!db) return [];
  return query('SELECT id, at, type, message, detail FROM events ORDER BY id DESC LIMIT ?', [Math.max(1, Math.min(500, Number(limit) || 100))]).map((row) => ({
    id: Number(row.id), at: String(row.at), type: String(row.type), message: String(row.message), detail: String(row.detail || ''),
  }));
}

export function getCatalogCounts() {
  if (!db) return { roots: 0, files: 0, covers: 0, audioCache: 0, fingerprints: 0, choices: 0, problems: 0 };
  const count = (table) => Number(query(`SELECT count(*) AS n FROM ${table}`)[0]?.n || 0);
  return {
    roots: count('roots'), files: count('files'), covers: count('covers'), audioCache: count('wave_cache'),
    fingerprints: count('fingerprint_cache'), choices: count('choices'), problems: count('problems'),
  };
}
