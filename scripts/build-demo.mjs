// Builds the bundled demo library. It uses ffmpeg to encode the synthetic audio.
// Muzer also uses ffmpeg for the tape tools. Set FFMPEG_PATH to override the binary.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { updateFile } from 'music-metadata';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ffmpeg = process.env.FFMPEG_PATH || path.join(root, 'node_modules/ffmpeg-static/ffmpeg');
const work = path.join(root, '.tmp/demo-audio');
const demo = path.join(root, 'demo-library');

if (!fs.existsSync(ffmpeg)) {
  console.error('ffmpeg was not found. Set FFMPEG_PATH or install ffmpeg-static temporarily.');
  process.exit(1);
}

fs.rmSync(demo, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(demo, { recursive: true });

const jazzCover = fs.readFileSync(path.join(root, 'demo-assets/jazz-cover.jpg'));
const oldiesCover = fs.readFileSync(path.join(root, 'demo-assets/oldies-cover.jpg'));
const picture = (data) => [{ format: 'image/jpeg', data, description: 'Cover' }];

const TRACKS = {
  takeFive: {
    bpm: 128, beatsPerBar: 5, seconds: 22, bitrate: 112, seed: 1,
    chords: [[51, 54, 58, 63], [51, 54, 58, 63], [49, 52, 56, 61], [46, 51, 54, 58]],
    melody: [75, 70, 78, 73, 70, 75, 80, 78, 75, 73, 70, 75, 73, 70, 66, 63, 65, 68, 70, 73],
    lead: 'bell', brightness: 0.55,
  },
  wonderful: {
    bpm: 82, beatsPerBar: 4, seconds: 21, bitrate: 128, seed: 2,
    chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
    melody: [72, 76, 79, 76, 72, 74, 76, 72, 69, 72, 76, 74, 72, 74, 71, 67],
    lead: 'soft', brightness: 0.4,
  },
  flyMoon: {
    bpm: 122, beatsPerBar: 4, seconds: 20, bitrate: 128, seed: 3,
    chords: [[60, 64, 67], [57, 60, 64], [62, 65, 69], [55, 59, 62]],
    melody: [72, 71, 69, 67, 69, 71, 72, 76, 74, 72, 71, 67, 69, 67, 64, 67],
    lead: 'bell', brightness: 0.55,
  },
  blueMoon: {
    bpm: 74, beatsPerBar: 3, seconds: 20, bitrate: 112, seed: 4,
    chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
    melody: [76, 74, 72, 71, 72, 69, 67, 64, 67, 72, 71, 67, 64, 60, 64, 67],
    lead: 'soft', brightness: 0.45,
  },
  summertime: {
    bpm: 68, beatsPerBar: 4, seconds: 23, bitrate: 128, seed: 5,
    chords: [[57, 60, 64], [52, 55, 59], [57, 60, 64], [59, 62, 66]],
    melody: [71, 64, 67, 71, 72, 71, 69, 67, 64, 69, 71, 72, 74, 71, 69, 67],
    lead: 'soft', brightness: 0.35,
  },
  standByMe: {
    bpm: 118, beatsPerBar: 4, seconds: 21, bitrate: 128, seed: 6,
    chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
    melody: [64, 67, 72, 71, 72, 74, 72, 71, 69, 67, 69, 67, 64, 67, 69, 64],
    lead: 'bell', brightness: 0.5,
  },
  unchained: {
    bpm: 66, beatsPerBar: 4, seconds: 23, bitrate: 112, seed: 7,
    chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
    melody: [72, 76, 79, 76, 72, 74, 76, 72, 69, 71, 72, 74, 72, 71, 67, 64],
    lead: 'soft', brightness: 0.35,
  },
  onlyYou: {
    bpm: 92, beatsPerBar: 4, seconds: 20, bitrate: 128, seed: 8,
    chords: [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]],
    melody: [67, 72, 76, 74, 72, 71, 69, 67, 69, 71, 72, 74, 72, 71, 67, 64],
    lead: 'bell', brightness: 0.5,
  },
  earthAngel: {
    bpm: 84, beatsPerBar: 4, seconds: 20, bitrate: 112, seed: 9,
    chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
    melody: [76, 74, 72, 69, 67, 69, 72, 71, 69, 67, 64, 67, 69, 71, 72, 67],
    lead: 'soft', brightness: 0.45,
  },
  stillNight: {
    bpm: 76, beatsPerBar: 4, seconds: 22, bitrate: 128, seed: 10,
    chords: [[57, 60, 64], [53, 57, 60], [55, 59, 62], [60, 64, 67]],
    melody: [69, 72, 76, 72, 71, 69, 67, 69, 71, 72, 74, 71, 69, 67, 64, 69],
    lead: 'soft', brightness: 0.4,
  },
  smoke: {
    bpm: 72, beatsPerBar: 4, seconds: 22, bitrate: 128, seed: 11,
    chords: [[60, 64, 67], [55, 58, 62], [60, 64, 67], [53, 57, 60]],
    melody: [72, 71, 69, 67, 69, 72, 74, 72, 71, 69, 67, 64, 67, 69, 71, 72],
    lead: 'bell', brightness: 0.45,
  },
  johnny: {
    bpm: 142, beatsPerBar: 4, seconds: 19, bitrate: 128, seed: 12,
    chords: [[60, 64, 67], [60, 64, 67], [57, 60, 64], [57, 60, 64]],
    melody: [72, 72, 72, 76, 79, 76, 72, 69, 72, 74, 76, 79, 76, 74, 72, 67],
    lead: 'bell', brightness: 0.65,
  },
  rollingStone: {
    bpm: 108, beatsPerBar: 4, seconds: 22, bitrate: 128, seed: 13,
    chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
    melody: [67, 72, 76, 72, 74, 72, 69, 67, 69, 72, 74, 76, 74, 72, 71, 67],
    lead: 'bell', brightness: 0.6,
  },
};

function midiToFreq(m) {
  return 440 * 2 ** ((m - 69) / 12);
}

function renderWav(song) {
  const sr = 44100;
  const total = Math.floor(song.seconds * sr);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const beat = 60 / song.bpm;
  const barLen = song.beatsPerBar * beat;
  const chordLen = barLen * 2;
  let chordIndex = 0;

  const add = (midi, startSec, durSec, amp, voice, pan) => {
    const freq = midiToFreq(midi);
    const start = Math.max(0, Math.floor(startSec * sr));
    const end = Math.min(total, Math.floor((startSec + durSec) * sr));
    const n = end - start;
    if (n <= 0) return;
    const lGain = Math.cos((pan + 1) * Math.PI / 4) * amp;
    const rGain = Math.sin((pan + 1) * Math.PI / 4) * amp;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const attack = Math.min(1, t / 0.035);
      const release = Math.min(1, (durSec - t) / Math.min(0.28, durSec * 0.35));
      const env = attack * Math.max(0, release) * Math.exp(-t * (voice === 'pad' ? 0.25 : 0.75));
      const phase = 2 * Math.PI * freq * t;
      const vib = Math.sin(2 * Math.PI * 5.2 * t) * 0.0035 * (voice === 'soft' || voice === 'bell' ? 1 : 0.3);
      let s = 0;
      if (voice === 'bell') {
        s = Math.sin(phase + vib) * 0.62 + Math.sin(2 * phase) * 0.2 + Math.sin(3 * phase + 0.4) * 0.1 * song.brightness;
      } else if (voice === 'bass') {
        s = Math.sin(phase) * 0.82 + Math.sin(2 * phase) * 0.14;
      } else if (voice === 'pad') {
        s = Math.sin(phase + vib) * 0.6 + Math.sin(2 * phase + 0.2) * 0.15 * song.brightness + Math.sin(3 * phase + 0.5) * 0.06 * song.brightness;
      } else {
        s = Math.sin(phase + vib) * 0.74 + Math.sin(2 * phase) * 0.16 * song.brightness + Math.sin(3 * phase + 0.3) * 0.05 * song.brightness;
      }
      left[start + i] += s * env * lGain;
      right[start + i] += s * env * rGain;
    }
  };

  for (let start = 0; start < song.seconds; start += chordLen) {
    const chord = song.chords[chordIndex % song.chords.length];
    chordIndex++;
    for (let i = 0; i < chord.length; i++) {
      add(chord[i], start, chordLen * 0.98, 0.095, 'pad', (i - 1) * 0.35);
    }
    // Gentle bass on the root and fifth.
    add(chord[0] - 24, start, beat * 1.8, 0.22, 'bass', -0.05);
    add(chord[0] - 24, start + beat * 2, beat * 1.2, 0.16, 'bass', -0.05);
    if (chordLen > beat * 4.5) {
      add(chord[0] - 24, start + beat * 4, beat * 1.2, 0.15, 'bass', -0.05);
    }
  }

  const noteStep = beat * (song.beatsPerBar === 5 ? 1 : 0.5);
  for (let start = 0, i = 0; start < song.seconds; start += noteStep, i++) {
    const midi = song.melody[i % song.melody.length];
    if (song.beatsPerBar === 5 && i % 5 === 3) continue;
    add(midi, start, noteStep * 0.92, 0.25, song.lead, 0.18);
    if (song.lead === 'bell' && i % 4 === 0) {
      add(midi + 12, start + noteStep * 0.5, noteStep * 0.65, 0.07, 'bell', -0.25);
    }
  }

  // A soft closing fade keeps every demo track comfortable to preview.
  const fade = Math.floor(sr * 1.4);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    const idx = total - fade + i;
    left[idx] *= k * k;
    right[idx] *= k * k;
  }

  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const norm = peak > 0 ? 0.82 / peak : 1;
  const data = Buffer.alloc(total * 4);
  for (let i = 0; i < total; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i] * norm)) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i] * norm)) * 32767), i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sr, 24);
  header.writeUInt32LE(sr * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const encoded = new Map();
function encode(key) {
  if (encoded.has(key)) return encoded.get(key);
  const song = TRACKS[key];
  const wav = path.join(work, `${key}.wav`);
  const mp3 = path.join(work, `${key}.mp3`);
  fs.writeFileSync(wav, renderWav(song));
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', `${song.bitrate}k`, '-ar', '44100', '-ac', '2', '-map_metadata', '-1', mp3]);
  fs.unlinkSync(wav);
  encoded.set(key, mp3);
  return mp3;
}

async function makeTrack(relPath, key, tags, { cover, writeTags = true } = {}) {
  const dest = path.join(demo, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(encode(key), dest);
  if (writeTags) {
    const patch = {};
    if (tags.title) patch.title = tags.title;
    if (tags.artist) patch.artists = [tags.artist];
    if (tags.albumArtist) patch.albumArtist = tags.albumArtist;
    if (tags.album) patch.album = tags.album;
    if (tags.year) patch.year = tags.year;
    if (tags.genre) patch.genres = [tags.genre];
    if (tags.trackNo) patch.track = { no: tags.trackNo, of: tags.trackOf ?? null };
    if (cover) patch.picture = picture(cover);
    if (Object.keys(patch).length) {
      await updateFile(dest, patch, { id3Version: 3, replaceId3: true, padding: 4096 });
    }
  }
  return dest;
}

async function copyTrack(fromRel, toRel) {
  const dest = path.join(demo, toRel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(demo, fromRel), dest);
}

// ---------- demo tapes: several songs in one mono recording, with hiss and quiet gaps ----------
const TAPE_SR = 22050;
const TAPE_LEAD = 1.8;
const TAPE_GAP = 2.4;
const TAPE_TAIL = 1.6;

function renderTapeWav(keys) {
  const parts = keys.map((key) => {
    const wav = renderWav(TRACKS[key]);
    return { key, pcm: wav.subarray(44), seconds: TRACKS[key].seconds };
  });
  const totalSeconds = TAPE_LEAD + parts.reduce((sum, part) => sum + part.seconds, 0) + TAPE_GAP * (parts.length - 1) + TAPE_TAIL;
  const total = Math.floor(totalSeconds * TAPE_SR);
  const mix = new Float32Array(total);
  let cursor = TAPE_LEAD;
  for (const part of parts) {
    const start = Math.floor(cursor * TAPE_SR);
    const sourceFrames = Math.floor(part.pcm.length / 4);
    for (let i = 0; i < Math.floor(sourceFrames / 2); i++) {
      const src = i * 2;
      const left = part.pcm.readInt16LE(src * 4) / 32768;
      const right = part.pcm.readInt16LE(src * 4 + 2) / 32768;
      // Mono cassette capture, a little quieter than the digital copies.
      mix[start + i] += ((left + right) / 2) * 0.62;
    }
    cursor += part.seconds + TAPE_GAP;
  }
  // Constant tape hiss and a soft mains hum across the whole capture.
  let seed = 987654321;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < total; i++) {
    const t = i / TAPE_SR;
    mix[i] += (rand() - 0.5) * 0.011 + Math.sin(2 * Math.PI * 50 * t) * 0.002 + Math.sin(2 * Math.PI * 100 * t) * 0.001;
  }
  const edge = Math.floor(TAPE_SR * 0.12);
  for (let i = 0; i < edge; i++) {
    const k = i / edge;
    mix[i] *= k;
    mix[total - edge + i] *= k;
  }
  const data = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[i])) * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(TAPE_SR, 24);
  header.writeUInt32LE(TAPE_SR * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function makeTape(relPath, keys, tags) {
  const dest = path.join(demo, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const wav = path.join(work, `${path.basename(relPath, '.mp3')}.wav`);
  fs.writeFileSync(wav, renderTapeWav(keys));
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', wav,
    '-codec:a', 'libmp3lame', '-b:a', '80k', '-ar', String(TAPE_SR), '-ac', '1',
    '-map_metadata', '-1', dest,
  ]);
  fs.unlinkSync(wav);
  const patch = {};
  if (tags.title) patch.title = tags.title;
  if (tags.album) patch.album = tags.album;
  if (tags.genre) patch.genres = [tags.genre];
  await updateFile(dest, patch, { id3Version: 3, replaceId3: true, padding: 4096 });
  return dest;
}

await makeTrack('Jazz Favorites/01 - Take Five.mp3', 'takeFive', {
  title: 'Take Five', artist: 'Dave Brubeck', trackNo: 1, trackOf: 10,
}, { cover: jazzCover });

await makeTrack('Jazz Favorites/02 What A Wonderful World.mp3', 'wonderful', {
  title: 'Track 02', artist: 'Unknown Artist', album: 'Jazz Favorites', trackNo: 2, trackOf: 10,
}, { cover: jazzCover });
await copyTrack('Jazz Favorites/02 What A Wonderful World.mp3', 'Jazz Favorites/What A Wonderful World (1).mp3');

await makeTrack('Jazz Favorites/03 - Fly Me To The Moon.mp3', 'flyMoon', {
  title: 'fly_me_to_the_moon', album: 'Jazz Favorites', trackNo: 3, trackOf: 10,
}, { cover: jazzCover });

await makeTrack('Jazz Favorites/Blue Moon.mp3', 'blueMoon', {
  title: 'Blue Moon', artist: 'Ella Fitzgerald', album: 'Jazz Favorites', trackNo: 4, trackOf: 10, year: 1956, genre: 'Jazz',
}, { cover: jazzCover });

await makeTrack('Jazz Favorites/Summertime.mp3', 'summertime', {
  title: 'Summertime', artist: 'Ella Fitzgerald & Louis Armstrong', album: 'Jazz Favorites', trackNo: 5, trackOf: 10, year: 1957, genre: 'Jazz',
}, { cover: jazzCover });

await makeTrack('Oldies/01 - Stand By Me.mp3', 'standByMe', {
  title: 'Stand By Me', artist: 'Ben E. King', album: 'Oldies', trackNo: 1, trackOf: 6, year: 1961, genre: 'Soul',
}, { cover: oldiesCover });

await makeTrack('Oldies/02 - Unchained Melody.mp3', 'unchained', {
  title: 'Unchained Melody', album: 'Oldies', trackNo: 2, trackOf: 6,
}, { cover: oldiesCover });

await makeTrack('Oldies/03 - Only You.mp3', 'onlyYou', {
  title: 'Only You', artist: 'The Platters', album: 'Oldies', trackNo: 3, trackOf: 6, year: 1955, genre: 'Doo-wop',
}, { cover: oldiesCover });

await makeTrack('Oldies/04 - Earth Angel.mp3', 'earthAngel', {
  title: 'Earth Angel', artist: 'The Penguins', album: 'Oldies', trackNo: 4, trackOf: 6, year: 1954, genre: 'Doo-wop',
}, { cover: oldiesCover });

await makeTrack('Oldies/05 - In The Still Of The Night.mp3', 'stillNight', {
  title: 'In the Still of the Night', artist: 'The Five Satins', album: 'Oldies', trackNo: 5, trackOf: 6, year: 1956, genre: 'Doo-wop',
}, { cover: oldiesCover });

await makeTrack('Oldies/06 - Smoke Gets In Your Eyes.mp3', 'smoke', {
  title: 'Smoke Gets In Your Eyes', artist: 'The Platters', album: 'Oldies', year: 1958,
}, { cover: oldiesCover });

// A whole folder that is mostly copies of "Oldies".
await copyTrack('Oldies/01 - Stand By Me.mp3', 'Oldies (Copy)/Stand By Me.mp3');
await copyTrack('Oldies/03 - Only You.mp3', 'Oldies (Copy)/Only You.mp3');
await copyTrack('Oldies/04 - Earth Angel.mp3', 'Oldies (Copy)/Earth Angel.mp3');
await copyTrack('Oldies/05 - In The Still Of The Night.mp3', 'Oldies (Copy)/In The Still Of The Night.mp3');
await copyTrack('Oldies/06 - Smoke Gets In Your Eyes.mp3', 'Oldies (Copy)/Smoke Gets In Your Eyes.mp3');

// A partly overlapping copy of "Jazz Favorites".
await copyTrack('Jazz Favorites/01 - Take Five.mp3', 'Jazz Favorites - Copy (1)/01 - Take Five.mp3');
await copyTrack('Jazz Favorites/Blue Moon.mp3', 'Jazz Favorites - Copy (1)/Blue Moon.mp3');
await copyTrack('Jazz Favorites/Summertime.mp3', 'Jazz Favorites - Copy (1)/Summertime.mp3');

// Different encoding of the same song, with more complete tags. Not byte-identical.
await makeTrack('Unsorted/Take Five (Remastered).mp3', 'takeFive', {
  title: 'Take Five (Remastered)', artist: 'Dave Brubeck', album: 'Time Out', trackNo: 3, trackOf: 7, year: 1959, genre: 'Jazz',
}, { writeTags: true });
// Replace the audio of the remaster with a higher-bitrate encode, then write its tags.
{
  const dest = path.join(demo, 'Unsorted/Take Five (Remastered).mp3');
  const wav = path.join(work, 'takeFive-hi.wav');
  const hi = path.join(work, 'takeFive-hi.mp3');
  fs.writeFileSync(wav, renderWav({ ...TRACKS.takeFive, bitrate: 192 }));
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '2', '-map_metadata', '-1', hi]);
  fs.unlinkSync(wav);
  fs.copyFileSync(hi, dest);
  await updateFile(dest, {
    title: 'Take Five (Remastered)', artists: ['Dave Brubeck'], album: 'Time Out',
    track: { no: 3, of: 7 }, year: 1959, genres: ['Jazz'],
  }, { id3Version: 3, replaceId3: true, padding: 4096 });
}

// Completely untagged files. The filename still tells us what they are.
await makeTrack('Unsorted/Chuck Berry - Johnny B. Goode.mp3', 'johnny', {}, { writeTags: false });
await makeTrack('Unsorted/Bob Dylan - Like A Rolling Stone.mp3', 'rollingStone', {}, { writeTags: false });

// Old cassette captures: several songs in one file, separated by quiet gaps and hiss.
await makeTape('Tapes/Tape 1 - Side A.mp3', ['takeFive', 'blueMoon', 'unchained', 'johnny'], {
  title: 'Tape 1 - Side A', album: 'Tape 1', genre: 'Oldies mix',
});
await makeTape('Tapes/Tape 2 - Side A.mp3', ['wonderful', 'onlyYou', 'rollingStone'], {
  title: 'Tape 2 - Side A', album: 'Tape 2', genre: 'Oldies mix',
});

// ---------- M4P files: one DRM-free (convertible) and one simulated DRM-protected ----------
function patchFirstMp4aToDrms(buffer) {
  const index = buffer.indexOf(Buffer.from('mp4a'));
  if (index < 0) throw new Error('Could not find the AAC sample entry for the demo M4P file.');
  const copy = Buffer.from(buffer);
  copy.write('drms', index, 4, 'ascii');
  return copy;
}

async function makeM4p(relPath, key, tags, { drm = false } = {}) {
  const dest = path.join(demo, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const base = path.basename(relPath, '.m4p');
  const wav = path.join(work, `${key}-${base}.wav`);
  const tmp = path.join(work, `${key}-${base}.m4a`);
  fs.writeFileSync(wav, renderWav(TRACKS[key]));
  const metaArgs = [];
  if (tags.title) metaArgs.push('-metadata', `title=${tags.title}`);
  if (tags.artist) metaArgs.push('-metadata', `artist=${tags.artist}`);
  if (tags.albumArtist) metaArgs.push('-metadata', `album_artist=${tags.albumArtist}`);
  if (tags.album) metaArgs.push('-metadata', `album=${tags.album}`);
  if (tags.year) metaArgs.push('-metadata', `date=${tags.year}`);
  if (tags.genre) metaArgs.push('-metadata', `genre=${tags.genre}`);
  if (tags.trackNo) metaArgs.push('-metadata', `track=${tags.trackNo}/${tags.trackOf ?? tags.trackNo}`);
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', wav,
    '-codec:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-map_metadata', '-1', '-movflags', '+faststart', ...metaArgs, tmp,
  ]);
  fs.unlinkSync(wav);
  // Add cover art while the temporary file still has a normal .m4a sample entry.
  await updateFile(tmp, { picture: picture(oldiesCover) });
  let buffer = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  if (drm) buffer = patchFirstMp4aToDrms(buffer);
  fs.writeFileSync(dest, buffer);
  return dest;
}

// M4P is Apple's old protected-audio extension. One demo file is plain AAC in an M4P
// container (DRM-free, convertible); the other has a simulated DRM sample entry.
await makeM4p('iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p', 'blueMoon', {
  title: 'Mona Lisa', artist: 'Sam Cooke', albumArtist: 'Sam Cooke', album: 'Portrait of a Legend', year: 1957, genre: 'Soul', trackNo: 1, trackOf: 12,
});
await makeM4p('iTunes/Sam Cooke - Portrait of a Legend/02 - You Send Me.m4p', 'earthAngel', {
  title: 'You Send Me', artist: 'Sam Cooke', albumArtist: 'Sam Cooke', album: 'Portrait of a Legend', year: 1957, genre: 'Soul', trackNo: 2, trackOf: 12,
}, { drm: true });

console.log('Demo library created at', demo);
