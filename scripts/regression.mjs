#!/usr/bin/env node
// Regression checks for the SQLite catalog, acoustic recognition, file protection,
// multiple source folders, waveform compatibility, retry logic and Windows assets.
// Uses temporary folders only; the repository's demo library is never changed.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { verifySeaNodeVersions } from './exe/sea-version.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_DIR = path.join(ROOT, 'demo-library');
const ffmpeg = require('ffmpeg-static');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DRM_REASON = 'DRM-protected M4P. Use a DRM-free copy for conversion.';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function startServer(port, stateDir, extraEnv = {}) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      TIDY_DEMO_ONLY: '0',
      MUZER_DEMO_ONLY: '0',
      HOST: '127.0.0.1',
      PORT: String(port),
      MUZER_STATE_DIR: stateDir,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  return { child, getLog: () => log };
}

async function waitForServer(base, server) {
  for (let i = 0; i < 160; i++) {
    if (server.child.exitCode !== null) {
      throw new Error(`Server exited early (${server.child.exitCode}):\n${server.getLog()}`);
    }
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await sleep(120);
  }
  throw new Error(`Server did not start in time:\n${server.getLog()}`);
}

async function stopServer(server) {
  if (!server?.child || server.child.exitCode !== null || server.child.signalCode !== null) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (server.child.exitCode === null && server.child.signalCode === null) {
        try { server.child.kill('SIGKILL'); } catch { /* already gone */ }
      }
      finish();
    }, 4000);
    server.child.once('exit', finish);
    try { server.child.kill('SIGTERM'); } catch { finish(); }
  });
}

async function api(base, pathname, options = {}) {
  const res = await fetch(`${base}${pathname}`, options);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function postJson(base, pathname, body, headers = {}) {
  return api(base, pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function putJson(base, pathname, body, headers = {}) {
  return api(base, pathname, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function rawHttp(port, { method = 'GET', path: requestPath = '/', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: requestPath, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let data = {};
        try { data = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, data, text });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitScanData(base, scanId, headers = {}) {
  for (let i = 0; i < 400; i++) {
    const { data } = await api(base, `/api/scans/${scanId}`, { headers });
    if (data.status === 'ready') return data;
    if (data.status === 'error') throw new Error(`Scan failed: ${data.error}`);
    await sleep(100);
  }
  throw new Error('Scan did not finish in time.');
}

async function runScanData(base, body, headers = {}) {
  const started = await postJson(base, '/api/scan', body, headers);
  assert.equal(started.status, 202, `scan start failed: ${JSON.stringify(started.data)}`);
  return waitScanData(base, started.data.scanId, headers);
}

async function waitJob(base, pathname) {
  for (let i = 0; i < 1200; i++) {
    const { data } = await api(base, pathname);
    if (data.status === 'done') return data.result;
    if (data.status === 'error') throw new Error(`Job failed: ${data.error}`);
    await sleep(120);
  }
  throw new Error(`Job ${pathname} did not finish in time.`);
}

async function runAudioAnalyze(base, scanId, trackIds = null) {
  const started = await postJson(base, `/api/scans/${scanId}/audio/analyze`, trackIds ? { trackIds } : {});
  assert.equal(started.status, 202, `audio analyze start failed: ${JSON.stringify(started.data)}`);
  return waitJob(base, `/api/audio-jobs/${started.data.jobId}`);
}

async function runExport(base, scanId, body) {
  const started = await postJson(base, `/api/scans/${scanId}/export`, body);
  assert.equal(started.status, 202, `export start failed: ${JSON.stringify(started.data)}`);
  return waitJob(base, `/api/export-jobs/${started.data.jobId}`);
}

async function runConversion(base, scanId, body) {
  const started = await postJson(base, `/api/scans/${scanId}/convert`, body);
  assert.equal(started.status, 202, `convert start failed: ${JSON.stringify(started.data)}`);
  return waitJob(base, `/api/convert-jobs/${started.data.jobId}`);
}

const DESKTOP_SHIM_SOURCE = `Object.defineProperty(process, 'parentPort', {
  value: {
    postMessage(message) { process.send?.(message); },
    on() {},
  },
  configurable: true,
});
`;

async function startDesktopServer({ stateDir, token, shimPath }) {
  await fsp.writeFile(shimPath, DESKTOP_SHIM_SOURCE);
  const child = spawn(process.execPath, ['--import', pathToFileURL(shimPath).href, 'server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      TIDY_DEMO_ONLY: '0',
      MUZER_DEMO_ONLY: '0',
      HOST: '127.0.0.1',
      MUZER_ROOT: ROOT,
      MUZER_DESKTOP_TOKEN: token,
      MUZER_STATE_DIR: stateDir,
      MUZER_NATIVE_DB: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  let timer;
  const port = await new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Desktop service did not report a port:\n${log}`)), 15000);
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Desktop service exited early (${code}):\n${log}`)));
    child.on('message', (message) => {
      if (message && typeof message.port === 'number') resolve(message.port);
    });
  });
  clearTimeout(timer);
  return { child, base: `http://127.0.0.1:${port}`, getLog: () => log };
}

async function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  async function walk(current) {
    for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out.push(path.relative(dir, full).split(path.sep).join('/'));
    }
  }
  await walk(dir);
  return out.sort();
}

async function snapshot(dir) {
  const out = {};
  async function walk(current) {
    for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      const stat = await fsp.lstat(full);
      if (stat.isSymbolicLink()) {
        out[rel] = { link: await fsp.readlink(full) };
      } else if (stat.isDirectory()) {
        await walk(full);
      } else if (stat.isFile()) {
        out[rel] = {
          sha256: crypto.createHash('sha256').update(await fsp.readFile(full)).digest('hex'),
          size: stat.size,
          mtimeMs: Math.round(stat.mtimeMs),
        };
      }
    }
  }
  await walk(dir);
  return out;
}

function findTrack(scan, relPath) {
  const track = scan.tracks.find((item) => item.relPath === relPath);
  assert.ok(track, `expected track ${relPath}`);
  return track;
}

let tmpRoot = '';
const servers = [];

try {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'muzer-regression-'));
  const stateDir = path.join(tmpRoot, 'state');

  // ---------- Direct checks: WAVE_FORMAT_EXTENSIBLE and the read retry ----------
  const { decodeForMatch } = await import('../server/waves.mjs');
  const { inspectAudioFile } = await import('../server/scanner.mjs');

  const sixChannel = path.join(tmpRoot, 'six-channel.wav');
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-af', 'pan=5.1|FL=c0|FR=c0|FC=c0|LFE=c0|BL=c0|BR=c0',
    '-ar', '48000', sixChannel,
  ]);
  const six = await decodeForMatch(sixChannel);
  assert.equal(six.channels, 6, 'WAVE_FORMAT_EXTENSIBLE should decode as 6 channels');
  assert.equal(six.rate, 48000);
  assert.ok(six.frames >= 95000 && six.frames <= 97000, `unexpected frames: ${six.frames}`);
  assert.ok(six.peaks.length > 0 && six.peaks.every((peak) => peak >= 0 && peak <= 1));
  console.log('ok  WAVE_FORMAT_EXTENSIBLE multichannel files decode and keep valid peaks');

  const retryFile = path.join(tmpRoot, 'retry.mp3');
  await fsp.copyFile(path.join(DEMO_DIR, 'Jazz Favorites', '01 - Take Five.mp3'), retryFile);
  const retried = await inspectAudioFile(retryFile, 'mp3', {
    retryDelayMs: 5,
    duringRead: async (attempt, filePath) => {
      if (attempt === 0) await fsp.appendFile(filePath, Buffer.from('changed-while-reading'));
    },
  });
  assert.equal(retried.retried, true, 'a file that changes during the first read should be read once more');
  const retryHash = crypto.createHash('sha256').update(await fsp.readFile(retryFile)).digest('hex');
  assert.equal(retried.hash, retryHash, 'the retried read should hash the stable file');
  assert.equal(retried.size, (await fsp.stat(retryFile)).size);
  const twiceFile = path.join(tmpRoot, 'twice.mp3');
  await fsp.copyFile(path.join(DEMO_DIR, 'Jazz Favorites', '01 - Take Five.mp3'), twiceFile);
  await assert.rejects(
    inspectAudioFile(twiceFile, 'mp3', {
      retryDelayMs: 2,
      duringRead: async (attempt, filePath) => { await fsp.appendFile(filePath, Buffer.from(`x${attempt}`)); },
    }),
    /File changed twice while reading/i,
  );
  console.log('ok  scan retries one unstable read and refuses a file that keeps changing');

  const { csvCell } = await import('../server/exporter.mjs');
  const { normalizePictureFormat } = await import('../server/scanner.mjs');
  const { cleanCoverUrl, cleanCatalogLink } = await import('../server/lookup.mjs');
  const { writePublishedTextFile } = await import('../server/safety.mjs');
  assert.equal(normalizePictureFormat('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null, 'SVG cover data must be skipped');
  assert.equal(normalizePictureFormat('image/jpeg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null, 'non-image bytes with an image MIME type must be skipped');
  assert.equal(normalizePictureFormat('image/png', Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg', 'the file signature must decide the cover format');
  assert.equal(normalizePictureFormat('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg');
  assert.equal(normalizePictureFormat('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(normalizePictureFormat('image/webp', Buffer.from('RIFFxxxxWEBPVP8 ', 'ascii')), 'image/webp');
  assert.equal(normalizePictureFormat('image/gif', Buffer.from('GIF89a', 'ascii')), 'image/gif');
  assert.equal(normalizePictureFormat('image/bmp', Buffer.from('BMdata', 'ascii')), null);
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell(' +SUM(A1:A2)'), "' +SUM(A1:A2)");
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell('normal'), 'normal');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(cleanCoverUrl('https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg'), 'https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg');
  assert.equal(cleanCoverUrl('https://evil.example/cover.jpg'), null);
  assert.equal(cleanCoverUrl('http://is1-ssl.mzstatic.com/x.jpg'), null);
  assert.equal(cleanCatalogLink('https://music.apple.com/us/album/x'), 'https://music.apple.com/us/album/x');
  assert.equal(cleanCatalogLink('javascript:alert(1)'), null);
  assert.equal(cleanCatalogLink('https://evil.example/x'), null);
  console.log('ok  cover formats, catalog URLs and CSV cells reject unsafe values');

  const publishDir = path.join(tmpRoot, 'publish-check');
  await fsp.mkdir(publishDir, { recursive: true });
  await writePublishedTextFile(path.join(publishDir, 'report.csv'), 'first');
  assert.equal(await fsp.readFile(path.join(publishDir, 'report.csv'), 'utf8'), 'first');
  await assert.rejects(writePublishedTextFile(path.join(publishDir, 'report.csv'), 'second'), /already exists/i, 'did not overwrite');
  if (process.platform !== 'win32') {
    const linkPath = path.join(publishDir, 'link.txt');
    const linkTarget = path.join(publishDir, 'target.txt');
    await fsp.writeFile(linkTarget, 'safe');
    await fsp.symlink(linkTarget, linkPath);
    await assert.rejects(writePublishedTextFile(linkPath, 'changed'), /already exists/i, 'did not follow a link at the destination');
    assert.equal(await fsp.readFile(linkTarget, 'utf8'), 'safe');
  }
  console.log('ok  report-style text files publish atomically without overwrite or link following');

  // ---------- Local server: catalog, acoustic recognition, saved choices, safety ----------
  const musicA = path.join(tmpRoot, 'Music');
  await fsp.cp(DEMO_DIR, musicA, { recursive: true });
  const musicBefore = await snapshot(musicA);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server1 = startServer(port, stateDir);
  servers.push(server1);
  await waitForServer(base, server1);

  const cspHealth = await fetch(`${base}/api/health`);
  assert.match(cspHealth.headers.get('content-security-policy') || '', /default-src 'self'.*frame-ancestors 'none'/);
  assert.equal(cspHealth.headers.get('x-frame-options'), 'DENY');
  assert.equal(cspHealth.headers.get('x-content-type-options'), 'nosniff');
  const evilHost = await rawHttp(port, { path: '/api/health', headers: { Host: `evil.example:${port}` } });
  assert.equal(evilHost.status, 403, 'foreign Host headers must be refused on the local server');
  const localHost = await rawHttp(port, { path: '/api/health', headers: { Host: `localhost:${port}` } });
  assert.equal(localHost.status, 200, 'localhost Host headers must be accepted');
  const evilOrigin = await rawHttp(port, {
    method: 'PUT', path: '/api/settings',
    headers: { Host: `127.0.0.1:${port}`, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ scanMusicMuted: true }),
  });
  assert.equal(evilOrigin.status, 403, 'foreign Origin headers must be refused for writes');
  const crossSite = await rawHttp(port, {
    method: 'PUT', path: '/api/settings',
    headers: { Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' },
    body: JSON.stringify({ scanMusicMuted: true }),
  });
  assert.equal(crossSite.status, 403, 'cross-site fetch metadata must be refused for writes');
  const otherLoopback = await rawHttp(port, {
    method: 'PUT', path: '/api/settings',
    headers: { Host: `127.0.0.1:${port}`, Origin: 'http://127.0.0.1:5174', 'Content-Type': 'application/json' },
    body: JSON.stringify({ scanMusicMuted: true }),
  });
  assert.equal(otherLoopback.status, 403, 'other local web-server ports must not send writes');
  const devOrigin = await rawHttp(port, {
    method: 'PUT', path: '/api/settings',
    headers: { Host: `127.0.0.1:${port}`, Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
    body: JSON.stringify({ scanMusicMuted: 'bad' }),
  });
  assert.equal(devOrigin.status, 400, 'the local Vite dev origin must still be accepted');

  const lanPort = await freePort();
  const lanBase = `http://127.0.0.1:${lanPort}`;
  const lanStateDir = path.join(tmpRoot, 'state-lan');
  await fsp.mkdir(lanStateDir, { recursive: true });
  const serverLan = startServer(lanPort, lanStateDir, { HOST: '0.0.0.0', MUZER_ALLOWED_HOSTS: 'allowed.example' });
  servers.push(serverLan);
  await waitForServer(lanBase, serverLan);
  const lanEvilHost = await rawHttp(lanPort, { path: '/api/health', headers: { Host: `evil.example:${lanPort}` } });
  assert.equal(lanEvilHost.status, 403, 'foreign Host headers must be refused when listening on all interfaces');
  const lanLocalHost = await rawHttp(lanPort, { path: '/api/health', headers: { Host: `127.0.0.1:${lanPort}` } });
  assert.equal(lanLocalHost.status, 200, 'loopback Host headers must be accepted when listening on all interfaces');
  const lanAllowedHost = await rawHttp(lanPort, { path: '/api/health', headers: { Host: `allowed.example:${lanPort}` } });
  assert.equal(lanAllowedHost.status, 200, 'configured MUZER_ALLOWED_HOSTS names must be accepted');
  const lanCrossPort = await rawHttp(lanPort, {
    method: 'PUT', path: '/api/settings',
    headers: { Host: `allowed.example:${lanPort}`, Origin: 'http://allowed.example:9999', 'Content-Type': 'application/json' },
    body: JSON.stringify({ scanMusicMuted: true }),
  });
  assert.equal(lanCrossPort.status, 403, 'other ports on an allowed host must not send writes');
  const lanSameOrigin = await rawHttp(lanPort, {
    method: 'PUT', path: '/api/settings',
    headers: { Host: `allowed.example:${lanPort}`, Origin: `http://allowed.example:${lanPort}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scanMusicMuted: 'bad' }),
  });
  assert.equal(lanSameOrigin.status, 400, 'same-origin writes on an allowed host must reach validation');
  await stopServer(serverLan);
  console.log('ok  local server checks Host/Origin and sets strict security headers');

  const health = await api(base, '/api/health');
  assert.equal(health.data.catalog, true);
  assert.equal(health.data.acoustic, true);
  assert.equal(health.data.safeFiles, true);
  assert.equal(health.data.catalogVersion, 1);
  assert.equal(health.data.version, '2.0.0');
  for (const [file, needle] of [
    ['LICENSE.txt', /Muzer Source-Available Proprietary License/],
    ['THIRD-PARTY-NOTICES.txt', /DEPENDENCY INVENTORY/],
    ['PRIVACY.md', /Muzer privacy/],
    ['SECURITY.md', /Report a security concern privately/],
    ['SUPPORT.md', /Muzer support/],
  ]) {
    const doc = await fetch(`${base}/legal-files/${file}`);
    assert.equal(doc.status, 200, `legal document should be served: ${file}`);
    assert.match(await doc.text(), needle);
  }
  const inventoryDoc = await fetch(`${base}/legal-files/licenses/NPM-DEPENDENCIES.txt`);
  assert.equal(inventoryDoc.status, 200, 'bundled npm license inventory should be served');
  const badDoc = await fetch(`${base}/legal-files/package.json`);
  assert.equal(badDoc.status, 404, 'only listed legal documents should be served');
  console.log('ok  legal documents are served locally and health reports the package version');

  const first = await runScanData(base, { paths: [musicA] });
  const scanA = first.result;
  assert.equal(scanA.stats.totalFiles, 27);
  assert.equal(scanA.stats.reusedFiles, 0, 'first scan should read every file');
  assert.equal(scanA.stats.scannedFiles, 27);
  assert.equal(scanA.stats.rootsCount, 1);
  assert.equal(scanA.roots.length, 1);
  assert.equal(scanA.rootPath, await fsp.realpath(musicA));
  const takeOrig = findTrack(scanA, 'Jazz Favorites/01 - Take Five.mp3');
  const takeCopy = findTrack(scanA, 'Jazz Favorites - Copy (1)/01 - Take Five.mp3');
  const remaster = findTrack(scanA, 'Unsorted/Take Five (Remastered).mp3');
  const freeM4p = findTrack(scanA, 'iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p');
  const lockedM4p = findTrack(scanA, 'iTunes/Sam Cooke - Portrait of a Legend/02 - You Send Me.m4p');
  assert.equal(takeOrig.localRel, takeOrig.relPath);
  assert.equal(takeOrig.rootName, 'Music');
  const catalog1 = await api(base, '/api/catalog');
  assert.equal(catalog1.data.counts.files, 27);
  assert.equal(catalog1.data.roots.length, 1);
  assert.equal(catalog1.data.latestScan.trackCount, 27);
  assert.ok(fs.existsSync(path.join(stateDir, 'catalog.sqlite3')));
  console.log('ok  first scan saves files, roots and scan metadata to catalog.sqlite3');

  const overlap = await Promise.all([
    postJson(base, '/api/scan', { paths: [musicA] }),
    postJson(base, '/api/scan', { paths: [musicA] }),
  ]);
  assert.deepEqual(overlap.map((item) => item.status).sort((a, b) => a - b), [202, 409], `expected one scan to start and one to be refused: ${JSON.stringify(overlap.map((item) => item.data))}`);
  const acceptedOverlap = overlap.find((item) => item.status === 202);
  const refusedOverlap = overlap.find((item) => item.status === 409);
  assert.match(refusedOverlap.data.error, /already running/i);
  const overlapData = await waitScanData(base, acceptedOverlap.data.scanId);
  assert.equal(overlapData.result.tracks.length, 27);
  const catalogAfterOverlap = await api(base, '/api/catalog');
  assert.equal(catalogAfterOverlap.data.counts.files, 27, 'an overlapping scan must not prune catalog files');
  assert.equal(catalogAfterOverlap.data.latestScan.trackCount, 27);
  console.log('ok  overlapping scans are refused and the catalog keeps all 27 files');

  const audioAll = await runAudioAnalyze(base, scanA.id);
  assert.equal(audioAll.analyzed, 26);
  assert.equal(audioAll.failed.length, 1);
  assert.equal(audioAll.failed[0].trackId, lockedM4p.id);
  assert.equal(audioAll.state.groups.length, 9);
  assert.equal(audioAll.state.fingerprintedCount, 26);
  const acousticGroups = audioAll.state.acousticGroups;
  assert.equal(acousticGroups.length, 2, `expected Take Five and Blue Moon acoustic matches, got ${JSON.stringify(acousticGroups)}`);
  const takeAcoustic = acousticGroups.find((group) => group.trackIds.includes(remaster.id));
  assert.ok(takeAcoustic, 'the remastered Take Five should match the original by sound');
  assert.ok(takeAcoustic.trackIds.includes(takeOrig.id) && takeAcoustic.trackIds.includes(takeCopy.id));
  assert.ok(takeAcoustic.alignment >= 0.35 && takeAcoustic.confidence === 'strong');
  assert.notEqual(audioAll.state.byTrack[takeOrig.id].audioKey, audioAll.state.byTrack[remaster.id].audioKey, 'the remaster has different decoded samples');
  const blueAcoustic = acousticGroups.find((group) => group.trackIds.includes(freeM4p.id));
  assert.ok(blueAcoustic, 'the DRM-free M4P and Blue Moon share the demo recording');
  const wonderful = findTrack(scanA, 'Jazz Favorites/02 What A Wonderful World.mp3');
  assert.ok(!acousticGroups.some((group) => group.trackIds.includes(wonderful.id)), 'unrelated songs must not be grouped by sound');
  const catalog2 = await api(base, '/api/catalog');
  assert.ok(catalog2.data.counts.audioCache > 0 && catalog2.data.counts.fingerprints > 0);
  console.log('ok  acoustic recognition matches remaster/copies, rejects unrelated audio and caches results');

  const takeExactGroup = audioAll.state.groups.find((group) => group.trackIds.includes(takeOrig.id));
  assert.ok(takeExactGroup);
  const badPrefAudio = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'audio', key: 'not-an-audio-key', trackId: takeOrig.id });
  assert.equal(badPrefAudio.status, 400);
  const badPrefAcoustic = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'acoustic', key: 'not-an-acoustic-key', trackId: takeOrig.id });
  assert.equal(badPrefAcoustic.status, 400);
  const badPrefExact = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'exact', key: takeOrig.hash, trackId: remaster.id });
  assert.equal(badPrefExact.status, 400);
  const badPrefMissingTrack = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'acoustic', key: blueAcoustic.key });
  assert.equal(badPrefMissingTrack.status, 400);
  assert.equal((await api(base, '/api/catalog')).data.counts.choices, 0, 'invalid preferences must not create catalog rows');
  const pref1 = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'exact', key: takeOrig.hash, trackId: takeOrig.id });
  assert.equal(pref1.status, 200);
  const pref2 = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'audio', key: takeExactGroup.audioKey, trackId: takeOrig.id });
  assert.equal(pref2.status, 200);
  const pref3 = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'acoustic', key: blueAcoustic.key, trackId: freeM4p.id });
  assert.equal(pref3.status, 200);
  assert.equal(pref3.data.choices.acousticChoices[blueAcoustic.key], freeM4p.id);
  assert.equal(pref3.data.choices.audioChoices[takeExactGroup.audioKey], takeOrig.id);
  assert.equal(pref3.data.choices.keeperByHash[takeOrig.hash], takeOrig.id);
  const prefCleared = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'acoustic', key: blueAcoustic.key, trackId: null });
  assert.equal(prefCleared.status, 200);
  assert.equal(prefCleared.data.choices.acousticChoices[blueAcoustic.key], undefined);
  const pref4 = await postJson(base, `/api/scans/${scanA.id}/preferences`, { kind: 'acoustic', key: blueAcoustic.key, trackId: freeM4p.id });
  assert.equal(pref4.status, 200);
  assert.equal(pref4.data.choices.acousticChoices[blueAcoustic.key], freeM4p.id);
  const catalog3 = await api(base, '/api/catalog');
  assert.ok(catalog3.data.counts.choices >= 3);
  console.log('ok  exact, decoded-audio and acoustic choices are saved in the catalog');

  const protectedOut = path.join(tmpRoot, 'Protected Output');
  const protectedConvert = await runConversion(base, scanA.id, {
    format: 'mp3-320',
    outputDir: protectedOut,
    entries: [{ id: lockedM4p.id, metadata: { ...lockedM4p.tags, cover: { kind: 'keep' } } }],
  });
  assert.equal(protectedConvert.convertedCount, 0);
  assert.equal(protectedConvert.failedCount, 1);
  assert.equal(protectedConvert.items[0].error, DRM_REASON);
  assert.deepEqual(await listFiles(protectedOut), ['_Muzer-convert-report.csv', '_Muzer-manifest.json']);
  console.log('ok  protected M4P is still refused with the exact DRM message');

  const settingsDefault = await api(base, '/api/settings');
  assert.equal(settingsDefault.status, 200);
  assert.deepEqual(settingsDefault.data, { scanMusicMuted: false });
  assert.equal((await putJson(base, '/api/settings', { scanMusicMuted: 'yes' })).status, 400, 'settings must reject non-boolean values');
  const mutedSetting = await putJson(base, '/api/settings', { scanMusicMuted: true });
  assert.equal(mutedSetting.status, 200);
  assert.deepEqual(mutedSetting.data, { scanMusicMuted: true });
  const settingsFile = path.join(stateDir, 'settings.json');
  assert.deepEqual(JSON.parse(await fsp.readFile(settingsFile, 'utf8')), { scanMusicMuted: true });
  console.log('ok  the scan music mute choice is saved in settings.json');

  await stopServer(server1);

  // ---------- Restart: auto restore, incremental scan, saved choices ----------
  const port2 = await freePort();
  const base2 = `http://127.0.0.1:${port2}`;
  const server2 = startServer(port2, stateDir);
  servers.push(server2);
  await waitForServer(base2, server2);

  const settingsAfter = await api(base2, '/api/settings');
  assert.equal(settingsAfter.status, 200);
  assert.deepEqual(settingsAfter.data, { scanMusicMuted: true }, 'the mute choice should survive a classic app restart');
  const unmutedSetting = await putJson(base2, '/api/settings', { scanMusicMuted: false });
  assert.equal(unmutedSetting.status, 200);
  assert.deepEqual(unmutedSetting.data, { scanMusicMuted: false });
  const remutedSetting = await putJson(base2, '/api/settings', { scanMusicMuted: true });
  assert.equal(remutedSetting.status, 200);
  assert.deepEqual(remutedSetting.data, { scanMusicMuted: true });
  console.log('ok  scan music mute choice survives a classic app restart');

  const catalogAfter = await api(base2, '/api/catalog');
  assert.ok(catalogAfter.data.latestScan, 'latest scan should survive a restart');
  assert.equal(catalogAfter.data.counts.files, 27);
  assert.ok(catalogAfter.data.events.some((event) => event.type === 'scan'));

  const opened = await postJson(base2, '/api/catalog/open', {});
  assert.equal(opened.status, 200, `catalog open failed: ${JSON.stringify(opened.data)}`);
  assert.equal(opened.data.result.restored, true);
  assert.equal(opened.data.result.tracks.length, 27);
  assert.ok(opened.data.initialAudioState, 'cached audio state should load with the catalog');
  assert.equal(opened.data.initialAudioState.analyzedCount, 26);
  assert.equal(opened.data.initialAudioState.acousticGroups.length, 2);
  assert.equal(opened.data.initialChoices.keeperByHash[takeOrig.hash], takeOrig.id);
  assert.equal(opened.data.initialChoices.audioChoices[takeExactGroup.audioKey], takeOrig.id);
  assert.equal(opened.data.initialChoices.acousticChoices[blueAcoustic.key], freeM4p.id);
  console.log('ok  server restart restores the catalog, audio results and saved choices');

  const incremental = await runScanData(base2, { paths: [musicA] });
  assert.equal(incremental.result.stats.totalFiles, 27);
  assert.equal(incremental.result.stats.reusedFiles, 27, 'unchanged files should reuse catalog records');
  assert.equal(incremental.result.stats.scannedFiles, 0);
  assert.equal(incremental.result.stats.retriedFiles, 0);
  assert.equal(incremental.result.stats.failedReads, 0);
  assert.ok(incremental.initialAudioState, 'cached audio state should be ready after an incremental scan');
  assert.equal(incremental.initialAudioState.analyzedCount, 26);
  const incTakeOrig = findTrack(incremental.result, 'Jazz Favorites/01 - Take Five.mp3');
  const incFreeM4p = findTrack(incremental.result, 'iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p');
  assert.equal(incTakeOrig.hash, takeOrig.hash);
  assert.equal(incremental.initialChoices.keeperByHash[takeOrig.hash], incTakeOrig.id);
  assert.equal(incremental.initialChoices.acousticChoices[blueAcoustic.key], incFreeM4p.id);
  console.log('ok  incremental scan reuses 27 of 27 unchanged files and keeps saved choices');

  const changedRel = 'Jazz Favorites/03 - Fly Me To The Moon.mp3';
  const changedPath = path.join(musicA, ...changedRel.split('/'));
  const originalStat = await fsp.stat(changedPath);
  await fsp.utimes(changedPath, originalStat.atime, new Date(originalStat.mtimeMs + 5000));
  const partly = await runScanData(base2, { paths: [musicA] });
  assert.equal(partly.result.stats.totalFiles, 27);
  assert.equal(partly.result.stats.reusedFiles, 26, 'only the changed file should be read again');
  assert.equal(partly.result.stats.scannedFiles, 1);
  await fsp.utimes(changedPath, originalStat.atime, originalStat.mtime);
  console.log('ok  a changed file is rescanned while the other 26 records are reused');

  // ---------- Multiple source folders ----------
  const multiA = path.join(tmpRoot, 'Multi A');
  const multiB = path.join(tmpRoot, 'Multi B');
  await fsp.mkdir(path.join(multiA, 'Jazz'), { recursive: true });
  await fsp.mkdir(path.join(multiB, 'Remasters'), { recursive: true });
  await fsp.copyFile(path.join(musicA, 'Jazz Favorites', '01 - Take Five.mp3'), path.join(multiA, 'Jazz', '01 - Take Five.mp3'));
  await fsp.copyFile(path.join(musicA, 'Unsorted', 'Take Five (Remastered).mp3'), path.join(multiB, 'Remasters', '03 - Take Five (Remastered).mp3'));
  const multiBeforeA = await snapshot(multiA);
  const multiBeforeB = await snapshot(multiB);

  const multiScanData = await runScanData(base2, { paths: [multiA, multiB] });
  const multiScan = multiScanData.result;
  assert.equal(multiScan.stats.totalFiles, 2);
  assert.equal(multiScan.stats.rootsCount, 2);
  assert.equal(multiScan.roots.length, 2);
  assert.deepEqual(multiScan.roots.map((root) => root.name).sort(), ['Multi A', 'Multi B']);
  const multiTrackA = findTrack(multiScan, 'Multi A/Jazz/01 - Take Five.mp3');
  const multiTrackB = findTrack(multiScan, 'Multi B/Remasters/03 - Take Five (Remastered).mp3');
  assert.equal(multiTrackA.localRel, 'Jazz/01 - Take Five.mp3');
  assert.equal(multiTrackB.localRel, 'Remasters/03 - Take Five (Remastered).mp3');
  assert.equal(multiTrackA.rootName, 'Multi A');
  assert.equal(multiTrackB.rootName, 'Multi B');
  assert.equal(multiTrackA.rootPath, await fsp.realpath(multiA));
  assert.equal(multiTrackB.rootPath, await fsp.realpath(multiB));
  const rootsAfterMulti = await api(base2, '/api/catalog/roots');
  assert.deepEqual(rootsAfterMulti.data.roots.map((root) => root.name).sort(), ['Multi A', 'Multi B']);
  const multiC = path.join(tmpRoot, 'Multi C');
  await fsp.mkdir(multiC, { recursive: true });
  const addedRoot = await postJson(base2, '/api/catalog/roots', { paths: [multiC] });
  assert.equal(addedRoot.status, 200);
  const catalogWithAddedRoot = await api(base2, '/api/catalog');
  assert.deepEqual(catalogWithAddedRoot.data.latestScan.roots.map((root) => root.name).sort(), ['Multi A', 'Multi B', 'Multi C']);
  assert.equal(catalogWithAddedRoot.data.counts.files, 2);
  const removedEmptyRoot = await api(base2, '/api/catalog/roots', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: multiC }),
  });
  assert.equal(removedEmptyRoot.status, 200);
  const catalogAfterEmptyRemove = await api(base2, '/api/catalog');
  assert.deepEqual(catalogAfterEmptyRemove.data.latestScan.roots.map((root) => root.name).sort(), ['Multi A', 'Multi B']);
  console.log('ok  multiple source folders scan together with root-prefixed display paths');

  const multiAudio = await runAudioAnalyze(base2, multiScan.id);
  assert.equal(multiAudio.analyzed, 2);
  assert.equal(multiAudio.failed.length, 0);
  assert.equal(multiAudio.state.groups.length, 0, 'the two files have different decoded samples');
  assert.equal(multiAudio.state.acousticGroups.length, 1, 'sound recognition should match across the two roots');
  assert.ok(multiAudio.state.acousticGroups[0].trackIds.includes(multiTrackA.id));
  assert.ok(multiAudio.state.acousticGroups[0].trackIds.includes(multiTrackB.id));

  const streamRes = await api(base2, `/api/scans/${multiScan.id}/audio/${multiTrackB.id}`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(streamRes.status, 206);
  const streamBytes = Buffer.from(await (await fetch(`${base2}/api/scans/${multiScan.id}/audio/${multiTrackB.id}`, { headers: { Range: 'bytes=0-99' } })).arrayBuffer());
  assert.equal(streamBytes.length, 100);
  assert.deepEqual(streamBytes, (await fsp.readFile(path.join(multiB, 'Remasters', '03 - Take Five (Remastered).mp3'))).subarray(0, 100));

  const insideMulti = await postJson(base2, `/api/scans/${multiScan.id}/export`, {
    outputDir: path.join(multiB, 'Clean'),
    organize: true,
    entries: [{ id: multiTrackB.id, dirty: false, metadata: { cover: { kind: 'keep' } } }],
  });
  assert.equal(insideMulti.status, 400);
  assert.match(insideMulti.data.error, /outside the music folder/i);

  const multiOut = path.join(tmpRoot, 'Multi Output');
  const multiExport = await runExport(base2, multiScan.id, {
    outputDir: multiOut,
    organize: true,
    entries: [{ id: multiTrackB.id, dirty: false, metadata: { cover: { kind: 'keep' } } }],
  });
  assert.equal(multiExport.exportedCount, 1, `multi-root export failed: ${JSON.stringify(multiExport.warnings)}`);
  assert.equal(multiExport.failedCount, 0);
  assert.deepEqual(await snapshot(multiA), multiBeforeA);
  assert.deepEqual(await snapshot(multiB), multiBeforeB);
  const removedRoot = await api(base2, '/api/catalog/roots', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: multiB }),
  });
  assert.equal(removedRoot.status, 200);
  assert.deepEqual(removedRoot.data.roots.map((root) => root.name), ['Multi A']);
  const catalogAfterRemove = await api(base2, '/api/catalog');
  assert.deepEqual(catalogAfterRemove.data.latestScan.roots.map((root) => root.name), ['Multi A']);
  assert.equal(catalogAfterRemove.data.latestScan.rootName, 'Multi A');
  assert.equal(catalogAfterRemove.data.latestScan.trackCount, 1);
  assert.equal(catalogAfterRemove.data.counts.files, 1);
  const restoredMulti = await postJson(base2, '/api/catalog/open', {});
  assert.equal(restoredMulti.status, 200, `multi-root restore failed: ${JSON.stringify(restoredMulti.data)}`);
  assert.deepEqual(restoredMulti.data.result.roots.map((root) => root.name), ['Multi A']);
  assert.deepEqual(restoredMulti.data.result.tracks.map((track) => track.localRel), ['Jazz/01 - Take Five.mp3']);
  const reopenedMulti = await postJson(base2, '/api/catalog/open', { scanId: restoredMulti.data.scanId });
  assert.equal(reopenedMulti.status, 200);
  const unknownOpen = await postJson(base2, '/api/catalog/open', { scanId: 'missing-scan-id' });
  assert.equal(unknownOpen.status, 404);
  const removedAll = await api(base2, '/api/catalog/roots', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: multiA }),
  });
  assert.equal(removedAll.status, 200);
  assert.deepEqual(removedAll.data.roots, []);
  const catalogEmpty = await api(base2, '/api/catalog');
  assert.equal(catalogEmpty.data.latestScan, null);
  assert.equal(catalogEmpty.data.counts.files, 0);
  assert.equal((await postJson(base2, '/api/catalog/open', {})).status, 404);
  console.log('ok  multi-root streaming, export, root protection and root removal work');

  // ---------- CD and Vinyl/Records captures share the splitting studio ----------
  const mediaRoot = path.join(tmpRoot, 'Media Captures');
  await fsp.mkdir(path.join(mediaRoot, 'CDs'), { recursive: true });
  await fsp.mkdir(path.join(mediaRoot, 'Vinyl'), { recursive: true });
  await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 1 - Side A.mp3'), path.join(mediaRoot, 'CDs', 'CD 1 - Live Mix.mp3'));
  await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 2 - Side A.mp3'), path.join(mediaRoot, 'Vinyl', 'Record 1 - Side A.mp3'));
  const mediaScanData = await runScanData(base2, { paths: [mediaRoot] });
  const mediaScan = mediaScanData.result;
  assert.equal(mediaScan.stats.totalFiles, 2);
  assert.equal(mediaScan.stats.tapeCandidates, 0);
  assert.equal(mediaScan.stats.cdCandidates, 1);
  assert.equal(mediaScan.stats.vinylCandidates, 1);
  const cdCapture = findTrack(mediaScan, 'CDs/CD 1 - Live Mix.mp3');
  const vinylCapture = findTrack(mediaScan, 'Vinyl/Record 1 - Side A.mp3');
  assert.equal(cdCapture.mediaKind, 'cd');
  assert.equal(vinylCapture.mediaKind, 'vinyl');
  assert.equal(cdCapture.tapeCandidate, true);
  assert.equal(vinylCapture.tapeCandidate, true);
  assert.equal(cdCapture.tapeReason, 'CD name');
  assert.equal(vinylCapture.tapeReason, 'Vinyl or record name');
  const cdAnalysis = await postJson(base2, `/api/scans/${mediaScan.id}/tape/${cdCapture.id}/analyze`, { sensitivity: 3, minGap: 1.2 });
  assert.equal(cdAnalysis.status, 200, `CD analyze failed: ${JSON.stringify(cdAnalysis.data)}`);
  assert.ok(cdAnalysis.data.segments.length >= 3, 'expected CD capture to split into songs');
  const vinylAnalysis = await postJson(base2, `/api/scans/${mediaScan.id}/tape/${vinylCapture.id}/analyze`, { sensitivity: 3, minGap: 1.2 });
  assert.equal(vinylAnalysis.status, 200, `vinyl analyze failed: ${JSON.stringify(vinylAnalysis.data)}`);
  assert.ok(vinylAnalysis.data.segments.length >= 3, 'expected vinyl capture to split into songs');
  const cdOut = path.join(tmpRoot, 'CD Output');
  const cdFirst = cdAnalysis.data.segments[0];
  const cdExport = await runExport(base2, mediaScan.id, {
    outputDir: cdOut,
    organize: true,
    entries: [{
      kind: 'tapeSegment',
      sourceTrackId: cdCapture.id,
      start: cdFirst.start,
      end: cdFirst.end,
      cleanup: true,
      metadata: {
        title: 'Live Mix Part 1', artist: 'Demo Artist', albumArtist: 'Demo Artist',
        album: '', year: null, genre: '', trackNumber: 1, trackTotal: 1, cover: { kind: 'keep' },
      },
    }],
  });
  assert.equal(cdExport.exportedCount, 1, `CD segment export failed: ${JSON.stringify(cdExport.warnings)}`);
  assert.deepEqual(await listFiles(cdOut), [
    'Demo Artist/CD recordings/01 - Live Mix Part 1.mp3',
    '_Muzer-manifest.json',
    '_Muzer-report.csv',
  ]);
  const cdReport = await fsp.readFile(path.join(cdOut, '_Muzer-report.csv'), 'utf8');
  assert.match(cdReport, /Split from CD with new tags/);
  assert.match(cdReport, /noise reduced/);

  const vinylOut = path.join(tmpRoot, 'Vinyl Output');
  const vinylFirst = vinylAnalysis.data.segments[0];
  const vinylExport = await runExport(base2, mediaScan.id, {
    outputDir: vinylOut,
    organize: true,
    entries: [{
      kind: 'tapeSegment',
      sourceTrackId: vinylCapture.id,
      start: vinylFirst.start,
      end: vinylFirst.end,
      cleanup: true,
      metadata: {
        title: 'Record Side Part 1', artist: 'Demo Artist', albumArtist: 'Demo Artist',
        album: '', year: null, genre: '', trackNumber: 1, trackTotal: 1, cover: { kind: 'keep' },
      },
    }],
  });
  assert.equal(vinylExport.exportedCount, 1, `vinyl segment export failed: ${JSON.stringify(vinylExport.warnings)}`);
  assert.deepEqual(await listFiles(vinylOut), [
    'Demo Artist/Vinyl recordings/01 - Record Side Part 1.mp3',
    '_Muzer-manifest.json',
    '_Muzer-report.csv',
  ]);
  const vinylReport = await fsp.readFile(path.join(vinylOut, '_Muzer-report.csv'), 'utf8');
  assert.match(vinylReport, /Split from vinyl record with new tags/);
  assert.match(vinylReport, /noise reduced/);

  const mediaAgain = await runScanData(base2, { paths: [mediaRoot] });
  assert.equal(mediaAgain.result.stats.reusedFiles, 2, 'unchanged captures should reuse cached catalog data');
  assert.equal(mediaAgain.result.stats.cdCandidates, 1);
  assert.equal(mediaAgain.result.stats.vinylCandidates, 1);
  assert.equal(mediaAgain.result.stats.tapeCandidates, 0);
  assert.equal(findTrack(mediaAgain.result, 'CDs/CD 1 - Live Mix.mp3').mediaKind, 'cd');
  assert.equal(findTrack(mediaAgain.result, 'Vinyl/Record 1 - Side A.mp3').mediaKind, 'vinyl');
  const reopenedMedia = await postJson(base2, '/api/catalog/open', {});
  assert.equal(reopenedMedia.status, 200, `catalog reopen failed: ${JSON.stringify(reopenedMedia.data)}`);
  const restoredCd = findTrack(reopenedMedia.data.result, 'CDs/CD 1 - Live Mix.mp3');
  const restoredVinyl = findTrack(reopenedMedia.data.result, 'Vinyl/Record 1 - Side A.mp3');
  assert.equal(restoredCd.mediaKind, 'cd');
  assert.equal(restoredVinyl.mediaKind, 'vinyl');
  console.log('ok  CD and Vinyl/Records captures are detected, split, exported with their own fallback album and restored');

  // Root folder names count for media detection; ordinary album/disc/track numbers do not.
  const cdRoot = path.join(tmpRoot, 'CD Rips');
  const vinylRoot = path.join(tmpRoot, 'Vinyl');
  const normalRoot = path.join(tmpRoot, 'Normal Library');
  await fsp.mkdir(cdRoot, { recursive: true });
  await fsp.mkdir(vinylRoot, { recursive: true });
  await fsp.mkdir(path.join(normalRoot, 'Album', 'Disc 2'), { recursive: true });
  await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 1 - Side A.mp3'), path.join(cdRoot, 'Mix 1.mp3'));
  await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 2 - Side A.mp3'), path.join(vinylRoot, 'Side A.mp3'));
  await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 1 - Side A.mp3'), path.join(normalRoot, 'Album', 'Disc 2', '01 - Long Song.mp3'));
  await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 2 - Side A.mp3'), path.join(normalRoot, 'Album', 'Track 45.mp3'));
  const edgeScanData = await runScanData(base2, { paths: [cdRoot, vinylRoot, normalRoot] });
  const edgeScan = edgeScanData.result;
  assert.equal(edgeScan.stats.totalFiles, 4);
  assert.equal(edgeScan.stats.tapeCandidates, 0);
  assert.equal(edgeScan.stats.cdCandidates, 1);
  assert.equal(edgeScan.stats.vinylCandidates, 1);
  const rootCd = findTrack(edgeScan, 'CD Rips/Mix 1.mp3');
  const rootVinyl = findTrack(edgeScan, 'Vinyl/Side A.mp3');
  const discTrack = findTrack(edgeScan, 'Normal Library/Album/Disc 2/01 - Long Song.mp3');
  const track45 = findTrack(edgeScan, 'Normal Library/Album/Track 45.mp3');
  assert.equal(rootCd.mediaKind, 'cd');
  assert.equal(rootCd.tapeReason, 'CD name');
  assert.equal(rootVinyl.mediaKind, 'vinyl');
  assert.equal(rootVinyl.tapeReason, 'Vinyl or record name');
  assert.equal(discTrack.tapeCandidate, false, 'an album Disc 2 folder must not be treated as a CD capture');
  assert.equal(discTrack.mediaKind, '');
  assert.equal(track45.tapeCandidate, false, 'a track number like Track 45 must not be treated as a vinyl capture');
  assert.equal(track45.mediaKind, '');
  console.log('ok  media detection uses root folder names but ignores ordinary Disc 2 and Track 45 names');

  // ---------- Symlink, linked-root, output-link and changed-source protection ----------
  const outsideDir = path.join(tmpRoot, 'Outside');
  await fsp.mkdir(outsideDir, { recursive: true });
  const outsideSong = path.join(outsideDir, 'Outside Song.mp3');
  await fsp.copyFile(path.join(musicA, 'Jazz Favorites', '01 - Take Five.mp3'), outsideSong);
  const safeRoot = path.join(tmpRoot, 'Safe Music');
  await fsp.mkdir(safeRoot, { recursive: true });
  const safeSong = path.join(safeRoot, 'Safe Song.mp3');
  await fsp.copyFile(path.join(musicA, 'Jazz Favorites', '03 - Fly Me To The Moon.mp3'), safeSong);
  let symlinkSupported = true;
  try {
    await fsp.symlink(outsideSong, path.join(safeRoot, 'linked-song.mp3'));
    await fsp.symlink(outsideDir, path.join(safeRoot, 'linked-folder'));
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') symlinkSupported = false;
    else throw error;
  }
  const safeScanData = await runScanData(base2, { paths: [safeRoot] });
  const safeScan = safeScanData.result;
  assert.equal(safeScan.tracks.length, 1, 'linked audio must not be scanned');
  if (symlinkSupported) {
    assert.ok(safeScan.stats.skippedLinks >= 2, `expected skipped links, got ${safeScan.stats.skippedLinks}`);
    assert.ok(safeScan.warnings.some((warning) => /linked item/i.test(warning)));
    const linkRoot = path.join(tmpRoot, 'Linked Root');
    await fsp.symlink(safeRoot, linkRoot);
    const linkedRoot = await postJson(base2, '/api/scan', { paths: [linkRoot] });
    assert.equal(linkedRoot.status, 400);
    assert.match(linkedRoot.data.error, /Linked folders are not allowed/i);
  }
  const safeTrack = safeScan.tracks[0];

  const realOut = path.join(tmpRoot, 'Real Output');
  await fsp.mkdir(realOut, { recursive: true });
  if (symlinkSupported) {
    const linkOut = path.join(tmpRoot, 'Linked Output');
    await fsp.symlink(realOut, linkOut);
    const linkedOut = await postJson(base2, `/api/scans/${safeScan.id}/export`, {
      outputDir: linkOut,
      organize: true,
      entries: [{ id: safeTrack.id, dirty: false, metadata: { cover: { kind: 'keep' } } }],
    });
    assert.equal(linkedOut.status, 400);
    assert.match(linkedOut.data.error, /not a link/i);
    assert.deepEqual(await listFiles(realOut), [], 'a linked output must not receive files');
  }

  const safeBytesBefore = await fsp.readFile(safeSong);
  await fsp.appendFile(safeSong, Buffer.from('changed after scan'));
  const changedOut = path.join(tmpRoot, 'Changed Output');
  const changedExport = await runExport(base2, safeScan.id, {
    outputDir: changedOut,
    organize: true,
    entries: [{ id: safeTrack.id, dirty: false, metadata: { cover: { kind: 'keep' } } }],
  });
  assert.equal(changedExport.exportedCount, 0);
  assert.equal(changedExport.failedCount, 1);
  assert.match(changedExport.items[0].error, /original file changed/i);
  assert.deepEqual(await listFiles(changedOut), ['_Muzer-manifest.json', '_Muzer-report.csv'], 'a changed source must not leave an audio file behind');

  const changedConvertOut = path.join(tmpRoot, 'Changed Convert Output');
  const changedConvert = await runConversion(base2, safeScan.id, {
    format: 'flac',
    outputDir: changedConvertOut,
    entries: [{ id: safeTrack.id, metadata: { cover: { kind: 'keep' } } }],
  });
  assert.equal(changedConvert.convertedCount, 0);
  assert.equal(changedConvert.failedCount, 1);
  assert.match(changedConvert.items[0].error, /original file changed/i);
  assert.deepEqual(await listFiles(changedConvertOut), ['_Muzer-convert-report.csv', '_Muzer-manifest.json']);
  await fsp.writeFile(safeSong, safeBytesBefore);
  console.log('ok  symlinks, linked roots and linked outputs are refused; changed sources abort copy and convert');

  // ---------- A folder named like '..oldrips' must not bypass containment checks ----------
  const dotsRoot = path.join(tmpRoot, 'Dots Music');
  const dotsFolder = path.join(dotsRoot, '..oldrips');
  await fsp.mkdir(dotsFolder, { recursive: true });
  await fsp.copyFile(path.join(musicA, 'Jazz Favorites', '01 - Take Five.mp3'), path.join(dotsRoot, 'Dots Song.mp3'));
  const dotsScan = (await runScanData(base2, { paths: [dotsRoot] })).result;
  const dotsTrack = findTrack(dotsScan, 'Dots Song.mp3');
  const dotsEntry = { id: dotsTrack.id, dirty: false, metadata: { ...dotsTrack.tags, artist: '..oldrips', cover: { kind: 'keep' } } };
  const dotsInsideExport = await postJson(base2, `/api/scans/${dotsScan.id}/export`, {
    outputDir: path.join(dotsFolder, 'Clean'),
    organize: true,
    entries: [dotsEntry],
  });
  assert.equal(dotsInsideExport.status, 400, `export inside a dot-dot-named folder must be refused: ${JSON.stringify(dotsInsideExport.data)}`);
  assert.match(dotsInsideExport.data.error, /outside the music folder/i);
  const dotsInsideConvert = await postJson(base2, `/api/scans/${dotsScan.id}/convert`, {
    format: 'flac',
    outputDir: path.join(dotsFolder, 'Converted'),
    entries: [dotsEntry],
  });
  assert.equal(dotsInsideConvert.status, 400, `convert inside a dot-dot-named folder must be refused: ${JSON.stringify(dotsInsideConvert.data)}`);
  assert.match(dotsInsideConvert.data.error, /outside the music folder/i);
  assert.deepEqual(await listFiles(dotsFolder), [], 'a refused output inside a dot-dot-named folder must stay empty');

  const dotsOut = path.join(tmpRoot, 'Dots Output');
  const dotsExport = await runExport(base2, dotsScan.id, {
    outputDir: dotsOut,
    organize: true,
    entries: [dotsEntry],
  });
  assert.equal(dotsExport.exportedCount, 1, `dot-name export failed: ${JSON.stringify(dotsExport.warnings)}`);
  assert.ok((await listFiles(dotsOut)).some((file) => file.startsWith('..oldrips/')), 'an artist folder named like ..oldrips must work inside the output folder');
  const dotsOutReal = await fsp.realpath(dotsOut);
  const dotsRun = (await api(base2, '/api/history')).data.runs.find((run) => run.kind === 'clean-copy' && run.outputDir && path.resolve(run.outputDir) === dotsOutReal);
  assert.ok(dotsRun, 'expected the dot-name export in the history');
  const dotsRecovery = await postJson(base2, `/api/history/runs/${dotsRun.id}/undo`, {
    recoveryDir: path.join(dotsFolder, 'Recovery'),
  });
  assert.equal(dotsRecovery.status, 400, `recovery inside a dot-dot-named folder must be refused: ${JSON.stringify(dotsRecovery.data)}`);
  assert.match(dotsRecovery.data.error, /outside your music folders/i);
  assert.ok(fs.existsSync(dotsOut), 'a refused recovery folder must leave the output in place');
  console.log('ok  folders named with two leading dots do not bypass source, output or recovery containment');

  // Clean copy of the untouched main library must match every original byte and timestamp.
  assert.deepEqual(await snapshot(musicA), musicBefore, 'original music files changed during the regression run');
  console.log('ok  original music files are byte-for-byte and timestamp untouched');

  await stopServer(server2);

  // ---------- Corrupt catalog recovery ----------
  const corruptState = path.join(tmpRoot, 'Corrupt State');
  await fsp.mkdir(corruptState, { recursive: true });
  await fsp.writeFile(path.join(corruptState, 'catalog.sqlite3'), 'this is not a sqlite catalog');
  const port3 = await freePort();
  const base3 = `http://127.0.0.1:${port3}`;
  const server3 = startServer(port3, corruptState);
  servers.push(server3);
  await waitForServer(base3, server3);
  const corruptHealth = await api(base3, '/api/health');
  assert.equal(corruptHealth.data.catalog, true);
  const corruptedAside = (await fsp.readdir(corruptState)).find((name) => name.startsWith('catalog.sqlite3.corrupt-'));
  assert.ok(corruptedAside, 'a corrupt catalog should be moved aside');
  const freshCatalog = await api(base3, '/api/catalog');
  assert.equal(freshCatalog.data.counts.files, 0);
  assert.equal(freshCatalog.data.latestScan, null);
  await stopServer(server3);
  console.log('ok  a corrupt catalog file is moved aside and a fresh catalog starts');

  // ---------- Saved catalogs from older builds refresh media type on restore ----------
  let DatabaseSync = null;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    // Older Node.js versions do not include node:sqlite.
  }
  if (DatabaseSync) {
    const legacyRoot = path.join(tmpRoot, 'Legacy CD Rips');
    const legacyState = path.join(tmpRoot, 'Legacy State');
    await fsp.mkdir(legacyRoot, { recursive: true });
    await fsp.mkdir(legacyState, { recursive: true });
    await fsp.copyFile(path.join(DEMO_DIR, 'Tapes', 'Tape 1 - Side A.mp3'), path.join(legacyRoot, 'Mix 1.mp3'));
    const port4 = await freePort();
    const base4 = `http://127.0.0.1:${port4}`;
    const server4 = startServer(port4, legacyState);
    servers.push(server4);
    await waitForServer(base4, server4);
    const legacyScan = (await runScanData(base4, { paths: [legacyRoot] })).result;
    assert.equal(findTrack(legacyScan, 'Mix 1.mp3').mediaKind, 'cd');
    await stopServer(server4);
    const db = new DatabaseSync(path.join(legacyState, 'catalog.sqlite3'));
    const row = db.prepare('SELECT path, data FROM files WHERE rel_path = ?').get('Mix 1.mp3');
    assert.ok(row, 'legacy catalog row should exist');
    const oldData = JSON.parse(String(row.data));
    oldData.tapeCandidate = false;
    oldData.tapeReason = '';
    oldData.mediaKind = '';
    db.prepare('UPDATE files SET data = ? WHERE path = ?').run(JSON.stringify(oldData), row.path);
    db.close();
    const port5 = await freePort();
    const base5 = `http://127.0.0.1:${port5}`;
    const server5 = startServer(port5, legacyState);
    servers.push(server5);
    await waitForServer(base5, server5);
    const legacyReopen = await postJson(base5, '/api/catalog/open', {});
    assert.equal(legacyReopen.status, 200, `legacy catalog reopen failed: ${JSON.stringify(legacyReopen.data)}`);
    const restoredLegacy = findTrack(legacyReopen.data.result, 'Mix 1.mp3');
    assert.equal(restoredLegacy.mediaKind, 'cd');
    assert.equal(restoredLegacy.tapeCandidate, true);
    assert.equal(restoredLegacy.tapeReason, 'CD name');
    assert.equal(legacyReopen.data.result.stats.cdCandidates, 1);
    await stopServer(server5);
    console.log('ok  a saved catalog with old media fields refreshes CD/vinyl type when restored');
  } else {
    console.log('skip saved-catalog media refresh check (node:sqlite is not available)');
  }

  // ---------- Muzer Desktop service: session protection, native catalog, local scan ----------
  if (DatabaseSync) {
    const token = crypto.randomBytes(24).toString('hex');
    const auth = { 'X-Muzer-Session': token };
    const desktopState = path.join(tmpRoot, 'Desktop Native State');
    const shimPath = path.join(tmpRoot, 'desktop-parent-port-shim.mjs');
    const desktop1 = await startDesktopServer({ stateDir: desktopState, token, shimPath });
    servers.push(desktop1);

    assert.equal((await fetch(`${desktop1.base}/api/health`)).status, 403, 'desktop service must refuse requests without the session token');
    assert.equal((await fetch(`${desktop1.base}/api/health`, { headers: { 'X-Muzer-Session': 'wrong-token' } })).status, 403, 'desktop service must refuse a wrong session token');
    assert.equal((await postJson(desktop1.base, '/api/scan', { paths: [musicA] })).status, 403, 'desktop service must refuse an unauthenticated local scan');
    const healthRes = await fetch(`${desktop1.base}/api/health`, { headers: auth });
    assert.equal(healthRes.status, 200);
    assert.match(healthRes.headers.get('content-security-policy') || '', /default-src 'self'.*frame-ancestors 'none'/);
    console.log('ok  desktop service session protection refuses untagged or wrong requests and sets the desktop CSP');

    assert.equal((await api(desktop1.base, '/api/settings')).status, 403, 'desktop settings must need the session token');
    assert.equal((await putJson(desktop1.base, '/api/settings', { scanMusicMuted: true })).status, 403, 'desktop settings must refuse unauthenticated writes');
    const desktopSettings = await putJson(desktop1.base, '/api/settings', { scanMusicMuted: true }, auth);
    assert.equal(desktopSettings.status, 200);
    assert.deepEqual(desktopSettings.data, { scanMusicMuted: true });
    assert.deepEqual(JSON.parse(await fsp.readFile(path.join(desktopState, 'settings.json'), 'utf8')), { scanMusicMuted: true });

    const desktopResult = (await runScanData(desktop1.base, { paths: [musicA] }, auth)).result;
    assert.equal(desktopResult.tracks.length, 27);
    assert.equal(desktopResult.stats.scannedFiles, 27);

    if (process.platform !== 'win32') {
      assert.equal((await fsp.stat(desktopState)).mode & 0o077, 0, 'the state folder must not be readable by other users');
      assert.equal((await fsp.stat(path.join(desktopState, 'settings.json'))).mode & 0o077, 0, 'settings.json must be private');
    }
    const nativeCatalog = path.join(desktopState, 'catalog.sqlite3');
    const header = Buffer.alloc(16);
    const headerHandle = await fsp.open(nativeCatalog, 'r');
    try {
      await headerHandle.read(header, 0, 16, 0);
    } finally {
      await headerHandle.close();
    }
    assert.equal(header.toString('utf8'), 'SQLite format 3\u0000', 'desktop catalog must be a real SQLite file');
    if (process.platform !== 'win32') {
      assert.equal((await fsp.stat(nativeCatalog)).mode & 0o077, 0, 'catalog.sqlite3 must be private');
    }
    const direct = new DatabaseSync(nativeCatalog);
    try {
      assert.equal(String(direct.prepare('PRAGMA journal_mode').get().journal_mode).toLowerCase(), 'wal');
      assert.equal(Number(direct.prepare('SELECT count(*) AS n FROM files').get().n), 27);
      assert.equal(Number(direct.prepare('SELECT count(*) AS n FROM roots').get().n), 1);
    } finally {
      direct.close();
    }
    await stopServer(desktop1);

    const nextAuth = { 'X-Muzer-Session': crypto.randomBytes(24).toString('hex') };
    const desktop2 = await startDesktopServer({ stateDir: desktopState, token: nextAuth['X-Muzer-Session'], shimPath });
    servers.push(desktop2);
    assert.equal((await fetch(`${desktop2.base}/api/health`, { headers: auth })).status, 403, 'a restarted desktop service must refuse the previous session token');
    const desktopSettingsAfter = await api(desktop2.base, '/api/settings', { headers: nextAuth });
    assert.equal(desktopSettingsAfter.status, 200);
    assert.deepEqual(desktopSettingsAfter.data, { scanMusicMuted: true }, 'the desktop mute choice should survive a restart');
    console.log('ok  desktop scan music mute choice survives a restart with a new port and session token');
    const reopened = await postJson(desktop2.base, '/api/catalog/open', {}, nextAuth);
    assert.equal(reopened.status, 200, `desktop catalog reopen failed: ${JSON.stringify(reopened.data)}`);
    assert.equal(reopened.data.result.restored, true);
    assert.equal(reopened.data.result.tracks.length, 27);
    await stopServer(desktop2);
    console.log('ok  desktop local scan saves a native SQLite catalog and restores 27 tracks after restart');
  } else {
    console.log('skip desktop native catalog checks (node:sqlite is not available)');
  }

  // ---------- Windows installer and build assets ----------
  const winDir = path.join(ROOT, 'scripts', 'windows');
  for (const file of ['installer.nsi', 'muzer.ico', 'build-windows.cmd', 'build-installer.mjs', 'make-ico.mjs', 'regression-windows.ps1']) {
    assert.ok(fs.existsSync(path.join(winDir, file)), `missing Windows file: ${file}`);
  }
  const ico = await fsp.readFile(path.join(winDir, 'muzer.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1, 'muzer.ico should be an icon file');
  assert.equal(ico.readUInt16LE(4), 7, 'muzer.ico should contain seven sizes');
  const icoSizes = new Set();
  for (let i = 0; i < 7; i++) icoSizes.add(ico[6 + i * 16] === 0 ? 256 : ico[6 + i * 16]);
  assert.deepEqual([...icoSizes].sort((a, b) => a - b), [16, 24, 32, 48, 64, 128, 256]);
  const nsi = await fsp.readFile(path.join(winDir, 'installer.nsi'), 'utf8');
  for (const needle of [
    'Muzer-Setup-Windows-x64.exe', 'Muzer-Windows-x64.exe', '$LOCALAPPDATA\\Programs\\Muzer',
    'Uninstall.exe', 'Muzer Demo.lnk', '--demo', 'RequestExecutionLevel user', 'HKCU',
    'MUI_PAGE_LICENSE', 'LICENSE.txt', 'Chezburber Studios', 'URLInfoAbout', 'URLUpdateInfo',
  ]) assert.ok(nsi.includes(needle), `installer.nsi missing: ${needle}`);
  const cmd = await fsp.readFile(path.join(winDir, 'build-windows.cmd'), 'utf8');
  for (const needle of ['npm ci', 'npm run build', 'scripts\\build-exe.mjs', 'makensis', 'build-installer.mjs']) {
    assert.ok(cmd.includes(needle), `build-windows.cmd missing: ${needle}`);
  }
  const ps1 = await fsp.readFile(path.join(winDir, 'regression-windows.ps1'), 'utf8');
  for (const needle of ['/api/health', '/api/scan', '/api/catalog/open', '/audio/analyze', 'catalog.sqlite3', 'reusedFiles', 'acousticGroups']) {
    assert.ok(ps1.includes(needle), `regression-windows.ps1 missing: ${needle}`);
  }
  const buildExe = await fsp.readFile(path.join(ROOT, 'scripts', 'build-exe.mjs'), 'utf8');
  assert.ok(buildExe.includes('sql-wasm.wasm') && buildExe.includes("'bin/sql-wasm.wasm'"), 'SEA build must include sql-wasm.wasm');
  assert.ok(buildExe.includes('RELEASE_DOCS') && buildExe.includes("'package.json'"), 'SEA build must include release documents and package.json');
  const releaseDocsSource = await fsp.readFile(path.join(ROOT, 'scripts', 'release-docs.mjs'), 'utf8');
  for (const doc of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', 'PRIVACY.md', 'SECURITY.md', 'SUPPORT.md']) {
    assert.ok(releaseDocsSource.includes(`'${doc}'`), `release document list must include ${doc}`);
  }
  assert.ok(buildExe.includes('`licenses/${rel}`') && buildExe.includes("path.join(ROOT, 'licenses')"), 'SEA build must include third-party license files');
  const entrySource = await fsp.readFile(path.join(ROOT, 'scripts', 'exe', 'entry.mjs'), 'utf8');
  for (const needle of ['--version', '--help', '__MUZER_VERSION__', 'github.com/MadZombie83/Muzer']) {
    assert.ok(entrySource.includes(needle), `executable launcher missing: ${needle}`);
  }
  for (const doc of ['PRIVACY.md', 'LICENSE.txt', 'THIRD-PARTY-NOTICES.txt']) {
    assert.ok(fs.existsSync(path.join(ROOT, doc)), `missing release document: ${doc}`);
  }
  assert.throws(
    () => verifySeaNodeVersions({ targetNodeVersion: 'v24.22.1', builderPath: 'host-node', builderVersion: 'v26.13.0' }),
    /SEA blob must be made by Node v24\.22\.1/,
    'SEA build must reject a builder Node that differs from the target runtime',
  );
  verifySeaNodeVersions({ targetNodeVersion: 'v24.22.1', builderPath: 'host-node', builderVersion: 'v24.22.1' });
  assert.throws(
    () => verifySeaNodeVersions({ targetNodeVersion: '', builderPath: 'host-node', builderVersion: 'v24.22.1' }),
    /pass --node-version/,
    'SEA cross-build must require the target Node version',
  );
  console.log('ok  SEA cross-build rejects a mismatched Node builder version');
  const licenseCheck = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-license-inventory.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(licenseCheck.status, 0, `license inventory check failed:\n${licenseCheck.stdout}\n${licenseCheck.stderr}`);
  console.log('ok  license inventory matches production dependencies and copied license files');
  const nsisVersion = spawnSync('makensis', ['-VERSION'], { encoding: 'utf8' });
  if (nsisVersion.status === 0) {
    const fakeApp = path.join(tmpRoot, 'FakeApp.exe');
    await fsp.writeFile(fakeApp, 'MZ fake windows payload for installer compile check');
    const setupOut = path.join(tmpRoot, 'TestSetup.exe');
    const compiled = spawnSync(process.execPath, [
      path.join(winDir, 'build-installer.mjs'), '--app', fakeApp, '--out', setupOut,
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(compiled.status, 0, `installer compile failed:\n${compiled.stdout}\n${compiled.stderr}`);
    assert.ok(fs.statSync(setupOut).size > 10000, 'compiled installer should not be empty');
    console.log('ok  NSIS installer compiles with the seven-size icon and uninstall registration');
  } else {
    console.log('skip NSIS compile check (makensis is not installed on this machine)');
  }
  console.log('ok  Windows installer scripts, icon, PowerShell regression and SEA wasm asset are present');

  console.log('\nRegression test passed.');
} catch (error) {
  console.error('\nRegression test failed:', error?.stack || error);
  for (const server of servers) {
    if (server?.getLog()?.trim()) console.error(`--- server log ---\n${server.getLog().trim()}`);
  }
  process.exitCode = 1;
} finally {
  for (const server of servers) await stopServer(server);
  if (tmpRoot) await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}
