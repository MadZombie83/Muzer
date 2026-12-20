// Persistent run history, receipts and safe undo for completed exports and conversions.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { isLinkLikeStat } from './safety.mjs';

let STATE_DIR = '';
let loaded = false;
let state = { runs: [], events: [] };

export function defaultStateDir() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Muzer', 'state');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Muzer', 'state');
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'muzer', 'state');
}

export function configureHistory({ stateDir }) {
  const resolved = path.resolve(stateDir);
  if (resolved !== STATE_DIR) {
    STATE_DIR = resolved;
    loaded = false;
    state = { runs: [], events: [] };
  }
}

export function getStateDir() {
  if (!STATE_DIR) STATE_DIR = defaultStateDir();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  return STATE_DIR;
}

function historyPath() {
  return path.join(getStateDir(), 'history.json');
}

function ensureLoaded() {
  if (loaded) return;
  getStateDir();
  try {
    const parsed = JSON.parse(fs.readFileSync(historyPath(), 'utf8'));
    state = {
      runs: Array.isArray(parsed.runs) ? parsed.runs : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    state = { runs: [], events: [] };
  }
  loaded = true;
}

function persist() {
  const file = historyPath();
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

function pushEvent(type, message, detail = '') {
  state.events.unshift({ id: randomUUID(), at: new Date().toISOString(), type, message, detail: detail || '' });
  if (state.events.length > 300) state.events.length = 300;
}

export function logEvent(type, message, detail = '') {
  ensureLoaded();
  pushEvent(type, message, detail);
  persist();
}

export function addRun(run) {
  ensureLoaded();
  const record = { id: randomUUID(), createdAt: new Date().toISOString(), ...run };
  state.runs.unshift(record);
  if (state.runs.length > 60) state.runs.length = 60;
  persist();
  return record;
}

export function getRun(id) {
  ensureLoaded();
  return state.runs.find((run) => run.id === id) || null;
}

export function listHistory() {
  ensureLoaded();
  return { runs: state.runs, events: state.events };
}

export function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/** Hash every file in a finished output folder. The receipt is used to verify later undo. */
export async function collectReceipt(dir) {
  const files = [];
  async function walk(current, relDir) {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const stat = await fsp.lstat(full);
      if (isLinkLikeStat(stat)) throw new Error(`Linked item refused: ${rel}`);
      if (stat.isDirectory()) await walk(full, rel);
      else if (stat.isFile()) {
        files.push({ rel, sha256: await sha256File(full), size: stat.size, mtimeMs: Math.round(stat.mtimeMs) });
      } else throw new Error(`Unsupported item in output: ${rel}`);
    }
  }
  await walk(dir, '');
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function undoError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

/**
 * Move one completed run out of its destination into a separate recovery folder.
 * Nothing is deleted. Extra, missing or changed files stop the move before anything moves.
 */
const undoLocks = new Set();

export async function undoRun(runId, { recoveryDir }) {
  if (undoLocks.has(runId)) throw undoError(409, 'That run is already being verified for undo.');
  undoLocks.add(runId);
  try {
    return await undoRunVerified(runId, { recoveryDir });
  } finally {
    undoLocks.delete(runId);
  }
}

async function undoRunVerified(runId, { recoveryDir }) {
  ensureLoaded();
  const run = state.runs.find((item) => item.id === runId);
  if (!run) throw undoError(404, 'That run was not found in the history.');
  if (run.status === 'undone') throw undoError(409, 'That run was already moved to recovery.');
  if (run.status !== 'completed') throw undoError(409, 'Only completed runs can be undone.');

  const outputDir = path.resolve(run.outputDir);
  let outStat;
  try {
    outStat = await fsp.lstat(outputDir);
  } catch {
    throw undoError(404, 'The output folder no longer exists. Nothing moved.');
  }
  if (isLinkLikeStat(outStat) || !outStat.isDirectory()) {
    throw undoError(409, 'The output folder is no longer a normal folder. Nothing moved.');
  }
  if (!recoveryDir || typeof recoveryDir !== 'string') throw undoError(400, 'Choose a recovery folder.');
  const recovery = path.resolve(recoveryDir);
  if (recovery === path.parse(recovery).root) throw undoError(400, 'Choose a folder other than the disk root for recovery.');
  if (inside(recovery, outputDir) || inside(outputDir, recovery)) {
    throw undoError(400, 'Choose a recovery folder outside the output folder.');
  }
  if (inside(recovery, getStateDir()) || inside(getStateDir(), recovery)) {
    throw undoError(400, 'Choose a recovery folder outside Muzer\'s app data folder.');
  }
  const sourceRoots = [];
  if (Array.isArray(run.sourceRoots)) {
    for (const root of run.sourceRoots) {
      if (typeof root === 'string' && root) sourceRoots.push(path.resolve(root));
      else if (root && typeof root.path === 'string' && root.path) sourceRoots.push(path.resolve(root.path));
    }
  }
  if (run.sourceRoot) sourceRoots.push(path.resolve(run.sourceRoot));
  for (const sourceRoot of sourceRoots) {
    if (inside(recovery, sourceRoot) || inside(sourceRoot, recovery)) {
      throw undoError(400, 'Choose a recovery folder outside your music folders.');
    }
  }

  try {
    const existing = await fsp.lstat(recovery);
    if (isLinkLikeStat(existing) || !existing.isDirectory()) throw undoError(400, 'The recovery path is a file, not a folder.');
  } catch (error) {
    if (error.status) throw error;
    if (error.code === 'ENOENT') await fsp.mkdir(recovery, { recursive: true });
    else throw error;
  }
  const recStat = await fsp.lstat(recovery);
  if (isLinkLikeStat(recStat) || !recStat.isDirectory()) throw undoError(400, 'The recovery folder is no longer a normal folder.');
  if (Number.isFinite(outStat.dev) && Number.isFinite(recStat.dev) && outStat.dev !== recStat.dev) {
    throw undoError(400, 'Choose a recovery folder on the same drive as the output folder.');
  }
  const recoveryCanonical = await fsp.realpath(recovery).catch(() => recovery);
  if (inside(recoveryCanonical, outputDir) || inside(outputDir, recoveryCanonical)) {
    throw undoError(400, 'Choose a recovery folder outside the output folder.');
  }
  if (inside(recoveryCanonical, getStateDir()) || inside(getStateDir(), recoveryCanonical)) {
    throw undoError(400, 'Choose a recovery folder outside Muzer\'s app data folder.');
  }
  for (const sourceRoot of sourceRoots) {
    if (inside(recoveryCanonical, sourceRoot) || inside(sourceRoot, recoveryCanonical)) {
      throw undoError(400, 'Choose a recovery folder outside your music folders.');
    }
  }

  const target = path.join(recovery, path.basename(outputDir));
  const targetExists = async () => {
    try {
      await fsp.lstat(target);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  };
  if (target === outputDir) throw undoError(400, 'Choose a different recovery folder.');
  if (await targetExists()) throw undoError(409, 'A folder with that name already exists in the recovery folder. Choose another recovery folder.');

  const files = Array.isArray(run.files) ? run.files : [];
  if (!files.length) throw undoError(409, 'This run has no file receipt to verify. Nothing moved.');
  const expected = new Map(files.map((item) => [item.rel, item]));
  const expectedDirs = new Set();
  for (const item of files) {
    const parts = item.rel.split('/');
    for (let i = 1; i < parts.length; i++) expectedDirs.add(parts.slice(0, i).join('/'));
  }
  const seen = new Set();
  async function verifyDir(current, relDir) {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const stat = await fsp.lstat(full);
      if (isLinkLikeStat(stat)) throw undoError(409, `Output changed: linked item ${rel}. Nothing moved.`);
      if (stat.isDirectory()) {
        if (!expectedDirs.has(rel)) throw undoError(409, `Output changed: unexpected folder ${rel}. Nothing moved.`);
        await verifyDir(full, rel);
      } else if (stat.isFile()) {
        const item = expected.get(rel);
        if (!item) throw undoError(409, `Output changed: unexpected file ${rel}. Nothing moved.`);
        if (process.platform !== 'win32' && stat.nlink !== 1) {
          throw undoError(409, `Output changed: ${rel} has extra links. Nothing moved.`);
        }
        if (stat.size !== item.size) throw undoError(409, `Output changed: ${rel} has a different size. Nothing moved.`);
        const hash = await sha256File(full);
        if (hash !== item.sha256) throw undoError(409, `Output changed: ${rel} has different content. Nothing moved.`);
        seen.add(rel);
      } else {
        throw undoError(409, `Output changed: unsupported item ${rel}. Nothing moved.`);
      }
    }
  }
  await verifyDir(outputDir, '');
  for (const rel of expected.keys()) {
    if (!seen.has(rel)) throw undoError(409, `Output changed: ${rel} is missing. Nothing moved.`);
  }
  if (await targetExists()) throw undoError(409, 'A folder with that name already exists in the recovery folder. Choose another recovery folder.');

  try {
    await fsp.rename(outputDir, target);
  } catch (error) {
    if (error.code === 'EXDEV') throw undoError(400, 'Choose a recovery folder on the same drive as the output folder.');
    if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') {
      throw undoError(409, 'A folder with that name already exists in the recovery folder. Choose another recovery folder.');
    }
    throw error;
  }
  run.status = 'undone';
  run.recoveredTo = target;
  run.undoneAt = new Date().toISOString();
  pushEvent('undo', `${run.kind === 'conversion' ? 'Converted' : 'Clean copy'} run moved to recovery`, target);
  persist();
  return run;
}
