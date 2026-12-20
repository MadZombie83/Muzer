#!/usr/bin/env node
// End-to-end backend check for Muzer.
// Uses a temporary copy of the demo library, so originals in the repo are never touched.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFile } from 'music-metadata';
import ffmpegStatic from 'ffmpeg-static';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_DIR = path.join(ROOT, 'demo-library');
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

function startServer(port, env = {}) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: { ...process.env, TIDY_DEMO_ONLY: '0', HOST: '127.0.0.1', PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  return { child, getLog: () => log };
}

async function waitForServer(base, server) {
  for (let i = 0; i < 80; i++) {
    if (server.child.exitCode !== null) {
      throw new Error(`Server exited early (${server.child.exitCode}):\n${server.getLog()}`);
    }
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await sleep(150);
  }
  throw new Error(`Server did not start in time:\n${server.getLog()}`);
}

async function api(base, pathname, options = {}) {
  const res = await fetch(`${base}${pathname}`, options);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function postJson(base, pathname, body) {
  return api(base, pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function waitScan(base, scanId) {
  for (let i = 0; i < 200; i++) {
    const { data } = await api(base, `/api/scans/${scanId}`);
    if (data.status === 'ready') return data.result;
    if (data.status === 'error') throw new Error(`Scan failed: ${data.error}`);
    await sleep(100);
  }
  throw new Error('Scan did not finish in time.');
}

async function runScan(base, body) {
  const started = await postJson(base, '/api/scan', body);
  assert.equal(started.status, 202, `scan start failed: ${JSON.stringify(started.data)}`);
  return waitScan(base, started.data.scanId);
}

async function runExport(base, scanId, body) {
  const started = await postJson(base, `/api/scans/${scanId}/export`, body);
  assert.equal(started.status, 202, `export start failed: ${JSON.stringify(started.data)}`);
  for (let i = 0; i < 400; i++) {
    const { data } = await api(base, `/api/export-jobs/${started.data.jobId}`);
    if (data.status === 'done') return data.result;
    if (data.status === 'error') throw new Error(`Export failed: ${data.error}`);
    await sleep(100);
  }
  throw new Error('Export did not finish in time.');
}

async function waitJob(base, pathname) {
  for (let i = 0; i < 600; i++) {
    const { data } = await api(base, pathname);
    if (data.status === 'done') return data.result;
    if (data.status === 'error') throw new Error(`Job failed: ${data.error}`);
    await sleep(120);
  }
  throw new Error(`Job ${pathname} did not finish in time.`);
}

async function runAudioAnalyze(base, scanId, trackIds) {
  const started = await postJson(base, `/api/scans/${scanId}/audio/analyze`, trackIds ? { trackIds } : {});
  assert.equal(started.status, 202, `audio analyze start failed: ${JSON.stringify(started.data)}`);
  return waitJob(base, `/api/audio-jobs/${started.data.jobId}`);
}

async function runConversion(base, scanId, body) {
  const started = await postJson(base, `/api/scans/${scanId}/convert`, body);
  assert.equal(started.status, 202, `convert start failed: ${JSON.stringify(started.data)}`);
  return waitJob(base, `/api/convert-jobs/${started.data.jobId}`);
}

async function manifest(dir) {
  const out = {};
  const walk = async (current) => {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const rel = path.relative(dir, full).split(path.sep).join('/');
        out[rel] = crypto.createHash('sha256').update(await fsp.readFile(full)).digest('hex');
      }
    }
  };
  await walk(dir);
  return out;
}

async function listFiles(dir, suffix) {
  const out = [];
  const walk = async (current) => {
    for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (!suffix || full.toLowerCase().endsWith(suffix)) out.push(path.relative(dir, full).split(path.sep).join('/'));
    }
  };
  await walk(dir);
  return out.sort();
}

function keeperEntries(scan) {
  const byId = new Map(scan.tracks.map((track) => [track.id, track]));

  // Seven fixes that mirror the full tidy-up: fill missing details and repair unclear ones.
  const fixes = {
    'Jazz Favorites/01 - Take Five.mp3': { album: 'Jazz Favorites' },
    'Jazz Favorites/02 What A Wonderful World.mp3': {
      title: 'What a Wonderful World',
      artist: 'Louis Armstrong',
      album: 'What a Wonderful World',
      year: 1967,
      genre: 'Jazz',
      trackNumber: 1,
      trackTotal: 11,
    },
    'Jazz Favorites/03 - Fly Me To The Moon.mp3': { title: 'Fly Me to the Moon', artist: 'Frank Sinatra', trackNumber: 3, trackTotal: 10 },
    'Oldies/02 - Unchained Melody.mp3': { artist: 'The Righteous Brothers', trackNumber: 2, trackTotal: 6 },
    'Oldies/06 - Smoke Gets In Your Eyes.mp3': { trackNumber: 6 },
    'Unsorted/Bob Dylan - Like A Rolling Stone.mp3': {
      title: 'Like a Rolling Stone',
      artist: 'Bob Dylan',
      album: 'Highway 61 Revisited',
      year: 1965,
      genre: 'Rock',
      trackNumber: 1,
      trackTotal: 9,
    },
    'Unsorted/Chuck Berry - Johnny B. Goode.mp3': {
      title: 'Johnny B. Goode',
      artist: 'Chuck Berry',
      album: 'Chess Pieces: The Very Best of Chess Records',
      year: 1955,
      genre: 'Blues',
      trackNumber: 18,
      trackTotal: 26,
    },
  };

  // Keepers follow the scan recommendation, except that the three fixed files above
  // are pinned as keepers so the test always exercises tag writing.
  const skip = new Set();
  for (const group of scan.duplicateGroups) {
    const pinned = group.trackIds.find((id) => Object.hasOwn(fixes, byId.get(id)?.relPath || ''));
    const keeperId = pinned || group.keeperId;
    for (const id of group.trackIds) if (id !== keeperId) skip.add(id);
  }
  const keepers = scan.tracks.filter((track) => !skip.has(track.id));
  assert.equal(keepers.length, 18, 'expected 14 regular songs, 2 M4P files plus 2 tape recordings as keepers');

  const entries = keepers.map((track) => {
    const t = track.tags;
    const g = track.guessed;
    const base = {
      title: t.title || g.title || '',
      artist: t.artist || g.artist || '',
      albumArtist: t.albumArtist || '',
      album: t.album || g.album || '',
      year: t.year || g.year || null,
      genre: t.genre || g.genre || '',
      trackNumber: t.trackNumber || g.trackNumber || null,
      trackTotal: t.trackTotal || g.trackTotal || null,
      discNumber: t.discNumber || null,
      discTotal: t.discTotal || null,
      cover: { kind: 'keep' },
    };
    const fix = fixes[track.relPath];
    return { id: track.id, dirty: Boolean(fix), metadata: { ...base, ...(fix || {}) } };
  });
  assert.equal(entries.filter((e) => e.dirty).length, 7, 'expected 7 fixed songs');
  return { entries, entriesById: new Map(entries.map((entry) => [byId.get(entry.id).relPath, entry])) };
}

let tmpRoot = '';
let primary = null;
let demoServer = null;

try {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'muzer-smoke-'));
  const musicDir = path.join(tmpRoot, 'Music');
  const outDir = path.join(tmpRoot, 'Music - Clean Copy');
  const keepNamesDir = path.join(tmpRoot, 'Keep Names Copy');
  await fsp.cp(DEMO_DIR, musicDir, { recursive: true });
  const before = await manifest(musicDir);

  // ---------- Local mode ----------
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  primary = startServer(port, { MUZER_STATE_DIR: path.join(tmpRoot, 'state') });
  await waitForServer(base, primary);

  const health = await api(base, '/api/health');
  assert.equal(health.data.ok, true);
  assert.equal(health.data.demoOnly, false);
  assert.equal(health.data.tapeTools, true, 'expected the bundled FFmpeg to be available');
  assert.equal(health.data.ffmpegTools, true);
  assert.equal(health.data.waveforms, true);
  assert.equal(health.data.converter, true);
  assert.equal(health.data.history, true);
  assert.equal(health.data.version, '2.0.0');
  const legalLicense = await fetch(`${base}/legal-files/LICENSE.txt`);
  assert.equal(legalLicense.status, 200);
  assert.match(await legalLicense.text(), /Muzer Source-Available Proprietary License/);
  const legalPrivacy = await fetch(`${base}/legal-files/PRIVACY.md`);
  assert.equal(legalPrivacy.status, 200);
  assert.match(await legalPrivacy.text(), /Muzer privacy/);
  const blockedLegal = await fetch(`${base}/legal-files/package.json`);
  assert.equal(blockedLegal.status, 404, 'legal file route must only serve listed documents');
  const missingLicenseFile = await fetch(`${base}/legal-files/licenses/no-such-file.txt`);
  assert.equal(missingLicenseFile.status, 404, 'missing license files must not fall through to the app shell');
  const helpShell = await fetch(`${base}/help`);
  assert.equal(helpShell.status, 200);
  assert.match(await helpShell.text(), /<div id="root">/);
  console.log('ok  server starts in local mode with tape tools and serves legal documents');

  const missing = await postJson(base, '/api/scan', { path: path.join(musicDir, 'does-not-exist') });
  assert.equal(missing.status, 400);
  const emptyLookup = await api(base, '/api/lookup?q=');
  assert.equal(emptyLookup.status, 400);

  const scan = await runScan(base, { path: musicDir });
  assert.deepEqual(
    {
      totalFiles: scan.stats.totalFiles,
      uniqueFiles: scan.stats.uniqueFiles,
      duplicateFiles: scan.stats.duplicateFiles,
      exactGroups: scan.stats.exactGroups,
      similarGroups: scan.stats.similarGroups,
      duplicateFolderGroups: scan.stats.duplicateFolderGroups,
      tapeCandidates: scan.stats.tapeCandidates,
      drmProtected: scan.stats.drmProtected,
    },
    { totalFiles: 27, uniqueFiles: 18, duplicateFiles: 9, exactGroups: 9, similarGroups: 1, duplicateFolderGroups: 2, tapeCandidates: 2, drmProtected: 1 },
  );
  const freeM4p = scan.tracks.find((track) => track.relPath === 'iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p');
  const lockedM4p = scan.tracks.find((track) => track.relPath === 'iTunes/Sam Cooke - Portrait of a Legend/02 - You Send Me.m4p');
  assert.ok(freeM4p && lockedM4p, 'expected both demo M4P files to be scanned');
  assert.equal(freeM4p.ext, 'm4p');
  assert.equal(freeM4p.format, 'M4P');
  assert.equal(freeM4p.drmProtected, false, 'DRM-free M4P should be marked convertible');
  assert.equal(freeM4p.writable, false, 'M4P files are never retagged in place');
  assert.equal(lockedM4p.drmProtected, true, 'simulated protected M4P should be detected');
  assert.match(lockedM4p.drmReason, /DRM-protected M4P\. Use a DRM-free copy for conversion\./);
  assert.equal(lockedM4p.tags.title, 'You Send Me');
  assert.ok(freeM4p.duration > 19 && freeM4p.duration < 21, 'expected the M4P duration to be read');
  assert.equal(freeM4p.hasCover, true, 'DRM-free demo M4P should carry cover art');
  assert.equal(lockedM4p.hasCover, true, 'protected demo M4P should carry cover art too');
  const folderNames = scan.duplicateFolders.map((group) => group.keeperFolder).sort();
  assert.deepEqual(folderNames, ['Jazz Favorites', 'Oldies']);
  assert.equal(scan.similarGroups[0].variants.length, 2);
  const tape1 = scan.tracks.find((track) => track.relPath === 'Tapes/Tape 1 - Side A.mp3');
  const tape2 = scan.tracks.find((track) => track.relPath === 'Tapes/Tape 2 - Side A.mp3');
  assert.ok(tape1?.tapeCandidate && tape2?.tapeCandidate, 'expected both demo tapes to be detected');
  assert.equal(tape1.channels, 1);
  assert.ok(tape1.duration > 80 && tape2.duration > 60);
  console.log('ok  scan finds copies, similar songs, duplicate folders and tape recordings');

  // ---------- Tape analysis ----------
  const tape1Analysis = await postJson(base, `/api/scans/${scan.id}/tape/${tape1.id}/analyze`, { sensitivity: 3, minGap: 1.2 });
  assert.equal(tape1Analysis.status, 200, `tape analyze failed: ${JSON.stringify(tape1Analysis.data)}`);
  assert.equal(tape1Analysis.data.segments.length, 4, 'expected 4 songs on Tape 1');
  assert.ok(tape1Analysis.data.waveform.length > 100, 'expected waveform bars');
  assert.ok(tape1Analysis.data.contrastDb > 10, 'expected clear contrast between music and hiss');
  for (const seg of tape1Analysis.data.segments) {
    assert.ok(seg.start >= 0 && seg.end > seg.start && seg.end <= tape1Analysis.data.duration + 0.01);
    assert.ok(seg.duration > 10);
  }
  assert.ok(tape1Analysis.data.segments[0].start < 2 && tape1Analysis.data.segments[0].end > 23);
  const tape2Analysis = await postJson(base, `/api/scans/${scan.id}/tape/${tape2.id}/analyze`, { sensitivity: 3, minGap: 1.2 });
  assert.equal(tape2Analysis.status, 200);
  assert.equal(tape2Analysis.data.segments.length, 3, 'expected 3 songs on Tape 2');
  const narrow = await postJson(base, `/api/scans/${scan.id}/tape/${tape1.id}/analyze`, { sensitivity: 3, minGap: 3 });
  assert.equal(narrow.status, 200);
  assert.equal(narrow.data.segments.length, 1, 'a 3 second minimum gap should ignore the 2.4 second gaps');
  const notTape = await postJson(base, `/api/scans/${scan.id}/tape/${scan.tracks.find((track) => track.relPath === 'Jazz Favorites/01 - Take Five.mp3').id}/analyze`, {});
  assert.equal(notTape.status, 400);
  console.log('ok  tape analysis finds the quiet gaps and returns a waveform');

  const { entries: regularEntries, entriesById } = keeperEntries(scan);
  const entries = regularEntries.filter((entry) => entry.id !== tape1.id && entry.id !== tape2.id);
  assert.equal(entries.length, 16, 'expected 14 regular songs plus 2 M4P files');
  const cutFromTape = (track, analysis, names, album, cleanupIndex = -1) =>
    analysis.segments.map((segment, index) => ({
      kind: 'tapeSegment',
      sourceTrackId: track.id,
      start: segment.start,
      end: segment.end,
      cleanup: index === cleanupIndex,
      metadata: {
        title: names[index][0],
        artist: names[index][1],
        albumArtist: names[index][1],
        album,
        year: null,
        genre: 'Oldies',
        trackNumber: index + 1,
        trackTotal: analysis.segments.length,
        discNumber: null,
        discTotal: null,
        cover: { kind: 'keep' },
      },
    }));
  const tapeEntries = [
    ...cutFromTape(tape1, tape1Analysis.data, [
      ['Take Five', 'The Dave Brubeck Quartet'],
      ['Blue Moon', 'Demo Singer'],
      ['Unchained Melody', 'The Righteous Brothers'],
      ['Johnny B. Goode', 'Chuck Berry'],
    ], 'Tape 1'),
    ...cutFromTape(tape2, tape2Analysis.data, [
      ['What a Wonderful World', 'Louis Armstrong'],
      ['Only You', 'The Platters'],
      ['Like a Rolling Stone', 'Bob Dylan'],
    ], 'Tape 2', 0),
  ];
  assert.equal(tapeEntries.length, 7);
  entries.push(...tapeEntries);
  assert.equal(entries.length, 23);

  // Refuse an output folder that already has files.
  await fsp.mkdir(outDir, { recursive: true });
  await fsp.writeFile(path.join(outDir, 'existing.txt'), 'do not mix');
  const nonEmpty = await postJson(base, `/api/scans/${scan.id}/export`, { outputDir: outDir, organize: true, entries });
  assert.equal(nonEmpty.status, 409);
  assert.match(nonEmpty.data.error, /already has files/i);
  await fsp.rm(outDir, { recursive: true, force: true });
  console.log('ok  export refuses a non-empty output folder');

  const insideSource = await postJson(base, `/api/scans/${scan.id}/export`, { outputDir: path.join(musicDir, 'clean'), organize: true, entries });
  assert.equal(insideSource.status, 400);
  assert.match(insideSource.data.error, /outside the music folder/i);
  const insideState = await postJson(base, `/api/scans/${scan.id}/export`, { outputDir: path.join(tmpRoot, 'state', 'copy'), organize: true, entries });
  assert.equal(insideState.status, 400);
  assert.match(insideState.data.error, /app data folder/i);
  console.log('ok  export refuses a folder inside the originals or the app state folder');

  const organized = await runExport(base, scan.id, { outputDir: outDir, organize: true, entries });
  assert.equal(organized.exportedCount, 23, `unexpected failures: ${JSON.stringify(organized.warnings)}`);
  assert.equal(organized.failedCount, 0);
  assert.equal(organized.tagsUpdatedCount, 14);
  assert.equal(organized.warnings.length, 0);
  assert.equal(organized.reportFile, '_Muzer-report.csv');
  assert.equal(organized.manifestFile, '_Muzer-manifest.json');
  assert.ok(organized.runId, 'expected a history run id on the export result');
  assert.equal(organized.items.filter((item) => item.kind === 'tapeSegment' && item.ok).length, 7);
  assert.ok(organized.items.every((item) => item.ok && /^[a-f0-9]{64}$/.test(item.sha256 || '') && item.size > 0), 'every exported item should carry a verification hash');

  const exportedFiles = await listFiles(outDir, '.mp3');
  assert.equal(exportedFiles.length, 21);
  const exportedM4p = await listFiles(outDir, '.m4p');
  assert.deepEqual(exportedM4p, [
    'Sam Cooke/Portrait of a Legend/01 - Mona Lisa.m4p',
    'Sam Cooke/Portrait of a Legend/02 - You Send Me.m4p',
  ]);
  const exportedManifest = JSON.parse(await fsp.readFile(path.join(outDir, '_Muzer-manifest.json'), 'utf8'));
  assert.equal(exportedManifest.kind, 'clean-copy');
  assert.equal(exportedManifest.items.length, 23);
  assert.equal(exportedManifest.items.find((item) => item.to === 'Sam Cooke/Portrait of a Legend/01 - Mona Lisa.m4p').sha256, freeM4p.hash, 'unchanged M4P copy must match the scanned bytes');
  for (const expected of [
    'Bob Dylan/Highway 61 Revisited/01 - Like a Rolling Stone.mp3',
    'Chuck Berry/Chess Pieces The Very Best of Chess Records/18 - Johnny B. Goode.mp3',
    'Dave Brubeck/Jazz Favorites/01 - Take Five.mp3',
    'Dave Brubeck/Time Out/03 - Take Five (Remastered).mp3',
    'Frank Sinatra/Jazz Favorites/03 - Fly Me to the Moon.mp3',
    'Louis Armstrong/What a Wonderful World/01 - What a Wonderful World.mp3',
    'The Platters/Oldies/06 - Smoke Gets In Your Eyes.mp3',
    'The Righteous Brothers/Oldies/02 - Unchained Melody.mp3',
    'The Dave Brubeck Quartet/Tape 1/01 - Take Five.mp3',
    'The Righteous Brothers/Tape 1/03 - Unchained Melody.mp3',
    'Chuck Berry/Tape 1/04 - Johnny B. Goode.mp3',
    'Louis Armstrong/Tape 2/01 - What a Wonderful World.mp3',
    'Bob Dylan/Tape 2/03 - Like a Rolling Stone.mp3',
  ]) {
    assert.ok(exportedFiles.includes(expected), `missing organized file: ${expected}\n  exported: ${exportedFiles.join(' | ')}`);
  }
  assert.ok(!exportedFiles.some((rel) => rel.includes('Tape 1 - Side A')), 'split tape original should not be copied');

  const report = await fsp.readFile(path.join(outDir, '_Muzer-report.csv'), 'utf8');
  const reportLines = report.replace(/^\ufeff/, '').trim().split(/\r?\n/);
  assert.equal(reportLines.length, 24);
  assert.equal(reportLines.filter((line) => line.includes('Copied with updated tags')).length, 7);
  assert.equal(reportLines.filter((line) => line.includes('Split from tape with new tags')).length, 7);
  assert.equal(reportLines.filter((line) => line.includes('Cut from Tapes/Tape 1 - Side A.mp3')).length, 4);
  assert.equal(reportLines.filter((line) => line.includes('hiss reduced')).length, 1);

  const parsed = new Map();
  for (const rel of exportedFiles) {
    const meta = await parseFile(path.join(outDir, ...rel.split('/')));
    parsed.set(rel, meta);
    const c = meta.common;
    assert.ok(c.title && c.artist && c.album && c.trackNumber, `incomplete tags in ${rel}`);
  }

  // Tape cuts: right length, mono, tagged, numbered, with and without hiss reduction.
  const cut1 = parsed.get('The Dave Brubeck Quartet/Tape 1/01 - Take Five.mp3');
  const seg1 = tape1Analysis.data.segments[0];
  assert.ok(Math.abs(cut1.format.duration - (seg1.end - seg1.start)) < 1.2, `cut duration ${cut1.format.duration} vs segment ${seg1.duration}`);
  assert.equal(cut1.common.title, 'Take Five');
  assert.equal(cut1.common.artist, 'The Dave Brubeck Quartet');
  assert.equal(cut1.common.album, 'Tape 1');
  assert.equal(cut1.common.trackNumber, 1);
  assert.equal(cut1.common.trackTotal, 4);
  assert.equal(cut1.format.numberOfChannels, 1);
  const cutWorld = parsed.get('Louis Armstrong/Tape 2/01 - What a Wonderful World.mp3');
  assert.equal(cutWorld.common.artist, 'Louis Armstrong');
  assert.equal(cutWorld.common.trackTotal, 3);
  assert.ok(cutWorld.format.bitrate > 20000, 'expected a valid MP3 encode with hiss reduction');
  assert.ok(Math.abs(cutWorld.format.duration - tape2Analysis.data.segments[0].duration) < 1.2);
  const cutLast = parsed.get('Bob Dylan/Tape 2/03 - Like a Rolling Stone.mp3');
  assert.equal(cutLast.common.trackNumber, 3);
  assert.equal(cutLast.common.trackTotal, 3);
  console.log('ok  organized export copies songs, cuts tape segments, writes tags, cover art and CSV report');

  const wonderful = parsed.get('Louis Armstrong/What a Wonderful World/01 - What a Wonderful World.mp3').common;
  assert.equal(wonderful.title, 'What a Wonderful World');
  assert.equal(wonderful.artist, 'Louis Armstrong');
  assert.equal(wonderful.album, 'What a Wonderful World');
  assert.equal(wonderful.year, 1967);
  assert.deepEqual(wonderful.genres, ['Jazz']);
  assert.equal(wonderful.trackNumber, 1);
  assert.equal(wonderful.trackTotal, 11);
  assert.ok(wonderful.picture?.length >= 1, 'expected cover art on the fixed song');

  const smoke = parsed.get('The Platters/Oldies/06 - Smoke Gets In Your Eyes.mp3').common;
  assert.equal(smoke.trackNumber, 6);
  const takeFive = parsed.get('Dave Brubeck/Jazz Favorites/01 - Take Five.mp3').common;
  assert.equal(takeFive.album, 'Jazz Favorites');
  const remastered = parsed.get('Dave Brubeck/Time Out/03 - Take Five (Remastered).mp3').common;
  assert.equal(remastered.title, 'Take Five (Remastered)');
  assert.equal(remastered.album, 'Time Out');
  assert.equal(remastered.trackNumber, 3);
  console.log('ok  organized export writes files, tags, cover art and CSV report');

  // Keep original folder and file names.
  const subset = [
    entriesById.get('Jazz Favorites/02 What A Wonderful World.mp3'),
    entriesById.get('Unsorted/Take Five (Remastered).mp3'),
    { ...tapeEntries[0], cleanup: true, metadata: { ...tapeEntries[0].metadata, title: 'Take Five (Clean)', artist: 'The Dave Brubeck Quartet' } },
  ].filter(Boolean);
  assert.equal(subset.length, 3, 'expected the two keep-name test songs and one tape cut');
  const keepNames = await runExport(base, scan.id, { outputDir: keepNamesDir, organize: false, entries: subset });
  assert.equal(keepNames.exportedCount, 3);
  assert.equal(keepNames.tagsUpdatedCount, 2);
  const keepFiles = await listFiles(keepNamesDir, '.mp3');
  assert.deepEqual(keepFiles, [
    'Jazz Favorites/02 What A Wonderful World.mp3',
    'Tapes/Tape 1 - Side A/01 - Take Five (Clean).mp3',
    'Unsorted/Take Five (Remastered).mp3',
  ]);
  const renamedTags = (await parseFile(path.join(keepNamesDir, 'Jazz Favorites', '02 What A Wonderful World.mp3'))).common;
  assert.equal(renamedTags.artist, 'Louis Armstrong');
  console.log('ok  keep-names export keeps folder layout and still fixes tags');

  // ---------- Waveforms: decoded audio matching ----------
  const tapeOneId = tape1.id;
  const selectedAudio = await runAudioAnalyze(base, scan.id, [freeM4p.id, lockedM4p.id, tapeOneId]);
  assert.equal(selectedAudio.analyzed, 2, 'selected free M4P and tape should decode; protected M4P should fail');
  assert.equal(selectedAudio.failed.length, 1);
  assert.equal(selectedAudio.failed[0].trackId, lockedM4p.id);
  assert.match(selectedAudio.failed[0].message, /DRM-protected M4P\. Use a DRM-free copy for conversion\./);
  assert.ok(selectedAudio.state.byTrack[freeM4p.id].audioKey.length === 64);
  assert.ok(selectedAudio.state.byTrack[freeM4p.id].peaks.length > 100 && selectedAudio.state.byTrack[freeM4p.id].peaks.length <= 1024);
  assert.equal(selectedAudio.state.byTrack[freeM4p.id].rate, 44100);
  assert.equal(selectedAudio.state.byTrack[freeM4p.id].channels, 2);
  assert.ok(selectedAudio.state.byTrack[freeM4p.id].frames > 800000);
  assert.equal(selectedAudio.state.byTrack[tapeOneId].channels, 1, 'tape decodes as mono');

  const allAudio = await runAudioAnalyze(base, scan.id, null);
  assert.equal(allAudio.failed.length, 1);
  assert.equal(allAudio.failed[0].trackId, lockedM4p.id);
  assert.equal(allAudio.state.analyzedCount, 26, 'every non-protected file should be checked');
  assert.equal(allAudio.state.groups.length, 9, 'byte-identical copies share one decoded audio hash per group');
  const origTakeFive = scan.tracks.find((track) => track.relPath === 'Jazz Favorites/01 - Take Five.mp3');
  const takeFiveCopy = scan.tracks.find((track) => track.relPath === 'Jazz Favorites - Copy (1)/01 - Take Five.mp3');
  const remasteredTrack = scan.tracks.find((track) => track.relPath === 'Unsorted/Take Five (Remastered).mp3');
  const takeGroup = allAudio.state.groups.find((group) => group.trackIds.includes(origTakeFive.id));
  assert.ok(takeGroup && takeGroup.trackIds.includes(takeFiveCopy.id), 'identical copies should be grouped by decoded audio');
  assert.equal(takeGroup.fileHashCount, 1);
  assert.equal(allAudio.state.byTrack[origTakeFive.id].audioKey, allAudio.state.byTrack[takeFiveCopy.id].audioKey);
  assert.notEqual(allAudio.state.byTrack[origTakeFive.id].audioKey, allAudio.state.byTrack[remasteredTrack.id].audioKey, 'the remaster decodes to different samples');
  assert.notEqual(allAudio.state.byTrack[freeM4p.id].audioKey, allAudio.state.byTrack[origTakeFive.id].audioKey);
  const emptyAudio = await postJson(base, `/api/scans/${scan.id}/audio/analyze`, { trackIds: [] });
  assert.equal(emptyAudio.status, 400);
  console.log('ok  waveforms decode, hash and match audio; protected M4P is refused clearly');

  // A metadata-only change keeps the decoded sound but changes the file bytes.
  const bigMetadataDir = path.join(tmpRoot, 'Big Comment');
  await fsp.mkdir(bigMetadataDir, { recursive: true });
  const bigMetadataMp3 = path.join(bigMetadataDir, '01 - Take Five.mp3');
  execFileSync(ffmpegStatic, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', path.join(musicDir, 'Jazz Favorites', '01 - Take Five.mp3'),
    '-c', 'copy', '-metadata', `comment=${'x'.repeat(90000)}`, bigMetadataMp3,
  ]);
  const bigScan = await runScan(base, { path: bigMetadataDir });
  assert.equal(bigScan.tracks.length, 1);
  const bigTrack = bigScan.tracks[0];
  assert.notEqual(bigTrack.hash, origTakeFive.hash, 'metadata-only copy should have different file bytes');
  const bigAudio = await runAudioAnalyze(base, bigScan.id, null);
  assert.equal(bigAudio.failed.length, 0, `large-metadata audio check failed: ${JSON.stringify(bigAudio.failed)}`);
  assert.equal(bigAudio.state.byTrack[bigTrack.id].audioKey, allAudio.state.byTrack[origTakeFive.id].audioKey, 'metadata-only copy must share the decoded audio hash');
  assert.ok(bigAudio.state.byTrack[bigTrack.id].peaks.length > 100);
  console.log('ok  waveforms match a large-metadata copy by sound even though file bytes differ');

  // ---------- Convert: four formats from DRM-free M4P, DRM refusal ----------
  const convertRoot = path.join(tmpRoot, 'Converted');
  await fsp.mkdir(convertRoot, { recursive: true });
  await fsp.writeFile(path.join(convertRoot, 'taken.txt'), 'do not mix');
  const nonEmptyConvert = await postJson(base, `/api/scans/${scan.id}/convert`, {
    format: 'mp3-320', outputDir: convertRoot, entries: [{ id: freeM4p.id }],
  });
  assert.equal(nonEmptyConvert.status, 409);
  assert.match(nonEmptyConvert.data.error, /already has files/i);
  const insideConvert = await postJson(base, `/api/scans/${scan.id}/convert`, {
    format: 'mp3-320', outputDir: path.join(musicDir, 'converted'), entries: [{ id: freeM4p.id }],
  });
  assert.equal(insideConvert.status, 400);
  assert.match(insideConvert.data.error, /outside the music folder/i);
  const badFormat = await postJson(base, `/api/scans/${scan.id}/convert`, {
    format: 'ogg', outputDir: path.join(tmpRoot, 'bad-format'), entries: [{ id: freeM4p.id }],
  });
  assert.equal(badFormat.status, 400);
  await fsp.rm(path.join(convertRoot, 'taken.txt'), { force: true });

  const freeMeta = { ...freeM4p.tags, cover: { kind: 'keep' } };
  const formatExpectations = [
    { format: 'mp3-320', ext: 'mp3', label: 'MP3 · 320 kbps', dir: 'To MP3' },
    { format: 'flac', ext: 'flac', label: 'FLAC', dir: 'To FLAC' },
    { format: 'wav24', ext: 'wav', label: 'WAV · 24-bit', dir: 'To WAV' },
    { format: 'm4a-aac', ext: 'm4a', label: 'M4A · AAC 256 kbps', dir: 'To M4A' },
  ];
  const conversionRuns = [];
  for (const expected of formatExpectations) {
    const dest = path.join(convertRoot, expected.dir);
    const conversion = await runConversion(base, scan.id, {
      format: expected.format,
      outputDir: dest,
      entries: [{ id: freeM4p.id, metadata: freeMeta }],
    });
    assert.equal(conversion.convertedCount, 1, `${expected.format} failed: ${JSON.stringify(conversion.warnings)}`);
    assert.equal(conversion.failedCount, 0);
    assert.equal(conversion.warnings.length, 0, `unexpected warnings for ${expected.format}: ${JSON.stringify(conversion.warnings)}`);
    assert.equal(conversion.format, expected.format);
    assert.equal(conversion.formatLabel, expected.label);
    assert.equal(conversion.outputDir, dest);
    assert.equal(conversion.manifestFile, '_Muzer-manifest.json');
    assert.equal(conversion.reportFile, '_Muzer-convert-report.csv');
    assert.ok(conversion.runId, 'expected a history run on the conversion result');
    const item = conversion.items[0];
    assert.ok(item.ok && item.tagsUpdated, `conversion item should be ok with tags: ${expected.format}`);
    assert.equal(item.to, `Sam Cooke/Portrait of a Legend/01 - Mona Lisa.${expected.ext}`);
    const outFile = path.join(dest, ...item.to.split('/'));
    const outMeta = await parseFile(outFile, { duration: true });
    assert.equal(outMeta.common.title, 'Mona Lisa', `title missing after ${expected.format} conversion`);
    assert.equal(outMeta.common.artist, 'Sam Cooke');
    assert.equal(outMeta.common.album, 'Portrait of a Legend');
    assert.equal(outMeta.common.year, 1957);
    assert.equal(outMeta.common.trackNumber, 1);
    assert.deepEqual(outMeta.common.genres, ['Soul']);
    assert.ok((outMeta.common.picture?.length || 0) >= 1, `cover art missing after ${expected.format} conversion`);
    assert.ok(Math.abs(outMeta.format.duration - freeM4p.duration) <= Math.max(1, freeM4p.duration * 0.02), `duration changed for ${expected.format}`);
    const manifestData = JSON.parse(await fsp.readFile(path.join(dest, '_Muzer-manifest.json'), 'utf8'));
    assert.equal(manifestData.kind, 'conversion');
    assert.equal(manifestData.items[0].sha256, crypto.createHash('sha256').update(await fsp.readFile(outFile)).digest('hex'));
    assert.equal(await fsp.readFile(outFile) instanceof Buffer, true);
    if (expected.format === 'flac') assert.equal(outMeta.format.lossless, true);
    if (expected.format === 'mp3-320') assert.ok(outMeta.format.bitrate > 300000);
    conversionRuns.push({ ...expected, dest, runId: conversion.runId });
  }

  const lockedDir = path.join(convertRoot, 'Protected');
  const lockedResult = await runConversion(base, scan.id, {
    format: 'mp3-320', outputDir: lockedDir, entries: [{ id: lockedM4p.id, metadata: { ...lockedM4p.tags, cover: { kind: 'keep' } } }],
  });
  assert.equal(lockedResult.convertedCount, 0);
  assert.equal(lockedResult.failedCount, 1);
  assert.equal(lockedResult.items[0].ok, false);
  assert.equal(lockedResult.items[0].error, 'DRM-protected M4P. Use a DRM-free copy for conversion.');
  assert.match(lockedResult.warnings[0], /DRM-protected M4P\. Use a DRM-free copy for conversion\./);
  assert.deepEqual(await listFiles(lockedDir, null), ['_Muzer-convert-report.csv', '_Muzer-manifest.json'], 'protected M4P must not produce an audio file');
  console.log('ok  conversion writes verified MP3, FLAC, WAV and M4A files with tags; protected M4P is refused');

  // ---------- History, receipts and safe undo ----------
  const historyBefore = await api(base, '/api/history');
  assert.equal(historyBefore.status, 200);
  const exportRun = historyBefore.data.runs.find((run) => run.kind === 'clean-copy' && run.outputDir === outDir);
  assert.ok(exportRun, 'expected the organized export in history');
  assert.equal(exportRun.status, 'completed');
  assert.equal(exportRun.exportedCount, 23);
  assert.equal(exportRun.files.length, 25, 'receipt should hold 23 songs plus the CSV report and JSON manifest');
  const receiptM4p = exportRun.files.find((file) => file.rel === 'Sam Cooke/Portrait of a Legend/01 - Mona Lisa.m4p');
  assert.equal(receiptM4p.sha256, freeM4p.hash);
  assert.ok(exportRun.files.some((file) => file.rel === '_Muzer-manifest.json'));
  const keepNamesRun = historyBefore.data.runs.find((run) => run.kind === 'clean-copy' && run.outputDir === keepNamesDir);
  assert.ok(keepNamesRun, 'expected the keep-names export in history');
  const mp3Run = conversionRuns.find((run) => run.format === 'mp3-320');
  assert.ok(historyBefore.data.runs.some((run) => run.id === mp3Run.runId && run.kind === 'conversion' && run.convertedCount === 1));
  assert.ok(historyBefore.data.events.some((event) => event.type === 'export'));
  assert.ok(historyBefore.data.events.some((event) => event.type === 'convert'));
  assert.ok(historyBefore.data.events.some((event) => event.type === 'audio' && /Audio could not be checked/.test(event.message)));
  console.log('ok  history keeps run receipts, checksums and activity events');

  const recoveryDir = path.join(tmpRoot, 'Recovered');
  const recoveryTarget = path.join(recoveryDir, path.basename(outDir));
  const undoPath = `/api/history/runs/${exportRun.id}/undo`;
  const undoInsideSource = await postJson(base, undoPath, { recoveryDir: path.join(musicDir, 'recovery') });
  assert.equal(undoInsideSource.status, 400);
  assert.match(undoInsideSource.data.error, /outside your music folders/i);
  const undoInsideOutput = await postJson(base, undoPath, { recoveryDir: path.join(outDir, 'recovery') });
  assert.equal(undoInsideOutput.status, 400);
  assert.match(undoInsideOutput.data.error, /outside the output folder/i);
  const undoInsideState = await postJson(base, undoPath, { recoveryDir: path.join(tmpRoot, 'state', 'recovery') });
  assert.equal(undoInsideState.status, 400);
  assert.match(undoInsideState.data.error, /app data folder/i);
  const undoRoot = await postJson(base, undoPath, { recoveryDir: path.parse(tmpRoot).root });
  assert.equal(undoRoot.status, 400);

  const guardFile = path.join(outDir, 'Bob Dylan', 'Highway 61 Revisited', '01 - Like a Rolling Stone.mp3');
  const guardBytes = await fsp.readFile(guardFile);
  await fsp.writeFile(path.join(outDir, 'extra.txt'), 'not part of the receipt');
  const undoExtra = await postJson(base, undoPath, { recoveryDir });
  assert.equal(undoExtra.status, 409);
  assert.match(undoExtra.data.error, /unexpected file extra\.txt/i);
  assert.ok(fs.existsSync(outDir) && !fs.existsSync(recoveryTarget), 'extra file must stop the move before anything moves');
  await fsp.rm(path.join(outDir, 'extra.txt'));

  const tampered = Buffer.from(guardBytes);
  tampered[Math.floor(tampered.length / 2)] ^= 0xff;
  await fsp.writeFile(guardFile, tampered);
  const undoChanged = await postJson(base, undoPath, { recoveryDir });
  assert.equal(undoChanged.status, 409);
  assert.match(undoChanged.data.error, /different content/i);
  assert.ok(fs.existsSync(outDir) && !fs.existsSync(recoveryTarget));
  await fsp.writeFile(guardFile, guardBytes);

  const movedFile = `${guardFile}.bak`;
  await fsp.rename(guardFile, movedFile);
  const undoMissing = await postJson(base, undoPath, { recoveryDir });
  assert.equal(undoMissing.status, 409);
  assert.match(undoMissing.data.error, /unexpected file .*\.bak|is missing/i);
  await fsp.rename(movedFile, guardFile);

  await fsp.mkdir(recoveryDir, { recursive: true });
  await fsp.mkdir(recoveryTarget, { recursive: true });
  const undoCollision = await postJson(base, undoPath, { recoveryDir });
  assert.equal(undoCollision.status, 409);
  assert.match(undoCollision.data.error, /already exists/i);
  await fsp.rm(recoveryTarget, { recursive: true, force: true });

  const outBeforeUndo = await manifest(outDir);
  const undoOk = await postJson(base, undoPath, { recoveryDir });
  assert.equal(undoOk.status, 200, `undo failed: ${JSON.stringify(undoOk.data)}`);
  assert.equal(undoOk.data.ok, true);
  assert.equal(undoOk.data.run.status, 'undone');
  assert.equal(undoOk.data.recoveredTo, recoveryTarget);
  assert.equal(fs.existsSync(outDir), false, 'output folder should be moved away');
  assert.deepEqual(await manifest(recoveryTarget), outBeforeUndo, 'recovered files must stay intact');
  const undoAgain = await postJson(base, undoPath, { recoveryDir });
  assert.equal(undoAgain.status, 409);
  assert.match(undoAgain.data.error, /already moved to recovery/i);

  // Undo a conversion run with the default recovery folder beside the output folder.
  const undoConvert = await postJson(base, `/api/history/runs/${mp3Run.runId}/undo`, {});
  assert.equal(undoConvert.status, 200, `conversion undo failed: ${JSON.stringify(undoConvert.data)}`);
  assert.equal(undoConvert.data.run.status, 'undone');
  assert.equal(undoConvert.data.recoveredTo, path.join(path.dirname(mp3Run.dest), 'Muzer Recovery', path.basename(mp3Run.dest)));
  assert.equal(fs.existsSync(mp3Run.dest), false);
  assert.ok(fs.existsSync(path.join(undoConvert.data.recoveredTo, 'Sam Cooke/Portrait of a Legend/01 - Mona Lisa.mp3')));

  const historyAfter = await api(base, '/api/history');
  const undoneExport = historyAfter.data.runs.find((run) => run.id === exportRun.id);
  assert.equal(undoneExport.status, 'undone');
  assert.equal(undoneExport.recoveredTo, recoveryTarget);
  assert.ok(historyAfter.data.events.some((event) => event.type === 'undo' && /moved to recovery/i.test(event.message)));
  console.log('ok  undo verifies receipts, refuses changed folders and moves runs to recovery without deleting');

  // Completed runs that include a failed file must leave no empty folders and must still undo.
  const brokenDir = path.join(tmpRoot, 'Broken');
  await fsp.mkdir(brokenDir, { recursive: true });
  await fsp.writeFile(path.join(brokenDir, 'Broken Song.flac'), 'this is not an audio file');
  const brokenScan = await runScan(base, { path: brokenDir });
  assert.equal(brokenScan.tracks.length, 1);
  const brokenTrack = brokenScan.tracks[0];
  const brokenMeta = {
    title: 'Broken Song', artist: 'Nobody', album: 'Bad Album', albumArtist: 'Nobody',
    year: null, genre: '', trackNumber: 1, trackTotal: 1, discNumber: null, discTotal: null, cover: { kind: 'keep' },
  };
  const brokenConvertDir = path.join(tmpRoot, 'Broken Converted');
  const brokenConvert = await runConversion(base, brokenScan.id, {
    format: 'flac', outputDir: brokenConvertDir, entries: [{ id: brokenTrack.id, metadata: brokenMeta }],
  });
  assert.equal(brokenConvert.convertedCount, 0);
  assert.equal(brokenConvert.failedCount, 1);
  assert.ok(brokenConvert.runId, 'a finished conversion with failures still gets a history run');
  assert.deepEqual(await listFiles(brokenConvertDir, null), ['_Muzer-convert-report.csv', '_Muzer-manifest.json']);
  const brokenConvertEntries = await fsp.readdir(brokenConvertDir, { withFileTypes: true });
  assert.ok(brokenConvertEntries.every((entry) => entry.isFile()), 'failed conversion must not leave empty folders behind');
  const brokenCsv = await fsp.readFile(path.join(brokenConvertDir, '_Muzer-convert-report.csv'), 'utf8');
  const brokenRow = brokenCsv.replace(/^\ufeff/, '').trim().split(/\r?\n/).pop();
  assert.equal(brokenRow.split('Cannot determine format').length - 1 <= 1, true, 'failed conversion message must not repeat in the CSV');
  const brokenRecovery = path.join(tmpRoot, 'Recovered Broken');
  const brokenUndo = await postJson(base, `/api/history/runs/${brokenConvert.runId}/undo`, { recoveryDir: brokenRecovery });
  assert.equal(brokenUndo.status, 200, `undo after failed conversion failed: ${JSON.stringify(brokenUndo.data)}`);
  assert.equal(brokenUndo.data.run.status, 'undone');
  assert.equal(fs.existsSync(brokenConvertDir), false);

  // The same rule holds for a clean-copy run whose tape cut fails.
  const brokenExportDir = path.join(tmpRoot, 'Broken Export');
  const brokenExport = await runExport(base, brokenScan.id, {
    organize: true,
    outputDir: brokenExportDir,
    entries: [{ kind: 'tapeSegment', sourceTrackId: brokenTrack.id, start: 0, end: 2, cleanup: false, metadata: brokenMeta }],
  });
  assert.equal(brokenExport.exportedCount, 0);
  assert.equal(brokenExport.failedCount, 1);
  assert.ok(brokenExport.runId);
  assert.ok((await fsp.readdir(brokenExportDir, { withFileTypes: true })).every((entry) => entry.isFile()), 'failed export must not leave empty folders behind');
  const brokenExportUndo = await postJson(base, `/api/history/runs/${brokenExport.runId}/undo`, { recoveryDir: brokenRecovery });
  assert.equal(brokenExportUndo.status, 200, `undo after failed export failed: ${JSON.stringify(brokenExportUndo.data)}`);
  assert.equal(brokenExportUndo.data.run.status, 'undone');
  assert.equal(fs.existsSync(brokenExportDir), false);
  console.log('ok  runs with failed files leave no empty folders and still undo safely');

  const after = await manifest(musicDir);
  assert.deepEqual(after, before, 'original music files changed!');
  console.log('ok  original files are byte-for-byte untouched');

  // ---------- Online demo mode ----------
  const demoPort = await freePort();
  const demoBase = `http://127.0.0.1:${demoPort}`;
  demoServer = startServer(demoPort, { TIDY_DEMO_ONLY: '1', MUZER_STATE_DIR: path.join(tmpRoot, 'demo-state') });
  await waitForServer(demoBase, demoServer);
  const demoHealth = await api(demoBase, '/api/health');
  assert.equal(demoHealth.data.demoOnly, true);
  const blocked = await postJson(demoBase, '/api/scan', { path: musicDir });
  assert.equal(blocked.status, 403);
  const blockedUndo = await postJson(demoBase, '/api/history/runs/missing/undo', {});
  assert.ok([403, 404].includes(blockedUndo.status));
  const demoScan = await runScan(demoBase, { demo: true });
  assert.equal(demoScan.stats.totalFiles, 27);
  assert.equal(demoScan.stats.uniqueFiles, 18);
  assert.equal(demoScan.stats.tapeCandidates, 2);
  assert.equal(demoScan.stats.drmProtected, 1);
  assert.equal(demoScan.demoOnly, true);
  const demoAnalysis = await runAudioAnalyze(demoBase, demoScan.id, [demoScan.tracks.find((track) => track.relPath.endsWith('01 - Mona Lisa.m4p')).id]);
  assert.equal(demoAnalysis.analyzed, 1);
  assert.equal(demoAnalysis.failed.length, 0);
  console.log('ok  demo mode blocks local folders and scans the bundled demo');

  console.log('\nSmoke test passed.');
} catch (error) {
  console.error('\nSmoke test failed:', error?.message || error);
  if (primary?.getLog()) console.error('--- server log ---\n' + primary.getLog().trim());
  process.exitCode = 1;
} finally {
  for (const server of [primary, demoServer]) {
    if (server?.child && server.child.exitCode === null) {
      server.child.kill('SIGTERM');
      await sleep(150);
      if (server.child.exitCode === null) server.child.kill('SIGKILL');
    }
  }
  if (tmpRoot) await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}
