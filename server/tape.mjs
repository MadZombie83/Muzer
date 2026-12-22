// Tape recording helpers: detect quiet gaps between songs and cut new tracks.
// FFmpeg does the decoding and encoding. It is never needed for ordinary scanning.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { FFMPEG_INPUT_GUARDS } from './ffmpeg-safety.mjs';

let optionalRequire = null;
try {
  optionalRequire = createRequire(import.meta.url);
} catch {
  // Inside the single-file executable there is no import.meta.url.
  // FFMPEG_PATH points to the unpacked FFmpeg binary there.
}

export const SAMPLE_RATE = 8000;
export const FRAME_SAMPLES = 160; // 20 ms at 8 kHz
export const FRAME_SEC = FRAME_SAMPLES / SAMPLE_RATE;
const MAX_TAPE_SECONDS = 4 * 60 * 60;
const MAX_TAPE_SAMPLES = MAX_TAPE_SECONDS * SAMPLE_RATE;
export const TAPE_DEFAULTS = Object.freeze({ sensitivity: 3, minGap: 1.2, minTrack: 6, padSec: 0.18 });
const SENSITIVITY_FACTORS = { 1: 0.025, 2: 0.05, 3: 0.1, 4: 0.17, 5: 0.26 };

export function tapeHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

let cachedFfmpeg;

/** Find FFmpeg: FFMPEG_PATH, then the bundled ffmpeg-static binary, then PATH. */
export function findFfmpeg() {
  if (cachedFfmpeg !== undefined) return cachedFfmpeg;
  const candidates = [];
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  try {
    const bundled = optionalRequire ? optionalRequire('ffmpeg-static') : null;
    if (typeof bundled === 'string') candidates.push(bundled);
  } catch {
    // The optional bundled binary is not installed.
  }
  if (process.platform === 'win32') candidates.push(path.join(process.cwd(), 'ffmpeg.exe'));
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        cachedFfmpeg = candidate;
        return cachedFfmpeg;
      }
    } catch {
      // Keep looking.
    }
  }
  const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, executable);
    try {
      if (fs.existsSync(candidate)) {
        cachedFfmpeg = candidate;
        return cachedFfmpeg;
      }
    } catch {
      // Keep looking.
    }
  }
  cachedFfmpeg = null;
  return null;
}

export function requireFfmpeg() {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    throw tapeHttpError(
      503,
      'Tape tools need FFmpeg. Install FFmpeg, or run "npm install" again so the bundled copy is available. Then restart Muzer.',
    );
  }
  return ffmpeg;
}

function runFfmpeg(args, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore.
      }
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.stdout.resume();
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(tapeHttpError(503, `FFmpeg could not start: ${error.message}`));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const lastLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop() || '';
        reject(tapeHttpError(500, lastLine ? `FFmpeg could not process this recording: ${lastLine}` : 'FFmpeg could not process this recording.'));
        return;
      }
      resolve({ stderr });
    });
  });
}

/**
 * Decode the first audio stream to 8 kHz mono 16-bit PCM and measure loudness
 * per 20 ms frame. Only the measurements are kept in memory.
 */
export async function decodeTape(filePath) {
  const ffmpeg = requireFfmpeg();
  const args = [
    ffmpeg,
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    ...FFMPEG_INPUT_GUARDS,
    '-i',
    filePath,
    '-vn',
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-ar',
    String(SAMPLE_RATE),
    '-f',
    's16le',
    '-acodec',
    'pcm_s16le',
    'pipe:1',
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    const rms = [];
    const peaks = [];
    let sumSq = 0;
    let framePeak = 0;
    let frameCount = 0;
    let carry = Buffer.alloc(0);
    let totalSamples = 0;
    let settled = false;
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore.
      }
    }, 240000);

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const consume = (buffer) => {
      if (totalSamples >= MAX_TAPE_SAMPLES) {
        if (!settled) {
          try { child.kill('SIGKILL'); } catch { /* already gone */ }
          finish(reject, tapeHttpError(413, 'That recording is too long for tape analysis (limit 4 hours).'));
        }
        return buffer.length;
      }
      const usable = buffer.length - (buffer.length % 2);
      if (usable <= 0) return 0;
      for (let offset = 0; offset < usable; offset += 2) {
        const sample = buffer.readInt16LE(offset) / 32768;
        const abs = Math.abs(sample);
        sumSq += sample * sample;
        if (abs > framePeak) framePeak = abs;
        frameCount++;
        totalSamples++;
        if (frameCount === FRAME_SAMPLES) {
          rms.push(Math.sqrt(sumSq / FRAME_SAMPLES));
          peaks.push(framePeak);
          sumSq = 0;
          framePeak = 0;
          frameCount = 0;
        }
      }
      return usable;
    };

    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.stdout.on('data', (chunk) => {
      let buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const used = consume(buffer);
      carry = used >= buffer.length ? Buffer.alloc(0) : buffer.subarray(used);
    });
    child.once('error', (error) => {
      finish(reject, tapeHttpError(503, `FFmpeg could not start: ${error.message}`));
    });
    child.once('close', (code) => {
      if (code !== 0) {
        const lastLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop() || '';
        finish(reject, tapeHttpError(500, lastLine ? `FFmpeg could not read this recording: ${lastLine}` : 'FFmpeg could not read this recording.'));
        return;
      }
      if (frameCount > 0) {
        rms.push(Math.sqrt(sumSq / frameCount));
        peaks.push(framePeak);
      }
      if (!totalSamples) {
        finish(reject, tapeHttpError(422, 'No audio could be read from this recording.'));
        return;
      }
      const duration = totalSamples / SAMPLE_RATE;
      const waveform = buildWaveform(peaks, duration);
      finish(resolve, { rms, duration, sampleRate: SAMPLE_RATE, frameSec: FRAME_SEC, waveform });
    });
  });
}

function buildWaveform(peaks, _duration, maxBars = 960) {
  const frames = peaks.length;
  if (!frames) return [];
  const bars = Math.min(maxBars, frames);
  const buckets = new Array(bars).fill(0);
  for (let i = 0; i < frames; i++) {
    const bucket = Math.min(bars - 1, Math.floor((i * bars) / frames));
    if (peaks[i] > buckets[bucket]) buckets[bucket] = peaks[i];
  }
  const sorted = [...buckets].sort((a, b) => a - b);
  const reference = sorted[Math.floor(sorted.length * 0.985)] || sorted[sorted.length - 1] || 1;
  return buckets.map((value) => Math.round(Math.min(1, value / reference) * 1000) / 1000);
}

function percentile(sorted, fraction) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)));
  return sorted[index];
}

function toDb(value) {
  return Math.round(20 * Math.log10(Math.max(value, 1e-6)) * 10) / 10;
}

export function sanitizeDetectOptions(input = {}) {
  const sensitivity = Math.min(5, Math.max(1, Math.round(Number(input.sensitivity) || TAPE_DEFAULTS.sensitivity)));
  const minGap = Math.min(5, Math.max(0.5, Number(input.minGap) || TAPE_DEFAULTS.minGap));
  const minTrack = Math.min(60, Math.max(3, Number(input.minTrack) || TAPE_DEFAULTS.minTrack));
  return { sensitivity, minGap, minTrack };
}

/**
 * Turn frame loudness into song regions.
 * A gap is a stretch of quiet frames at least `minGap` seconds long.
 * The quiet threshold adapts to the tape's own hiss floor.
 */
export function detectSegments(analysis, rawOptions = {}) {
  const options = sanitizeDetectOptions(rawOptions);
  const { rms, frameSec, duration } = analysis;
  const n = rms.length;
  const sorted = [...rms].sort((a, b) => a - b);
  const noise = percentile(sorted, 0.06);
  const music = percentile(sorted, 0.72);
  const factor = SENSITIVITY_FACTORS[options.sensitivity] ?? SENSITIVITY_FACTORS[3];
  let threshold = noise + (music - noise) * factor;
  threshold = Math.max(threshold, noise * 1.45 + 1e-5);
  const contrastDb = music > 0 && noise > 0 ? toDb(music / noise) : 40;

  const active = new Uint8Array(n);
  for (let i = 0; i < n; i++) active[i] = rms[i] > threshold ? 1 : 0;

  // Bridge tiny dropouts inside a song (well below the shortest gap).
  const bridgeFrames = Math.round(0.32 / frameSec);
  for (let i = 0; i < n; ) {
    if (active[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !active[j]) j++;
    if (i > 0 && j < n && j - i <= bridgeFrames) {
      for (let k = i; k < j; k++) active[k] = 1;
    }
    i = j;
  }

  // Collect active runs in seconds.
  const runs = [];
  for (let i = 0; i < n; ) {
    if (!active[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && active[j]) j++;
    runs.push({ start: i * frameSec, end: j * frameSec });
    i = j;
  }

  // Join runs separated by less than the shortest gap.
  const merged = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && run.start - last.end < options.minGap) last.end = run.end;
    else merged.push({ ...run });
  }

  // Keep only song-length regions.
  let songs = merged.filter((run) => run.end - run.start >= options.minTrack);
  if (songs.length === 0) {
    // Continuous recording or one long song: offer the whole tape as one piece,
    // trimmed only when there is clear quiet at the edges.
    songs = [{ start: 0, end: duration }];
  } else {
    const pad = options.padSec ?? TAPE_DEFAULTS.padSec;
    songs = songs.map((run, index) => {
      const prevEnd = index > 0 ? songs[index - 1].end : 0;
      const nextStart = index < songs.length - 1 ? songs[index + 1].start : duration;
      const start = Math.max(prevEnd, run.start - pad, 0);
      const end = Math.min(nextStart, run.end + pad, duration);
      return { start, end };
    });
  }

  const segments = songs.map((run, index) => {
    const start = Math.round(run.start * 100) / 100;
    const end = Math.round(Math.min(duration, run.end) * 100) / 100;
    const length = Math.max(0.01, end - start);
    return {
      index,
      start,
      end,
      duration: Math.round(length * 100) / 100,
      confidence: contrastDb >= 16 ? 'clear' : contrastDb >= 9 ? 'likely' : 'faint',
    };
  });

  return {
    params: options,
    threshold: Math.round(threshold * 100000) / 100000,
    noiseFloorDb: toDb(noise),
    musicLevelDb: toDb(music),
    contrastDb,
    segments,
    hasClearGap: segments.length > 1,
  };
}

/** Cut one segment into a new audio file with FFmpeg. */
export async function encodeTapeSegment({ sourcePath, start, end, destPath, cleanup = false }) {
  const ffmpeg = requireFfmpeg();
  const duration = end - start;
  if (!(duration > 0.2)) throw new Error('That song segment is too short.');
  const outExt = path.extname(destPath).toLowerCase();
  const filters = [];
  if (cleanup) {
    // Gentle hiss reduction for old tape captures. Kept optional and mild.
    filters.push('highpass=f=55', 'lowpass=f=11000', 'afftdn=nr=8:nf=-38');
  }
  const fadeIn = 0.05;
  const fadeOut = 0.14;
  const fadeStart = Math.max(fadeIn, duration - fadeOut);
  filters.push(`afade=t=in:st=0:d=${fadeIn}`, `afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeOut}`);

  const codec = outExt === '.flac' ? ['-c:a', 'flac', '-compression_level', '5'] : ['-c:a', 'libmp3lame', '-q:a', '2'];
  const args = [
    ffmpeg,
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-ss',
    start.toFixed(3),
    '-t',
    duration.toFixed(3),
    ...FFMPEG_INPUT_GUARDS,
    '-i',
    sourcePath,
    '-vn',
    '-map',
    '0:a:0',
    '-map_metadata',
    '-1',
    '-af',
    filters.join(','),
    ...codec,
    destPath,
  ];
  await runFfmpeg(args, { timeoutMs: 180000 });
}
