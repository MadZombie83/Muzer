#!/usr/bin/env node
// Regression check for the packaged Muzer Desktop macOS app inside its DMG.
// Run on macOS: node scripts/macos/test-desktop-macos.mjs [path-to-dmg]
// Uses temporary folders and app profiles only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arch = process.arch;
const dmg = path.resolve(process.argv[2] || process.env.MUZER_DMG || path.join(ROOT, 'release', `Muzer-Desktop-macOS-${arch}.dmg`));
const APP_NAME = 'Muzer Desktop.app';
const EXECUTABLE = 'Muzer Desktop';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function launchPackaged(appPath, profileDir, extraArgs = []) {
  return electron.launch({
    executablePath: path.join(appPath, 'Contents', 'MacOS', EXECUTABLE),
    args: ['--user-data-dir=' + profileDir, '--autoplay-policy=no-user-gesture-required', ...extraArgs],
    cwd: path.dirname(appPath),
    env: cleanEnv(),
    timeout: 60_000,
  });
}

async function apiInPage(page, pathname, options = {}) {
  return page.evaluate(async ({ pathname, options }) => {
    const response = await fetch(pathname, options);
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body, text };
  }, { pathname, options });
}

async function waitJobInPage(page, pathname) {
  for (let attempt = 0; attempt < 1200; attempt++) {
    const job = await apiInPage(page, pathname);
    if (job.body?.status === 'done') return job.body.result;
    if (job.body?.status === 'error') throw new Error(`Job failed: ${job.body.error}`);
    await sleep(200);
  }
  throw new Error(`Job ${pathname} did not finish in time.`);
}

async function waitForOverview(page, timeout = 120_000) {
  await page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' }).waitFor({ timeout });
  const eyebrow = await page.locator('.overview-view .eyebrow').textContent();
  assert.match(eyebrow || '', /27 files/);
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

if (process.platform !== 'darwin') {
  console.error('This check mounts a DMG and launches a macOS app. Run it on macOS.');
  process.exit(1);
}
assert.ok(fs.existsSync(dmg), `Desktop DMG not found at ${dmg}`);

const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'muzer-macos-desktop-'));
const mountDir = path.join(tempRoot, 'mnt');
await fsp.mkdir(mountDir, { recursive: true });
let mounted = false;
let app;
try {
  execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mountDir, dmg], { stdio: 'pipe' });
  mounted = true;
  const mountedApp = path.join(mountDir, APP_NAME);
  assert.ok(fs.existsSync(path.join(mountedApp, 'Contents', 'Info.plist')), 'the app bundle is missing from the DMG');
  const applicationsLink = path.join(mountDir, 'Applications');
  assert.ok(fs.lstatSync(applicationsLink).isSymbolicLink(), 'the Applications shortcut is missing from the DMG');

  const appsDir = path.join(tempRoot, 'Apps');
  await fsp.mkdir(appsDir, { recursive: true });
  const appPath = path.join(appsDir, APP_NAME);
  execFileSync('ditto', [mountedApp, appPath], { stdio: 'pipe' });

  const plist = path.join(appPath, 'Contents', 'Info.plist');
  const readPlist = (key) => execFileSync('plutil', ['-extract', key, 'raw', plist], { encoding: 'utf8' }).trim();
  assert.equal(readPlist('CFBundleShortVersionString'), '2.0.0');
  assert.equal(readPlist('CFBundleIdentifier'), 'com.chezburber.MuzerDesktop');
  assert.equal(readPlist('CFBundleExecutable'), EXECUTABLE);
  assert.equal(readPlist('CFBundleDisplayName'), 'Muzer Desktop');
  const appResources = path.join(appPath, 'Contents', 'Resources');
  assert.ok(!fs.existsSync(path.join(appResources, 'default_app.asar')), 'the Electron demo app must not be packaged');
  assert.ok(fs.existsSync(path.join(appResources, 'app', 'dist', 'index.html')), 'the web app is missing from the bundle');
  assert.ok(fs.statSync(path.join(appResources, 'electron.icns')).size > 50_000, 'the Muzer icon is missing or too small');
  const ffmpeg = path.join(appResources, 'app', 'bin', 'ffmpeg');
  assert.ok(fs.existsSync(ffmpeg), 'the bundled FFmpeg is missing');
  execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });

  const binaryPath = path.join(appPath, 'Contents', 'MacOS', EXECUTABLE);
  const archs = execFileSync('lipo', ['-archs', binaryPath], { encoding: 'utf8' }).trim().split(/\s+/);
  assert.ok(archs.includes(arch === 'x64' ? 'x86_64' : arch), `unexpected app architectures: ${archs.join(' ')}`);
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'pipe' });
  console.log('ok  DMG mounts; the app bundle has the Muzer name, version, icon, embedded FFmpeg, correct architecture and a valid ad-hoc signature');

  const musicDir = path.join(tempRoot, 'Music');
  await fsp.cp(path.join(ROOT, 'demo-library'), musicDir, { recursive: true });
  const profile = path.join(tempRoot, 'profile');

  // Regular mode: window session, local folder scan, sound check, conversion, native catalog.
  app = await launchPackaged(appPath, profile);
  let page = await app.firstWindow({ timeout: 60_000 });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.getByRole('heading', { level: 1, name: /Give every song/ }).waitFor({ timeout: 60_000 });
  const origin = new URL(page.url()).origin;
  const direct = await fetch(`${origin}/api/health`);
  assert.equal(direct.status, 403, 'direct requests to the local service must need the window session');
  const health = await apiInPage(page, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.platform, 'darwin');
  for (const key of ['catalog', 'acoustic', 'converter', 'safeFiles']) assert.equal(health.body[key], true, `health did not report ${key}`);
  console.log('ok  Desktop opens its own window, blocks direct API access (403) and allows the window session');

  await page.getByLabel('Folder path on this computer').fill(musicDir);
  const scanStarted = page.waitForResponse((response) => (
    new URL(response.url()).pathname === '/api/scan' && response.request().method() === 'POST' && response.ok()
  ));
  await page.getByRole('button', { name: 'Scan this folder' }).click();
  const scanBody = await (await scanStarted).json();
  await waitForOverview(page);
  const catalogPath = path.join(profile, 'library-state', 'catalog.sqlite3');
  assert.ok(fs.existsSync(catalogPath), `the native catalog was not saved at ${catalogPath}`);
  assert.equal((await firstBytes(catalogPath, 16)).toString('utf8'), 'SQLite format 3\0');
  const catalog = await apiInPage(page, '/api/catalog');
  assert.equal(catalog.body.counts.files, 27);
  assert.equal(catalog.body.latestScan.trackCount, 27);
  const scanId = scanBody.scanId;
  assert.ok(typeof scanId === 'string' && scanId.length > 0, 'the scan start did not return a scan id');
  console.log('ok  Desktop scans 27 local files into the native SQLite catalog');

  const audioStart = await apiInPage(page, `/api/scans/${scanId}/audio/analyze`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(audioStart.status, 202, `audio analysis did not start: ${audioStart.text}`);
  const audio = await waitJobInPage(page, `/api/audio-jobs/${audioStart.body.jobId}`);
  assert.equal(audio.analyzed, 26);
  assert.equal(audio.failed.length, 1);
  assert.ok(audio.state.acousticGroups.length >= 2, 'expected at least 2 acoustic matches');
  assert.ok(audio.state.acousticGroups.some((group) => Array.isArray(group.trackIds) && group.trackIds.length === 3), 'expected the Take Five remaster match');
  console.log('ok  Desktop decodes audio with its embedded FFmpeg and finds the acoustic remaster');

  const scanState = await apiInPage(page, `/api/scans/${scanId}`);
  const freeTrack = scanState.body.result.tracks.find((track) => /01 - Mona Lisa\.m4p$/.test(track.relPath || ''));
  assert.ok(freeTrack, 'the DRM-free demo M4P was not found');
  const outputDir = path.join(tempRoot, 'Converted');
  const convertStart = await apiInPage(page, `/api/scans/${scanId}/convert`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ format: 'flac', outputDir, entries: [{ id: freeTrack.id }] }),
  });
  assert.equal(convertStart.status, 202, `conversion did not start: ${convertStart.text}`);
  const converted = await waitJobInPage(page, `/api/convert-jobs/${convertStart.body.jobId}`);
  assert.equal(converted.convertedCount, 1);
  assert.equal(converted.failedCount, 0);
  const convertedRel = converted.items?.[0]?.to || '';
  const flacPath = path.join(outputDir, convertedRel);
  assert.match(convertedRel, /\.flac$/i, `the converted receipt did not name a FLAC file: ${JSON.stringify(converted.items)}`);
  assert.ok(fs.existsSync(flacPath), `converted FLAC file was not written at ${flacPath}`);
  assert.equal((await firstBytes(flacPath, 4)).toString('ascii'), 'fLaC');
  const history = await apiInPage(page, '/api/history');
  assert.ok(history.body.runs.some((run) => run.kind === 'conversion' && run.convertedCount === 1), 'the conversion receipt is missing from History');
  console.log('ok  Desktop converts the DRM-free M4P with its embedded FFmpeg and records a receipt');

  await app.close();
  app = undefined;

  // Restart: the saved native catalog and its scan reopen in the window.
  app = await launchPackaged(appPath, profile);
  page = await app.firstWindow({ timeout: 60_000 });
  await page.getByRole('heading', { level: 1, name: /Give every song/ }).waitFor({ timeout: 60_000 });
  await page.locator('.saved-catalog').waitFor({ timeout: 30_000 });
  assert.match((await page.locator('.saved-catalog').textContent()) || '', /27 files/);
  await page.getByRole('button', { name: 'Open saved catalog' }).click();
  await waitForOverview(page, 60_000);
  assert.match((await page.locator('.overview-view .page-header p').textContent()) || '', /Loaded from the saved catalog/);
  assert.deepEqual(pageErrors, [], `the window reported page errors: ${pageErrors.join('; ')}`);
  console.log('ok  Desktop reopens the saved native catalog after a restart');
  await app.close();
  app = undefined;

  // Demo mode: the bundled samples work without a real music folder.
  const demoProfile = path.join(tempRoot, 'profile-demo');
  app = await launchPackaged(appPath, demoProfile, ['--demo']);
  page = await app.firstWindow({ timeout: 60_000 });
  await page.getByRole('heading', { level: 1, name: /Give every song/ }).waitFor({ timeout: 60_000 });
  const demoHealth = await apiInPage(page, '/api/health');
  assert.equal(demoHealth.body.demoOnly, true);
  await page.getByRole('button', { name: /Try the demo library/i }).click();
  await waitForOverview(page);
  assert.match((await page.locator('.overview-view .eyebrow').textContent()) || '', /Demo library/);
  console.log('ok  Desktop --demo scans the bundled 27-file demo library');
  await app.close();
  app = undefined;

  console.log('\nmacOS Desktop regression passed.');
} finally {
  if (app) await app.close().catch(() => {});
  if (mounted) {
    try { execFileSync('hdiutil', ['detach', mountDir, '-quiet'], { stdio: 'ignore' }); } catch { /* best effort */ }
  }
  await fsp.rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
