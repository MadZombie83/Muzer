// Audio Studio analysis: decodes the first audio stream once and measures loudness,
// sample and true peaks, levels, stereo phase, DC offset, clipping and frequency
// balance. Values under "measured" come from decoded samples or EBU R128 meters.
// Values under "estimated" are estimates from the decoded samples and can be wrong
// for unusual audio (for example, a continuous tone has no silent noise floor).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import { findFfmpeg } from './tape.mjs';
import { FFMPEG_FORMAT_WHITELIST } from './ffmpeg-safety.mjs';
import { isLinkLikeStat, lstatOrNull } from './safety.mjs';

export const ANALYSIS_VERSION = 'studio-analysis-v1';
export const OCTAVE_BAND_CENTERS = Object.freeze([31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
const BAND_EDGES = OCTAVE_BAND_CENTERS.map((center) => [center / Math.SQRT2, center * Math.SQRT2]);
const FRAME_WINDOW_SEC = 0.1;
const FFT_MAX_SIZE = 4096;
const FFT_MIN_SIZE = 256;
const MAX_FFT_WINDOWS = 200;
const CLIP_LEVEL = 0.9995;
const CLIP_MIN_RUN = 2;
const ANALYSIS_TIMEOUT_MS = 240000;

function analysisError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function requireStudioFfmpeg() {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    throw analysisError(
      503,
      'Audio Studio needs FFmpeg. Install FFmpeg, or run "npm install" again so the bundled copy is available. Then restart Muzer.',
    );
  }
  return ffmpeg;
}

function roundTo(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function toDbfs(linear) {
  return linear > 0 ? 20 * Math.log10(linear) : null;
}

function formatNumber(value) {
  return String(Number(Number(value).toFixed(4)));
}

function validateNumberOption(value, fallback, min, max, label) {
  const number = value === undefined || value === null ? fallback : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw analysisError(400, `${label} must be between ${min} and ${max}.`);
  }
  return number;
}

async function assertNormalAudioFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw analysisError(400, 'Choose an audio file to analyze.');
  const resolved = path.resolve(filePath);
  const stat = await lstatOrNull(resolved);
  if (!stat) throw analysisError(404, 'That audio file was not found.');
  if (isLinkLikeStat(stat)) throw analysisError(409, 'Linked audio files are not supported.');
  if (!stat.isFile()) throw analysisError(400, 'That path is not an audio file.');
  return resolved;
}

async function readSourceMetadata(sourcePath) {
  let parsed;
  try {
    parsed = await parseFile(sourcePath, { duration: true });
  } catch {
    throw analysisError(400, 'The audio format could not be read.');
  }
  const format = parsed?.format || {};
  return {
    container: format.container || null,
    codec: format.codec || null,
    sampleRate: Number(format.sampleRate) || null,
    bitDepth: Number.isFinite(format.bitsPerSample) ? Math.round(format.bitsPerSample) : null,
    bitrateKbps: Number.isFinite(format.bitrate) && format.bitrate > 0 ? Math.round(format.bitrate / 1000) : null,
    channels: Number(format.numberOfChannels) || null,
    channelLayout: format.channelLayout || null,
    durationSec: Number.isFinite(format.duration) && format.duration > 0 ? format.duration : null,
    lossless: typeof format.lossless === 'boolean' ? format.lossless : null,
  };
}

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }
}

function buildFrequencyMeter(fftSize, sampleRate) {
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
  const binBands = new Int8Array(fftSize / 2);
  for (let bin = 1; bin < fftSize / 2; bin++) {
    const hz = (bin * sampleRate) / fftSize;
    for (let band = 0; band < BAND_EDGES.length; band++) {
      if (hz >= BAND_EDGES[band][0] && hz < BAND_EDGES[band][1]) {
        binBands[bin] = band;
        break;
      }
    }
  }
  const bandPowers = new Float64Array(OCTAVE_BAND_CENTERS.length);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let totalPower = 0;
  return {
    addWindow(samples) {
      for (let i = 0; i < fftSize; i++) {
        re[i] = samples[i] * hann[i];
        im[i] = 0;
      }
      fftInPlace(re, im);
      for (let bin = 1; bin < fftSize / 2; bin++) {
        const band = binBands[bin];
        if (band < 0) continue;
        const power = re[bin] * re[bin] + im[bin] * im[bin];
        bandPowers[band] += power;
        totalPower += power;
      }
    },
    result() {
      return OCTAVE_BAND_CENTERS.map((centerHz, index) => ({
        centerHz,
        lowHz: roundTo(BAND_EDGES[index][0], 1),
        highHz: roundTo(BAND_EDGES[index][1], 1),
        share: totalPower > 0 ? roundTo(bandPowers[index] / totalPower, 4) : 0,
      }));
    },
  };
}

/**
 * Analyze one local audio file. Supports mono and stereo first audio streams.
 * Throws an Error with a numeric status (400, 404, 409, 500, 503) when the file
 * cannot be read or the analysis fails.
 */
export async function analyzeAudio(filePath) {
  const sourcePath = await assertNormalAudioFile(filePath);
  const ffmpeg = requireStudioFfmpeg();
  const fileInfo = await readSourceMetadata(sourcePath);
  const channels = fileInfo.channels;
  const sampleRate = fileInfo.sampleRate;
  if (!channels || !sampleRate) throw analysisError(400, 'The audio format could not be read.');
  if (channels !== 1 && channels !== 2) {
    throw analysisError(400, 'Audio Studio analysis supports mono and stereo files. Convert this file to stereo first.');
  }

  const durationSec = fileInfo.durationSec;
  const estimatedFrames = durationSec ? Math.round(durationSec * sampleRate) : null;
  let fftSize = FFT_MAX_SIZE;
  if (estimatedFrames && estimatedFrames < FFT_MIN_SIZE) fftSize = 0;
  else if (estimatedFrames) {
    fftSize = FFT_MIN_SIZE;
    while (fftSize * 2 <= FFT_MAX_SIZE && fftSize * 2 <= estimatedFrames) fftSize *= 2;
  }
  const fftHop = fftSize
    ? Math.max(fftSize, Math.round(sampleRate * 0.25), estimatedFrames ? Math.floor(estimatedFrames / MAX_FFT_WINDOWS) : 0)
    : 0;
  const fftTargets = [];
  if (fftSize) {
    if (estimatedFrames) {
      for (let start = 0; start < estimatedFrames && fftTargets.length < MAX_FFT_WINDOWS; start += fftHop) fftTargets.push(start);
      if (!fftTargets.length) fftTargets.push(0);
    } else {
      for (let index = 0; index < MAX_FFT_WINDOWS; index++) fftTargets.push(index * fftHop);
    }
  }
  const frequencyMeter = fftSize ? buildFrequencyMeter(fftSize, sampleRate) : null;

  const args = [
    ffmpeg,
    '-nostdin',
    '-hide_banner',
    '-loglevel', 'info',
    '-nostats',
    '-protocol_whitelist', 'file',
    '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
    '-i', sourcePath,
    '-map', '0:a:0',
    '-vn', '-sn', '-dn',
    '-map_metadata', '-1',
    '-map_chapters', '-1',
    '-af', 'ebur128=peak=true',
    '-c:a', 'pcm_f32le',
    '-f', 'f32le',
    'pipe:1',
  ];

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(analysisError(503, `FFmpeg could not start: ${error.message}`));
      return;
    }

    let settled = false;
    let timer = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      finish(analysisError(500, 'Audio analysis took too long.'));
    }, ANALYSIS_TIMEOUT_MS);

    // ---- EBU R128 loudness log parser (stderr) ----
    let stderrPending = '';
    let inSummary = false;
    let integratedLufs = null;
    let integratedThresholdLufs = null;
    let loudnessRangeLu = null;
    let truePeakDbfs = null;
    let shortTermMaxLufs = null;
    let momentaryMaxLufs = null;
    const recentErrorLines = [];
    const handleLogLine = (line) => {
      if (!line) return;
      if (recentErrorLines.length >= 6) recentErrorLines.shift();
      recentErrorLines.push(line);
      if (/\]\s*t:\s*/.test(line)) {
        const match = /M:\s*(-?[\d.]+)\s+S:\s*(-?[\d.]+)/.exec(line);
        if (match) {
          const momentary = Number(match[1]);
          const shortTerm = Number(match[2]);
          if (Number.isFinite(momentary) && momentary > -100) momentaryMaxLufs = momentaryMaxLufs === null ? momentary : Math.max(momentaryMaxLufs, momentary);
          if (Number.isFinite(shortTerm) && shortTerm > -100) shortTermMaxLufs = shortTermMaxLufs === null ? shortTerm : Math.max(shortTermMaxLufs, shortTerm);
        }
        return;
      }
      if (/\]\s*Summary:/.test(line)) {
        inSummary = true;
        return;
      }
      if (!inSummary) return;
      let match;
      if ((match = /^\s+I:\s+(-?[\d.]+)\s+LUFS/.exec(line))) integratedLufs = Number(match[1]);
      else if ((match = /^\s+Threshold:\s+(-?[\d.]+)\s+LUFS/.exec(line))) {
        if (integratedThresholdLufs === null) integratedThresholdLufs = Number(match[1]);
      } else if ((match = /^\s+LRA:\s+(-?[\d.]+)\s+LU/.exec(line))) loudnessRangeLu = Number(match[1]);
      else if ((match = /^\s+Peak:\s+(-?[\d.]+)\s+dBFS/.exec(line))) truePeakDbfs = Number(match[1]);
    };

    // ---- Sample statistics ----
    const framesPerWindow = Math.max(1, Math.round(sampleRate * FRAME_WINDOW_SEC));
    const sums = new Float64Array(channels);
    const sumSquares = new Float64Array(channels);
    const clipRuns = new Uint32Array(channels);
    let sumLR = 0;
    let totalFrames = 0;
    let totalSumSquares = 0;
    let samplePeak = 0;
    let clippedSamples = 0;
    let frameSquares = 0;
    let frameCount = 0;
    const frameRms = [];

    // ---- Frequency window capture ----
    let nextTarget = 0;
    let captureFilled = 0;
    const capture = fftSize ? new Float64Array(fftSize) : null;
    const captureWindows = (floats, chunkStartFrame, chunkFrames) => {
      if (!frequencyMeter || !capture) return;
      const chunkEnd = chunkStartFrame + chunkFrames;
      let framePos = chunkStartFrame;
      while (framePos < chunkEnd) {
        if (nextTarget >= fftTargets.length) return;
        const target = fftTargets[nextTarget];
        if (captureFilled === 0) {
          if (framePos > target) { nextTarget++; continue; }
          if (framePos < target) {
            framePos = Math.min(target, chunkEnd);
            if (framePos >= chunkEnd) return;
          }
        }
        const withinChunk = framePos - chunkStartFrame;
        const take = Math.min(fftSize - captureFilled, chunkEnd - framePos);
        for (let i = 0; i < take; i++) {
          const offset = (withinChunk + i) * channels;
          let mixed = 0;
          for (let channel = 0; channel < channels; channel++) mixed += floats[offset + channel];
          capture[captureFilled + i] = mixed / channels;
        }
        captureFilled += take;
        framePos += take;
        if (captureFilled === fftSize) {
          frequencyMeter.addWindow(capture);
          captureFilled = 0;
          nextTarget++;
        }
      }
    };

    const processSamples = (floats) => {
      const frames = Math.floor(floats.length / channels);
      if (!frames) return;
      const chunkStartFrame = totalFrames;
      for (let frame = 0; frame < frames; frame++) {
        const base = frame * channels;
        let frameSquare = 0;
        const first = floats[base];
        const second = channels === 2 ? floats[base + 1] : 0;
        for (let channel = 0; channel < channels; channel++) {
          const value = floats[base + channel];
          sums[channel] += value;
          const square = value * value;
          sumSquares[channel] += square;
          frameSquare += square;
          const magnitude = Math.abs(value);
          if (magnitude > samplePeak) samplePeak = magnitude;
          if (magnitude >= CLIP_LEVEL) {
            clipRuns[channel]++;
          } else {
            if (clipRuns[channel] >= CLIP_MIN_RUN) clippedSamples += clipRuns[channel];
            clipRuns[channel] = 0;
          }
        }
        if (channels === 2) sumLR += first * second;
        totalSumSquares += frameSquare;
        frameSquares += frameSquare;
        frameCount++;
        if (frameCount >= framesPerWindow) {
          frameRms.push(Math.sqrt(frameSquares / (frameCount * channels)));
          frameSquares = 0;
          frameCount = 0;
        }
      }
      totalFrames += frames;
      captureWindows(floats, chunkStartFrame, frames);
    };

    let carry = Buffer.alloc(0);
    child.stdout.on('data', (chunk) => {
      if (settled) return;
      const joined = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const usable = joined.length - (joined.length % 4);
      carry = usable < joined.length ? Buffer.from(joined.subarray(usable)) : Buffer.alloc(0);
      if (!usable) return;
      const aligned = new Uint8Array(usable);
      aligned.set(joined.subarray(0, usable));
      processSamples(new Float32Array(aligned.buffer, 0, usable / 4));
    });
    child.stderr.on('data', (chunk) => {
      if (settled) return;
      stderrPending += chunk.toString();
      let newline = stderrPending.indexOf('\n');
      while (newline !== -1) {
        handleLogLine(stderrPending.slice(0, newline).trimEnd());
        stderrPending = stderrPending.slice(newline + 1);
        newline = stderrPending.indexOf('\n');
      }
    });
    child.once('error', (error) => finish(analysisError(503, `FFmpeg could not start: ${error.message}`)));
    child.once('close', (code) => {
      if (settled) return;
      if (stderrPending) handleLogLine(stderrPending.trimEnd());
      if (code !== 0) {
        const detail = recentErrorLines.map((line) => line.replace(/^\[[^\]]+\]\s*/, '').trim()).filter(Boolean).pop() || '';
        finish(analysisError(400, detail ? `This audio file could not be analyzed: ${detail.slice(0, 180)}` : 'This audio file could not be analyzed.'));
        return;
      }
      if (!totalFrames) {
        finish(analysisError(400, 'The audio file has no audio frames.'));
        return;
      }
      if (frameCount > 0) frameRms.push(Math.sqrt(frameSquares / (frameCount * channels)));
      for (let channel = 0; channel < channels; channel++) {
        if (clipRuns[channel] >= CLIP_MIN_RUN) clippedSamples += clipRuns[channel];
      }
      const measuredDurationSec = totalFrames / sampleRate;
      const channelRmsDbfs = [];
      for (let channel = 0; channel < channels; channel++) {
        const rms = Math.sqrt(sumSquares[channel] / totalFrames);
        channelRmsDbfs.push(roundTo(toDbfs(rms), 2));
      }
      const overallRmsLinear = Math.sqrt(totalSumSquares / (totalFrames * channels));
      const rmsDbfs = roundTo(toDbfs(overallRmsLinear), 2);
      const samplePeakDbfs = roundTo(toDbfs(samplePeak), 2);
      const crestFactorDb = samplePeakDbfs !== null && rmsDbfs !== null ? roundTo(samplePeakDbfs - rmsDbfs, 2) : null;
      const dcOffset = Array.from(sums, (sum) => roundTo(sum / totalFrames, 6));
      const potentialDcOffset = dcOffset.some((value) => value !== null && Math.abs(value) >= 0.001);

      let stereoCorrelation = null;
      let channelImbalanceDb = null;
      let silentChannelMessage = null;
      if (channels === 2) {
        const left = sums[0];
        const right = sums[1];
        const denominator = Math.sqrt(
          (totalFrames * sumSquares[0] - left * left) * (totalFrames * sumSquares[1] - right * right),
        );
        if (denominator > 0) {
          const correlation = (totalFrames * sumLR - left * right) / denominator;
          stereoCorrelation = roundTo(Math.max(-1, Math.min(1, correlation)), 4);
        }
        if (channelRmsDbfs[0] !== null && channelRmsDbfs[1] !== null) {
          channelImbalanceDb = roundTo(channelRmsDbfs[0] - channelRmsDbfs[1], 2);
        } else if (channelRmsDbfs[0] === null && channelRmsDbfs[1] !== null) {
          silentChannelMessage = 'The left channel is silent while the right channel has audio.';
        } else if (channelRmsDbfs[0] !== null && channelRmsDbfs[1] === null) {
          silentChannelMessage = 'The right channel is silent while the left channel has audio.';
        }
      }

      const nonSilentFrames = frameRms.filter((value) => value > 1e-6).sort((a, b) => a - b);
      const noiseIndex = nonSilentFrames.length ? Math.min(nonSilentFrames.length - 1, Math.floor(nonSilentFrames.length * 0.1)) : 0;
      const noiseFloorDbfs = nonSilentFrames.length ? roundTo(toDbfs(nonSilentFrames[noiseIndex]), 2) : null;
      const potentialClipping = clippedSamples > 0;

      const conditions = [];
      if (potentialClipping) {
        conditions.push({
          id: 'clipping',
          severity: 'warning',
          message: 'The waveform has flat-topped runs at full scale. This may be clipping. Clipping repair is experimental and cannot restore missing detail.',
        });
      }
      if (potentialDcOffset) {
        conditions.push({
          id: 'dc-offset',
          severity: 'warning',
          message: 'The recording has a DC offset. DC offset removal can center the waveform.',
        });
      }
      if (channelImbalanceDb !== null && Math.abs(channelImbalanceDb) >= 1) {
        const louder = channelImbalanceDb > 0 ? 'left' : 'right';
        conditions.push({
          id: 'channel-imbalance',
          severity: 'warning',
          message: `The ${louder} channel is about ${Math.abs(channelImbalanceDb).toFixed(1)} dB louder than the other channel.`,
        });
      } else if (silentChannelMessage) {
        conditions.push({
          id: 'channel-imbalance',
          severity: 'warning',
          message: silentChannelMessage,
        });
      }
      if (stereoCorrelation !== null && stereoCorrelation < 0) {
        conditions.push({
          id: 'phase',
          severity: 'warning',
          message: 'The left and right channels are out of phase. Check the channel polarity.',
        });
      }

      finish(null, {
        analysisVersion: ANALYSIS_VERSION,
        file: {
          ...fileInfo,
          durationSec: roundTo(fileInfo.durationSec, 3),
        },
        measured: {
          durationSec: roundTo(measuredDurationSec, 3),
          integratedLufs: roundTo(integratedLufs, 1),
          integratedThresholdLufs: roundTo(integratedThresholdLufs, 1),
          shortTermMaxLufs: roundTo(shortTermMaxLufs, 1),
          momentaryMaxLufs: roundTo(momentaryMaxLufs, 1),
          loudnessRangeLu: roundTo(loudnessRangeLu, 1),
          truePeakDbfs: roundTo(truePeakDbfs, 2),
          samplePeakDbfs,
          rmsDbfs,
          channelRmsDbfs,
          crestFactorDb,
          dcOffset,
          stereoCorrelation,
          channelImbalanceDb,
          frequencyBands: frequencyMeter ? frequencyMeter.result() : [],
        },
        estimated: {
          noiseFloorDbfs,
          potentialClipping,
          clippedSamples,
          potentialDcOffset,
          conditions,
        },
      });
    });
  });
}

/**
 * Find leading and trailing silence and suggest trim points with a little padding.
 * The result is a plan only: nothing is changed or trimmed here.
 */
export async function detectSilenceBoundaries(filePath, options = {}) {
  const sourcePath = await assertNormalAudioFile(filePath);
  const ffmpeg = requireStudioFfmpeg();
  const thresholdDbfs = validateNumberOption(options.thresholdDbfs, -50, -90, -10, 'Silence threshold');
  const minSilenceSec = validateNumberOption(options.minSilenceSec, 0.25, 0.05, 60, 'Minimum silence');
  const padSec = validateNumberOption(options.padSec, 0.05, 0, 5, 'Padding');
  const fileInfo = await readSourceMetadata(sourcePath);
  if (!fileInfo.durationSec) throw analysisError(400, 'The recording length could not be read.');

  const args = [
    ffmpeg,
    '-nostdin',
    '-hide_banner',
    '-loglevel', 'info',
    '-nostats',
    '-protocol_whitelist', 'file',
    '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
    '-i', sourcePath,
    '-map', '0:a:0',
    '-vn', '-sn', '-dn',
    '-af', `silencedetect=noise=${formatNumber(thresholdDbfs)}dB:d=${formatNumber(minSilenceSec)}`,
    '-f', 'null',
    '-',
  ];
  const stderr = await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(analysisError(503, `FFmpeg could not start: ${error.message}`));
      return;
    }
    let output = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      reject(analysisError(500, 'Silence detection took too long.'));
    }, 120000);
    child.stderr.on('data', (chunk) => {
      if (output.length < 1024 * 1024) output += chunk.toString();
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(analysisError(503, `FFmpeg could not start: ${error.message}`));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(analysisError(400, 'This audio file could not be checked for silence.'));
        return;
      }
      resolve(output);
    });
  });

  const duration = fileInfo.durationSec;
  const intervals = [];
  let open = null;
  for (const line of stderr.split(/\r?\n/)) {
    let match = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (match) {
      open = Math.max(0, Number(match[1]));
      continue;
    }
    match = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (match && open !== null) {
      intervals.push({ start: open, end: Math.min(duration, Math.max(open, Number(match[1]))) });
      open = null;
    }
  }
  if (open !== null) intervals.push({ start: Math.min(duration, open), end: duration });

  const leading = intervals.find((item) => item.start <= 0.02 && item.end > item.start);
  const trailing = [...intervals].reverse().find((item) => item.end >= duration - 0.05 && item.end > item.start);
  const leadingSilenceSec = leading ? leading.end : 0;
  const trailingSilenceSec = trailing ? Math.max(0, duration - trailing.start) : 0;
  let startSec = leading ? Math.max(0, leading.end - padSec) : 0;
  let endSec = trailing ? Math.min(duration, trailing.start + padSec) : duration;
  if (endSec - startSec < 0.05) {
    startSec = 0;
    endSec = duration;
  }
  return {
    durationSec: roundTo(duration, 3),
    thresholdDbfs,
    minSilenceSec,
    padSec,
    leadingSilenceSec: roundTo(leadingSilenceSec, 3),
    trailingSilenceSec: roundTo(trailingSilenceSec, 3),
    startSec: roundTo(startSec, 3),
    endSec: roundTo(endSec, 3),
  };
}
