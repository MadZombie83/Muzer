#!/usr/bin/env node
// Regression check for the packaged single-file Muzer executable on macOS.
// Usage: node scripts/macos/regression-macos.mjs [path-to-Muzer]
// Uses temporary folders only; the original demo library is never changed.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const expectedPlatform = process.env.MUZER_TEST_PLATFORM || 'darwin';
const exe = path.resolve(process.argv[2] || process.env.MUZER_EXE || path.join(ROOT, 'release', `Muzer-macOS-${process.arch}`));
const DRM_REASON = 'DRM-protected M4P. Use a DRM-free copy for conversion.';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function request(base, pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, options);
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, data, text };
}

function postJson(base, pathname, body = {}) {
  return request(base, pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function startExe(args, env) {
  const child = spawn(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  return { child, getLog: () => log };
}

async function stopProcess(proc) {
  if (!proc?.child || proc.child.exitCode !== null || proc.child.signalCode !== null) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try { proc.child.kill('SIGKILL'); } catch { /* already gone */ }
      finish();
    }, 8000);
    proc.child.once('exit', finish);
    try { proc.child.kill('SIGTERM'); } catch { finish(); }
  });
}

async function waitHealth(base, proc) {
  for (let attempt = 0; attempt < 240; attempt++) {
    if (proc.child.exitCode !== null) throw new Error(`Muzer exited early (${proc.child.exitCode}).\n${proc.getLog()}`);
    try {
      const health = await request(base, '/api/health');
      if (health.status === 200 && health.data?.ok === true) return health.data;
    } catch { /* not listening yet */ }
    await sleep(250);
  }
  throw new Error(`Muzer did not start in time.\n${proc.getLog()}`);
}

async function waitScan(base, scanId) {
  for (let attempt = 0; attempt < 600; attempt++) {
    const state = await request(base, `/api/scans/${scanId}`);
    if (state.data?.status === 'ready') return state.data.result;
    if (state.data?.status === 'error') throw new Error(`Scan failed: ${state.data.error}`);
    await sleep(200);
  }
  throw new Error('Scan did not finish in time.');
}

async function waitJob(base, pathname) {
  for (let attempt = 0; attempt < 1200; attempt++) {
    const job = await request(base, pathname);
    if (job.data?.status === 'done') return job.data.result;
    if (job.data?.status === 'error') throw new Error(`Job failed: ${job.data.error}`);
    await sleep(200);
  }
  throw new Error(`Job ${pathname} did not finish in time.`);
}

async function firstBytes(filePath, count) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(count);
    await handle.read(buffer, 0, count, 0);
    return buffer;
  } finally {
    await handle.close();
  }
}

let running = null;

async function main() {
  assert.ok(fs.existsSync(exe), `Muzer executable not found at ${exe}`);
  const version = execFileSync(exe, ['--version'], { encoding: 'utf8' }).trim();
  assert.match(version, /^Muzer 2\.0\.0$/);
  console.log('ok  --version prints Muzer 2.0.0');

  const help = execFileSync(exe, ['--help'], { encoding: 'utf8' });
  for (const text of ['--demo', '--no-open', '--port', '--version', 'chezburbermerch@gmail.com', 'github.com/MadZombie83/Muzer']) {
    assert.ok(help.includes(text), `--help is missing "${text}"`);
  }
  console.log('ok  --help lists options, the support address and the project link');

  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'muzer-macos-regression-'));
  const cache = path.join(tempRoot, 'cache');
  const state = path.join(tempRoot, 'state');
  try {
    const env = { ...process.env, MUZER_CACHE_DIR: cache, MUZER_STATE_DIR: state, MUZER_NO_OPEN: '1' };
    let port = await freePort();
    let base = `http://127.0.0.1:${port}`;
    running = startExe(['--no-open', '--port', String(port)], env);
    const health = await waitHealth(base, running);
    assert.equal(health.platform, expectedPlatform);
    assert.equal(health.version, '2.0.0');
    for (const key of ['catalog', 'acoustic', 'safeFiles', 'converter', 'tapeTools', 'ffmpegTools', 'waveforms', 'history']) {
      assert.equal(health[key], true, `health did not report ${key}`);
    }
    console.log('ok  packaged executable starts and reports catalog, acoustic, FFmpeg, converter and file protection');

    const appDirName = (await fsp.readdir(cache)).find((name) => name.startsWith('app-'));
    assert.ok(appDirName, 'the unpacked app folder was not found in the cache');
    const appDir = path.join(cache, appDirName);
    const demoDir = path.join(appDir, 'demo-library');
    assert.ok(fs.existsSync(demoDir), 'the bundled demo library was not unpacked');
    const ffmpeg = path.join(appDir, 'bin', 'ffmpeg');
    assert.ok(fs.existsSync(ffmpeg), 'the bundled FFmpeg was not unpacked');
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
    console.log('ok  embedded FFmpeg unpacks and runs');

    const music = path.join(tempRoot, 'Music');
    await fsp.cp(demoDir, music, { recursive: true });

    const firstStart = await postJson(base, '/api/scan', { paths: [music] });
    assert.equal(firstStart.status, 202, `first scan did not start: ${firstStart.text}`);
    const firstScan = await waitScan(base, firstStart.data.scanId);
    assert.equal(firstScan.tracks.length, 27);
    assert.equal(firstScan.stats.reusedFiles, 0);
    console.log('ok  first scan reads 27 files into the SQLite catalog');

    const secondStart = await postJson(base, '/api/scan', { paths: [music] });
    assert.equal(secondStart.status, 202, `second scan did not start: ${secondStart.text}`);
    const secondScan = await waitScan(base, secondStart.data.scanId);
    assert.equal(secondScan.stats.reusedFiles, 27);
    const catalogPath = path.join(state, 'catalog.sqlite3');
    assert.ok(fs.existsSync(catalogPath) && fs.statSync(catalogPath).size >= 4096, 'catalog.sqlite3 was not saved');
    assert.equal((await firstBytes(catalogPath, 16)).toString('utf8'), 'SQLite format 3\0');
    console.log('ok  incremental scan reuses all 27 unchanged files and catalog.sqlite3 is a real SQLite file');

    const audioStart = await postJson(base, `/api/scans/${secondStart.data.scanId}/audio/analyze`, {});
    assert.equal(audioStart.status, 202, `audio analysis did not start: ${audioStart.text}`);
    const audio = await waitJob(base, `/api/audio-jobs/${audioStart.data.jobId}`);
    assert.equal(audio.analyzed, 26);
    assert.equal(audio.failed.length, 1);
    assert.ok(audio.state.acousticGroups.length >= 2, `expected at least 2 acoustic matches, got ${audio.state.acousticGroups.length}`);
    assert.ok(audio.state.acousticGroups.some((group) => Array.isArray(group.trackIds) && group.trackIds.length === 3), 'expected the three-file Take Five remaster match');
    console.log('ok  acoustic recognition decodes 26 files and finds the remaster');

    const freeTrack = secondScan.tracks.find((track) => /01 - Mona Lisa\.m4p$/.test(track.relPath || ''));
    const protectedTrack = secondScan.tracks.find((track) => /02 - You Send Me\.m4p$/.test(track.relPath || ''));
    assert.ok(freeTrack, 'the DRM-free demo M4P was not found in the scan');
    assert.ok(protectedTrack, 'the protected demo M4P was not found in the scan');

    const convertedOut = path.join(tempRoot, 'Converted');
    const convertStart = await postJson(base, `/api/scans/${secondStart.data.scanId}/convert`, {
      format: 'flac',
      outputDir: convertedOut,
      entries: [{ id: freeTrack.id }],
    });
    assert.equal(convertStart.status, 202, `conversion did not start: ${convertStart.text}`);
    const converted = await waitJob(base, `/api/convert-jobs/${convertStart.data.jobId}`);
    assert.equal(converted.convertedCount, 1);
    assert.equal(converted.failedCount, 0);
    const convertedRel = converted.items?.[0]?.to || '';
    const flacPath = path.join(convertedOut, convertedRel);
    assert.match(convertedRel, /\.flac$/i, `the converted receipt did not name a FLAC file: ${JSON.stringify(converted.items)}`);
    assert.ok(fs.existsSync(flacPath), `converted FLAC file was not written at ${flacPath}`);
    assert.equal((await firstBytes(flacPath, 4)).toString('ascii'), 'fLaC');
    assert.ok(fs.existsSync(path.join(convertedOut, '_Muzer-convert-report.csv')), 'conversion report was not written');
    console.log('ok  DRM-free M4P converts to a verified FLAC file with a receipt');

    const protectedOut = path.join(tempRoot, 'Protected');
    const protectedStart = await postJson(base, `/api/scans/${secondStart.data.scanId}/convert`, {
      format: 'flac',
      outputDir: protectedOut,
      entries: [{ id: protectedTrack.id }],
    });
    assert.equal(protectedStart.status, 202, `protected conversion did not start: ${protectedStart.text}`);
    const protectedResult = await waitJob(base, `/api/convert-jobs/${protectedStart.data.jobId}`);
    assert.equal(protectedResult.convertedCount, 0);
    assert.equal(protectedResult.failedCount, 1);
    assert.equal(protectedResult.items[0].error, DRM_REASON);
    const protectedFiles = fs.existsSync(protectedOut) ? fs.readdirSync(protectedOut, { recursive: true }).map(String) : [];
    assert.ok(!protectedFiles.some((name) => name.endsWith('.flac')), 'a protected M4P must not leave an audio file');
    console.log('ok  protected M4P is refused and leaves no audio file');

    const catalog = (await request(base, '/api/catalog')).data;
    assert.equal(catalog.counts.files, 27);
    assert.ok(catalog.counts.fingerprints >= 1, 'fingerprints were not saved in the catalog');
    assert.equal(catalog.latestScan.trackCount, 27);

    const homePage = await request(base, '/');
    assert.equal(homePage.status, 200);
    assert.ok(homePage.text.includes('Muzer'), 'the app page was not served');
    const privacy = await request(base, '/legal-files/PRIVACY.md');
    assert.equal(privacy.status, 200);
    assert.ok(privacy.text.includes('Muzer privacy'));
    const inventory = await request(base, '/legal-files/licenses/NPM-DEPENDENCIES.txt');
    assert.equal(inventory.status, 200);
    assert.ok(inventory.text.length > 100);
    const missingLegal = await request(base, '/legal-files/does-not-exist.txt');
    assert.equal(missingLegal.status, 404);
    console.log('ok  app page, legal files and npm license inventory are served locally');

    await stopProcess(running);
    running = null;
    port = await freePort();
    base = `http://127.0.0.1:${port}`;
    running = startExe(['--no-open', '--port', String(port)], env);
    await waitHealth(base, running);
    const opened = await postJson(base, '/api/catalog/open', {});
    assert.equal(opened.status, 200, `saved catalog did not open: ${opened.text}`);
    assert.equal(opened.data.result.restored, true);
    assert.equal(opened.data.result.tracks.length, 27);
    assert.equal(opened.data.initialAudioState.analyzedCount, 26);
    console.log('ok  saved catalog and acoustic results survive a restart');

    await stopProcess(running);
    running = null;
    const demoEnv = {
      ...process.env,
      MUZER_CACHE_DIR: path.join(tempRoot, 'demo-cache'),
      MUZER_STATE_DIR: path.join(tempRoot, 'demo-state'),
      MUZER_NO_OPEN: '1',
    };
    port = await freePort();
    base = `http://127.0.0.1:${port}`;
    running = startExe(['--demo', '--no-open', '--port', String(port)], demoEnv);
    const demoHealth = await waitHealth(base, running);
    assert.equal(demoHealth.demoOnly, true);
    const demoStart = await postJson(base, '/api/scan', { demo: true });
    assert.equal(demoStart.status, 202, `demo scan did not start: ${demoStart.text}`);
    const demoScan = await waitScan(base, demoStart.data.scanId);
    assert.equal(demoScan.tracks.length, 27);
    console.log('ok  --demo scans the bundled 27-file demo library');
  } finally {
    await stopProcess(running);
    running = null;
    await fsp.rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
  console.log('\nmacOS single-file regression passed.');
}

main().catch((error) => {
  if (running?.getLog) {
    const log = running.getLog().trim();
    if (log) console.error('\nMuzer process log:\n' + log.slice(-4000));
  }
  console.error('\nFAILED:', error?.stack || error);
  process.exitCode = 1;
});
