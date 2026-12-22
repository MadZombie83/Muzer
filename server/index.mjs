import express from 'express';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { scanLibrary, restoreScanFromCatalog, latestSavedScanMeta } from './scanner.mjs';
import { lookupTracks } from './lookup.mjs';
import { exportLibrary } from './exporter.mjs';
import { extOf } from './metadata.mjs';
import { decodeTape, detectSegments, sanitizeDetectOptions, findFfmpeg } from './tape.mjs';
import { convertTracks, CONVERT_FORMATS } from './convert.mjs';
import { analyzeTrackAudio, getAudioState, resolveSavedChoices, decoderMethod } from './waves.mjs';
import { acousticMethod } from './acoustic.mjs';
import {
  configureCatalog,
  saveCatalog,
  getCatalogPath,
  listRoots,
  replaceRoots,
  removeRoot,
  listChoices,
  setChoice,
  deleteChoice,
  listProblems,
  listCatalogEvents,
  getCatalogCounts,
} from './catalog.mjs';
import {
  validateMusicRoot,
  normalizeRoots,
  validateDestination,
  resolveTrackSource,
  assertNoLinksBelow,
  validateTrackSource,
  canonicalizePath,
  isInside,
  samePath,
  lstatOrNull,
  isLinkLikeStat,
} from './safety.mjs';
import { configureHistory, defaultStateDir, addRun, getRun, listHistory, logEvent, collectReceipt, undoRun } from './history.mjs';
import { configureSettings, getSettings, setSettings } from './settings.mjs';
import { RELEASE_DOCS } from '../scripts/release-docs.mjs';
import { COVER_MIME_TYPES } from './image-safety.mjs';

let serverDir = process.cwd();
try {
  serverDir = path.dirname(fileURLToPath(import.meta.url));
} catch {
  // Inside the single-file executable there is no source folder. MUZER_ROOT points to the app files.
}
const ROOT = process.env.MUZER_ROOT ? path.resolve(process.env.MUZER_ROOT) : path.resolve(serverDir, '..');
const DIST_DIR = path.join(ROOT, 'dist');
function readAppVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '2.0.0';
  } catch {
    return '2.0.0';
  }
}
const APP_VERSION = readAppVersion();
const LEGAL_ROOT_FILES = new Set(RELEASE_DOCS);
const DEMO_LIBRARY_DIR = path.join(ROOT, 'demo-library');
const DEMO_EXPORTS_DIR = process.env.MUZER_DEMO_OUTPUT || path.join(ROOT, 'demo-exports');
const DEMO_ONLY = /^(1|true|yes)$/i.test(process.env.MUZER_DEMO_ONLY || process.env.TIDY_DEMO_ONLY || '');
const STATE_DIR = process.env.MUZER_STATE_DIR
  ? path.resolve(process.env.MUZER_STATE_DIR)
  : DEMO_ONLY
    ? path.join(DEMO_EXPORTS_DIR, '.muzer-state')
    : defaultStateDir();
configureHistory({ stateDir: STATE_DIR });
configureSettings({ stateDir: STATE_DIR });
const catalogReady = configureCatalog({ stateDir: STATE_DIR });
let catalogOpen = false;
const desktopToken = process.env.MUZER_DESKTOP_TOKEN;
const PORT = desktopToken ? 0 : Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || (DEMO_ONLY ? '0.0.0.0' : '127.0.0.1');
const MAX_SCANS = desktopToken ? 2 : 4;
const MAX_JOBS = 20;
const MAX_RUNNING_JOBS = desktopToken ? 4 : 6;
const DEMO_MAX_RUNNING_JOBS = 2;
const LOOPBACK_BIND = !desktopToken && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(HOST).trim().toLowerCase());
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://apple.com https://*.apple.com https://mzstatic.com https://*.mzstatic.com https://deezer.com https://*.deezer.com https://dzcdn.net https://*.dzcdn.net",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function parseRequestUrl(req) {
  const raw = req.headers?.host;
  if (!raw || typeof raw !== 'string') return null;
  try {
    return new URL(`http://${raw}`);
  } catch {
    return null;
  }
}

function normalizeHostname(value) {
  let host = String(value || '').trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  while (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

function parseRequestHost(req) {
  return normalizeHostname(parseRequestUrl(req)?.hostname || '');
}

function isLoopbackHostname(host) {
  const h = normalizeHostname(host);
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

const ALLOWED_HOSTNAMES = new Set();
function addAllowedHostname(value) {
  let host = String(value || '').trim();
  if (!host) return;
  if (host.includes('://')) {
    try { host = new URL(host).hostname; } catch { return; }
  } else if (/^[^:]+:\d+$/.test(host)) {
    host = host.replace(/:\d+$/, '');
  }
  const normalized = normalizeHostname(host);
  if (normalized) ALLOWED_HOSTNAMES.add(normalized);
}
for (const host of ['localhost', '127.0.0.1', '::1']) addAllowedHostname(host);
for (const entry of String(process.env.MUZER_ALLOWED_HOSTS || '').split(',')) addAllowedHostname(entry);
try {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      const raw = String(address?.address || '').split('%')[0];
      if (raw) addAllowedHostname(raw);
    }
  }
} catch { /* network interfaces are optional */ }
const machineHostname = normalizeHostname(os.hostname());
if (machineHostname) {
  addAllowedHostname(machineHostname);
  addAllowedHostname(`${machineHostname}.local`);
}
const configuredBindHost = normalizeHostname(HOST);
if (configuredBindHost && !['0.0.0.0', '::', '*'].includes(configuredBindHost)) addAllowedHostname(configuredBindHost);

const demoRateBuckets = new Map();
function demoRateLimit(bucket, limit, windowMs) {
  return (req, res, next) => {
    if (!DEMO_ONLY) return next();
    const ip = req.socket.remoteAddress || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    let entry = demoRateBuckets.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      demoRateBuckets.set(key, entry);
    }
    entry.count += 1;
    if (demoRateBuckets.size > 1000) {
      for (const [entryKey, value] of demoRateBuckets) {
        if (value.reset <= now) demoRateBuckets.delete(entryKey);
      }
      while (demoRateBuckets.size > 1000) demoRateBuckets.delete(demoRateBuckets.keys().next().value);
    }
    if (entry.count > limit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.reset - now) / 1000))));
      return res.status(429).json({ error: 'The online preview is busy. Wait a moment and try again.' });
    }
    next();
  };
}
const demoMutationLimit = demoRateLimit('mutate', 120, 60_000);
const demoLookupLimit = demoRateLimit('lookup', 30, 60_000);
const demoScanLimit = demoRateLimit('scan', 12, 60_000);
const demoJobLimit = demoRateLimit('job', 20, 60_000);

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), bluetooth=()');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});
if (desktopToken) {
  delete process.env.MUZER_DESKTOP_TOKEN;
  app.use((req, res, next) => {
    if (req.headers['x-muzer-session'] !== desktopToken) return res.sendStatus(403);
    next();
  });
}
app.use((req, res, next) => {
  const host = parseRequestHost(req);
  if (LOOPBACK_BIND) {
    if (!isLoopbackHostname(host)) return res.status(403).json({ error: 'Requests must use the local Muzer address.' });
  } else if (!host || !ALLOWED_HOSTNAMES.has(host)) {
    return res.status(403).json({ error: 'Requests must use an allowed Muzer address.' });
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
      return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
    }
    if (req.headers.origin) {
      let originUrl;
      try {
        originUrl = new URL(String(req.headers.origin));
      } catch {
        return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
      }
      if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
        return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
      }
      const originHost = normalizeHostname(originUrl.hostname);
      const requestUrl = parseRequestUrl(req);
      const requestHost = normalizeHostname(requestUrl?.hostname || '');
      const sameHost = Boolean(originHost && requestHost && originHost === requestHost);
      const sameOrigin = sameHost && Boolean(requestUrl) && originUrl.port === requestUrl.port;
      const viteDev = LOOPBACK_BIND && isLoopbackHostname(originHost) && originUrl.port === '5173';
      const allowed = sameOrigin || viteDev;
      if (!allowed) return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
    }
  }
  next();
});
app.use('/api', (req, res, next) => {
  if (DEMO_ONLY && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return demoMutationLimit(req, res, next);
  next();
});
app.use('/api/lookup', demoLookupLimit);
app.use(express.json({ limit: desktopToken ? '128mb' : '12mb' }));

/** @type {Map<string, any>} */
const scans = new Map();
/** @type {Map<string, any>} */
const exportJobs = new Map();
/** @type {Map<string, any>} */
const audioJobs = new Map();
/** @type {Map<string, any>} */
const convertJobs = new Map();
const recentExportDirs = new Set();
/** Only one scan may write the catalog at a time. */
let activeScanId = null;
/** Tape decodes are synchronous requests, so track them beside the job maps. */
let activeTapeDecodes = 0;

function assertNoActiveScan() {
  if (activeScanId) throw httpError(409, 'A scan is already running. Wait for it to finish, then try again.');
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function expandPath(input) {
  let value = String(input ?? '').trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }
  if (!value) return '';
  if (value === '~') value = os.homedir();
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(os.homedir(), value.slice(2));
  return path.resolve(value);
}

function timestampSlug(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function countRunningJobs() {
  let running = 0;
  for (const jobs of [exportJobs, audioJobs, convertJobs]) {
    for (const job of jobs.values()) if (job.status === 'running') running++;
  }
  return running;
}

function assertJobCapacity(jobs) {
  const limit = DEMO_ONLY ? DEMO_MAX_RUNNING_JOBS : MAX_RUNNING_JOBS;
  let running = DEMO_ONLY ? countRunningJobs() + activeTapeDecodes : 0;
  if (!DEMO_ONLY) {
    for (const job of jobs.values()) if (job.status === 'running') running++;
  }
  if (running >= limit) throw httpError(429, 'Muzer is busy with another job. Wait for it to finish, then try again.');
}

function trimJobs(jobs) {
  if (jobs.size <= MAX_JOBS) return;
  const oldestFirst = [...jobs.values()].sort((a, b) => a.createdAt - b.createdAt);
  for (const job of oldestFirst) {
    if (jobs.size <= MAX_JOBS) break;
    if (job.status !== 'running') jobs.delete(job.id);
  }
}

async function pruneDemoExports(keep = 12) {
  if (!DEMO_ONLY) return;
  const protectedPaths = new Set([STATE_DIR]);
  for (const jobs of [exportJobs, audioJobs, convertJobs]) {
    for (const job of jobs.values()) {
      if (job.status === 'running' && job.outputDir) protectedPaths.add(job.outputDir);
    }
  }
  const isProtected = (candidate) => {
    for (const protectedPath of protectedPaths) {
      if (samePath(candidate, protectedPath) || isInside(candidate, protectedPath) || isInside(protectedPath, candidate)) return true;
    }
    return false;
  };
  try {
    const entries = await fsp.readdir(DEMO_EXPORTS_DIR, { withFileTypes: true });
    const dirs = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(DEMO_EXPORTS_DIR, entry.name);
      if (isProtected(full)) continue;
      try {
        const stat = await fsp.lstat(full);
        if (stat.isDirectory() && !isLinkLikeStat(stat)) dirs.push({ full, mtime: stat.mtimeMs });
      } catch { /* skip entries that disappeared */ }
    }
    dirs.sort((a, b) => b.mtime - a.mtime);
    for (const extra of dirs.slice(keep)) await fsp.rm(extra.full, { recursive: true, force: true }).catch(() => {});
  } catch { /* cleanup is best effort */ }
}

async function uniqueDirectory(baseDir, baseName, timestampStyle = false) {
  for (let n = 1; n < 1000; n++) {
    let name = baseName;
    if (timestampStyle) name = n === 1 ? `${baseName}-${timestampSlug()}` : `${baseName}-${timestampSlug()}-${n}`;
    else if (n > 1) name = `${baseName} (${n})`;
    const candidate = path.join(baseDir, name);
    try {
      await fsp.access(candidate);
    } catch {
      return candidate;
    }
  }
  return path.join(baseDir, `${baseName}-${Date.now()}`);
}

function safeRootName(rootPath) {
  const base = path.basename(rootPath);
  return base || rootPath.replace(/[:\\/]+/g, '').trim() || 'Music';
}

function overlapsRootOrState(candidate, rootPaths) {
  const canonical = canonicalizePath(candidate);
  const stateCanonical = canonicalizePath(STATE_DIR);
  if (isInside(canonical, stateCanonical) || isInside(stateCanonical, canonical)) return true;
  for (const rootPath of rootPaths) {
    const root = canonicalizePath(rootPath);
    if (isInside(canonical, root) || isInside(root, canonical)) return true;
  }
  return false;
}

async function suggestedOutputFor(rootPath, rootName, demo, kind = 'clean', allRoots = []) {
  if (demo) {
    return uniqueDirectory(DEMO_EXPORTS_DIR, kind === 'convert' ? 'converted' : 'clean-copy', true);
  }
  const base = `${rootName} - ${kind === 'convert' ? 'Converted' : 'Clean Copy'}`;
  const rootPaths = allRoots.length ? allRoots : [rootPath];
  const parentDirs = [path.dirname(rootPath), os.homedir(), os.tmpdir()];
  for (const parent of parentDirs) {
    const candidate = path.join(parent, base);
    if (overlapsRootOrState(candidate, rootPaths)) continue;
    return uniqueDirectory(parent, base);
  }
  return uniqueDirectory(os.tmpdir(), base);
}

function attachSavedAudioState(record) {
  try {
    const state = getAudioState(record.result);
    record.choices = resolveSavedChoices(record.result, state);
    const hasResults = state.analyzedCount > 0 || state.fingerprintedCount > 0 || state.groups.length > 0 || state.acousticGroups.length > 0;
    record.audioState = hasResults ? state : null;
  } catch {
    record.audioState = null;
    record.choices = null;
  }
}

async function ensureScanCatalog(record, rootsInput, demo) {
  await catalogReady;
  catalogOpen = true;
  if (!demo) {
    replaceRoots(rootsInput, { save: false });
    saveCatalog();
  }
  attachSavedAudioState(record);
}

async function createScanRecordFromSaved(meta) {
  await catalogReady;
  catalogOpen = true;
  const restored = restoreScanFromCatalog(meta);
  if (!restored) return null;
  const id = randomUUID();
  const result0 = restored.result;
  const rootPaths = result0.rootPaths || [result0.rootPath];
  const suggestedOutput = DEMO_ONLY
    ? path.join(DEMO_EXPORTS_DIR, 'clean-copy')
    : await suggestedOutputFor(result0.rootPath, result0.rootName, result0.demo, 'clean', rootPaths);
  const result = { ...result0, id, suggestedOutput, demoOnly: DEMO_ONLY, restored: true };
  const record = {
    id,
    status: 'ready',
    progress: { phase: 'Done', processed: result.tracks.length, total: result.tracks.length, current: '' },
    error: null,
    result,
    covers: restored.covers,
    tapeCache: new Map(),
    tapePending: new Map(),
    audioCache: new Map(),
    fingerprintCache: new Map(),
    rootPath: result.rootPath,
    rootName: result.rootName,
    roots: result.roots,
    demo: result.demo,
    suggestedOutput,
    demoOnly: DEMO_ONLY,
    createdAt: Date.now(),
    restored: true,
    audioState: null,
    choices: null,
  };
  attachSavedAudioState(record);
  scans.set(id, record);
  evictScans();
  return record;
}

function evictScans() {
  if (scans.size <= MAX_SCANS) return;
  const finished = [...scans.values()]
    .filter((s) => s.status !== 'scanning')
    .sort((a, b) => a.createdAt - b.createdAt);
  while (scans.size > MAX_SCANS && finished.length) {
    const oldest = finished.shift();
    scans.delete(oldest.id);
  }
}

function mimeForExt(ext) {
  const map = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', m4p: 'audio/mp4', mp4: 'audio/mp4',
    flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
    wav: 'audio/wav', aac: 'audio/aac', wma: 'audio/x-ms-wma', asf: 'audio/x-ms-wma',
    ape: 'audio/x-ape', wv: 'audio/x-wavpack', mpc: 'audio/x-musepack',
    aiff: 'audio/aiff', aif: 'audio/aiff', dsf: 'audio/x-dsf', dff: 'audio/x-dff',
    caf: 'audio/x-caf', mka: 'audio/x-matroska',
  };
  return map[ext] || 'application/octet-stream';
}

app.get('/api/health', (req, res) => {
  const ffmpeg = Boolean(findFfmpeg());
  res.json({
    ok: true,
    demoOnly: DEMO_ONLY,
    platform: process.platform,
    version: APP_VERSION,
    tapeTools: ffmpeg,
    ffmpegTools: ffmpeg,
    waveforms: true,
    converter: true,
    history: true,
    catalog: catalogOpen,
    acoustic: ffmpeg,
    safeFiles: true,
    catalogVersion: 1,
  });
});

app.get('/api/settings', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getSettings());
});

app.put('/api/settings', asyncRoute(async (req, res) => {
  const muted = req.body?.scanMusicMuted;
  if (typeof muted !== 'boolean') throw httpError(400, 'The setting is not valid.');
  res.json(setSettings({ scanMusicMuted: muted }));
}));

app.get('/api/catalog', asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  const latest = latestSavedScanMeta();
  res.json({
    ok: true,
    version: 1,
    catalogFile: path.basename(getCatalogPath()),
    counts: getCatalogCounts(),
    roots: listRoots(),
    problems: listProblems().slice(0, 200),
    choices: listChoices(),
    events: listCatalogEvents(60),
    latestScan: latest ? { id: latest.id, rootName: latest.rootName, roots: latest.roots, scannedAt: latest.completedAt || latest.createdAt, trackCount: latest.trackCount } : null,
    acoustic: { enabled: Boolean(findFfmpeg()), method: acousticMethod() },
    decoder: { enabled: Boolean(findFfmpeg()), method: findFfmpeg() ? decoderMethod() : '' },
  });
}));

app.get('/api/catalog/roots', asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  res.json({ roots: listRoots() });
}));

app.post('/api/catalog/roots', asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  assertNoActiveScan();
  if (DEMO_ONLY) {
    throw httpError(403, 'Folder scanning is turned off in this online preview. Run Muzer on your computer to scan your own music.');
  }
  const body = req.body || {};
  const rawList = Array.isArray(body.paths) ? body.paths : Array.isArray(body.roots) ? body.roots.map((root) => (typeof root === 'string' ? root : root?.path)) : body.path !== undefined ? [body.path] : [];
  const rawPaths = rawList.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean);
  if (!rawPaths.length) throw httpError(400, 'Enter the path of the folder that holds the music.');
  if (rawPaths.length > 12) throw httpError(400, 'Choose 12 folders or fewer.');
  const added = [];
  for (const raw of rawPaths) {
    const canonical = await validateMusicRoot(expandPath(raw), { stateDir: STATE_DIR });
    added.push({ path: canonical, name: safeRootName(canonical) });
  }
  const combined = body.replace === true ? added : normalizeRoots([...listRoots(), ...added]);
  const roots = replaceRoots(combined, { save: true });
  res.json({ roots });
}));

app.delete('/api/catalog/roots', asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  assertNoActiveScan();
  if (DEMO_ONLY) {
    throw httpError(403, 'Folder scanning is turned off in this online preview. Run Muzer on your computer to scan your own music.');
  }
  const raw = String(req.body?.path ?? req.query.path ?? '').trim();
  if (!raw) throw httpError(400, 'Choose a folder to remove.');
  const target = canonicalizePath(expandPath(raw));
  const roots = removeRoot(target, { save: true });
  res.json({ roots });
}));

app.post('/api/catalog/open', asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  assertNoActiveScan();
  if (DEMO_ONLY) throw httpError(403, 'Saved catalogs are turned off in this online preview.');
  const scanId = typeof req.body?.scanId === 'string' ? req.body.scanId : '';
  if (scanId) {
    const existing = scans.get(scanId);
    if (existing?.status === 'ready') {
      return res.json({ scanId, result: existing.result, initialAudioState: existing.audioState || null, initialChoices: existing.choices || null });
    }
    if (existing?.status === 'scanning') throw httpError(409, 'A scan is already running. Wait for it to finish, then try again.');
    throw httpError(404, 'That saved scan is no longer available. Open the latest saved catalog instead.');
  }
  const meta = latestSavedScanMeta();
  if (!meta) throw httpError(404, 'No saved catalog was found yet. Scan a folder to create one.');
  const record = await createScanRecordFromSaved(meta);
  if (!record) throw httpError(404, 'The saved catalog could not be restored.');
  res.json({ scanId: record.id, result: record.result, initialAudioState: record.audioState, initialChoices: record.choices });
}));

app.post('/api/scan', demoScanLimit, asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  assertNoActiveScan();
  const id = randomUUID();
  activeScanId = id;
  try {
    const body = req.body || {};
    let rootPath;
    let demo = false;
    let rootsInput = [];

    if (body.demo === true) {
      try {
        const stat = await fsp.stat(DEMO_LIBRARY_DIR);
        if (!stat.isDirectory()) throw new Error('not a folder');
      } catch {
        throw httpError(500, 'The demo library is not available.');
      }
      rootPath = DEMO_LIBRARY_DIR;
      demo = true;
      rootsInput = [{ path: rootPath, name: safeRootName(rootPath) }];
    } else {
      if (DEMO_ONLY) {
        throw httpError(403, 'Folder scanning is turned off in this online preview. Run Muzer on your computer to scan your own music.');
      }
      const rawList = Array.isArray(body.paths) ? body.paths : body.path !== undefined ? [body.path] : [];
      const rawPaths = rawList.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean);
      if (!rawPaths.length) throw httpError(400, 'Enter the path of the folder that holds the music.');
      if (rawPaths.length > 12) throw httpError(400, 'Choose 12 folders or fewer.');
      for (const raw of rawPaths) {
        const canonical = await validateMusicRoot(expandPath(raw), { stateDir: STATE_DIR });
        if (!rootsInput.some((root) => root.path === canonical)) rootsInput.push({ path: canonical, name: safeRootName(canonical) });
      }
      rootsInput = normalizeRoots(rootsInput);
      if (!rootsInput.length) throw httpError(400, 'Enter the path of the folder that holds the music.');
      rootPath = rootsInput[0].path;
    }

    const rootName = rootsInput.length > 1 ? `${rootsInput.length} music folders` : rootsInput[0].name;
    const rootPaths = rootsInput.map((root) => root.path);
    const suggestedOutput = DEMO_ONLY
      ? path.join(DEMO_EXPORTS_DIR, 'clean-copy')
      : await suggestedOutputFor(rootPath, rootName, demo, 'clean', rootPaths);
    const record = {
      id,
      status: 'scanning',
      progress: { phase: 'Starting scan', processed: 0, total: 0, current: '' },
      error: null,
      result: null,
      covers: new Map(),
      tapeCache: new Map(),
      audioCache: new Map(),
      fingerprintCache: new Map(),
      rootPath,
      rootName,
      roots: rootsInput,
      demo,
      suggestedOutput,
      demoOnly: DEMO_ONLY,
      createdAt: Date.now(),
      audioState: null,
      choices: null,
    };
    scans.set(id, record);
    evictScans();

    setImmediate(async () => {
      try {
        const { result, covers } = await scanLibrary({
          roots: rootsInput,
          rootName,
          demo,
          persist: !demo,
          onProgress: (progress) => {
            record.progress = progress;
          },
        });
        const scanResult = { ...result, id, suggestedOutput, demoOnly: DEMO_ONLY };
        record.result = scanResult;
        record.covers = covers;
        await ensureScanCatalog(record, rootsInput, demo);
        record.status = 'ready';
        record.progress = { phase: 'Done', processed: scanResult.tracks.length, total: scanResult.tracks.length, current: '' };
      } catch (error) {
        record.status = 'error';
        record.error = error?.message || 'The scan failed.';
      } finally {
        if (activeScanId === id) activeScanId = null;
      }
    });

    res.status(202).json({ scanId: id });
  } catch (error) {
    if (activeScanId === id) activeScanId = null;
    throw error;
  }
}));

app.get('/api/scans/:id', (req, res, next) => {
  const scan = scans.get(req.params.id);
  if (!scan) return next(httpError(404, 'That scan is no longer available. Scan the folder again.'));
  if (scan.status === 'scanning') {
    return res.json({ status: 'scanning', progress: scan.progress, rootPath: scan.rootPath, rootName: scan.rootName, roots: scan.roots, demo: scan.demo });
  }
  if (scan.status === 'error') return res.json({ status: 'error', error: scan.error });
  return res.json({
    status: 'ready',
    result: scan.result,
    initialAudioState: scan.audioState || null,
    initialChoices: scan.choices || null,
    restoredFromCatalog: Boolean(scan.restored),
  });
});

app.post('/api/scans/:id/preferences', asyncRoute(async (req, res) => {
  await catalogReady;
  catalogOpen = true;
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') throw httpError(404, 'That scan is no longer available. Scan the folder again.');
  const body = req.body || {};
  let state = null;
  try { state = scan.audioState || getAudioState(scan.result); } catch { state = null; }
  const trackById = new Map(scan.result.tracks.map((track) => [track.id, track]));
  const exactGroupByHash = new Map(scan.result.duplicateGroups.map((group) => [group.hash, group]));
  const audioGroupByKey = new Map((state?.groups || []).map((group) => [group.audioKey, group]));
  const acousticGroupByKey = new Map((state?.acousticGroups || []).map((group) => [group.key, group]));
  const saveOne = (kind, key, trackId) => {
    if (!key || typeof key !== 'string') throw httpError(400, 'The saved choice is not valid.');
    if (trackId === null) {
      deleteChoice(kind, key, { save: false });
      return;
    }
    if (typeof trackId !== 'string' || !trackById.has(trackId)) throw httpError(400, 'A selected song is not part of this scan.');
    const track = trackById.get(trackId);
    if (kind === 'exact') {
      const group = exactGroupByHash.get(key);
      if (!group || track.hash !== key || !group.trackIds.includes(trackId)) throw httpError(400, 'That song is not part of this duplicate group.');
    } else if (kind === 'audio') {
      const group = audioGroupByKey.get(key);
      if (!group || !group.trackIds.includes(trackId)) throw httpError(400, 'That song is not part of this Waveforms match.');
    } else if (kind === 'acoustic') {
      const group = acousticGroupByKey.get(key);
      if (!group || !group.trackIds.includes(trackId)) throw httpError(400, 'That song is not part of this sound match.');
    } else {
      throw httpError(400, 'The saved choice is not valid.');
    }
    const absolute = resolveTrackSource(scan.result, track).fullPath;
    setChoice(kind, key, absolute, { save: false });
  };
  const validKinds = ['exact', 'audio', 'acoustic'];
  if (body.kind !== undefined) {
    const validSingle = typeof body.kind === 'string' && validKinds.includes(body.kind)
      && typeof body.key === 'string'
      && Object.prototype.hasOwnProperty.call(body, 'trackId')
      && (body.trackId === null || typeof body.trackId === 'string');
    if (!validSingle) throw httpError(400, 'The saved choice is not valid.');
    saveOne(body.kind, body.key, body.trackId);
  }
  for (const [kind, mapName] of [['exact', 'keeperByHash'], ['audio', 'audioChoices'], ['acoustic', 'acousticChoices']]) {
    const map = body[mapName];
    if (map === undefined) continue;
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw httpError(400, 'The saved choice is not valid.');
    for (const [key, trackId] of Object.entries(map)) {
      if (trackId !== null && typeof trackId !== 'string') throw httpError(400, 'The saved choice is not valid.');
      saveOne(kind, key, trackId);
    }
  }
  try {
    scan.choices = resolveSavedChoices(scan.result, state || getAudioState(scan.result));
  } catch {
    scan.choices = scan.choices || { keeperByHash: {}, audioChoices: {}, acousticChoices: {} };
  }
  saveCatalog();
  res.json({ ok: true, choices: scan.choices });
}));

app.get('/api/scans/:id/audio/:trackId', asyncRoute(async (req, res) => {
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') throw httpError(404, 'That scan is no longer available.');
  const track = scan.result.tracks.find((t) => t.id === req.params.trackId);
  if (!track) throw httpError(404, 'That song was not found.');
  const resolved = resolveTrackSource(scan.result, track);
  const filePath = resolved.fullPath;
  try {
    await assertNoLinksBelow(resolved.rootPath, resolved.localRel, { final: 'file' });
  } catch {
    throw httpError(403, 'That file is outside the scanned folder.');
  }
  const stat = await lstatOrNull(filePath);
  if (!stat || isLinkLikeStat(stat) || !stat.isFile()) throw httpError(404, 'The audio file could not be found.');
  {
    const total = stat.size;
    const type = mimeForExt(extOf(track.filename));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-store');

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!match || (match[1] === '' && match[2] === '')) {
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      let start;
      let end;
      if (match[1] === '') {
        const suffix = Number(match[2]);
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === '' ? total - 1 : Math.min(total - 1, Number(match[2]));
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    } else {
      res.setHeader('Content-Length', String(total));
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    }
  }
}));

app.get('/api/scans/:id/covers/:key', (req, res, next) => {
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') return next(httpError(404, 'That scan is no longer available.'));
  const key = req.params.key;
  if (!/^c[a-f0-9]{16}$/.test(key)) return next(httpError(404, 'Cover not found.'));
  const cover = scan.covers.get(key);
  if (!cover || !COVER_MIME_TYPES.has(cover.format)) return next(httpError(404, 'Cover not found.'));
  res.setHeader('Content-Type', cover.format);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(Buffer.from(cover.data));
});

app.post('/api/scans/:id/tape/:trackId/analyze', demoJobLimit, asyncRoute(async (req, res) => {
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') throw httpError(404, 'That scan is no longer available. Scan the folder again.');
  const track = scan.result.tracks.find((t) => t.id === req.params.trackId);
  if (!track) throw httpError(404, 'That recording was not found in this scan.');
  if (!track.tapeCandidate) throw httpError(400, 'That file does not look like a tape, CD or vinyl/record capture.');
  let verified;
  try {
    verified = await validateTrackSource(scan.result, track, { checkHash: true });
  } catch (error) {
    throw httpError(error.status || 409, error.message || 'The original file changed. Scan the folder again.');
  }
  const filePath = verified.fullPath;

  const options = sanitizeDetectOptions(req.body || {});
  let decoded = scan.tapeCache.get(track.id);
  if (!decoded) {
    const pendingTape = scan.tapePending || new Map();
    scan.tapePending = pendingTape;
    let pending = pendingTape.get(track.id);
    if (!pending) {
      if (DEMO_ONLY) assertJobCapacity(new Map());
      activeTapeDecodes++;
      pending = decodeTape(filePath).then((value) => {
        scan.tapeCache.set(track.id, value);
        while (scan.tapeCache.size > 8) scan.tapeCache.delete(scan.tapeCache.keys().next().value);
        return value;
      }).finally(() => {
        activeTapeDecodes = Math.max(0, activeTapeDecodes - 1);
        pendingTape.delete(track.id);
      });
      pendingTape.set(track.id, pending);
    }
    decoded = await pending;
  }
  // The original recording is only read. The loudness map stays in memory.
  const analysis = detectSegments(decoded, options);
  res.json({
    trackId: track.id,
    ...analysis,
    waveform: decoded.waveform,
    duration: decoded.duration,
    frameSec: decoded.frameSec,
  });
}));

app.get('/api/lookup', asyncRoute(async (req, res) => {
  const result = await lookupTracks({
    q: String(req.query.q || ''),
    title: String(req.query.title || ''),
    artist: String(req.query.artist || ''),
    album: String(req.query.album || ''),
    durationSec: req.query.duration ? Number(req.query.duration) : null,
    manual: req.query.manual === '1' || req.query.manual === 'true',
  });
  res.json(result);
}));

app.post('/api/scans/:id/export', demoJobLimit, asyncRoute(async (req, res) => {
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') throw httpError(404, 'That scan is no longer available. Scan the folder again.');
  const body = req.body || {};
  const entries = Array.isArray(body.entries) ? body.entries : [];
  if (entries.length === 0) throw httpError(400, 'There are no songs selected for export.');
  if (!desktopToken && entries.length > 5000) throw httpError(400, 'Too many songs in one export. Export in smaller batches.');
  const organize = body.organize !== false;

  let outputDir;
  if (DEMO_ONLY) {
    await pruneDemoExports();
    outputDir = await uniqueDirectory(DEMO_EXPORTS_DIR, 'clean-copy', true);
  } else if (typeof body.outputDir === 'string' && body.outputDir.trim()) {
    outputDir = expandPath(body.outputDir);
  } else {
    outputDir = scan.suggestedOutput || await suggestedOutputFor(scan.rootPath, scan.rootName, scan.demo, 'clean', scan.result.rootPaths || [scan.rootPath]);
  }

  outputDir = await validateDestination(outputDir, { roots: scan.result.rootPaths || [scan.rootPath], stateDir: STATE_DIR });

  // Check the destination before starting the job so the user gets an instant answer.
  try {
    const existing = await fsp.readdir(outputDir);
    if (existing.length > 0) throw httpError(409, 'That folder already has files. Choose a new, empty folder.');
  } catch (error) {
    if (error.status) throw error;
    if (error.code === 'ENOTDIR') throw httpError(409, 'That location is a file, not a folder. Choose another path.');
    if (error.code !== 'ENOENT') throw httpError(400, `The output folder cannot be used: ${error.message}`);
  }

  assertJobCapacity(exportJobs);
  const jobId = randomUUID();
  const job = {
    id: jobId,
    scanId: scan.id,
    status: 'running',
    progress: { processed: 0, total: entries.length, current: '' },
    result: null,
    error: null,
    outputDir,
    createdAt: Date.now(),
  };
  exportJobs.set(jobId, job);
  trimJobs(exportJobs);

  setImmediate(async () => {
    try {
      const result = await exportLibrary({
        scan: scan.result,
        covers: scan.covers,
        outputDir,
        organize,
        entries,
        onProgress: (progress) => {
          job.progress = progress;
        },
      });
      let runId = null;
      try {
        const files = await collectReceipt(result.outputDir);
        const run = addRun({
          kind: 'clean-copy',
          outputDir: result.outputDir,
          status: 'completed',
          exportedCount: result.exportedCount,
          failedCount: result.failedCount,
          totalBytes: result.totalBytes,
          organize,
          manifestFile: result.manifestFile || null,
          reportFile: result.reportFile || null,
          sourceRoot: scan.rootPath,
          sourceRoots: scan.result.rootPaths || [scan.rootPath],
          demo: scan.demo,
          files,
        });
        runId = run.id;
        logEvent('export', `Clean copy saved: ${result.exportedCount} file${result.exportedCount === 1 ? '' : 's'}`, result.outputDir);
      } catch (error) {
        logEvent('notice', 'History could not record this clean copy', error?.message || 'Unknown error');
      }
      try {
        for (const warning of (result.warnings || []).slice(0, 12)) logEvent('notice', 'Clean copy note', warning);
      } catch { /* notes never fail an export */ }
      job.result = { ...result, runId };
      job.status = 'done';
      recentExportDirs.add(result.outputDir);
    } catch (error) {
      job.status = 'error';
      job.error = error?.message || 'The export failed.';
      try { logEvent('export', 'Clean copy failed', job.error); } catch { /* ignore */ }
    } finally {
      if (DEMO_ONLY) await pruneDemoExports().catch(() => {});
    }
  });

  res.status(202).json({ jobId });
}));

app.get('/api/export-jobs/:jobId', (req, res, next) => {
  const job = exportJobs.get(req.params.jobId);
  if (!job) return next(httpError(404, 'That export job is no longer available.'));
  if (job.status === 'running') return res.json({ status: 'running', progress: job.progress });
  if (job.status === 'error') return res.json({ status: 'error', error: job.error });
  return res.json({ status: 'done', result: job.result });
});

// ---------- Waveforms: exact decoded-audio comparison ----------
app.post('/api/scans/:id/audio/analyze', demoJobLimit, asyncRoute(async (req, res) => {
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') throw httpError(404, 'That scan is no longer available. Scan the folder again.');
  if (!findFfmpeg()) throw httpError(400, 'FFmpeg is not available, so audio cannot be decoded for comparison.');
  const rawIds = req.body?.trackIds;
  let trackIds = null;
  if (rawIds !== undefined && rawIds !== null) {
    if (!Array.isArray(rawIds)) throw httpError(400, 'The list of songs to check is not valid.');
    trackIds = rawIds.filter((id) => typeof id === 'string');
    if (trackIds.length === 0) throw httpError(400, 'Select at least one song to check.');
    const known = new Set(scan.result.tracks.map((track) => track.id));
    if (trackIds.some((id) => !known.has(id))) throw httpError(400, 'A selected song is not part of this scan.');
    trackIds = [...new Set(trackIds)];
  }
  if ([...audioJobs.values()].some((item) => item.scanId === scan.id && item.status === 'running')) {
    throw httpError(409, 'An audio check is already running for this folder.');
  }
  assertJobCapacity(audioJobs);
  const jobId = randomUUID();
  const job = {
    id: jobId,
    scanId: scan.id,
    status: 'running',
    progress: { processed: 0, total: trackIds ? trackIds.length : scan.result.tracks.length, current: '' },
    result: null,
    error: null,
    createdAt: Date.now(),
  };
  audioJobs.set(jobId, job);
  trimJobs(audioJobs);
  setImmediate(async () => {
    try {
      const result = await analyzeTrackAudio(scan.result, trackIds, {
        onProgress: (progress) => { job.progress = progress; },
        onIssue: (rel, message) => {
          try { logEvent('audio', 'Audio could not be checked', `${rel}: ${message}`); } catch { /* ignore */ }
        },
      });
      job.result = {
        analyzed: result.analyzed,
        failed: result.failed,
        acousticFailed: result.acousticFailed || [],
        state: result.state,
      };
      scan.audioState = result.state;
      try { scan.choices = resolveSavedChoices(scan.result, result.state); } catch { /* keep current choices */ }
      job.status = 'done';
    } catch (error) {
      job.status = 'error';
      job.error = error?.message || 'The audio check failed.';
      try { logEvent('audio', 'Audio check failed', job.error); } catch { /* ignore */ }
    }
  });
  res.status(202).json({ jobId });
}));

app.get('/api/audio-jobs/:jobId', (req, res, next) => {
  const job = audioJobs.get(req.params.jobId);
  if (!job) return next(httpError(404, 'That audio check is no longer available.'));
  if (job.status === 'running') return res.json({ status: 'running', progress: job.progress });
  if (job.status === 'error') return res.json({ status: 'error', error: job.error });
  return res.json({ status: 'done', result: job.result });
});

// ---------- Convert: format changes, including DRM-free M4P ----------
app.post('/api/scans/:id/convert', demoJobLimit, asyncRoute(async (req, res) => {
  const scan = scans.get(req.params.id);
  if (!scan || scan.status !== 'ready') throw httpError(404, 'That scan is no longer available. Scan the folder again.');
  if (!findFfmpeg()) throw httpError(400, 'FFmpeg is not available, so files cannot be converted.');
  const body = req.body || {};
  const formatKey = String(body.format || '');
  const format = CONVERT_FORMATS[formatKey];
  if (!format) throw httpError(400, 'Choose a supported output format.');
  const entries = Array.isArray(body.entries) ? body.entries : [];
  if (entries.length === 0) throw httpError(400, 'Select at least one song to convert.');
  if (!desktopToken && entries.length > 500) throw httpError(400, 'Too many songs in one conversion. Convert in smaller batches.');
  const normalizedEntries = entries.map((entry) => (typeof entry === 'string'
    ? { id: entry }
    : { id: entry?.id, metadata: entry?.metadata && typeof entry.metadata === 'object' ? entry.metadata : {} }));
  if (normalizedEntries.some((entry) => typeof entry.id !== 'string' || !entry.id)) {
    throw httpError(400, 'The list of songs to convert is not valid.');
  }
  if ([...convertJobs.values()].some((item) => item.scanId === scan.id && item.status === 'running')) {
    throw httpError(409, 'A conversion is already running for this folder.');
  }
  assertJobCapacity(convertJobs);

  let outputDir;
  if (DEMO_ONLY) {
    await pruneDemoExports();
    outputDir = await uniqueDirectory(DEMO_EXPORTS_DIR, 'converted', true);
  } else if (typeof body.outputDir === 'string' && body.outputDir.trim()) {
    outputDir = expandPath(body.outputDir);
  } else {
    outputDir = await suggestedOutputFor(scan.rootPath, scan.rootName, scan.demo, 'convert', scan.result.rootPaths || [scan.rootPath]);
  }
  const resolvedOut = await validateDestination(outputDir, { roots: scan.result.rootPaths || [scan.rootPath], stateDir: STATE_DIR });
  try {
    const existing = await fsp.readdir(resolvedOut);
    if (existing.length > 0) throw httpError(409, 'That folder already has files. Choose a new, empty folder.');
  } catch (error) {
    if (error.status) throw error;
    if (error.code === 'ENOTDIR') throw httpError(409, 'That location is a file, not a folder. Choose another path.');
    if (error.code !== 'ENOENT') throw httpError(400, `The output folder cannot be used: ${error.message}`);
  }

  const jobId = randomUUID();
  const job = {
    id: jobId,
    scanId: scan.id,
    status: 'running',
    progress: { processed: 0, total: normalizedEntries.length, current: '' },
    result: null,
    error: null,
    outputDir: resolvedOut,
    createdAt: Date.now(),
  };
  convertJobs.set(jobId, job);
  trimJobs(convertJobs);

  setImmediate(async () => {
    try {
      const result = await convertTracks({
        scan: scan.result,
        covers: scan.covers,
        entries: normalizedEntries,
        formatKey,
        outputDir: resolvedOut,
        onProgress: (progress) => { job.progress = progress; },
      });
      let runId = null;
      try {
        const files = await collectReceipt(result.outputDir);
        const run = addRun({
          kind: 'conversion',
          outputDir: result.outputDir,
          status: 'completed',
          format: formatKey,
          formatLabel: format.label,
          convertedCount: result.convertedCount,
          failedCount: result.failedCount,
          totalBytes: result.totalBytes,
          manifestFile: result.manifestFile || null,
          reportFile: result.reportFile || null,
          sourceRoot: scan.rootPath,
          sourceRoots: scan.result.rootPaths || [scan.rootPath],
          demo: scan.demo,
          files,
        });
        runId = run.id;
        logEvent('convert', `Converted ${result.convertedCount} file${result.convertedCount === 1 ? '' : 's'} to ${format.label}`, result.outputDir + (result.failedCount ? ` · ${result.failedCount} failed` : ''));
      } catch (error) {
        logEvent('notice', 'History could not record this conversion', error?.message || 'Unknown error');
      }
      try {
        for (const warning of (result.warnings || []).slice(0, 12)) logEvent('notice', 'Conversion note', warning);
      } catch { /* notes never fail a conversion */ }
      job.result = { ...result, runId };
      job.status = 'done';
      recentExportDirs.add(result.outputDir);
    } catch (error) {
      job.status = 'error';
      job.error = error?.message || 'The conversion failed.';
      try { logEvent('convert', 'Conversion failed', job.error); } catch { /* ignore */ }
    } finally {
      if (DEMO_ONLY) await pruneDemoExports().catch(() => {});
    }
  });

  res.status(202).json({ jobId });
}));

app.get('/api/convert-jobs/:jobId', (req, res, next) => {
  const job = convertJobs.get(req.params.jobId);
  if (!job) return next(httpError(404, 'That conversion job is no longer available.'));
  if (job.status === 'running') return res.json({ status: 'running', progress: job.progress });
  if (job.status === 'error') return res.json({ status: 'error', error: job.error });
  return res.json({ status: 'done', result: job.result });
});

// ---------- History, receipts and safe undo ----------
app.get('/api/history', (req, res) => {
  const { runs, events } = listHistory();
  res.json({ runs, events, demoOnly: DEMO_ONLY });
});

app.post('/api/history/runs/:id/undo', asyncRoute(async (req, res) => {
  const run = getRun(req.params.id);
  if (!run) throw httpError(404, 'That run was not found in the history.');
  let recoveryDir;
  if (DEMO_ONLY) recoveryDir = path.join(DEMO_EXPORTS_DIR, 'recovered');
  else if (typeof req.body?.recoveryDir === 'string' && req.body.recoveryDir.trim()) recoveryDir = expandPath(req.body.recoveryDir);
  else recoveryDir = path.join(path.dirname(run.outputDir), 'Muzer Recovery');
  let undone;
  try {
    undone = await undoRun(run.id, { recoveryDir });
  } catch (error) {
    if (error.status) throw httpError(error.status, error.message);
    throw error;
  }
  res.json({ ok: true, run: undone, recoveredTo: undone.recoveredTo });
}));

app.post('/api/open-folder', asyncRoute(async (req, res) => {
  if (DEMO_ONLY) throw httpError(403, 'Opening folders is turned off in the online preview.');
  const target = path.resolve(String(req.body?.path || ''));
  const fromHistory = listHistory().runs.some((run) => run.outputDir === target || run.recoveredTo === target);
  if (!recentExportDirs.has(target) && !fromHistory) throw httpError(403, 'That folder was not created by Muzer.');
  try {
    const stat = await lstatOrNull(target);
    if (!stat || isLinkLikeStat(stat) || !stat.isDirectory()) throw new Error('not a directory');
  } catch {
    throw httpError(404, 'That folder no longer exists.');
  }
  const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const outcome = await new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const child = spawn(command, [target], { detached: true, stdio: 'ignore' });
      child.once('error', () => finish({ ok: false }));
      child.once('spawn', () => {
        child.unref();
        finish({ ok: true });
      });
      setTimeout(() => finish({ ok: true }), 900);
    } catch {
      finish({ ok: false });
    }
  });
  if (!outcome.ok) throw httpError(500, 'The folder could not be opened automatically. Open it manually using the path shown.');
  res.json({ ok: true });
}));

function runPicker(command, args, timeout = 300000) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, maxBuffer: 1024 * 64, windowsHide: false }, (error, stdout, stderr) => {
      if (error) {
        if (error.code === 'ENOENT') {
          const notFound = new Error('picker-unavailable');
          notFound.code = 'PICKER_NOT_FOUND';
          return reject(notFound);
        }
        if (error.killed) return resolve(null);
        const message = `${stderr || ''} ${error.message || ''}`;
        if (/user canceled|user cancelled|-128|exit status 1/i.test(message) || error.code === 1) return resolve(null);
        return reject(new Error(message.trim() || 'The folder picker failed.'));
      }
      const value = String(stdout || '').trim().replace(/\r?\n+$/, '');
      resolve(value || null);
    });
  });
}

app.post('/api/pick-folder', asyncRoute(async (req, res) => {
  if (DEMO_ONLY) throw httpError(403, 'Folder scanning is turned off in this online preview.');
  const purpose = String(req.body?.purpose || 'music');
  const prompt = purpose === 'recovery'
    ? 'Choose a recovery folder'
    : purpose === 'output'
      ? 'Choose a folder for the new files'
      : 'Choose the folder that holds the music';
  let picked = null;
  try {
    if (process.platform === 'win32') {
      const script = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = '" + prompt + "'; $f.ShowNewFolderButton = $true; if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $f.SelectedPath }";
      picked = await runPicker('powershell.exe', ['-NoProfile', '-STA', '-Command', script]);
    } else if (process.platform === 'darwin') {
      picked = await runPicker('osascript', ['-e', `POSIX path of (choose folder with prompt "${prompt}")`]);
    } else {
      try {
        picked = await runPicker('zenity', ['--file-selection', '--directory', `--title=${prompt}`]);
      } catch (error) {
        if (error.code !== 'PICKER_NOT_FOUND') throw error;
        picked = await runPicker('kdialog', ['--getexistingdirectory', os.homedir(), '--title', prompt]);
      }
    }
  } catch (error) {
    if (error.code === 'PICKER_NOT_FOUND') {
      throw httpError(400, 'No graphical folder picker is available here. Type or paste the folder path instead.');
    }
    throw httpError(500, 'The folder picker could not be opened. Type or paste the folder path instead.');
  }
  if (!picked) return res.json({ cancelled: true, path: '' });
  res.json({ cancelled: false, path: path.resolve(picked) });
}));

// Unknown API routes return JSON, not the single-page app.
app.use('/api', (req, res, next) => next(httpError(404, 'Not found')));

// License and policy files included in official releases (also available offline in the app).
app.get('/legal-files/:file', (req, res, next) => {
  const file = req.params.file;
  if (!LEGAL_ROOT_FILES.has(file)) return next(httpError(404, 'Not found'));
  fs.readFile(path.join(ROOT, file), (error, data) => {
    if (error) return next(error.code === 'ENOENT' ? httpError(404, 'Not found') : error);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('text/plain; charset=utf-8').send(data);
  });
});
app.use('/legal-files/licenses', express.static(path.join(ROOT, 'licenses'), { index: false, maxAge: '1h' }));
app.use('/legal-files', (req, res, next) => next(httpError(404, 'Not found')));

// Serve the built frontend.
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.setHeader('Cache-Control', 'no-cache');
    fs.readFile(path.join(DIST_DIR, 'index.html'), (error, html) => {
      if (error) return next(error);
      res.type('html').send(html);
    });
  });
} else {
  app.use((req, res) => {
    res.status(503).type('text/plain').send('Muzer frontend is not built yet. Run "npm run build", then restart the server.');
  });
}

// Error handler. Do not expose raw filesystem or internal errors to clients.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status) || (error.type === 'entity.too.large' ? 413 : 500);
  let message = error.message || 'Something went wrong.';
  if (error.type === 'entity.parse.failed') message = 'The request could not be read.';
  else if (error.type === 'entity.too.large') message = 'The request is too large.';
  else if (status >= 500 && error.expose !== true) message = 'Something went wrong inside Muzer. Check the terminal log for details.';
  if (status >= 500) console.error('[Muzer]', error);
  res.status(status).json({ error: message });
});

async function boot() {
  await catalogReady;
  catalogOpen = true;
  if (!DEMO_ONLY) {
    try {
      const meta = latestSavedScanMeta();
      if (meta) await createScanRecordFromSaved(meta);
    } catch (error) {
      console.error('[Muzer] The saved catalog could not be restored:', error?.message || error);
    }
  }
  const listener = app.listen(PORT, HOST, () => {
    if (desktopToken) {
      process.parentPort.postMessage({ port: listener.address().port });
      process.parentPort.on('message', ({ data }) => {
        if (data === 'closing') {
          const busy = Boolean(activeScanId) || [exportJobs, audioJobs, convertJobs]
            .some(jobs => [...jobs.values()].some(job => job.status === 'running'));
          process.parentPort.postMessage({ busy });
        }
      });
      return;
    }
    const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(`Muzer is running at http://${shownHost}:${PORT}${DEMO_ONLY ? ' (online demo mode: only the demo library can be scanned)' : ''}`);
  });
}

boot().catch((error) => {
  console.error('[Muzer] Could not start:', error?.message || error);
  process.exit(1);
});
