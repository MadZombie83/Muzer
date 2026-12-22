// Audio Studio processing engine (Stage 1).
// Builds FFmpeg filter chains from validated, ordered effects and renders a new
// file without touching the source. Every effect is a real FFmpeg filter or a
// short chain of filters; experimental tools are marked in the registry.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseFile } from 'music-metadata';
import { findFfmpeg } from './tape.mjs';
import { FFMPEG_FORMAT_WHITELIST } from './ffmpeg-safety.mjs';
import {
  canonicalizePath,
  hashFile,
  isLinkLikeStat,
  lstatOrNull,
  partialPathFor,
  publishVerifiedFile,
  samePath,
} from './safety.mjs';

export const GRAPHIC_EQ_CENTERS = Object.freeze([31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
export const STUDIO_RENDER_FORMATS = Object.freeze({
  wav: { label: 'WAV', ext: 'wav' },
  flac: { label: 'FLAC', ext: 'flac' },
  mp3: { label: 'MP3', ext: 'mp3' },
});
const MAX_CHAIN_EFFECTS = 64;
const RENDER_TIMEOUT_MS = 240000;

function studioError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function fmt(value, digits = 6) {
  const number = Number(Number(value).toFixed(digits));
  return String(Object.is(number, -0) ? 0 : number);
}

function fromDb(db) {
  return 10 ** (db / 20);
}

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function numberParam(name, label, defaultValue, min, max, extra = {}) {
  return {
    name,
    label,
    type: 'number',
    default: defaultValue,
    min,
    max,
    step: extra.step ?? 1,
    unit: extra.unit ?? '',
    integer: Boolean(extra.integer),
    nullable: Boolean(extra.nullable),
  };
}

function enumParam(name, label, defaultValue, options) {
  return { name, label, type: 'enum', default: defaultValue, options };
}

function bandParam(name, label, defaultValue, fields, minItems = 1, maxItems = 12) {
  return { name, label, type: 'bands', default: defaultValue, fields, minItems, maxItems };
}

function arrayParam(name, label, defaultValue, min, max) {
  return { name, label, type: 'numberArray', default: defaultValue, length: defaultValue.length, min, max };
}

const GAIN_BAND_FIELDS = [
  numberParam('frequencyHz', 'Frequency', 1000, 20, 20000, { unit: 'Hz' }),
  numberParam('gainDb', 'Gain', 0, -24, 24, { step: 0.1, unit: 'dB' }),
  numberParam('q', 'Q (width)', 1, 0.1, 30, { step: 0.05 }),
];

const STUDIO_EFFECTS = new Map(Object.entries({
  highpass: {
    label: 'High-pass filter',
    group: 'enhance',
    description: 'Reduces low frequencies below the cutoff.',
    params: [
      numberParam('frequencyHz', 'Cutoff frequency', 80, 20, 20000, { unit: 'Hz' }),
      enumParam('poles', 'Slope', 2, [
        { value: 1, label: '6 dB per octave' },
        { value: 2, label: '12 dB per octave' },
      ]),
    ],
    build: (p) => `highpass=f=${fmt(p.frequencyHz)}:poles=${p.poles}`,
  },
  lowpass: {
    label: 'Low-pass filter',
    group: 'enhance',
    description: 'Reduces high frequencies above the cutoff.',
    params: [
      numberParam('frequencyHz', 'Cutoff frequency', 8000, 20, 20000, { unit: 'Hz' }),
      enumParam('poles', 'Slope', 2, [
        { value: 1, label: '6 dB per octave' },
        { value: 2, label: '12 dB per octave' },
      ]),
    ],
    build: (p) => `lowpass=f=${fmt(p.frequencyHz)}:poles=${p.poles}`,
  },
  dcRemoval: {
    label: 'DC offset removal',
    group: 'restore',
    description: 'Removes a constant DC offset with a very low high-pass filter.',
    params: [numberParam('cutoffHz', 'Cutoff frequency', 10, 5, 40, { unit: 'Hz' })],
    build: (p) => `highpass=f=${fmt(p.cutoffHz)}:poles=2`,
  },
  humRemoval: {
    label: 'Electrical hum removal',
    group: 'restore',
    description: 'Cuts the fundamental and harmonics of 50 Hz or 60 Hz mains hum.',
    params: [
      enumParam('frequencyHz', 'Mains frequency', 60, [
        { value: 50, label: '50 Hz' },
        { value: 60, label: '60 Hz' },
      ]),
      numberParam('depthDb', 'Notch depth', 36, 6, 60, { unit: 'dB', step: 1 }),
      numberParam('harmonics', 'Harmonics to cut', 4, 1, 8, { integer: true }),
    ],
    build: (p) => {
      const filters = [];
      for (let harmonic = 1; harmonic <= p.harmonics; harmonic++) {
        const frequency = p.frequencyHz * harmonic;
        if (frequency >= 20000) break;
        filters.push(`equalizer=f=${fmt(frequency)}:t=q:w=30:g=${fmt(-p.depthDb)}`);
      }
      return filters;
    },
  },
  noiseReduction: {
    label: 'Spectral noise reduction',
    group: 'restore',
    description: 'Reduces steady background noise with FFmpeg spectral denoise. Set the noise floor from a quiet part of the recording.',
    params: [
      numberParam('reductionDb', 'Noise reduction', 18, 3, 30, { unit: 'dB', step: 1 }),
      numberParam('noiseFloorDbfs', 'Noise floor', -40, -80, -20, { unit: 'dBFS', step: 1 }),
      enumParam('noiseType', 'Noise type', 'white', [
        { value: 'white', label: 'White noise' },
        { value: 'vinyl', label: 'Vinyl noise' },
        { value: 'shellac', label: 'Shellac noise' },
      ]),
    ],
    build: (p) => `afftdn=nr=${fmt(p.reductionDb)}:nf=${fmt(p.noiseFloorDbfs)}:nt=${p.noiseType}`,
  },
  declick: {
    label: 'Click and crackle removal',
    group: 'restore',
    description: 'Finds and rebuilds short clicks and crackle.',
    params: [
      numberParam('threshold', 'Detection threshold', 2, 1, 100, { step: 0.5 }),
      numberParam('window', 'Window', 55, 10, 100, { step: 1 }),
    ],
    build: (p) => `adeclick=window=${fmt(p.window)}:threshold=${fmt(p.threshold)}`,
  },
  declip: {
    label: 'Clipping repair (experimental)',
    group: 'restore',
    experimental: true,
    description: 'Tries to rebuild clipped peaks. It can change the sound and cannot recover missing detail.',
    params: [
      numberParam('threshold', 'Detection threshold', 10, 1, 100, { step: 0.5 }),
      numberParam('window', 'Window', 55, 10, 100, { step: 1 }),
    ],
    build: (p) => `adeclip=window=${fmt(p.window)}:threshold=${fmt(p.threshold)}`,
  },
  deesser: {
    label: 'Sibilance reduction',
    group: 'restore',
    description: 'Reduces harsh "s" sounds. Intensity, maximum reduction and frequency position use 0 to 1.',
    params: [
      numberParam('intensity', 'Intensity', 0.5, 0, 1, { step: 0.05 }),
      numberParam('maxDeessing', 'Maximum reduction', 0.5, 0, 1, { step: 0.05 }),
      numberParam('frequency', 'Frequency position', 0.5, 0, 1, { step: 0.05 }),
    ],
    build: (p) => `deesser=i=${fmt(p.intensity)}:m=${fmt(p.maxDeessing)}:f=${fmt(p.frequency)}`,
  },
  speedCorrection: {
    label: 'Speed and pitch correction (manual)',
    group: 'restore',
    description: 'Changes speed and pitch together, like a tape speed control. Use small values such as 1.01 for a 1% correction. Wow and flutter correction is not included.',
    params: [numberParam('factor', 'Speed factor', 1, 0.5, 2, { step: 0.001 })],
    build: (p) => (Math.abs(p.factor - 1) < 1e-9 ? [] : `rubberband=tempo=${fmt(p.factor)}:pitch=${fmt(p.factor)}`),
  },
  channelGain: {
    label: 'Left and right channel gain',
    group: 'enhance',
    description: 'Applies a separate gain to the left and right channels of a stereo recording.',
    inputChannels: 2,
    params: [
      numberParam('leftDb', 'Left gain', 0, -24, 24, { unit: 'dB', step: 0.1 }),
      numberParam('rightDb', 'Right gain', 0, -24, 24, { unit: 'dB', step: 0.1 }),
    ],
    build: (p) => {
      if (Math.abs(p.leftDb) < 1e-9 && Math.abs(p.rightDb) < 1e-9) return [];
      return `pan=stereo|c0=${fmt(fromDb(p.leftDb))}*c0|c1=${fmt(fromDb(p.rightDb))}*c1`;
    },
  },
  channelSwap: {
    label: 'Swap left and right channels',
    group: 'enhance',
    description: 'Swaps the two channels of a stereo recording.',
    inputChannels: 2,
    params: [],
    build: () => 'pan=stereo|c0=c1|c1=c0',
  },
  phaseInvert: {
    label: 'Invert phase (polarity)',
    group: 'enhance',
    description: 'Inverts the polarity of the left channel, right channel or both.',
    inputChannels: 2,
    params: [
      enumParam('channel', 'Channel', 'both', [
        { value: 'left', label: 'Left' },
        { value: 'right', label: 'Right' },
        { value: 'both', label: 'Both' },
      ]),
    ],
    build: (p) => `pan=stereo|c0=${p.channel === 'right' ? 'c0' : '-1*c0'}|c1=${p.channel === 'left' ? 'c1' : '-1*c1'}`,
  },
  stereoToMono: {
    label: 'Stereo to mono',
    group: 'enhance',
    description: 'Mixes a stereo recording down to one mono channel.',
    inputChannels: 2,
    outputChannels: 1,
    params: [],
    build: () => 'pan=mono|c0=0.5*c0+0.5*c1',
  },
  monoToStereo: {
    label: 'Mono to two channels',
    group: 'enhance',
    description: 'Copies a mono recording to both stereo channels. It does not add artificial width.',
    inputChannels: 1,
    outputChannels: 2,
    params: [],
    build: () => 'pan=stereo|c0=c0|c1=c0',
  },
  stereoWidth: {
    label: 'Stereo width',
    group: 'enhance',
    description: 'Changes the width of a stereo recording. 1 keeps the width, 0 is mono and 2 is twice as wide.',
    inputChannels: 2,
    params: [numberParam('width', 'Width', 1.25, 0, 2, { step: 0.05 })],
    build: (p) => {
      if (Math.abs(p.width - 1) < 1e-9) return [];
      const a = (1 + p.width) / 2;
      const b = (1 - p.width) / 2;
      const term = (coefficient, channel) => `${coefficient >= 0 ? '+' : '-'}${fmt(Math.abs(coefficient))}*${channel}`;
      return `pan=stereo|c0=${fmt(a)}*c0${term(b, 'c1')}|c1=${fmt(b)}*c0${term(a, 'c1')}`;
    },
  },
  bass: {
    label: 'Bass',
    group: 'enhance',
    description: 'Boosts or cuts low frequencies.',
    params: [
      numberParam('gainDb', 'Gain', 3, -12, 12, { unit: 'dB', step: 0.5 }),
      numberParam('frequencyHz', 'Corner frequency', 100, 40, 400, { unit: 'Hz' }),
    ],
    build: (p) => (Math.abs(p.gainDb) < 1e-9 ? [] : `bass=g=${fmt(p.gainDb)}:f=${fmt(p.frequencyHz)}`),
  },
  treble: {
    label: 'Treble',
    group: 'enhance',
    description: 'Boosts or cuts high frequencies.',
    params: [
      numberParam('gainDb', 'Gain', 3, -12, 12, { unit: 'dB', step: 0.5 }),
      numberParam('frequencyHz', 'Corner frequency', 8000, 2000, 16000, { unit: 'Hz' }),
    ],
    build: (p) => (Math.abs(p.gainDb) < 1e-9 ? [] : `treble=g=${fmt(p.gainDb)}:f=${fmt(p.frequencyHz)}`),
  },
  parametricEq: {
    label: 'Parametric equalizer',
    group: 'master',
    description: 'Boosts or cuts chosen frequencies with a bell shape.',
    params: [bandParam('bands', 'Bands', [{ frequencyHz: 1000, gainDb: 0, q: 1 }], GAIN_BAND_FIELDS)],
    build: (p) => p.bands
      .filter((band) => Math.abs(band.gainDb) >= 0.01)
      .map((band) => `equalizer=f=${fmt(band.frequencyHz)}:t=q:w=${fmt(band.q)}:g=${fmt(band.gainDb)}`),
  },
  graphicEq: {
    label: '10-band graphic equalizer',
    group: 'master',
    description: 'Boosts or cuts ten fixed octave bands from 31.5 Hz to 16 kHz.',
    params: [arrayParam('bands', 'Band gains (dB)', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], -12, 12)],
    build: (p) => p.bands
      .map((gain, index) => ({ gain, center: GRAPHIC_EQ_CENTERS[index] }))
      .filter((band) => Math.abs(band.gain) >= 0.01)
      .map((band) => `equalizer=f=${fmt(band.center)}:t=q:w=1.41:g=${fmt(band.gain)}`),
  },
  saturation: {
    label: 'Harmonic saturation',
    group: 'enhance',
    description: 'Adds soft saturation harmonics. Higher drive adds more harmonics and reduces peaks.',
    params: [numberParam('driveDb', 'Drive', 6, 0, 24, { unit: 'dB', step: 0.5 })],
    build: (p) => (p.driveDb < 0.01 ? [] : `volume=${fmt(p.driveDb)}dB,asoftclip=type=tanh:threshold=1:output=1,volume=${fmt(-p.driveDb)}dB`),
  },
  compressor: {
    label: 'Compressor',
    group: 'master',
    description: 'Reduces the difference between quiet and loud parts.',
    params: [
      numberParam('thresholdDb', 'Threshold', -18, -60, 0, { unit: 'dB', step: 0.5 }),
      numberParam('ratio', 'Ratio', 3, 1, 20, { step: 0.1 }),
      numberParam('attackMs', 'Attack', 20, 0.01, 2000, { unit: 'ms', step: 1 }),
      numberParam('releaseMs', 'Release', 250, 0.01, 9000, { unit: 'ms', step: 1 }),
      numberParam('makeupDb', 'Makeup gain', 0, 0, 24, { unit: 'dB', step: 0.5 }),
    ],
    build: (p) => `acompressor=threshold=${fmt(fromDb(p.thresholdDb))}:ratio=${fmt(p.ratio)}:attack=${fmt(p.attackMs)}:release=${fmt(p.releaseMs)}:makeup=${fmt(fromDb(p.makeupDb))}`,
  },
  noiseGate: {
    label: 'Noise gate',
    group: 'master',
    description: 'Turns down quiet parts below the threshold.',
    params: [
      numberParam('thresholdDb', 'Threshold', -45, -80, 0, { unit: 'dB', step: 0.5 }),
      numberParam('ratio', 'Ratio', 4, 1, 20, { step: 0.1 }),
      numberParam('attackMs', 'Attack', 5, 0.01, 9000, { unit: 'ms', step: 1 }),
      numberParam('releaseMs', 'Release', 100, 0.01, 9000, { unit: 'ms', step: 1 }),
      numberParam('rangeDb', 'Maximum reduction', -24, -60, -1, { unit: 'dB', step: 0.5 }),
    ],
    build: (p) => `agate=threshold=${fmt(fromDb(p.thresholdDb))}:ratio=${fmt(p.ratio)}:attack=${fmt(p.attackMs)}:release=${fmt(p.releaseMs)}:range=${fmt(fromDb(p.rangeDb))}`,
  },
  limiter: {
    label: 'Peak limiter',
    group: 'master',
    description: 'Keeps sample peaks below the ceiling. This is not an oversampled true-peak limiter.',
    params: [
      numberParam('ceilingDb', 'Ceiling', -1, -12, 0, { unit: 'dBFS', step: 0.1 }),
      numberParam('attackMs', 'Attack', 5, 0.1, 80, { unit: 'ms', step: 0.5 }),
      numberParam('releaseMs', 'Release', 50, 1, 8000, { unit: 'ms', step: 1 }),
    ],
    build: (p) => `alimiter=limit=${fmt(fromDb(p.ceilingDb))}:attack=${fmt(p.attackMs)}:release=${fmt(p.releaseMs)}:asc=0:level=0`,
  },
  gain: {
    label: 'Gain',
    group: 'master',
    description: 'Turns the whole recording up or down.',
    params: [numberParam('gainDb', 'Gain', 0, -60, 60, { unit: 'dB', step: 0.5 })],
    build: (p) => (Math.abs(p.gainDb) < 1e-9 ? [] : `volume=${fmt(p.gainDb)}dB`),
  },
  loudnessNormalize: {
    label: 'Loudness normalization (LUFS)',
    group: 'master',
    description: 'Measures loudness, adjusts towards a target and keeps true peaks below the ceiling. It uses a two-pass measurement before applying gain.',
    params: [
      numberParam('targetLufs', 'Target loudness', -18, -70, -5, { unit: 'LUFS', step: 0.1 }),
      numberParam('truePeakDb', 'True peak ceiling', -1.5, -9, 0, { unit: 'dBTP', step: 0.1 }),
      numberParam('lraLu', 'Loudness range target', 11, 1, 50, { unit: 'LU', step: 0.5 }),
    ],
    build: (p) => `loudnorm=I=${fmt(p.targetLufs)}:TP=${fmt(p.truePeakDb)}:LRA=${fmt(p.lraLu)}`,
  },
  fade: {
    label: 'Fade in and out',
    group: 'master',
    description: 'Adds a fade at the start and end of the recording.',
    params: [
      numberParam('fadeInSec', 'Fade in', 0.5, 0, 300, { unit: 's', step: 0.05 }),
      numberParam('fadeOutSec', 'Fade out', 0.5, 0, 300, { unit: 's', step: 0.05 }),
    ],
    build: (p, context) => {
      if (p.fadeInSec < 1e-9 && p.fadeOutSec < 1e-9) return [];
      const duration = Number(context?.durationSec);
      if (!Number.isFinite(duration) || duration <= 0) {
        throw studioError(400, 'The fade needs the recording length. Use the analyzed file or trim after a fade.');
      }
      if (p.fadeInSec + p.fadeOutSec > duration + 0.001) {
        throw studioError(400, 'The fade times are longer than the recording.');
      }
      const filters = [];
      if (p.fadeInSec > 1e-9) filters.push(`afade=t=in:st=0:d=${fmt(p.fadeInSec)}`);
      if (p.fadeOutSec > 1e-9) filters.push(`afade=t=out:st=${fmt(Math.max(0, duration - p.fadeOutSec))}:d=${fmt(p.fadeOutSec)}`);
      return filters;
    },
  },
  trim: {
    label: 'Trim start and end',
    group: 'master',
    description: 'Removes audio before the start time and after the end time.',
    params: [
      numberParam('startSec', 'Start', 0, 0, 86400, { unit: 's', step: 0.001 }),
      numberParam('endSec', 'End', null, 0, 86400, { unit: 's', step: 0.001, nullable: true }),
    ],
    build: (p, context) => {
      const start = p.startSec ?? 0;
      const end = p.endSec;
      if (end !== null && end <= start + 0.001) throw studioError(400, 'The trim end must be after the trim start.');
      if (start <= 0 && end === null) return [];
      const duration = Number(context?.durationSec);
      if (Number.isFinite(duration) && duration > 0 && start >= duration) {
        throw studioError(400, 'The trim start is after the end of the recording.');
      }
      const parts = [`atrim=start=${fmt(start)}${end !== null ? `:end=${fmt(end)}` : ''}`, 'asetpts=PTS-STARTPTS'];
      return parts;
    },
  },
}));

const PARAM_MAPS = new Map(
  [...STUDIO_EFFECTS.entries()].map(([id, definition]) => [id, new Map(definition.params.map((spec) => [spec.name, spec]))]),
);

function validateNumberRange(spec, value, effectLabel, suffix = '') {
  if (value === null) {
    if (spec.nullable) return null;
    throw studioError(400, `"${spec.label}" for ${effectLabel} must be a number.`);
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw studioError(400, `"${spec.label}" for ${effectLabel} must be a number.`);
  }
  if (spec.integer && !Number.isInteger(value)) {
    throw studioError(400, `"${spec.label}" for ${effectLabel} must be a whole number.`);
  }
  if (value < spec.min || value > spec.max) {
    throw studioError(400, `"${spec.label}" for ${effectLabel}${suffix} must be between ${spec.min} and ${spec.max}.`);
  }
  return value;
}

function validateParamValue(spec, value, effectLabel, suffix = '') {
  if (spec.type === 'number') return validateNumberRange(spec, value, effectLabel, suffix);
  if (spec.type === 'enum') {
    if (!spec.options.some((option) => option.value === value)) {
      throw studioError(400, `"${spec.label}" for ${effectLabel} has an unsupported value.`);
    }
    return value;
  }
  if (spec.type === 'bands') {
    if (!Array.isArray(value) || value.length < spec.minItems || value.length > spec.maxItems) {
      throw studioError(400, `"${spec.label}" for ${effectLabel} must have between ${spec.minItems} and ${spec.maxItems} bands.`);
    }
    const fields = new Map(spec.fields.map((field) => [field.name, field]));
    return value.map((band, index) => {
      if (!band || typeof band !== 'object' || Array.isArray(band)) {
        throw studioError(400, `Band ${index + 1} of ${effectLabel} is not valid.`);
      }
      for (const key of Object.keys(band)) {
        if (!fields.has(key)) throw studioError(400, `Unknown band setting "${key}" for ${effectLabel}.`);
      }
      const normalized = {};
      for (const field of spec.fields) {
        if (band[field.name] === undefined) {
          throw studioError(400, `Band ${index + 1} of ${effectLabel} needs "${field.label}".`);
        }
        normalized[field.name] = validateNumberRange(field, band[field.name], effectLabel, ` (band ${index + 1})`);
      }
      return normalized;
    });
  }
  if (spec.type === 'numberArray') {
    if (!Array.isArray(value) || value.length !== spec.length) {
      throw studioError(400, `"${spec.label}" for ${effectLabel} must be a list of ${spec.length} numbers.`);
    }
    return value.map((item, index) => {
      if (typeof item !== 'number' || !Number.isFinite(item)) {
        throw studioError(400, `"${spec.label}" for ${effectLabel} must contain only numbers.`);
      }
      if (item < spec.min || item > spec.max) {
        throw studioError(400, `${spec.label} ${index + 1} for ${effectLabel} must be between ${spec.min} and ${spec.max} dB.`);
      }
      return item;
    });
  }
  throw studioError(400, `The setting "${spec.name}" is not supported.`);
}

function normalizeEffect(input, index) {
  const position = index + 1;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw studioError(400, `Effect ${position} in the chain is not valid.`);
  }
  const definition = typeof input.id === 'string' ? STUDIO_EFFECTS.get(input.id) : null;
  if (!definition) {
    throw studioError(400, `Effect ${position} has an unknown id.`);
  }
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
    throw studioError(400, `Effect ${position} (${definition.label}) needs enabled to be true or false.`);
  }
  const enabled = input.enabled !== false;
  const paramsInput = input.params === undefined || input.params === null ? {} : input.params;
  if (typeof paramsInput !== 'object' || Array.isArray(paramsInput)) {
    throw studioError(400, `The settings for effect ${position} (${definition.label}) are not valid.`);
  }
  const paramMap = PARAM_MAPS.get(input.id);
  for (const key of Object.keys(paramsInput)) {
    if (!paramMap.has(key)) throw studioError(400, `Unknown setting "${String(key).slice(0, 40)}" for ${definition.label}.`);
  }
  const params = {};
  for (const spec of definition.params) {
    const raw = paramsInput[spec.name] === undefined ? cloneValue(spec.default) : paramsInput[spec.name];
    params[spec.name] = validateParamValue(spec, raw, definition.label);
  }
  return { id: input.id, enabled, params };
}

function assertEffectChannels(definition, currentChannels, position) {
  if (!definition.inputChannels || currentChannels === null) return;
  if (currentChannels === definition.inputChannels) return;
  const needed = definition.inputChannels === 2 ? 'a stereo signal' : 'a mono signal';
  const actual = currentChannels === 2 ? 'stereo' : 'mono';
  throw studioError(400, `Effect ${position} (${definition.label}) needs ${needed}, but the chain is ${actual} at that point.`);
}

/** Validate an ordered effect chain and fill in default settings. */
export function validateStudioChain(chain) {
  const list = Array.isArray(chain)
    ? chain
    : chain && typeof chain === 'object' && Array.isArray(chain.effects)
      ? chain.effects
      : null;
  if (!list) throw studioError(400, 'The audio effect chain is not valid.');
  if (list.length > MAX_CHAIN_EFFECTS) throw studioError(400, `The audio effect chain has more than ${MAX_CHAIN_EFFECTS} effects.`);
  const normalized = list.map((effect, index) => normalizeEffect(effect, index));
  if (normalized.filter((effect) => effect.enabled && effect.id === 'loudnessNormalize').length > 1) {
    throw studioError(400, 'Use loudness normalization only once in the effect chain.');
  }
  let sequenceChannels = null;
  normalized.forEach((effect, index) => {
    if (!effect.enabled) return;
    const definition = STUDIO_EFFECTS.get(effect.id);
    assertEffectChannels(definition, sequenceChannels, index + 1);
    if (definition.outputChannels) sequenceChannels = definition.outputChannels;
  });
  return normalized;
}

/** Return the effect registry for future editor screens. */
export function listStudioEffects() {
  return [...STUDIO_EFFECTS.entries()].map(([id, definition]) => ({
    id,
    label: definition.label,
    group: definition.group,
    description: definition.description,
    experimental: Boolean(definition.experimental),
    inputChannels: definition.inputChannels ?? null,
    outputChannels: definition.outputChannels ?? null,
    params: cloneValue(definition.params),
  }));
}

function initialChainDuration(context) {
  const value = Number(context?.durationSec);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function durationAfterEffect(effect, currentDuration) {
  if (currentDuration === null) return null;
  if (effect.id === 'trim') {
    const start = effect.params.startSec ?? 0;
    const end = effect.params.endSec === null ? currentDuration : Math.min(effect.params.endSec, currentDuration);
    return Math.max(0, end - start);
  }
  if (effect.id === 'speedCorrection') return currentDuration / effect.params.factor;
  return currentDuration;
}

function joinPartFilters(parts) {
  return parts.flatMap((part) => part.filters).join(',');
}

/**
 * One planner owns expected duration and effective channel count for a chain.
 * It returns per-effect filter parts so the renderer can split around two-pass
 * loudness normalization without walking the chain a second time.
 */
function planStudioChain(chain, context = {}) {
  const effects = validateStudioChain(chain);
  const baseContext = context && typeof context === 'object' ? context : {};
  let currentDuration = initialChainDuration(baseContext);
  let currentChannels = baseContext.channels === 1 || baseContext.channels === 2 ? Number(baseContext.channels) : null;
  const parts = [];
  effects.forEach((effect, index) => {
    if (!effect.enabled) return;
    const definition = STUDIO_EFFECTS.get(effect.id);
    assertEffectChannels(definition, currentChannels, index + 1);
    const built = definition.build(effect.params, {
      ...baseContext,
      durationSec: currentDuration,
      channels: currentChannels,
    });
    const filters = Array.isArray(built) ? built.filter(Boolean) : (built ? [built] : []);
    parts.push({ effect, filters });
    currentDuration = durationAfterEffect(effect, currentDuration);
    if (definition.outputChannels) currentChannels = definition.outputChannels;
  });
  return {
    effects,
    parts,
    graph: joinPartFilters(parts),
    durationSec: currentDuration,
    channels: currentChannels,
  };
}

/** Build one FFmpeg audio filter graph string from an ordered effect chain. */
export function buildStudioFilterGraph(chain, context = {}) {
  return planStudioChain(chain, context).graph;
}

function requireStudioFfmpeg() {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    throw studioError(
      503,
      'Audio Studio needs FFmpeg. Install FFmpeg, or run "npm install" again so the bundled copy is available. Then restart Muzer.',
    );
  }
  return ffmpeg;
}

function spawnFfmpeg(args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(studioError(503, `FFmpeg could not start: ${error.message}`));
      return;
    }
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
      finish(studioError(500, 'Audio processing took too long.'));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 32000) stderr = stderr.slice(-32000);
    });
    child.once('error', (error) => finish(studioError(503, `FFmpeg could not start: ${error.message}`)));
    child.once('close', (code) => {
      if (code === 0) {
        finish(null, { stderr });
        return;
      }
      const lastLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      finish(studioError(500, lastLine ? `Audio processing failed: ${lastLine.slice(0, 180)}` : 'Audio processing failed.'));
    });
  });
}

function codecArgs(formatKey, bitDepth) {
  if (formatKey === 'wav') return ['-c:a', bitDepth === 16 ? 'pcm_s16le' : 'pcm_s24le'];
  if (formatKey === 'flac') {
    return bitDepth === 16
      ? ['-c:a', 'flac', '-compression_level', '5', '-sample_fmt', 's16']
      : ['-c:a', 'flac', '-compression_level', '5', '-sample_fmt', 's32'];
  }
  return ['-c:a', 'libmp3lame', '-b:a', '320k'];
}

async function measureLoudnessInput(ffmpeg, inputPath, params, timeoutMs) {
  let result;
  try {
    result = await spawnFfmpeg([
      ffmpeg,
      '-nostdin', '-hide_banner', '-loglevel', 'info', '-nostats',
      '-protocol_whitelist', 'file',
      '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
      '-i', inputPath,
      '-map', '0:a:0',
      '-vn', '-sn', '-dn',
      '-map_metadata', '-1',
      '-map_chapters', '-1',
      '-af', `loudnorm=I=${fmt(params.targetLufs)}:TP=${fmt(params.truePeakDb)}:LRA=${fmt(params.lraLu)}:print_format=json`,
      '-f', 'null',
      '-',
    ], { timeoutMs: Math.min(timeoutMs, 120000) });
  } catch (error) {
    if (error.status === 503) throw error;
    throw studioError(500, `Loudness measurement failed. ${error.message}`);
  }
  const blocks = [...result.stderr.matchAll(/\{[\s\S]*?\}/g)];
  let data = null;
  for (let index = blocks.length - 1; index >= 0; index--) {
    try {
      const parsed = JSON.parse(blocks[index][0]);
      if (parsed && Object.hasOwn(parsed, 'input_i')) { data = parsed; break; }
    } catch { /* not the JSON block */ }
  }
  if (!data) throw studioError(500, 'Loudness measurement did not return a result.');
  if (String(data.input_i).includes('inf') || String(data.input_tp).includes('inf')) {
    throw studioError(400, 'The audio is silent, so loudness cannot be normalized.');
  }
  const values = {
    inputI: Number(data.input_i),
    inputTp: Number(data.input_tp),
    inputLra: Number(data.input_lra),
    inputThresh: Number(data.input_thresh),
    targetOffset: Number(data.target_offset),
  };
  if (!Object.values(values).every(Number.isFinite)) throw studioError(500, 'Loudness measurement did not return a result.');
  return values;
}

function loudnormSecondPassFilter(params, measured) {
  return [
    `loudnorm=I=${fmt(params.targetLufs)}`,
    `TP=${fmt(params.truePeakDb)}`,
    `LRA=${fmt(params.lraLu)}`,
    `measured_I=${fmt(measured.inputI, 4)}`,
    `measured_TP=${fmt(measured.inputTp, 4)}`,
    `measured_LRA=${fmt(measured.inputLra, 4)}`,
    `measured_thresh=${fmt(measured.inputThresh, 4)}`,
    `offset=${fmt(measured.targetOffset, 4)}`,
    'linear=true',
  ].join(':');
}

async function verifyDecodable(ffmpeg, filePath, timeoutMs) {
  try {
    await spawnFfmpeg([
      ffmpeg,
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-protocol_whitelist', 'file',
      '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
      '-i', filePath,
      '-map', '0:a:0',
      '-f', 'null',
      '-',
    ], { timeoutMs: Math.min(timeoutMs, 120000) });
  } catch (error) {
    throw studioError(500, 'The processed file could not be verified by decoding it.');
  }
}

/**
 * Render a processed copy of an audio file. Never changes the source and never
 * overwrites an existing destination. The new file is decoded again for
 * verification, then published atomically with its checksum recorded.
 */
export async function renderStudioAudio(options = {}) {
  const {
    sourcePath,
    chain = [],
    destination,
    format = 'wav',
    bitDepth,
    sampleRate,
    channels,
    timeoutMs = RENDER_TIMEOUT_MS,
  } = options;
  if (typeof sourcePath !== 'string' || !sourcePath.trim()) throw studioError(400, 'Choose a source audio file.');
  if (typeof destination !== 'string' || !destination.trim()) throw studioError(400, 'Choose an output file.');
  const formatKey = String(format).toLowerCase();
  const formatInfo = Object.hasOwn(STUDIO_RENDER_FORMATS, formatKey) ? STUDIO_RENDER_FORMATS[formatKey] : null;
  if (!formatInfo) throw studioError(400, 'Choose WAV, FLAC or MP3 for the processed file.');

  const sourceAbs = path.resolve(sourcePath);
  const destinationAbs = path.resolve(destination);
  if (path.extname(destinationAbs).toLowerCase() !== `.${formatInfo.ext}`) {
    throw studioError(400, `The output file must end in .${formatInfo.ext} for ${formatInfo.label}.`);
  }

  const sourceStat = await lstatOrNull(sourceAbs);
  if (!sourceStat) throw studioError(404, 'That source audio file was not found.');
  if (isLinkLikeStat(sourceStat)) throw studioError(409, 'Linked audio files are not supported.');
  if (!sourceStat.isFile()) throw studioError(400, 'The source path is not an audio file.');
  const canonicalSource = await fsp.realpath(sourceAbs).catch(() => sourceAbs);
  const canonicalDestination = canonicalizePath(destinationAbs);
  if (samePath(sourceAbs, destinationAbs) || samePath(canonicalSource, canonicalDestination)) {
    throw studioError(400, 'Choose an output file separate from the source file.');
  }

  const parentDir = path.dirname(destinationAbs);
  let parentStat;
  try {
    parentStat = await fsp.stat(parentDir);
  } catch {
    throw studioError(400, 'The output folder does not exist.');
  }
  if (!parentStat.isDirectory()) throw studioError(400, 'The output location is not a folder.');
  if (await lstatOrNull(destinationAbs)) throw studioError(409, `A file with that name already exists: ${path.basename(destinationAbs)}`);

  const allowedRates = [8000, 11025, 16000, 22050, 32000, 44100, 48000, 88200, 96000, 176400, 192000];
  if (sampleRate !== undefined && sampleRate !== null && !allowedRates.includes(Number(sampleRate))) {
    throw studioError(400, 'Choose a common sample rate between 8 kHz and 192 kHz.');
  }
  if (channels !== undefined && channels !== null && Number(channels) !== 1 && Number(channels) !== 2) {
    throw studioError(400, 'Choose one or two output channels.');
  }

  let parsed;
  try {
    parsed = await parseFile(sourceAbs, { duration: true });
  } catch {
    throw studioError(400, 'The audio format could not be read.');
  }
  const sourceFormat = parsed?.format || {};
  const sourceSampleRate = Number(sourceFormat.sampleRate) || null;
  const sourceChannels = Number(sourceFormat.numberOfChannels) || null;
  const sourceBitDepth = Number.isFinite(sourceFormat.bitsPerSample) ? Math.round(sourceFormat.bitsPerSample) : null;
  const durationSec = Number.isFinite(sourceFormat.duration) && sourceFormat.duration > 0 ? sourceFormat.duration : null;
  if (!sourceChannels || !sourceSampleRate) throw studioError(400, 'The audio format could not be read.');
  if (sourceChannels !== 1 && sourceChannels !== 2) {
    throw studioError(400, 'Audio Studio processing supports mono and stereo files. Convert this file to stereo first.');
  }

  let resolvedBitDepth = null;
  if (formatKey !== 'mp3') {
    if (bitDepth !== undefined && bitDepth !== null && Number(bitDepth) !== 16 && Number(bitDepth) !== 24) {
      throw studioError(400, 'Choose 16-bit or 24-bit output for WAV and FLAC.');
    }
    resolvedBitDepth = bitDepth === undefined || bitDepth === null
      ? (sourceBitDepth === 16 ? 16 : 24)
      : Number(bitDepth);
  } else if (bitDepth !== undefined && bitDepth !== null) {
    throw studioError(400, 'Bit depth does not apply to MP3 output.');
  }
  const outputSampleRate = sampleRate === undefined || sampleRate === null ? sourceSampleRate : Number(sampleRate);
  const outputChannelOverride = channels === undefined || channels === null ? null : Number(channels);

  const baseContext = { durationSec, sampleRate: sourceSampleRate, channels: sourceChannels };
  const plan = planStudioChain(chain, baseContext);
  const enabledEffects = plan.parts.map((part) => part.effect.id);
  const loudPartIndex = plan.parts.findIndex((part) => part.effect.id === 'loudnessNormalize');
  let prefixGraph = '';
  let suffixGraph = '';
  let directGraph = '';
  let loudEffect = null;
  if (loudPartIndex === -1) {
    directGraph = plan.graph;
  } else {
    loudEffect = plan.parts[loudPartIndex].effect;
    prefixGraph = joinPartFilters(plan.parts.slice(0, loudPartIndex));
    suffixGraph = joinPartFilters(plan.parts.slice(loudPartIndex + 1));
  }
  const outputChannels = outputChannelOverride ?? plan.channels ?? sourceChannels;

  const ffmpeg = requireStudioFfmpeg();
  const sourceHashBefore = await hashFile(sourceAbs);
  const tempPaths = new Set();
  const tempPath = partialPathFor(destinationAbs, 'studio');
  tempPaths.add(tempPath);
  const cleanup = async () => {
    for (const filePath of tempPaths) await fsp.unlink(filePath).catch(() => {});
    tempPaths.clear();
  };

  try {
    let renderInput = sourceAbs;
    let renderGraph = directGraph;
    if (loudPartIndex !== -1) {
      if (prefixGraph) {
        const intermediatePath = partialPathFor(destinationAbs, 'studio-pre').replace(/\.[^./\\]+$/, '.wav');
        tempPaths.add(intermediatePath);
        await spawnFfmpeg([
          ffmpeg,
          '-nostdin', '-hide_banner', '-loglevel', 'error', '-nostats',
          '-protocol_whitelist', 'file',
          '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
          '-i', sourceAbs,
          '-map', '0:a:0',
          '-vn', '-sn', '-dn',
          '-map_metadata', '-1',
          '-map_chapters', '-1',
          '-af', prefixGraph,
          '-c:a', 'pcm_f32le',
          '-n',
          '-f', 'wav',
          intermediatePath,
        ], { timeoutMs });
        renderInput = intermediatePath;
      }
      const measured = await measureLoudnessInput(ffmpeg, renderInput, loudEffect.params, timeoutMs);
      renderGraph = [loudnormSecondPassFilter(loudEffect.params, measured), suffixGraph].filter(Boolean).join(',');
    }

    const args = [
      ffmpeg,
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-nostats',
      '-protocol_whitelist', 'file',
      '-format_whitelist', FFMPEG_FORMAT_WHITELIST,
      '-i', renderInput,
      '-map', '0:a:0',
      '-vn', '-sn', '-dn',
      '-map_metadata', '0',
      '-map_chapters', '-1',
      ...(renderGraph ? ['-af', renderGraph] : []),
      ...codecArgs(formatKey, resolvedBitDepth),
      ...(outputSampleRate ? ['-ar', String(outputSampleRate)] : []),
      ...(outputChannelOverride ? ['-ac', String(outputChannelOverride)] : []),
      '-n',
      '-f', formatKey,
      tempPath,
    ];
    await spawnFfmpeg(args, { timeoutMs });

    const tempStat = await lstatOrNull(tempPath);
    if (!tempStat || isLinkLikeStat(tempStat) || !tempStat.isFile() || tempStat.size === 0) {
      throw studioError(500, 'The processed file was not written.');
    }
    await verifyDecodable(ffmpeg, tempPath, timeoutMs);
    const sourceHashAfter = await hashFile(sourceAbs);
    if (sourceHashAfter !== sourceHashBefore) {
      throw studioError(409, 'The source file changed during processing. Nothing was saved.');
    }
    const outputHash = await hashFile(tempPath);
    const finalStat = await publishVerifiedFile(tempPath, destinationAbs);
    return {
      ok: true,
      destination: destinationAbs,
      format: formatKey,
      bitDepth: resolvedBitDepth,
      sampleRate: outputSampleRate,
      channels: outputChannels,
      effects: enabledEffects,
      sourceSha256: sourceHashBefore,
      outputSha256: outputHash,
      size: finalStat.size,
    };
  } finally {
    await cleanup();
  }
}
