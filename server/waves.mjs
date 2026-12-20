// Decoded-audio comparison and acoustic recognition.
// Exact matching decodes the first audio stream to 64-bit float PCM, hashes the
// WAVE format descriptor and every sample, and keeps peaks for display only.
// Acoustic recognition stores a separate landmark fingerprint in the same job.
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { requireFfmpeg } from './tape.mjs';
import { checkM4pProtection } from './convert.mjs';
import { validateTrackSource, trackAbsolutePath } from './safety.mjs';
import {
  saveCatalog,
  getWaveCache,
  setWaveCache,
  getFingerprintCache,
  setFingerprintCache,
  listChoices,
} from './catalog.mjs';
import {
  acousticMethod,
  fingerprintFile,
  buildAcousticGroups,
} from './acoustic.mjs';

const MAX_PEAKS = 1024;
const BLOCK_FRAMES = 32;
const WAVE_ALGORITHM_VERSION = 'f64le-v2';
const FORMAT_WHITELIST = 'wav,flac,mp3,ogg,aac,asf,aiff,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,caf,wv,ape,mpc,dsf,w64';

let cachedDecoderMethod = '';
let cachedFfmpegPath = '';

export function decoderMethod() {
  const ffmpeg = requireFfmpeg();
  if (cachedDecoderMethod && cachedFfmpegPath === ffmpeg) return cachedDecoderMethod;
  try {
    const stat = fs.statSync(ffmpeg);
    cachedDecoderMethod = `${WAVE_ALGORITHM_VERSION}/${stat.size}/${Math.round(stat.mtimeMs)}`;
  } catch {
    cachedDecoderMethod = WAVE_ALGORITHM_VERSION;
  }
  cachedFfmpegPath = ffmpeg;
  return cachedDecoderMethod;
}

function shrinkPeaks(peaks) {
  while (peaks.length > MAX_PEAKS) {
    const next = new Array(Math.ceil(peaks.length / 2));
    for (let i = 0, j = 0; i < peaks.length; i += 2, j++) next[j] = Math.max(peaks[i], peaks[i + 1] ?? 0);
    peaks = next;
  }
  return peaks;
}

function parseFloatFmtChunk(fmtChunk) {
  if (!fmtChunk || fmtChunk.length < 16) return null;
  let audioFormat = fmtChunk.readUInt16LE(0);
  const channels = fmtChunk.readUInt16LE(2);
  const rate = fmtChunk.readUInt32LE(4);
  const bits = fmtChunk.readUInt16LE(14);
  if (audioFormat === 0xfffe) {
    // WAVE_FORMAT_EXTENSIBLE (used for 5.1, 7.1 and other multichannel output).
    // The first two bytes of the SubFormat GUID identify IEEE float (3).
    if (fmtChunk.length < 40 || bits !== 64) return null;
    if (fmtChunk.readUInt16LE(24) !== 3) return null;
    const tail = [0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
    for (let i = 0; i < tail.length; i++) {
      if (fmtChunk[26 + i] !== tail[i]) return null;
    }
    audioFormat = 3;
  }
  if (audioFormat !== 3 || !channels || channels > 32 || !rate || bits !== 64) return null;
  return { channels, rate };
}

export function decodeForMatch(filePath) {
  const ffmpeg = requireFfmpeg();
  const args = [
    '-nostdin',
    '-v', 'error',
    '-xerror',
    '-protocol_whitelist', 'file',
    '-format_whitelist', FORMAT_WHITELIST,
    '-i', filePath,
    '-map', '0:a:0',
    '-vn', '-sn', '-dn',
    // Drop container tags so a huge comment or cover cannot bloat the WAV header on the pipe.
    '-map_metadata', '-1',
    '-map_chapters', '-1',
    '-c:a', 'pcm_f64le',
    '-f', 'wav',
    'pipe:1',
  ];
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new Error(`FFmpeg could not start: ${error.message}`));
      return;
    }
    let settled = false;
    let stderr = '';
    let timer = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) {
        try { child.kill(); } catch { /* already gone */ }
        reject(error);
      } else resolve(value);
    };
    timer = setTimeout(() => finish(new Error('Audio decoding took too long.')), 240000);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.on('error', (error) => finish(new Error(`FFmpeg could not start: ${error.message}`)));

    let pending = Buffer.alloc(0);
    let riffChecked = false;
    let phase = 'riff';
    let fmtChunk = null;
    let hash = null;
    let channels = 0;
    let rate = 0;
    let blockBytes = 0;
    let sampleCarry = Buffer.alloc(0);
    let totalBytes = 0;
    let peaks = [];
    let peakAcc = 0;
    let peakFrames = 0;

    function processSamples(buffer, fullLength) {
      const view = new DataView(buffer.buffer, buffer.byteOffset, fullLength);
      const framesPerBlock = BLOCK_FRAMES;
      const bytesPerFrame = 8 * channels;
      for (let offset = 0; offset + framesPerBlock * bytesPerFrame <= fullLength; offset += framesPerBlock * bytesPerFrame) {
        let max = 0;
        for (let i = 0; i < framesPerBlock; i++) {
          const frameOffset = offset + i * bytesPerFrame;
          for (let ch = 0; ch < channels; ch++) {
            const value = Math.abs(view.getFloat64(frameOffset + ch * 8, true));
            if (value > max) max = value;
          }
        }
        if (max > peakAcc) peakAcc = max;
        peakFrames++;
        if (peakFrames === framesPerBlock) {
          peaks.push(Number(Math.min(1, peakAcc).toFixed(6)));
          peakAcc = 0;
          peakFrames = 0;
          if (peaks.length >= MAX_PEAKS * 2) peaks = shrinkPeaks(peaks);
        }
      }
    }

    function consumeHeader() {
      for (;;) {
        if (!riffChecked) {
          if (pending.length < 12) return;
          if (pending.subarray(8, 12).toString('ascii') !== 'WAVE') {
            finish(new Error('Missing waveform header.'));
            return;
          }
          pending = pending.subarray(12);
          riffChecked = true;
        }
        if (pending.length < 8) return;
        const tag = pending.subarray(0, 4).toString('ascii');
        const size = pending.readUInt32LE(4);
        if (tag === 'data') {
          if (!fmtChunk) {
            finish(new Error('Unknown sample format.'));
            return;
          }
          const format = parseFloatFmtChunk(fmtChunk);
          if (!format) {
            finish(new Error('Invalid decoded sample format.'));
            return;
          }
          channels = format.channels;
          rate = format.rate;
          blockBytes = BLOCK_FRAMES * channels * 8;
          hash = createHash('sha256').update(fmtChunk);
          pending = pending.subarray(8);
          phase = 'data';
          if (pending.length) consumeData(pending);
          pending = Buffer.alloc(0);
          return;
        }
        if (size > 8 * 1024 * 1024) {
          finish(new Error('Oversized audio header.'));
          return;
        }
        const needed = 8 + size + (size % 2);
        if (pending.length < needed) return;
        if (tag === 'fmt ') fmtChunk = Buffer.from(pending.subarray(8, 8 + size));
        pending = pending.subarray(needed);
      }
    }

    function consumeData(chunk) {
      if (!chunk.length) return;
      hash.update(chunk);
      totalBytes += chunk.length;
      const combined = sampleCarry.length ? Buffer.concat([sampleCarry, chunk]) : chunk;
      const full = Math.floor(combined.length / blockBytes) * blockBytes;
      if (full > 0) processSamples(combined, full);
      sampleCarry = full < combined.length ? Buffer.from(combined.subarray(full)) : Buffer.alloc(0);
    }

    child.stdout.on('data', (chunk) => {
      if (settled) return;
      if (phase === 'riff') {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        consumeHeader();
      } else if (phase === 'data') {
        consumeData(chunk);
      }
    });
    child.stdout.on('error', (error) => finish(new Error(`Could not read decoded audio: ${error.message}`)));

    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        const lines = stderr.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        finish(new Error(lines[0] || 'Could not decode audio.'));
        return;
      }
      if (phase !== 'data' || !hash) {
        finish(new Error('Could not decode audio.'));
        return;
      }
      const frameBytes = 8 * channels;
      if (totalBytes === 0 || totalBytes % frameBytes !== 0 || sampleCarry.length % frameBytes !== 0) {
        finish(new Error('Incomplete decoding.'));
        return;
      }
      // The last block can be shorter than 32 frames. Keep its peak too.
      if (sampleCarry.length > 0) {
        const view = new DataView(sampleCarry.buffer, sampleCarry.byteOffset, sampleCarry.length);
        for (let offset = 0; offset < sampleCarry.length; offset += frameBytes) {
          for (let ch = 0; ch < channels; ch++) {
            const value = Math.abs(view.getFloat64(offset + ch * 8, true));
            if (value > peakAcc) peakAcc = value;
          }
        }
        peakFrames = BLOCK_FRAMES;
      }
      if (peakFrames > 0) peaks.push(Number(Math.min(1, peakAcc).toFixed(6)));
      peaks = shrinkPeaks(peaks);
      const frames = totalBytes / (8 * channels);
      finish(null, {
        key: hash.digest('hex'),
        peaks,
        frames,
        rate,
        channels,
        duration: frames / rate,
      });
    });
  });
}

function cacheFor(scan) {
  if (!(scan.audioCache instanceof Map)) scan.audioCache = new Map();
  return scan.audioCache;
}

function fingerprintCacheFor(scan) {
  if (!(scan.fingerprintCache instanceof Map)) scan.fingerprintCache = new Map();
  return scan.fingerprintCache;
}

function getCachedWave(scan, track, method) {
  const cache = cacheFor(scan);
  if (cache.has(track.hash)) return cache.get(track.hash);
  if (method) {
    const stored = getWaveCache(track.hash, method);
    if (stored && stored.key) {
      const data = {
        key: String(stored.key),
        peaks: Array.isArray(stored.peaks) ? stored.peaks : [],
        frames: Number(stored.frames) || 0,
        rate: Number(stored.rate) || 0,
        channels: Number(stored.channels) || 0,
        duration: Number(stored.duration) || 0,
      };
      cache.set(track.hash, data);
      return data;
    }
  }
  return null;
}

function getCachedFingerprint(scan, track, method) {
  const cache = fingerprintCacheFor(scan);
  if (cache.has(track.hash)) return cache.get(track.hash);
  if (method) {
    const stored = getFingerprintCache(track.hash, method);
    if (stored && Array.isArray(stored.hashes) && Array.isArray(stored.times)) {
      cache.set(track.hash, stored);
      return stored;
    }
  }
  return null;
}

export function getAudioState(scan) {
  const waveMethod = decoderMethod();
  const fpMethod = acousticMethod();
  const byTrack = {};
  const groupMap = new Map();
  const fingerprints = new Map();
  const audioKeys = new Map();
  for (const track of scan.tracks) {
    const data = getCachedWave(scan, track, waveMethod);
    if (data) {
      byTrack[track.id] = {
        audioKey: data.key,
        peaks: data.peaks,
        frames: data.frames,
        rate: data.rate,
        channels: data.channels,
        duration: data.duration,
      };
      audioKeys.set(track.id, data.key);
      if (!groupMap.has(data.key)) groupMap.set(data.key, []);
      groupMap.get(data.key).push(track);
    }
    const fingerprint = getCachedFingerprint(scan, track, fpMethod);
    if (fingerprint) fingerprints.set(track.id, fingerprint);
  }
  const groups = [];
  for (const [audioKey, members] of groupMap) {
    if (members.length < 2) continue;
    const data = byTrack[members[0].id];
    groups.push({
      id: `audio-${groups.length + 1}`,
      audioKey,
      trackIds: members.map((track) => track.id),
      fileHashCount: new Set(members.map((track) => track.hash)).size,
      peaks: data.peaks,
      frames: data.frames,
      rate: data.rate,
      channels: data.channels,
      duration: data.duration,
    });
  }
  const acousticGroups = buildAcousticGroups(scan.tracks, fingerprints, { exactAudioKeyByTrack: audioKeys });
  return {
    byTrack,
    groups,
    acousticGroups,
    analyzedCount: Object.keys(byTrack).length,
    fingerprintedCount: fingerprints.size,
  };
}

/** Resolve saved catalog choices to track ids for the current scan. */
export function resolveSavedChoices(scan, state = null) {
  const audioState = state || getAudioState(scan);
  const exactRows = listChoices('exact');
  const audioRows = listChoices('audio');
  const acousticRows = listChoices('acoustic');
  const keeperByHash = {};
  const audioChoices = {};
  const acousticChoices = {};
  if (!exactRows.length && !audioRows.length && !acousticRows.length) return { keeperByHash, audioChoices, acousticChoices };

  const trackById = new Map(scan.tracks.map(track => [track.id, track]));
  const audioPaths = new Set(audioRows.map(row => row.path));
  const acousticPaths = new Set(acousticRows.map(row => row.path));
  const trackByPath = new Map();
  for (const track of scan.tracks) {
    try { trackByPath.set(trackAbsolutePath(scan, track), track); } catch { /* skip invalid legacy tracks */ }
  }
  for (const row of exactRows) {
    const track = trackByPath.get(row.path);
    if (track && track.hash === row.key) keeperByHash[row.key] = track.id;
  }
  for (const group of audioState.groups) {
    for (const id of group.trackIds) {
      const track = trackById.get(id);
      if (!track) continue;
      let abs = '';
      try { abs = trackAbsolutePath(scan, track); } catch { continue; }
      const match = audioPaths.has(abs);
      if (match) audioChoices[group.audioKey] = track.id;
    }
  }
  for (const group of audioState.acousticGroups || []) {
    for (const id of group.trackIds) {
      const track = trackById.get(id);
      if (!track) continue;
      let abs = '';
      try { abs = trackAbsolutePath(scan, track); } catch { continue; }
      const match = acousticPaths.has(abs);
      if (match) acousticChoices[group.key] = track.id;
    }
  }
  return { keeperByHash, audioChoices, acousticChoices };
}

export async function analyzeTrackAudio(scan, trackIds, { onProgress = () => {}, onIssue = () => {} } = {}) {
  const waveMethod = decoderMethod();
  const fpMethod = acousticMethod();
  const cache = cacheFor(scan);
  const fpCache = fingerprintCacheFor(scan);
  const wanted = Array.isArray(trackIds) && trackIds.length
    ? scan.tracks.filter((track) => trackIds.includes(track.id))
    : scan.tracks;
  let analyzed = 0;
  const failed = [];
  const acousticFailed = [];
  let processed = 0;
  const total = wanted.length;
  let lastCheckpoint = Date.now();
  const checkpoint = () => {
    if (Date.now() - lastCheckpoint < 2000) return;
    saveCatalog();
    lastCheckpoint = Date.now();
  };
  for (let index = 0; index < wanted.length; index++) {
    const track = wanted[index];
    onProgress({ processed: index, total, current: track.relPath });
    try {
      if (track.drmProtected) throw new Error(track.drmReason || 'DRM-protected M4P. Use a DRM-free copy.');
      const cachedWave = getCachedWave(scan, track, waveMethod);
      const cachedFingerprint = getCachedFingerprint(scan, track, fpMethod);
      if (cachedWave && cachedFingerprint) {
        analyzed++;
        processed++;
        onProgress({ processed: index + 1, total, current: track.relPath });
        checkpoint();
        continue;
      }
      const verified = await validateTrackSource(scan, track, { checkHash: true });
      const source = verified.fullPath;
      if (track.ext === 'm4p' || track.ext === 'm4a' || track.ext === 'mp4' || track.ext === 'm4b') {
        const protection = await checkM4pProtection(source);
        if (protection.protected) throw new Error(protection.reason || 'DRM-protected M4P. Use a DRM-free copy for conversion.');
      }
      if (!cachedWave) {
        const decoded = await decodeForMatch(source);
        const after = await fsp.stat(source).catch(() => null);
        if (!after || Math.round(after.size) !== Number(track.size) || Math.round(after.mtimeMs) !== Number(track.mtimeMs)) {
          throw new Error('The file changed. Scan the folder again.');
        }
        cache.set(track.hash, decoded);
        setWaveCache(track.hash, waveMethod, decoded, { save: false });
      }
      if (!cachedFingerprint) {
        try {
          const fingerprint = await fingerprintFile(source);
          const after = await fsp.stat(source).catch(() => null);
          if (!after || Math.round(after.size) !== Number(track.size) || Math.round(after.mtimeMs) !== Number(track.mtimeMs)) {
            throw new Error('The file changed. Scan the folder again.');
          }
          fpCache.set(track.hash, fingerprint);
          setFingerprintCache(track.hash, fpMethod, fingerprint, { save: false });
        } catch (error) {
          const message = String(error?.message || 'Could not recognise audio.').split(/\r?\n/)[0].slice(0, 240);
          acousticFailed.push({ trackId: track.id, message });
          onIssue(track.relPath, `Sound recognition failed: ${message}`);
        }
      }
      analyzed++;
    } catch (error) {
      const message = String(error?.message || 'Could not decode audio.').split(/\r?\n/)[0].slice(0, 240);
      failed.push({ trackId: track.id, message });
      onIssue(track.relPath, message);
    }
    processed++;
    onProgress({ processed: index + 1, total, current: track.relPath });
    checkpoint();
  }
  saveCatalog();
  onProgress({ processed: total, total, current: '' });
  return { analyzed, failed, acousticFailed, state: getAudioState(scan) };
}
