// Acoustic recognition: a self-contained landmark fingerprint built from the
// first audio stream. It recognises the same recording across containers,
// bitrates, loudness and short leading silence, without external fingerprint tools.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { requireFfmpeg } from './tape.mjs';
import { FFMPEG_FORMAT_WHITELIST } from './ffmpeg-safety.mjs';

export const ACOUSTIC_VERSION = 'landmark-v1';
const SR = 11025;
const FRAME_SIZE = 1024;
const HOP = 256;
const MIN_BIN = 8;
const MAX_BIN = 450;
const BIN_COUNT = MAX_BIN - MIN_BIN + 1;
const BUCKET_FRAMES = 32;
const PEAKS_PER_BUCKET = 6;
const PAIR_MIN_DT = 12;
const PAIR_MAX_DT = 120;
const PAIRS_PER_PEAK = 4;
const MAX_DECODE_SECONDS = 900;
const MAX_PCM_BYTES = SR * 2 * (MAX_DECODE_SECONDS + 2);

// Matching thresholds. A candidate pair must share several landmark hashes at a
// consistent time offset, cover a meaningful part of the shorter fingerprint,
// and have similar length (a tape mix is not the same item as one song in it).
const MIN_SCORE = 12;
const MIN_COVERAGE = 0.1;
const MIN_DURATION_RATIO = 0.75;
const OFFSET_WINDOW_FRAMES = 6;

let cachedMethod = '';
let fftTables = null;

export function acousticMethod() {
  if (cachedMethod) return cachedMethod;
  const ffmpeg = requireFfmpeg();
  try {
    const stat = fs.statSync(ffmpeg);
    cachedMethod = `${ACOUSTIC_VERSION}/${stat.size}/${Math.round(stat.mtimeMs)}`;
  } catch {
    cachedMethod = ACOUSTIC_VERSION;
  }
  return cachedMethod;
}

function getFft() {
  if (fftTables) return fftTables;
  const n = FRAME_SIZE;
  const levels = Math.log2(n);
  const rev = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r = (r << 1) | ((i >> b) & 1);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos(-2 * Math.PI * i / n);
    sin[i] = Math.sin(-2 * Math.PI * i / n);
  }
  const window = new Float32Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  fftTables = { rev, cos, sin, window, re, im };
  return fftTables;
}

function fftInPlace(re, im, tables) {
  const n = FRAME_SIZE;
  const { rev, cos, sin } = tables;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; j++) {
        const k = j * step;
        const wr = cos[k], wi = sin[k];
        const a = i + j, b = a + half;
        const vr = re[b] * wr - im[b] * wi;
        const vi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
      }
    }
  }
}

/** Decode the first audio stream to 11.025 kHz mono 16-bit PCM for fingerprinting. */
export function decodeFingerprintPcm(filePath) {
  const ffmpeg = requireFfmpeg();
  const args = [
    '-nostdin', '-v', 'error', '-xerror',
    '-protocol_whitelist', 'file',
    '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
    '-i', filePath,
    '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-map_metadata', '-1', '-map_chapters', '-1',
    '-ac', '1', '-ar', String(SR), '-t', String(MAX_DECODE_SECONDS),
    '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1',
  ];
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new Error(`FFmpeg could not start: ${error.message}`));
      return;
    }
    const chunks = [];
    let total = 0;
    let stderr = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      finish(new Error('Audio fingerprinting took too long.'));
    }, 240000);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.stdout.on('data', (chunk) => {
      if (settled) return;
      if (total + chunk.length > MAX_PCM_BYTES) {
        if (total < MAX_PCM_BYTES) {
          chunks.push(chunk.subarray(0, MAX_PCM_BYTES - total));
          total = MAX_PCM_BYTES;
        }
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        return;
      }
      chunks.push(chunk);
      total += chunk.length;
    });
    child.on('error', (error) => finish(new Error(`FFmpeg could not start: ${error.message}`)));
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0 && !total) {
        const message = stderr.trim().split(/\r?\n/).filter(Boolean).pop() || 'Could not decode audio for fingerprinting.';
        finish(new Error(message.slice(0, 240)));
        return;
      }
      if (!total) {
        finish(new Error('No audio could be read for fingerprinting.'));
        return;
      }
      finish(null, Buffer.concat(chunks, total));
    });
  });
}

/** Build the landmark fingerprint from 16-bit mono PCM at 11.025 kHz. */
export function fingerprintFromPcm(pcm) {
  const tables = getFft();
  const { window, re, im } = tables;
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const frames = samples.length >= FRAME_SIZE ? 1 + Math.floor((samples.length - FRAME_SIZE) / HOP) : 0;
  if (frames < 8) return { duration: samples.length / SR, peaks: 0, frames, hashes: [], times: [] };
  const spec = new Float32Array(frames * BIN_COUNT);
  for (let t = 0; t < frames; t++) {
    const offset = t * HOP;
    for (let i = 0; i < FRAME_SIZE; i++) {
      re[i] = (samples[offset + i] / 32768) * window[i];
      im[i] = 0;
    }
    fftInPlace(re, im, tables);
    const base = t * BIN_COUNT;
    for (let f = 0; f < BIN_COUNT; f++) {
      const k = MIN_BIN + f;
      spec[base + f] = Math.log1p(Math.hypot(re[k], im[k]) * 8);
    }
  }
  const candidates = [];
  for (let t = 2; t < frames - 2; t++) {
    const base = t * BIN_COUNT;
    for (let f = 4; f < BIN_COUNT - 4; f++) {
      const v = spec[base + f];
      if (v <= spec[base + f - 1] || v <= spec[base + f + 1] || v <= spec[base + f - 2] || v <= spec[base + f + 2] || v <= spec[base + f - 4] || v <= spec[base + f + 4]) continue;
      if (v <= spec[(t - 1) * BIN_COUNT + f] || v <= spec[(t + 1) * BIN_COUNT + f] || v <= spec[(t - 2) * BIN_COUNT + f] || v <= spec[(t + 2) * BIN_COUNT + f]) continue;
      candidates.push({ t, f, v });
    }
  }
  const buckets = new Map();
  for (const candidate of candidates) {
    const key = Math.floor(candidate.t / BUCKET_FRAMES);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(candidate);
  }
  const peaks = [];
  for (const list of buckets.values()) {
    list.sort((a, b) => b.v - a.v);
    const chosen = [];
    for (const candidate of list) {
      if (chosen.length >= PEAKS_PER_BUCKET) break;
      if (chosen.some((other) => Math.abs(other.t - candidate.t) <= 2 && Math.abs(other.f - candidate.f) <= 3)) continue;
      chosen.push(candidate);
    }
    peaks.push(...chosen);
  }
  peaks.sort((a, b) => a.t - b.t);
  const hashes = [];
  const times = [];
  for (let i = 0; i < peaks.length; i++) {
    const a = peaks[i];
    let paired = 0;
    for (let j = i + 1; j < peaks.length && paired < PAIRS_PER_PEAK; j++) {
      const b = peaks[j];
      const dt = b.t - a.t;
      if (dt < PAIR_MIN_DT) continue;
      if (dt > PAIR_MAX_DT) break;
      if (Math.abs(b.f - a.f) > 180) continue;
      const f1 = Math.min(255, Math.floor(a.f / 2));
      const f2 = Math.min(255, Math.floor(b.f / 2));
      const dtq = Math.min(255, Math.floor(dt / 2));
      hashes.push(((f1 << 16) | (f2 << 8) | dtq) >>> 0);
      times.push(a.t);
      paired++;
    }
  }
  return { duration: samples.length / SR, peaks: peaks.length, frames, hashes, times };
}

export async function fingerprintFile(filePath) {
  const pcm = await decodeFingerprintPcm(filePath);
  return fingerprintFromPcm(pcm);
}

function scoreDeltaCluster(deltas) {
  if (!deltas.length) return { score: 0, offset: 0 };
  deltas.sort((a, b) => a - b);
  let best = 0;
  let bestOffset = 0;
  let left = 0;
  for (let right = 0; right < deltas.length; right++) {
    while (deltas[right] - deltas[left] > OFFSET_WINDOW_FRAMES) left++;
    const count = right - left + 1;
    if (count > best) {
      best = count;
      bestOffset = deltas[left];
    }
  }
  return { score: best, offset: bestOffset };
}

function summarizeMatch(deltas, pointsA, pointsB, durationA, durationB) {
  const { score, offset } = scoreDeltaCluster(deltas);
  const minPoints = Math.min(pointsA, pointsB);
  const coverage = minPoints > 0 ? score / minPoints : 0;
  const durationRatio = durationA > 0 && durationB > 0 ? Math.min(durationA, durationB) / Math.max(durationA, durationB) : 0;
  const matched = score >= MIN_SCORE && coverage >= MIN_COVERAGE && durationRatio >= MIN_DURATION_RATIO;
  return {
    matched,
    score,
    coverage: Math.round(coverage * 1000) / 1000,
    durationRatio: Math.round(durationRatio * 1000) / 1000,
    offsetFrames: offset,
    confidence: !matched ? 'none' : coverage >= 0.35 && score >= 30 ? 'strong' : 'likely',
  };
}

function pairAnalysis(deltas, pointsA, pointsB, durationA, durationB) {
  return summarizeMatch(deltas, pointsA, pointsB, durationA, durationB);
}

/**
 * Find groups of tracks whose acoustic fingerprints match at a consistent time
 * offset. Groups made only of byte-identical or sample-identical copies are left
 * to the exact checks, so this list only shows matches found by sound recognition.
 */
export function buildAcousticGroups(tracks, fingerprintByTrack, { exactAudioKeyByTrack = null } = {}) {
  const indexed = [];
  for (let i = 0; i < tracks.length; i++) {
    const fp = typeof fingerprintByTrack === 'function' ? fingerprintByTrack(tracks[i]) : fingerprintByTrack.get(tracks[i].id);
    if (!fp || !Array.isArray(fp.hashes) || !fp.hashes.length || !Array.isArray(fp.times)) continue;
    indexed.push({ track: tracks[i], fp, index: indexed.length });
  }
  if (indexed.length < 2) return [];

  const hashIndex = new Map();
  for (const item of indexed) {
    const fp = item.fp;
    for (let i = 0; i < fp.hashes.length; i++) {
      const hash = fp.hashes[i];
      let bucket = hashIndex.get(hash);
      if (!bucket) { bucket = new Map(); hashIndex.set(hash, bucket); }
      let list = bucket.get(item.index);
      if (!list) { list = []; bucket.set(item.index, list); }
      if (list.length < 4) list.push(fp.times[i]);
    }
  }

  const pairMap = new Map();
  for (const bucket of hashIndex.values()) {
    if (bucket.size < 2) continue;
    const entries = [...bucket.entries()].slice(0, 32);
    for (let a = 0; a < entries.length; a++) {
      for (let b = a + 1; b < entries.length; b++) {
        const ia = Math.min(entries[a][0], entries[b][0]);
        const ib = Math.max(entries[a][0], entries[b][0]);
        const timesA = ia === entries[a][0] ? entries[a][1] : entries[b][1];
        const timesB = ia === entries[a][0] ? entries[b][1] : entries[a][1];
        const key = `${ia}:${ib}`;
        let pair = pairMap.get(key);
        if (!pair) { pair = { ia, ib, deltas: [] }; pairMap.set(key, pair); }
        if (pair.deltas.length >= 20000) continue;
        for (const ta of timesA) for (const tb of timesB) pair.deltas.push(tb - ta);
      }
    }
  }

  const matchedEdges = [];
  for (const pair of pairMap.values()) {
    if (pair.deltas.length < MIN_SCORE) continue;
    const a = indexed[pair.ia];
    const b = indexed[pair.ib];
    const analysis = pairAnalysis(pair.deltas, a.fp.hashes.length, b.fp.hashes.length, Number(a.fp.duration) || 0, Number(b.fp.duration) || 0);
    if (analysis.matched) matchedEdges.push({ ia: pair.ia, ib: pair.ib, ...analysis });
  }
  if (!matchedEdges.length) return [];

  const parent = indexed.map((_, index) => index);
  const find = (index) => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  for (const edge of matchedEdges) {
    const ra = find(edge.ia);
    const rb = find(edge.ib);
    if (ra !== rb) parent[rb] = ra;
  }
  const components = new Map();
  for (let i = 0; i < indexed.length; i++) {
    const root = find(i);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(indexed[i]);
  }
  const edgeByComponent = new Map();
  for (const edge of matchedEdges) {
    const root = find(edge.ia);
    if (!edgeByComponent.has(root)) edgeByComponent.set(root, []);
    edgeByComponent.get(root).push(edge);
  }

  const groups = [];
  for (const [root, members] of components) {
    if (members.length < 2) continue;
    const memberTracks = members.map((item) => item.track);
    const distinctHashes = new Set(memberTracks.map((track) => track.hash)).size;
    if (distinctHashes < 2) continue;
    if (exactAudioKeyByTrack) {
      const keys = memberTracks.map((track) => exactAudioKeyByTrack.get(track.id)).filter(Boolean);
      if (keys.length === memberTracks.length && new Set(keys).size < 2) continue;
    }
    const edges = edgeByComponent.get(root) || [];
    const best = edges.reduce((current, edge) => (edge.score > (current?.score || 0) ? edge : current), null);
    const bestCoverage = edges.reduce((current, edge) => Math.max(current, edge.coverage), 0);
    const confidence = edges.some((edge) => edge.confidence === 'strong') ? 'strong' : 'likely';
    const key = createHash('sha256').update(memberTracks.map((track) => track.hash).sort().join('|')).digest('hex').slice(0, 16);
    groups.push({
      id: '',
      key,
      trackIds: memberTracks.map((track) => track.id),
      fileHashCount: distinctHashes,
      score: best?.score || 0,
      alignment: Math.round(bestCoverage * 1000) / 1000,
      confidence,
      matchedPairs: edges.length,
    });
  }
  groups.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  groups.forEach((group, index) => { group.id = `acoustic-${index + 1}`; });
  return groups;
}
