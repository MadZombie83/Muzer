import fs from 'node:fs';
// Only loaded for the desktop utility process or explicit native tests.
// Use SQLite's page cache rather than serializing the whole catalog per checkpoint.
function setPrivateMode(file) {
  if (process.platform === 'win32') return;
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
}

export function openNative(file) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  let sqlite = new DatabaseSync(file);
  try {
    sqlite.exec('SELECT count(*) FROM sqlite_master');
  } catch (err) {
    sqlite.close();
    if (![11, 26].includes(err.errcode)) throw err;
    const backup = file + '.corrupt-' + Date.now();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(file + suffix)) fs.renameSync(file + suffix, backup + suffix);
    }
    sqlite = new DatabaseSync(file);
  }
  sqlite.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-32768; PRAGMA foreign_keys=ON;');
  setPrivateMode(file);
  setPrivateMode(file + '-wal');
  setPrivateMode(file + '-shm');
  const cache = new Map();
  function statement(sql) {
    if (!cache.has(sql)) {
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(sql, sqlite.prepare(sql));
    }
    return cache.get(sql);
  }
  return {
    native: true,
    all: (sql, params) => statement(sql).all(...params),
    run: (sql, params = []) => statement(sql).run(...params),
    exec: sql => sqlite.exec(sql),
    close: () => sqlite.close(),
  };
}
