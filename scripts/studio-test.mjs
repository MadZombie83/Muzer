// Audio Studio Stage 1 synthetic regression tests.
// Builds small deterministic audio fixtures (tones, noise, clipping, hum, clicks,
// stereo phase, dynamic level) and checks analysis values, filter effects, output
// formats and source-file protection. Run with: npm run studio-test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, symlinkSync, rmSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  analyzeAudio,
  detectSilenceBoundaries,
  OCTAVE_BAND_CENTERS,
} from '../server/audio-analysis.mjs';
import {
  buildStudioFilterGraph,
  listStudioEffects,
  renderStudioAudio,
  STUDIO_RENDER_FORMATS,
  validateStudioChain,
} from '../server/studio-engine.mjs';
import { hashFile, lstatOrNull } from '../server/safety.mjs';
import { findFfmpeg } from '../server/tape.mjs';

const SAMPLE_RATE = 48000;
const FFMPEG = findFfmpeg();
if (!FFMPEG) {
  console.error('studio-test: FFmpeg was not found. Run "npm install" first.');
  process.exit(1);
}

let passed = 0;
const failures = [];
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'muzer-studio-test-'));
process.once('exit', () => {
  try { rmSync(tempRoot, { recursive: true, force: true }); } catch { /* best effort if fixture setup fails */ }
});
const fixturesDir = path.join(tempRoot, 'fixtures');
const outDir = path.join(tempRoot, 'out');
await fsp.mkdir(fixturesDir, { recursive: true });
await fsp.mkdir(outDir, { recursive: true });
const fixture = (name) => path.join(fixturesDir, name);

function close(actual, expected, tolerance, label) {
  assert.ok(
    typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual}`,
  );
}

async function expectStatus(action, status, label) {
  let thrown = null;
  try {
    await action();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown, `${label}: expected an error with status ${status}`);
  assert.equal(thrown.status, status, `${label}: expected status ${status}, got ${thrown.status} (${thrown.message})`);
  return thrown;
}

async function test(name, run) {
  try {
    await run();
    passed++;
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL - ${name}`);
    console.error(error?.stack || error?.message || error);
  }
}

// ---------- Fixture helpers ----------
function makeSine(durationSec, frequency, amplitude, sampleRate = SAMPLE_RATE, phase = 0) {
  const length = Math.round(durationSec * sampleRate);
  const samples = new Float64Array(length);
  for (let index = 0; index < length; index++) {
    samples[index] = amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate + phase);
  }
  return samples;
}

function makeNoise(length, amplitude, seed) {
  let state = seed >>> 0;
  const samples = new Float64Array(length);
  for (let index = 0; index < length; index++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    samples[index] = (((state >>> 8) & 0xffffff) / 0xffffff * 2 - 1) * amplitude;
  }
  return samples;
}

function sumSignals(...signals) {
  const length = Math.max(...signals.map((signal) => signal.length));
  const result = new Float64Array(length);
  for (const signal of signals) {
    for (let index = 0; index < signal.length; index++) result[index] += signal[index];
  }
  return result;
}

function concatSignals(...signals) {
  const result = new Float64Array(signals.reduce((total, signal) => total + signal.length, 0));
  let offset = 0;
  for (const signal of signals) {
    result.set(signal, offset);
    offset += signal.length;
  }
  return result;
}

function writeWav(filePath, channels, sampleRate = SAMPLE_RATE, bits = 16) {
  const frames = channels[0].length;
  const bytesPerSample = bits / 8;
  const dataSize = frames * channels.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels.length, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels.length * bytesPerSample, 28);
  buffer.writeUInt16LE(channels.length * bytesPerSample, 32);
  buffer.writeUInt16LE(bits, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  let offset = 44;
  const scale = bits === 16 ? 32767 : 8388607;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels.length; channel++) {
      const clamped = Math.max(-1, Math.min(1, channels[channel][frame]));
      const value = Math.round(clamped * scale);
      if (bits === 16) buffer.writeInt16LE(value, offset);
      else buffer.writeIntLE(value, offset, 3);
      offset += bytesPerSample;
    }
  }
  writeFileSync(filePath, buffer);
}

function transcode(source, destination, extraArgs) {
  const result = spawnSync(
    FFMPEG,
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-i', source, ...extraArgs, destination],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error(`fixture transcode failed: ${result.stderr}`);
}

function decodeFloat(filePath) {
  const result = spawnSync(
    FFMPEG,
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', filePath, '-map', '0:a:0', '-f', 'f32le', 'pipe:1'],
    { maxBuffer: 128 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error(`decode failed for ${path.basename(filePath)}: ${result.stderr}`);
  const raw = new Uint8Array(result.stdout);
  return new Float32Array(raw.buffer, 0, Math.floor(raw.length / 4));
}

function segmentMetrics(floats, channels, sampleRate, startSec, endSec) {
  const frames = Math.floor(floats.length / channels);
  const start = Math.max(0, Math.floor(startSec * sampleRate));
  const end = endSec === null || endSec === undefined ? frames : Math.min(frames, Math.floor(endSec * sampleRate));
  let sumSquares = 0;
  let count = 0;
  for (let frame = start; frame < end; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const value = floats[frame * channels + channel];
      sumSquares += value * value;
      count++;
    }
  }
  const meanSquare = count ? sumSquares / count : 0;
  return { meanSquare, rmsDb: meanSquare > 0 ? 10 * Math.log10(meanSquare) : -Infinity };
}

function stereoMetrics(floats, sampleRate, startSec = 0, endSec = null) {
  const frames = Math.floor(floats.length / 2);
  const start = Math.max(0, Math.floor(startSec * sampleRate));
  const end = endSec === null || endSec === undefined ? frames : Math.min(frames, Math.floor(endSec * sampleRate));
  let left = 0;
  let right = 0;
  let cross = 0;
  let mid = 0;
  let side = 0;
  let count = 0;
  for (let frame = start; frame < end; frame++) {
    const l = floats[frame * 2];
    const r = floats[frame * 2 + 1];
    const m = (l + r) / 2;
    const s = (l - r) / 2;
    left += l * l;
    right += r * r;
    cross += l * r;
    mid += m * m;
    side += s * s;
    count++;
  }
  const db = (value) => (value > 0 && count ? 10 * Math.log10(value / count) : -Infinity);
  return {
    leftDb: db(left),
    rightDb: db(right),
    midDb: db(mid),
    sideDb: db(side),
    correlation: left > 0 && right > 0 ? cross / Math.sqrt(left * right) : 0,
  };
}

function zeroCrossHz(floats, channels, sampleRate, channel, startSec = 0.15, endSec = null) {
  const frames = Math.floor(floats.length / channels);
  const start = Math.max(1, Math.floor(startSec * sampleRate));
  const end = endSec === null || endSec === undefined ? frames : Math.min(frames, Math.floor(endSec * sampleRate));
  let crossings = 0;
  let previous = floats[start * channels + channel];
  for (let frame = start + 1; frame < end; frame++) {
    const current = floats[frame * channels + channel];
    if (previous < 0 && current >= 0) crossings++;
    previous = current;
  }
  return crossings / ((end - start) / sampleRate);
}

function bandShare(report, centerHz) {
  const band = report.measured.frequencyBands.find((item) => item.centerHz === centerHz);
  assert.ok(band, `missing frequency band ${centerHz} Hz`);
  return band.share;
}

async function renderTo(name, sourceName, chain, options = {}) {
  const format = options.format || 'wav';
  const destination = path.join(outDir, `${name}.${format}`);
  const result = await renderStudioAudio({
    ...options,
    sourcePath: fixture(sourceName),
    chain,
    destination,
    format,
  });
  return { result, destination };
}

// ---------- Fixtures ----------
const tone = makeSine(3, 1000, 0.4);
writeWav(fixture('tone.wav'), [tone, tone]);
writeWav(fixture('mono.wav'), [makeSine(1, 440, 0.3)]);

const hum = sumSignals(makeSine(2, 60, 0.3), makeSine(2, 1000, 0.3));
writeWav(fixture('hum.wav'), [hum, hum]);
const bandTones = sumSignals(makeSine(2, 60, 0.3), makeSine(2, 4000, 0.3));
writeWav(fixture('band.wav'), [bandTones, bandTones]);
const dcOffset = sumSignals(makeSine(2, 440, 0.3), new Float64Array(Math.round(2 * SAMPLE_RATE)).fill(0.2));
writeWav(fixture('dc.wav'), [dcOffset, dcOffset]);
const clipped = makeSine(1, 440, 1.5);
writeWav(fixture('clipped.wav'), [clipped, clipped]);
writeWav(fixture('imbalanced.wav'), [makeSine(1, 440, 0.4), makeSine(1, 440, 0.2)]);
const opposite = makeSine(1, 440, -0.3);
writeWav(fixture('phase.wav'), [makeSine(1, 440, 0.3), opposite]);
writeWav(fixture('dead-channel.wav'), [makeSine(1, 440, 0.3), new Float64Array(SAMPLE_RATE)]);

{
  const length = Math.round(3 * SAMPLE_RATE);
  const left = makeNoise(length, 0.02, 101);
  const right = makeNoise(length, 0.02, 202);
  const tonePart = makeSine(0.5, 440, 0.3);
  for (let index = 0; index < tonePart.length; index++) {
    left[index] = tonePart[index];
    right[index] = tonePart[index];
  }
  writeWav(fixture('noisy.wav'), [left, right]);
}
writeWav(fixture('noise-only.wav'), [makeNoise(2 * SAMPLE_RATE, 0.02, 303), makeNoise(2 * SAMPLE_RATE, 0.02, 404)]);

{
  const clicks = makeSine(2, 440, 0.3);
  for (const timeSec of [0.3, 0.8, 1.3, 1.8]) {
    const start = Math.round(timeSec * SAMPLE_RATE);
    for (let offset = 0; offset < 12; offset++) {
      clicks[start + offset] += 0.65 * Math.sin(Math.PI * (offset / 11));
    }
  }
  writeWav(fixture('clicks.wav'), [clicks, clicks]);
}
const sibilant = sumSignals(makeSine(2, 1000, 0.3), makeSine(2, 7000, 0.5));
writeWav(fixture('sibilant.wav'), [sibilant, sibilant]);
const quietDynamic = makeSine(2, 440, 0.03);
const loudDynamic = makeSine(2, 440, 0.7);
writeWav(fixture('dynamic.wav'), [concatSignals(quietDynamic, loudDynamic), concatSignals(quietDynamic, loudDynamic)]);
writeWav(fixture('gate-input.wav'), [
  concatSignals(makeSine(2, 440, 0.003), makeSine(2, 440, 0.7)),
  concatSignals(makeSine(2, 440, 0.003), makeSine(2, 440, 0.7)),
]);
const limiterTone = makeSine(2, 1000, 0.85);
writeWav(fixture('limiter-input.wav'), [limiterTone, limiterTone]);
const twoTone = sumSignals(makeSine(2, 100, 0.25), makeSine(2, 8000, 0.25));
writeWav(fixture('two-tone.wav'), [twoTone, twoTone]);
const eqTone = sumSignals(makeSine(2, 1000, 0.25), makeSine(2, 8000, 0.25));
writeWav(fixture('eq-tone.wav'), [eqTone, eqTone]);
const sideLeft = sumSignals(makeSine(2, 440, 0.3), makeSine(2, 880, 0.15));
const sideRight = sumSignals(makeSine(2, 440, 0.3), makeSine(2, 880, -0.15));
writeWav(fixture('side.wav'), [sideLeft, sideRight]);
writeWav(fixture('channel-id.wav'), [makeSine(1, 440, 0.4), makeSine(1, 880, 0.2)]);

{
  const frames = Math.round(3.2 * SAMPLE_RATE);
  const left = new Float64Array(frames);
  const tonePart = makeSine(2, 440, 0.3);
  left.set(tonePart, Math.round(0.5 * SAMPLE_RATE));
  writeWav(fixture('silence-trim.wav'), [left, left]);
}
writeWav(fixture('silence-only.wav'), [new Float64Array(SAMPLE_RATE), new Float64Array(SAMPLE_RATE)]);
writeWav(fixture('multi-channel.wav'), Array.from({ length: 6 }, () => new Float64Array(Math.round(0.1 * SAMPLE_RATE))));
writeFileSync(fixture('not-audio.wav'), 'this is not an audio file');

transcode(fixture('tone.wav'), fixture('flac24.flac'), ['-c:a', 'flac', '-sample_fmt', 's32']);
transcode(fixture('tone.wav'), fixture('mp3.mp3'), ['-c:a', 'libmp3lame', '-b:a', '320k']);
let sourceLinkCreated = false;
try {
  symlinkSync(fixture('tone.wav'), fixture('link.wav'));
  sourceLinkCreated = true;
} catch { /* symlinks may not be allowed on this system */ }

// ---------- Tests ----------
await test('effect registry lists all Stage 1 tools with labels and defaults', () => {
  const effects = listStudioEffects();
  const ids = effects.map((effect) => effect.id);
  const expected = [
    'highpass', 'lowpass', 'dcRemoval', 'humRemoval', 'noiseReduction', 'declick',
    'declip', 'deesser', 'speedCorrection', 'channelGain', 'channelSwap', 'phaseInvert',
    'stereoToMono', 'monoToStereo', 'stereoWidth', 'bass', 'treble', 'parametricEq',
    'graphicEq', 'saturation', 'compressor', 'noiseGate', 'limiter', 'gain',
    'loudnessNormalize', 'fade', 'trim',
  ];
  for (const id of expected) assert.ok(ids.includes(id), `missing effect ${id}`);
  assert.equal(new Set(ids).size, ids.length, 'effect ids must be unique');
  for (const effect of effects) {
    assert.ok(effect.label && effect.description, `${effect.id} needs a label and description`);
    assert.ok(['enhance', 'restore', 'master'].includes(effect.group), `${effect.id} group`);
    assert.ok(Array.isArray(effect.params), `${effect.id} params`);
    assert.equal(typeof effect.experimental, 'boolean');
    assert.ok([null, 1, 2].includes(effect.inputChannels), `${effect.id} inputChannels`);
    assert.ok([null, 1, 2].includes(effect.outputChannels), `${effect.id} outputChannels`);
    for (const param of effect.params) {
      assert.ok(param.name && param.label && param.type, `${effect.id} param metadata`);
      assert.ok(Object.hasOwn(param, 'default'), `${effect.id}.${param.name} default`);
    }
    const normalized = validateStudioChain([{ id: effect.id }]);
    assert.equal(normalized[0].id, effect.id);
    assert.equal(normalized[0].enabled, true);
    const graph = buildStudioFilterGraph([{ id: effect.id }], {
      durationSec: 10,
      sampleRate: 48000,
      channels: effect.inputChannels ?? 2,
    });
    assert.equal(typeof graph, 'string');
    assert.ok(!graph.includes('undefined') && !graph.includes('NaN'), `${effect.id} graph: ${graph}`);
  }
  const declip = effects.find((effect) => effect.id === 'declip');
  assert.equal(declip.experimental, true);
  assert.match(declip.label, /experimental/i);
  assert.equal(effects.filter((effect) => effect.experimental).length, 1);
  const limiter = effects.find((effect) => effect.id === 'limiter');
  assert.match(limiter.description, /not .*true-peak/i);
  const speed = effects.find((effect) => effect.id === 'speedCorrection');
  assert.match(speed.description, /wow and flutter/i);
  const byId = Object.fromEntries(effects.map((effect) => [effect.id, effect]));
  for (const id of ['channelGain', 'channelSwap', 'phaseInvert', 'stereoToMono', 'stereoWidth']) {
    assert.equal(byId[id].inputChannels, 2, `${id} needs stereo input`);
  }
  assert.equal(byId.monoToStereo.inputChannels, 1);
  assert.equal(byId.stereoToMono.outputChannels, 1);
  assert.equal(byId.monoToStereo.outputChannels, 2);
  assert.equal(byId.highpass.inputChannels, null);
  assert.deepEqual(Object.keys(STUDIO_RENDER_FORMATS), ['wav', 'flac', 'mp3']);
});

await test('filter graph builder orders effects, fills defaults and skips disabled tools', () => {
  assert.equal(
    buildStudioFilterGraph([{ id: 'highpass' }, { id: 'gain', params: { gainDb: -3 } }]),
    'highpass=f=80:poles=2,volume=-3dB',
  );
  assert.equal(buildStudioFilterGraph([{ id: 'gain', enabled: false, params: { gainDb: 12 } }]), '');
  const normalized = validateStudioChain([{ id: 'highpass', params: { frequencyHz: 120 } }]);
  assert.equal(normalized[0].params.frequencyHz, 120);
  assert.equal(normalized[0].params.poles, 2);
  assert.equal(
    buildStudioFilterGraph([{ id: 'trim', params: { startSec: 0.5, endSec: 2.5 } }]),
    'atrim=start=0.5:end=2.5,asetpts=PTS-STARTPTS',
  );
  assert.equal(
    buildStudioFilterGraph([{ id: 'stereoWidth', params: { width: 0.5 } }]),
    'pan=stereo|c0=0.75*c0+0.25*c1|c1=0.25*c0+0.75*c1',
  );
  const fadeAfterTrim = buildStudioFilterGraph(
    [{ id: 'trim', params: { startSec: 0.5, endSec: 2.5 } }, { id: 'fade', params: { fadeInSec: 0.2, fadeOutSec: 0.2 } }],
    { durationSec: 3 },
  );
  assert.match(fadeAfterTrim, /afade=t=out:st=1\.8:d=0\.2/);
  const fadeAfterSpeed = buildStudioFilterGraph(
    [{ id: 'speedCorrection', params: { factor: 1.02 } }, { id: 'fade', params: { fadeInSec: 0, fadeOutSec: 0.5 } }],
    { durationSec: 3 },
  );
  assert.match(fadeAfterSpeed, /afade=t=out:st=2\.441176:d=0\.5/);
  assert.throws(() => buildStudioFilterGraph([{ id: 'fade' }]), (error) => error.status === 400);
  assert.throws(() => buildStudioFilterGraph([{ id: 'channelSwap' }], { channels: 1 }), (error) => error.status === 400);
  assert.equal(
    buildStudioFilterGraph([{ id: 'monoToStereo' }, { id: 'channelSwap' }], { channels: 1 }),
    'pan=stereo|c0=c0|c1=c0,pan=stereo|c0=c1|c1=c0',
  );
  assert.throws(
    () => buildStudioFilterGraph([{ id: 'stereoToMono' }, { id: 'channelSwap' }], { channels: 2 }),
    (error) => error.status === 400,
  );
});

await test('chain validation rejects bad effects and bad settings', async () => {
  assert.throws(() => validateStudioChain('nope'), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'unknownTool' }]), (error) => error.status === 400);
  for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.throws(() => validateStudioChain([{ id }]), (error) => error.status === 400, `prototype id ${id}`);
  }
  assert.throws(() => validateStudioChain([{ id: 'stereoToMono' }, { id: 'channelSwap' }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([null]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'gain', params: { gainDb: 61 } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'gain', params: { gainDb: 'loud' } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'gain', params: { unknownSetting: 1 } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'gain', enabled: 'yes' }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain(Array.from({ length: 65 }, () => ({ id: 'gain' }))), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'loudnessNormalize' }, { id: 'loudnessNormalize' }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'humRemoval', params: { harmonics: 2.5 } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'noiseReduction', params: { noiseType: 'pink' } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'speedCorrection', params: { factor: 0.2 } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'graphicEq', params: { bands: [0, 0, 0] } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'graphicEq', params: { bands: Array(10).fill(13) } }]), (error) => error.status === 400);
  assert.throws(() => validateStudioChain([{ id: 'parametricEq', params: { bands: [] } }]), (error) => error.status === 400);
  assert.throws(
    () => validateStudioChain([{ id: 'parametricEq', params: { bands: [{ frequencyHz: 1000, gainDb: 3, q: 1, extra: 1 }] } }]),
    (error) => error.status === 400,
  );
  assert.throws(
    () => validateStudioChain([{ id: 'parametricEq', params: { bands: [{ frequencyHz: 1000, gainDb: 30, q: 1 }] } }]),
    (error) => error.status === 400,
  );
  assert.throws(() => buildStudioFilterGraph([{ id: 'trim', params: { startSec: 2, endSec: 1 } }]), (error) => error.status === 400);
  assert.throws(
    () => buildStudioFilterGraph([{ id: 'trim', params: { startSec: 5 } }], { durationSec: 3 }),
    (error) => error.status === 400,
  );
  assert.throws(
    () => buildStudioFilterGraph([{ id: 'fade' }], { durationSec: 0.5 }),
    (error) => error.status === 400,
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, 'bad.wav'), chain: [{ id: 'nope' }] }),
    400,
    'render unknown effect',
  );
});

await test('analysis measures a pure tone accurately', async () => {
  const report = await analyzeAudio(fixture('tone.wav'));
  assert.equal(report.analysisVersion, 'studio-analysis-v1');
  assert.equal(report.file.channels, 2);
  assert.equal(report.file.sampleRate, 48000);
  assert.equal(report.file.bitDepth, 16);
  assert.equal(report.file.lossless, true);
  close(report.file.durationSec, 3, 0.02, 'file duration');
  close(report.measured.durationSec, 3, 0.02, 'measured duration');
  close(report.measured.rmsDbfs, -10.97, 0.3, 'RMS');
  close(report.measured.samplePeakDbfs, -7.96, 0.3, 'sample peak');
  close(report.measured.crestFactorDb, 3.01, 0.3, 'crest factor');
  assert.equal(report.measured.channelRmsDbfs.length, 2);
  close(report.measured.channelRmsDbfs[0], -10.97, 0.3, 'left RMS');
  close(report.measured.channelRmsDbfs[1], -10.97, 0.3, 'right RMS');
  assert.ok(Math.abs(report.measured.dcOffset[0]) < 0.002, 'DC offset');
  close(report.measured.stereoCorrelation, 1, 0.01, 'stereo correlation');
  assert.ok(Math.abs(report.measured.channelImbalanceDb) < 0.1, 'channel imbalance');
  assert.equal(report.measured.frequencyBands.length, 10);
  assert.ok(bandShare(report, 1000) > 0.9, `1 kHz share ${bandShare(report, 1000)}`);
  assert.ok(Number.isFinite(report.measured.integratedLufs), 'integrated loudness');
  assert.ok(report.measured.integratedLufs > -25 && report.measured.integratedLufs < 0, `integrated ${report.measured.integratedLufs}`);
  assert.ok(Number.isFinite(report.measured.integratedThresholdLufs), 'gating threshold');
  assert.ok(Number.isFinite(report.measured.truePeakDbfs), 'true peak');
  assert.ok(Number.isFinite(report.measured.loudnessRangeLu), 'loudness range');
  assert.ok(report.measured.shortTermMaxLufs === null || Number.isFinite(report.measured.shortTermMaxLufs));
  assert.equal(report.estimated.potentialClipping, false);
  assert.equal(report.estimated.potentialDcOffset, false);
  assert.equal(report.estimated.clippedSamples, 0);
  assert.deepEqual(report.estimated.conditions, []);
  assert.ok(Number.isFinite(report.estimated.noiseFloorDbfs));
  assert.deepEqual(OCTAVE_BAND_CENTERS, [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
});

await test('analysis estimates noise floor and detects clipping, DC offset, imbalance and phase', async () => {
  const noisy = await analyzeAudio(fixture('noisy.wav'));
  close(noisy.estimated.noiseFloorDbfs, -38.75, 2.5, 'noise floor');
  assert.ok(noisy.measured.rmsDbfs > noisy.estimated.noiseFloorDbfs + 10, 'tone must be above noise floor');

  const clippedReport = await analyzeAudio(fixture('clipped.wav'));
  assert.equal(clippedReport.estimated.potentialClipping, true);
  assert.ok(clippedReport.estimated.clippedSamples > 200, `clipped samples ${clippedReport.estimated.clippedSamples}`);
  close(clippedReport.measured.samplePeakDbfs, 0, 0.15, 'clipped peak');
  assert.ok(clippedReport.estimated.conditions.some((item) => item.id === 'clipping'));

  const dcReport = await analyzeAudio(fixture('dc.wav'));
  close(dcReport.measured.dcOffset[0], 0.2, 0.005, 'DC offset');
  assert.equal(dcReport.estimated.potentialDcOffset, true);
  assert.ok(dcReport.estimated.conditions.some((item) => item.id === 'dc-offset'));

  const imbalanced = await analyzeAudio(fixture('imbalanced.wav'));
  close(imbalanced.measured.channelImbalanceDb, 6.02, 0.3, 'channel imbalance');
  assert.ok(imbalanced.estimated.conditions.some((item) => item.id === 'channel-imbalance'));

  const phase = await analyzeAudio(fixture('phase.wav'));
  close(phase.measured.stereoCorrelation, -1, 0.02, 'phase correlation');
  assert.ok(phase.estimated.conditions.some((item) => item.id === 'phase'));

  const deadChannel = await analyzeAudio(fixture('dead-channel.wav'));
  close(deadChannel.measured.channelRmsDbfs[0], -13.47, 0.3, 'live channel RMS');
  assert.equal(deadChannel.measured.channelRmsDbfs[1], null);
  assert.equal(deadChannel.measured.channelImbalanceDb, null);
  const deadCondition = deadChannel.estimated.conditions.find((item) => item.id === 'channel-imbalance');
  assert.ok(deadCondition, 'dead channel must add a channel-imbalance condition');
  assert.match(deadCondition.message, /right channel is silent/i);
});

await test('analysis handles mono, FLAC and MP3 sources', async () => {
  const mono = await analyzeAudio(fixture('mono.wav'));
  assert.equal(mono.file.channels, 1);
  assert.equal(mono.measured.channelRmsDbfs.length, 1);
  assert.equal(mono.measured.stereoCorrelation, null);
  assert.equal(mono.measured.channelImbalanceDb, null);
  close(mono.measured.rmsDbfs, -13.47, 0.3, 'mono RMS');
  assert.ok(bandShare(mono, 500) > 0.9);

  const flac = await analyzeAudio(fixture('flac24.flac'));
  assert.equal(flac.file.lossless, true);
  assert.equal(flac.file.bitDepth, 24);
  assert.equal(flac.file.sampleRate, 48000);
  close(flac.measured.rmsDbfs, -10.97, 0.3, 'FLAC RMS');
  close(flac.measured.durationSec, 3, 0.03, 'FLAC duration');

  const mp3 = await analyzeAudio(fixture('mp3.mp3'));
  assert.equal(mp3.file.lossless, false);
  assert.equal(mp3.file.sampleRate, 48000);
  assert.ok(mp3.file.bitrateKbps >= 250 && mp3.file.bitrateKbps <= 350, `MP3 bitrate ${mp3.file.bitrateKbps}`);
  close(mp3.measured.durationSec, 3, 0.2, 'MP3 duration');
  close(mp3.measured.rmsDbfs, -10.97, 0.8, 'MP3 RMS');
  assert.ok(Number.isFinite(mp3.measured.integratedLufs));
});

await test('analysis rejects missing, linked, unsupported and unreadable files', async () => {
  await expectStatus(() => analyzeAudio(fixture('missing.wav')), 404, 'missing file');
  await expectStatus(() => analyzeAudio(fixturesDir), 400, 'directory');
  await expectStatus(() => analyzeAudio(fixture('multi-channel.wav')), 400, 'multichannel file');
  await expectStatus(() => analyzeAudio(fixture('not-audio.wav')), 400, 'not audio');
  await expectStatus(() => analyzeAudio(''), 400, 'empty path');
  if (sourceLinkCreated) await expectStatus(() => analyzeAudio(fixture('link.wav')), 409, 'linked file');
});

await test('silence boundary detection finds leading and trailing silence', async () => {
  const toneResult = await detectSilenceBoundaries(fixture('tone.wav'));
  close(toneResult.leadingSilenceSec, 0, 0.02, 'tone leading silence');
  close(toneResult.trailingSilenceSec, 0, 0.02, 'tone trailing silence');
  assert.equal(toneResult.startSec, 0);
  close(toneResult.endSec, 3, 0.02, 'tone end');

  const padded = await detectSilenceBoundaries(fixture('silence-trim.wav'), { thresholdDbfs: -50, minSilenceSec: 0.25, padSec: 0.05 });
  close(padded.durationSec, 3.2, 0.02, 'padded duration');
  close(padded.leadingSilenceSec, 0.5, 0.04, 'leading silence');
  close(padded.trailingSilenceSec, 0.7, 0.04, 'trailing silence');
  close(padded.startSec, 0.45, 0.05, 'suggested start');
  close(padded.endSec, 2.55, 0.05, 'suggested end');

  const silent = await detectSilenceBoundaries(fixture('silence-only.wav'));
  assert.equal(silent.startSec, 0);
  close(silent.endSec, 1, 0.03, 'all-silence keeps full length');
  await expectStatus(() => detectSilenceBoundaries(fixture('silence-trim.wav'), { thresholdDbfs: -200 }), 400, 'bad threshold');
  await expectStatus(() => detectSilenceBoundaries(fixture('missing.wav')), 404, 'missing silence file');
});

await test('channel requirements and effective channel counts are enforced', async () => {
  const mono = fixture('mono.wav');
  const stereo = fixture('tone.wav');
  for (const id of ['channelGain', 'channelSwap', 'phaseInvert', 'stereoToMono', 'stereoWidth']) {
    await expectStatus(
      () => renderStudioAudio({ sourcePath: mono, destination: path.join(outDir, `mono-${id}.wav`), chain: [{ id }] }),
      400,
      `${id} on mono`,
    );
  }
  await expectStatus(
    () => renderStudioAudio({ sourcePath: stereo, destination: path.join(outDir, 'stereo-mono-to-stereo.wav'), chain: [{ id: 'monoToStereo' }] }),
    400,
    'monoToStereo on stereo',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: stereo, destination: path.join(outDir, 'stereo-to-mono-then-swap.wav'), chain: [{ id: 'stereoToMono' }, { id: 'channelSwap' }] }),
    400,
    'swap after stereoToMono',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: stereo, destination: path.join(outDir, 'stereo-loudnorm-swap.wav'), chain: [{ id: 'stereoToMono' }, { id: 'loudnessNormalize' }, { id: 'channelSwap' }] }),
    400,
    'swap after loudness split from mono',
  );
  const disabled = await renderTo('mono-disabled-stereo', 'mono.wav', [{ id: 'stereoWidth', enabled: false }]);
  assert.deepEqual(disabled.result.effects, []);
  assert.equal(disabled.result.channels, 1);

  const downmix = await renderTo('stereo-downmix', 'tone.wav', [{ id: 'stereoToMono' }]);
  assert.equal(downmix.result.channels, 1);
  assert.equal((await analyzeAudio(downmix.destination)).file.channels, 1);

  const upmix = await renderTo('mono-upmix', 'mono.wav', [{ id: 'monoToStereo' }, { id: 'channelSwap' }]);
  assert.equal(upmix.result.channels, 2);
  assert.equal((await analyzeAudio(upmix.destination)).file.channels, 2);

  const roundTrip = await renderTo('stereo-mono-stereo', 'tone.wav', [
    { id: 'stereoToMono' },
    { id: 'monoToStereo' },
    { id: 'loudnessNormalize', params: { targetLufs: -18, truePeakDb: -1.5, lraLu: 11 } },
    { id: 'stereoWidth', params: { width: 1.2 } },
  ], { bitDepth: 24 });
  assert.equal(roundTrip.result.channels, 2);
  const roundTripReport = await analyzeAudio(roundTrip.destination);
  assert.equal(roundTripReport.file.channels, 2);
  close(roundTripReport.measured.integratedLufs, -18, 0.9, 'round-trip normalized loudness');
  assert.ok(roundTripReport.measured.stereoCorrelation > 0.99, 'upmixed output stays coherent');

  const override = await renderTo('stereo-downmix-override', 'tone.wav', [{ id: 'stereoToMono' }], { channels: 2 });
  assert.equal(override.result.channels, 2);
  assert.equal((await analyzeAudio(override.destination)).file.channels, 2);

  const outputs = await fsp.readdir(outDir);
  for (const name of ['mono-channelGain', 'mono-channelSwap', 'mono-phaseInvert', 'mono-stereoToMono', 'mono-stereoWidth', 'stereo-mono-to-stereo', 'stereo-to-mono-then-swap', 'stereo-loudnorm-swap']) {
    assert.ok(!outputs.includes(`${name}.wav`), `rejected chain must not write ${name}.wav`);
  }
});

await test('identity render keeps audio, records checksums and protects the source', async () => {
  const sourceBefore = await fsp.stat(fixture('tone.wav'));
  const sourceHash = await hashFile(fixture('tone.wav'));
  const { result, destination } = await renderTo('identity', 'tone.wav', []);
  assert.equal(result.ok, true);
  assert.equal(result.sourceSha256, sourceHash);
  assert.equal(result.outputSha256, await hashFile(destination));
  assert.equal(result.size, (await fsp.stat(destination)).size);
  assert.equal(result.format, 'wav');
  assert.equal(result.bitDepth, 16);
  assert.equal(result.sampleRate, 48000);
  assert.equal(result.channels, 2);
  assert.deepEqual(result.effects, []);
  const report = await analyzeAudio(destination);
  assert.equal(report.file.lossless, true);
  assert.equal(report.file.bitDepth, 16);
  assert.equal(report.file.channels, 2);
  close(report.measured.rmsDbfs, -10.97, 0.12, 'identity RMS');
  close(report.measured.samplePeakDbfs, -7.96, 0.12, 'identity peak');
  close(report.measured.durationSec, 3, 0.02, 'identity duration');
  const sourceAfter = await fsp.stat(fixture('tone.wav'));
  assert.equal(await hashFile(fixture('tone.wav')), sourceHash, 'source content must not change');
  assert.equal(sourceAfter.mtimeMs, sourceBefore.mtimeMs, 'source modification time must not change');
  assert.equal(sourceAfter.size, sourceBefore.size, 'source size must not change');
});

await test('disabled effects, ordered gains and gain changes work', async () => {
  const disabled = await renderTo('disabled-gain', 'tone.wav', [{ id: 'gain', enabled: false, params: { gainDb: 9 } }]);
  assert.deepEqual(disabled.result.effects, []);
  const disabledReport = await analyzeAudio(disabled.destination);
  close(disabledReport.measured.rmsDbfs, -10.97, 0.15, 'disabled effect RMS');

  const ordered = await renderTo('ordered', 'tone.wav', [
    { id: 'gain', params: { gainDb: -6 } },
    { id: 'gain', params: { gainDb: 6 } },
  ]);
  assert.deepEqual(ordered.result.effects, ['gain', 'gain']);
  const orderedReport = await analyzeAudio(ordered.destination);
  close(orderedReport.measured.rmsDbfs, -10.97, 0.15, 'ordered gain RMS');

  const boosted = await renderTo('gain-plus-6', 'tone.wav', [{ id: 'gain', params: { gainDb: 6 } }]);
  const boostedReport = await analyzeAudio(boosted.destination);
  close(boostedReport.measured.rmsDbfs, -4.97, 0.25, 'gain +6 RMS');
  close(boostedReport.measured.samplePeakDbfs, -1.96, 0.3, 'gain +6 peak');
  assert.equal(boosted.result.sourceSha256, await hashFile(fixture('tone.wav')));
});

await test('high-pass and low-pass filters change the intended frequency bands', async () => {
  const baseline = await analyzeAudio(fixture('band.wav'));
  const baseLow = bandShare(baseline, 63);
  const baseHigh = bandShare(baseline, 4000);
  assert.ok(baseLow > 0.3 && baseHigh > 0.3, `baseline shares ${baseLow}/${baseHigh}`);

  const highpass = await renderTo('highpass', 'band.wav', [{ id: 'highpass', params: { frequencyHz: 200, poles: 2 } }]);
  const highpassReport = await analyzeAudio(highpass.destination);
  assert.ok(bandShare(highpassReport, 63) < baseLow * 0.25, `highpass 63 Hz share ${bandShare(highpassReport, 63)}`);
  assert.ok(bandShare(highpassReport, 4000) > 0.85, `highpass 4 kHz share ${bandShare(highpassReport, 4000)}`);

  const lowpass = await renderTo('lowpass', 'band.wav', [{ id: 'lowpass', params: { frequencyHz: 1000, poles: 2 } }]);
  const lowpassReport = await analyzeAudio(lowpass.destination);
  assert.ok(bandShare(lowpassReport, 4000) < baseHigh * 0.15, `lowpass 4 kHz share ${bandShare(lowpassReport, 4000)}`);
  assert.ok(bandShare(lowpassReport, 63) > 0.85, `lowpass 63 Hz share ${bandShare(lowpassReport, 63)}`);
});

await test('DC offset removal recenters the waveform and keeps the tone', async () => {
  const removed = await renderTo('dc-removed', 'dc.wav', [{ id: 'dcRemoval' }], { bitDepth: 24 });
  const report = await analyzeAudio(removed.destination);
  assert.ok(Math.abs(report.measured.dcOffset[0]) < 0.003, `DC after removal ${report.measured.dcOffset[0]}`);
  close(report.measured.rmsDbfs, -13.47, 0.5, 'tone RMS after DC removal');
  assert.equal(report.estimated.potentialDcOffset, false);
  assert.ok(!report.estimated.conditions.some((item) => item.id === 'dc-offset'));
});

await test('hum removal cuts 60 Hz and leaves a 1 kHz tone', async () => {
  const baseline = await analyzeAudio(fixture('hum.wav'));
  const baseHum = bandShare(baseline, 63);
  assert.ok(baseHum > 0.35, `baseline hum share ${baseHum}`);
  const removed = await renderTo('hum-removed', 'hum.wav', [{ id: 'humRemoval', params: { frequencyHz: 60, depthDb: 36, harmonics: 4 } }]);
  const report = await analyzeAudio(removed.destination);
  assert.ok(bandShare(report, 63) < baseHum * 0.2, `hum share after removal ${bandShare(report, 63)}`);
  assert.ok(bandShare(report, 1000) > 0.8, `1 kHz share ${bandShare(report, 1000)}`);
});

await test('spectral noise reduction lowers steady noise', async () => {
  const baseline = await analyzeAudio(fixture('noise-only.wav'));
  const reduced = await renderTo('noise-reduced', 'noise-only.wav', [{ id: 'noiseReduction' }], { bitDepth: 24 });
  const report = await analyzeAudio(reduced.destination);
  assert.ok(report.measured.rmsDbfs < baseline.measured.rmsDbfs - 5, `noise RMS ${baseline.measured.rmsDbfs} -> ${report.measured.rmsDbfs}`);
});

await test('click removal lowers click peaks without changing the tone level much', async () => {
  const baseline = await analyzeAudio(fixture('clicks.wav'));
  assert.ok(baseline.measured.samplePeakDbfs > -4, `click fixture peak ${baseline.measured.samplePeakDbfs}`);
  const cleaned = await renderTo('declicked', 'clicks.wav', [{ id: 'declick' }], { bitDepth: 24 });
  const report = await analyzeAudio(cleaned.destination);
  assert.ok(report.measured.samplePeakDbfs < baseline.measured.samplePeakDbfs - 2, `declick peak ${baseline.measured.samplePeakDbfs} -> ${report.measured.samplePeakDbfs}`);
  close(report.measured.durationSec, 2, 0.04, 'declick duration');
  assert.ok(Math.abs(report.measured.rmsDbfs - baseline.measured.rmsDbfs) < 1.2, 'declick RMS change');
});

await test('experimental clipping repair runs, decodes and does not add clipped samples', async () => {
  const baseline = await analyzeAudio(fixture('clipped.wav'));
  const repaired = await renderTo('declipped', 'clipped.wav', [{ id: 'declip' }], { bitDepth: 24 });
  const report = await analyzeAudio(repaired.destination);
  assert.ok(report.estimated.clippedSamples <= baseline.estimated.clippedSamples, `clipped samples ${baseline.estimated.clippedSamples} -> ${report.estimated.clippedSamples}`);
  close(report.measured.durationSec, 1, 0.05, 'declip duration');
});

await test('de-esser reduces 7 kHz sibilance and keeps 1 kHz', async () => {
  const baseline = await analyzeAudio(fixture('sibilant.wav'));
  const baseHigh = bandShare(baseline, 8000);
  const baseMid = bandShare(baseline, 1000);
  assert.ok(baseHigh > 0.5 && baseMid > 0.15, `sibilant baseline ${baseHigh}/${baseMid}`);
  const reduced = await renderTo('deessed', 'sibilant.wav', [{ id: 'deesser' }]);
  const report = await analyzeAudio(reduced.destination);
  assert.ok(bandShare(report, 8000) < baseHigh * 0.6, `sibilance share ${baseHigh} -> ${bandShare(report, 8000)}`);
  assert.ok(bandShare(report, 1000) > baseMid * 1.2, `1 kHz share ${baseMid} -> ${bandShare(report, 1000)}`);
  assert.ok(report.measured.rmsDbfs < baseline.measured.rmsDbfs - 1.5, 'total RMS should fall');
});

await test('manual speed and pitch correction changes duration and pitch together', async () => {
  const corrected = await renderTo('speed', 'tone.wav', [{ id: 'speedCorrection', params: { factor: 1.02 } }]);
  const report = await analyzeAudio(corrected.destination);
  close(report.measured.durationSec, 3 / 1.02, 0.03, 'speed duration');
  const pcm = decodeFloat(corrected.destination);
  close(zeroCrossHz(pcm, 2, SAMPLE_RATE, 0), 1020, 8, 'speed pitch');
});

await test('channel gain, swap, phase inversion and stereo width act on the right channel or side', async () => {
  const channelBaseline = await analyzeAudio(fixture('channel-id.wav'));
  const gained = await renderTo('channel-gain', 'channel-id.wav', [{ id: 'channelGain', params: { leftDb: -6, rightDb: 0 } }], { bitDepth: 24 });
  const gainedReport = await analyzeAudio(gained.destination);
  close(gainedReport.measured.channelRmsDbfs[0], channelBaseline.measured.channelRmsDbfs[0] - 6, 0.3, 'left gain');
  close(gainedReport.measured.channelRmsDbfs[1], channelBaseline.measured.channelRmsDbfs[1], 0.2, 'right unchanged');

  const baselinePcm = decodeFloat(fixture('channel-id.wav'));
  close(zeroCrossHz(baselinePcm, 2, SAMPLE_RATE, 0), 440, 6, 'baseline left pitch');
  close(zeroCrossHz(baselinePcm, 2, SAMPLE_RATE, 1), 880, 6, 'baseline right pitch');
  const swapped = await renderTo('channel-swap', 'channel-id.wav', [{ id: 'channelSwap' }]);
  const swappedPcm = decodeFloat(swapped.destination);
  close(zeroCrossHz(swappedPcm, 2, SAMPLE_RATE, 0), 880, 6, 'swapped left pitch');
  close(zeroCrossHz(swappedPcm, 2, SAMPLE_RATE, 1), 440, 6, 'swapped right pitch');
  const swappedReport = await analyzeAudio(swapped.destination);
  close(swappedReport.measured.channelImbalanceDb, -channelBaseline.measured.channelImbalanceDb, 0.3, 'swapped imbalance');

  const inverted = await renderTo('phase-left', 'tone.wav', [{ id: 'phaseInvert', params: { channel: 'left' } }]);
  const invertedReport = await analyzeAudio(inverted.destination);
  close(invertedReport.measured.stereoCorrelation, -1, 0.02, 'inverted phase correlation');

  const width = await renderTo('width', 'side.wav', [{ id: 'stereoWidth', params: { width: 1.5 } }], { bitDepth: 24 });
  const before = stereoMetrics(decodeFloat(fixture('side.wav')), SAMPLE_RATE);
  const after = stereoMetrics(decodeFloat(width.destination), SAMPLE_RATE);
  close(after.sideDb - before.sideDb, 3.52, 0.4, 'side gain for width 1.5');
  close(after.midDb - before.midDb, 0, 0.3, 'mid unchanged for width 1.5');
});

await test('stereo-to-mono and mono-to-stereo conversions change channel count', async () => {
  const mono = await renderTo('stereo-to-mono', 'tone.wav', [{ id: 'stereoToMono' }]);
  const monoReport = await analyzeAudio(mono.destination);
  assert.equal(monoReport.file.channels, 1);
  assert.equal(monoReport.measured.stereoCorrelation, null);
  close(monoReport.measured.rmsDbfs, -10.97, 0.3, 'downmix RMS');
  close(monoReport.measured.durationSec, 3, 0.03, 'downmix duration');

  const stereo = await renderTo('mono-to-stereo', 'mono.wav', [{ id: 'monoToStereo' }]);
  const stereoReport = await analyzeAudio(stereo.destination);
  assert.equal(stereoReport.file.channels, 2);
  close(stereoReport.measured.stereoCorrelation, 1, 0.02, 'upmix correlation');
  close(stereoReport.measured.channelRmsDbfs[0], -13.47, 0.3, 'upmix left RMS');
  close(stereoReport.measured.channelRmsDbfs[1], -13.47, 0.3, 'upmix right RMS');
});

await test('bass and treble shelves boost their bands', async () => {
  const baseline = await analyzeAudio(fixture('two-tone.wav'));
  const baseBass = bandShare(baseline, 125);
  const baseTreble = bandShare(baseline, 8000);
  assert.ok(baseBass > 0.3 && baseTreble > 0.3, `two-tone baseline ${baseBass}/${baseTreble}`);

  const bass = await renderTo('bass', 'two-tone.wav', [{ id: 'bass', params: { gainDb: 6, frequencyHz: 200 } }]);
  const bassReport = await analyzeAudio(bass.destination);
  assert.ok(bandShare(bassReport, 125) > baseBass + 0.15, `bass band share ${baseBass} -> ${bandShare(bassReport, 125)}`);

  const treble = await renderTo('treble', 'two-tone.wav', [{ id: 'treble', params: { gainDb: 6, frequencyHz: 4000 } }]);
  const trebleReport = await analyzeAudio(treble.destination);
  assert.ok(bandShare(trebleReport, 8000) > baseTreble + 0.15, `treble band share ${baseTreble} -> ${bandShare(trebleReport, 8000)}`);
});

await test('graphic and parametric equalizers boost or cut chosen bands', async () => {
  const baseline = await analyzeAudio(fixture('eq-tone.wav'));
  const baseMid = bandShare(baseline, 1000);
  const baseHigh = bandShare(baseline, 8000);
  assert.ok(baseMid > 0.3 && baseHigh > 0.3, `eq baseline ${baseMid}/${baseHigh}`);

  const graphicBands = [0, 0, 0, 0, 0, 0, 0, 0, 9, 0];
  const graphic = await renderTo('graphic-eq', 'eq-tone.wav', [{ id: 'graphicEq', params: { bands: graphicBands } }]);
  const graphicReport = await analyzeAudio(graphic.destination);
  assert.ok(bandShare(graphicReport, 8000) > baseHigh + 0.2, `graphic 8 kHz share ${bandShare(graphicReport, 8000)}`);

  const parametric = await renderTo('parametric-eq', 'eq-tone.wav', [{
    id: 'parametricEq',
    params: { bands: [{ frequencyHz: 8000, gainDb: 9, q: 1 }, { frequencyHz: 1000, gainDb: -9, q: 1 }] },
  }]);
  const parametricReport = await analyzeAudio(parametric.destination);
  assert.ok(bandShare(parametricReport, 8000) > baseHigh + 0.2, `parametric 8 kHz share ${bandShare(parametricReport, 8000)}`);
  assert.ok(bandShare(parametricReport, 1000) < baseMid * 0.5, `parametric 1 kHz share ${bandShare(parametricReport, 1000)}`);
});

await test('saturation adds upper harmonics and reduces peaks', async () => {
  const baseline = await analyzeAudio(fixture('tone.wav'));
  const saturated = await renderTo('saturated', 'tone.wav', [{ id: 'saturation', params: { driveDb: 12 } }], { bitDepth: 24 });
  const report = await analyzeAudio(saturated.destination);
  assert.ok(bandShare(report, 4000) > bandShare(baseline, 4000) + 0.003, `3rd harmonic share ${bandShare(baseline, 4000)} -> ${bandShare(report, 4000)}`);
  assert.ok(report.measured.samplePeakDbfs < baseline.measured.samplePeakDbfs - 1, `saturation peak ${baseline.measured.samplePeakDbfs} -> ${report.measured.samplePeakDbfs}`);
  close(report.measured.durationSec, 3, 0.03, 'saturation duration');
});

await test('compressor and noise gate treat loud and quiet parts differently', async () => {
  const dynamicBaseline = decodeFloat(fixture('dynamic.wav'));
  const quietBefore = segmentMetrics(dynamicBaseline, 2, SAMPLE_RATE, 0, 1.5).rmsDb;
  const loudBefore = segmentMetrics(dynamicBaseline, 2, SAMPLE_RATE, 2.5, 4).rmsDb;
  assert.ok(loudBefore - quietBefore > 20, 'dynamic fixture contrast');

  const compressed = await renderTo('compressed', 'dynamic.wav', [{ id: 'compressor', params: { thresholdDb: -18, ratio: 4, attackMs: 5, releaseMs: 50, makeupDb: 0 } }], { bitDepth: 24 });
  const compressedPcm = decodeFloat(compressed.destination);
  const quietAfter = segmentMetrics(compressedPcm, 2, SAMPLE_RATE, 0, 1.5).rmsDb;
  const loudAfter = segmentMetrics(compressedPcm, 2, SAMPLE_RATE, 2.5, 4).rmsDb;
  assert.ok(loudAfter < loudBefore - 3, `compressor loud segment ${loudBefore} -> ${loudAfter}`);
  close(quietAfter, quietBefore, 1.2, 'compressor quiet segment');

  const gateBaseline = decodeFloat(fixture('gate-input.wav'));
  const gateQuietBefore = segmentMetrics(gateBaseline, 2, SAMPLE_RATE, 0, 1.5).rmsDb;
  const gateLoudBefore = segmentMetrics(gateBaseline, 2, SAMPLE_RATE, 2.5, 4).rmsDb;
  const gated = await renderTo('gated', 'gate-input.wav', [{ id: 'noiseGate', params: { thresholdDb: -45, ratio: 4, attackMs: 5, releaseMs: 100, rangeDb: -24 } }], { bitDepth: 24 });
  const gatedPcm = decodeFloat(gated.destination);
  const gateQuietAfter = segmentMetrics(gatedPcm, 2, SAMPLE_RATE, 0, 1.5).rmsDb;
  const gateLoudAfter = segmentMetrics(gatedPcm, 2, SAMPLE_RATE, 2.5, 4).rmsDb;
  assert.ok(gateQuietAfter < gateQuietBefore - 8, `gate quiet segment ${gateQuietBefore} -> ${gateQuietAfter}`);
  close(gateLoudAfter, gateLoudBefore, 1, 'gate loud segment');
});

await test('peak limiter keeps peaks below the ceiling without clipping', async () => {
  const limited = await renderTo('limited', 'limiter-input.wav', [
    { id: 'gain', params: { gainDb: 6 } },
    { id: 'limiter', params: { ceilingDb: -3, attackMs: 5, releaseMs: 50 } },
  ], { bitDepth: 24 });
  const report = await analyzeAudio(limited.destination);
  assert.ok(report.measured.samplePeakDbfs <= -2.7 && report.measured.samplePeakDbfs >= -3.4, `limited peak ${report.measured.samplePeakDbfs}`);
  assert.equal(report.estimated.potentialClipping, false);
  assert.equal(report.estimated.clippedSamples, 0);
  close(report.measured.durationSec, 2, 0.03, 'limiter duration');
});

await test('loudness normalization reaches the target and keeps duration and sample rate', async () => {
  const normalizedTone = await renderTo('loudnorm-tone', 'tone.wav', [{
    id: 'loudnessNormalize',
    params: { targetLufs: -18, truePeakDb: -1.5, lraLu: 11 },
  }], { bitDepth: 24 });
  const toneReport = await analyzeAudio(normalizedTone.destination);
  close(toneReport.measured.integratedLufs, -18, 0.7, 'tone normalized loudness');
  assert.ok(toneReport.measured.truePeakDbfs <= -1, `tone true peak ${toneReport.measured.truePeakDbfs}`);
  close(toneReport.measured.durationSec, 3, 0.04, 'loudnorm tone duration');
  assert.equal(toneReport.file.sampleRate, 48000);
  assert.equal(toneReport.file.bitDepth, 24);

  const normalizedDynamic = await renderTo('loudnorm-dynamic', 'dynamic.wav', [{
    id: 'loudnessNormalize',
    params: { targetLufs: -18, truePeakDb: -1.5, lraLu: 11 },
  }], { bitDepth: 24 });
  const dynamicReport = await analyzeAudio(normalizedDynamic.destination);
  close(dynamicReport.measured.integratedLufs, -18, 0.9, 'dynamic normalized loudness');
  assert.ok(dynamicReport.measured.truePeakDbfs <= -1, `dynamic true peak ${dynamicReport.measured.truePeakDbfs}`);
  close(dynamicReport.measured.durationSec, 4, 0.05, 'loudnorm dynamic duration');

  const chained = await renderTo('loudnorm-chained', 'tone.wav', [
    { id: 'gain', params: { gainDb: -6 } },
    { id: 'loudnessNormalize', params: { targetLufs: -18, truePeakDb: -1.5, lraLu: 11 } },
    { id: 'limiter', params: { ceilingDb: -1.5, attackMs: 5, releaseMs: 50 } },
  ], { bitDepth: 24 });
  assert.deepEqual(chained.result.effects, ['gain', 'loudnessNormalize', 'limiter']);
  const chainedReport = await analyzeAudio(chained.destination);
  close(chainedReport.measured.integratedLufs, -18, 0.7, 'chained normalized loudness');
  assert.ok(chainedReport.measured.truePeakDbfs <= -1, `chained true peak ${chainedReport.measured.truePeakDbfs}`);
  close(chainedReport.measured.durationSec, 3, 0.04, 'chained normalized duration');

  const peakBound = await renderTo('loudnorm-peak-bound', 'tone.wav', [{
    id: 'loudnessNormalize',
    params: { targetLufs: -5, truePeakDb: -8, lraLu: 11 },
  }], { bitDepth: 24 });
  const peakBoundReport = await analyzeAudio(peakBound.destination);
  assert.ok(peakBoundReport.measured.truePeakDbfs <= -7.5, `peak-bound true peak ${peakBoundReport.measured.truePeakDbfs}`);
  assert.ok(peakBoundReport.measured.integratedLufs < -5, `peak-bound loudness ${peakBoundReport.measured.integratedLufs}`);

  await expectStatus(
    () => renderTo('loudnorm-silent', 'silence-only.wav', [{ id: 'loudnessNormalize' }]),
    400,
    'silent loudness normalization',
  );
});

await test('fades and trims change the ends and length as requested', async () => {
  const faded = await renderTo('faded', 'tone.wav', [{ id: 'fade', params: { fadeInSec: 0.5, fadeOutSec: 0.5 } }], { bitDepth: 24 });
  const fadedPcm = decodeFloat(faded.destination);
  const mid = segmentMetrics(fadedPcm, 2, SAMPLE_RATE, 1, 2).rmsDb;
  const start = segmentMetrics(fadedPcm, 2, SAMPLE_RATE, 0, 0.1).rmsDb;
  const end = segmentMetrics(fadedPcm, 2, SAMPLE_RATE, 2.9, 3).rmsDb;
  close(mid, -10.97, 0.3, 'faded middle level');
  assert.ok(start < mid - 10, `fade-in start ${start} vs ${mid}`);
  assert.ok(end < mid - 10, `fade-out end ${end} vs ${mid}`);
  const fadedReport = await analyzeAudio(faded.destination);
  close(fadedReport.measured.durationSec, 3, 0.03, 'faded duration');

  const trimmed = await renderTo('trimmed', 'tone.wav', [{ id: 'trim', params: { startSec: 0.5, endSec: 2.5 } }]);
  const trimmedReport = await analyzeAudio(trimmed.destination);
  close(trimmedReport.measured.durationSec, 2, 0.03, 'trim both ends duration');
  close(trimmedReport.measured.rmsDbfs, -10.97, 0.3, 'trimmed tone RMS');

  const trimAndFade = await renderTo('trim-and-fade', 'tone.wav', [
    { id: 'trim', params: { startSec: 0.5, endSec: 2.5 } },
    { id: 'fade', params: { fadeInSec: 0.2, fadeOutSec: 0.2 } },
  ], { bitDepth: 24 });
  const trimFadePcm = decodeFloat(trimAndFade.destination);
  const tfMid = segmentMetrics(trimFadePcm, 2, SAMPLE_RATE, 0.5, 1.5).rmsDb;
  const tfStart = segmentMetrics(trimFadePcm, 2, SAMPLE_RATE, 0, 0.05).rmsDb;
  const tfEnd = segmentMetrics(trimFadePcm, 2, SAMPLE_RATE, 1.95, 2).rmsDb;
  assert.ok(tfStart < tfMid - 10, `trim+fade start ${tfStart} vs ${tfMid}`);
  assert.ok(tfEnd < tfMid - 10, `trim+fade end ${tfEnd} vs ${tfMid}`);
  const trimFadeReport = await analyzeAudio(trimAndFade.destination);
  close(trimFadeReport.measured.durationSec, 2, 0.03, 'trim+fade duration');
});

await test('render formats: WAV, FLAC and MP3 outputs are valid and tagged by analysis', async () => {
  const wav24 = await renderTo('wav24', 'tone.wav', [], { bitDepth: 24 });
  assert.equal(wav24.result.bitDepth, 24);
  const wav24Report = await analyzeAudio(wav24.destination);
  assert.equal(wav24Report.file.lossless, true);
  assert.equal(wav24Report.file.bitDepth, 24);
  close(wav24Report.measured.rmsDbfs, -10.97, 0.15, 'wav24 RMS');

  const flac24 = await renderTo('flac24', 'tone.wav', [], { format: 'flac', bitDepth: 24 });
  assert.equal(flac24.result.format, 'flac');
  assert.equal(flac24.result.bitDepth, 24);
  const flac24Report = await analyzeAudio(flac24.destination);
  assert.equal(flac24Report.file.lossless, true);
  assert.equal(flac24Report.file.bitDepth, 24);
  assert.equal(flac24Report.file.sampleRate, 48000);
  close(flac24Report.measured.rmsDbfs, -10.97, 0.15, 'flac24 RMS');
  close(flac24Report.measured.durationSec, 3, 0.03, 'flac24 duration');

  const flac16 = await renderTo('flac16', 'tone.wav', [], { format: 'flac', bitDepth: 16 });
  const flac16Report = await analyzeAudio(flac16.destination);
  assert.equal(flac16Report.file.lossless, true);
  assert.equal(flac16Report.file.bitDepth, 16);

  const mp3 = await renderTo('mp3', 'tone.wav', [], { format: 'mp3' });
  assert.equal(mp3.result.format, 'mp3');
  assert.equal(mp3.result.bitDepth, null);
  const mp3Report = await analyzeAudio(mp3.destination);
  assert.equal(mp3Report.file.lossless, false);
  assert.ok(mp3Report.file.bitrateKbps >= 250 && mp3Report.file.bitrateKbps <= 350, `rendered MP3 bitrate ${mp3Report.file.bitrateKbps}`);
  close(mp3Report.measured.durationSec, 3, 0.2, 'rendered MP3 duration');
  close(mp3Report.measured.rmsDbfs, -10.97, 0.7, 'rendered MP3 RMS');

  const resampled = await renderTo('resampled', 'tone.wav', [], { sampleRate: 44100 });
  assert.equal(resampled.result.sampleRate, 44100);
  const resampledReport = await analyzeAudio(resampled.destination);
  assert.equal(resampledReport.file.sampleRate, 44100);
  close(resampledReport.measured.durationSec, 3, 0.04, 'resampled duration');
  close(resampledReport.measured.rmsDbfs, -10.97, 0.3, 'resampled RMS');
});

await test('render refuses unsafe or invalid destinations and leaves no temp files', async () => {
  const existing = path.join(outDir, 'identity.wav');
  const existingHash = await hashFile(existing);
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: existing, chain: [{ id: 'gain', params: { gainDb: 3 } }] }),
    409,
    'existing destination',
  );
  assert.equal(await hashFile(existing), existingHash, 'existing destination must not change');

  const sourceHash = await hashFile(fixture('tone.wav'));
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: fixture('tone.wav'), format: 'wav', chain: [] }),
    400,
    'source as destination',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, 'wrong.flac'), format: 'wav', chain: [] }),
    400,
    'wrong extension',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, 'missing-folder', 'x.wav'), format: 'wav', chain: [] }),
    400,
    'missing output folder',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, 'bad-bit.wav'), format: 'wav', bitDepth: 32, chain: [] }),
    400,
    'bad bit depth',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, 'bad-mp3.mp3'), format: 'mp3', bitDepth: 16, chain: [] }),
    400,
    'bit depth on MP3',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, 'bad-rate.wav'), format: 'wav', sampleRate: 12345, chain: [] }),
    400,
    'bad sample rate',
  );
  for (const format of ['constructor', '__proto__', 'toString']) {
    await expectStatus(
      () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: path.join(outDir, `proto-${format}.wav`), format, chain: [] }),
      400,
      `prototype format ${format}`,
    );
  }
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('missing.wav'), destination: path.join(outDir, 'missing-source.wav'), format: 'wav', chain: [] }),
    404,
    'missing source',
  );
  await expectStatus(
    () => renderStudioAudio({ sourcePath: fixture('multi-channel.wav'), destination: path.join(outDir, 'multi-out.wav'), format: 'wav', chain: [] }),
    400,
    'multichannel source',
  );
  if (sourceLinkCreated) {
    await expectStatus(
      () => renderStudioAudio({ sourcePath: fixture('link.wav'), destination: path.join(outDir, 'linked-source.wav'), format: 'wav', chain: [] }),
      409,
      'linked source',
    );
  }
  const target = path.join(outDir, 'linked-target.wav');
  writeFileSync(target, 'do not touch');
  const targetHash = await hashFile(target);
  const linkedDestination = path.join(outDir, 'linked-destination.wav');
  let linkDestinationCreated = false;
  try {
    symlinkSync(target, linkedDestination);
    linkDestinationCreated = true;
  } catch { /* skip link destination check if symlinks are unavailable */ }
  if (linkDestinationCreated) {
    await expectStatus(
      () => renderStudioAudio({ sourcePath: fixture('tone.wav'), destination: linkedDestination, format: 'wav', chain: [] }),
      409,
      'linked destination',
    );
    assert.equal(await hashFile(target), targetHash, 'link target must not change');
    assert.ok(await lstatOrNull(linkedDestination), 'linked destination was replaced');
  }
  assert.equal(await hashFile(fixture('tone.wav')), sourceHash, 'source must stay unchanged');
  const leftovers = (await fsp.readdir(outDir)).filter((name) => name.startsWith('.muzer-'));
  assert.deepEqual(leftovers, [], 'temporary files must be cleaned up');
});

// ---------- Summary ----------
try {
  await fsp.rm(tempRoot, { recursive: true, force: true });
} catch { /* temp cleanup best effort */ }

if (failures.length) {
  console.error(`\n${failures.length} studio test(s) failed, ${passed} passed.`);
  process.exitCode = 1;
} else {
  console.log(`\nstudio-test: ${passed} passed.`);
}
