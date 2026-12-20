// Pure helpers shared by the scanner, exporter and (in mirrored form) the UI.

export const AUDIO_EXTENSIONS = new Set([
  'mp3', 'm4a', 'm4b', 'm4p', 'mp4', 'flac', 'ogg', 'oga', 'opus', 'wav', 'aac',
  'wma', 'asf', 'ape', 'wv', 'mpc', 'aiff', 'aif', 'dsf', 'dff', 'caf', 'mka',
]);

// Formats the bundled writer can safely retag. Other supported audio files are
// copied with their original tags.
export const WRITABLE_EXTENSIONS = new Set([
  'mp3', 'm4a', 'm4b', 'mp4', 'flac', 'ogg', 'oga', 'opus', 'wav', 'aac',
  'wma', 'asf', 'ape', 'wv', 'mpc',
]);

const GENERIC_FOLDERS = new Set([
  'music', 'my music', 'mp3', 'mp3s', 'mp3 music', 'songs', 'audio', 'downloads',
  'download', 'desktop', 'documents', 'new folder', 'unsorted', 'misc', 'various',
  'to sort', 'sort', 'inbox', 'library', 'music library', 'media', 'itunes',
  'itunes media', 'shared', 'playlist', 'playlists', 'album', 'albums', 'tracks',
  'collection', 'my songs', 'files', 'cd', 'new', 'temp', 'tmp', 'clean',
]);

export function cleanText(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

export function stripCopySuffix(input) {
  let value = cleanText(input);
  let previous;
  do {
    previous = value;
    value = value
      .replace(/^copy of\s+/i, '')
      .replace(/\s*[-–—]?\s*\(?\s*copy(?:\s*[_-]?\s*\d+|\s*\(\d{1,2}\))?\s*\)?\s*$/i, '')
      .replace(/\s*\(\d{1,2}\)\s*$/, '')
      .replace(/\s*[-–—]?\s*duplicate(?:\s*\d+)?\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  } while (value && value !== previous);
  return value || cleanText(input);
}

export function isGenericFolder(name) {
  const base = stripCopySuffix(cleanText(name).replace(/_/g, ' '));
  const s = base.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return true;
  if (GENERIC_FOLDERS.has(s)) return true;
  if (/^(new folder|folder|untitled)( \d+)?$/.test(s)) return true;
  if (/(^| )demo( |$)/.test(s)) return true;
  if (/^(cd|disc|disk) ?\d+$/.test(s)) return true;
  return false;
}

function splitArtistAlbum(segment) {
  const parts = segment.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    const artist = cleanText(parts[0]);
    const album = cleanText(parts.slice(1).join(' - '));
    if (artist && album) return { artist, album };
  }
  return { artist: '', album: segment };
}

export function parseFolderInfo(relDir) {
  const info = { artist: '', album: '', year: null };
  if (!relDir) return info;
  const rawParts = String(relDir).split(/[\\/]/).filter(Boolean);
  let year = null;
  for (const part of rawParts) {
    const match = part.match(/[\(\[]((?:19|20)\d{2})[\)\]]/);
    if (match) {
      year = Number(match[1]);
      break;
    }
  }
  const segments = rawParts
    .map((part) => stripCopySuffix(cleanText(part.replace(/_/g, ' '))))
    .filter((part) => part && !isGenericFolder(part))
    .map((part) => cleanText(part.replace(/\s*[\(\[](?:19|20)\d{2}[\)\]]\s*/g, ' ')))
    .filter(Boolean);

  if (segments.length >= 2) {
    const last = segments[segments.length - 1];
    const prev = segments[segments.length - 2];
    const splitLast = splitArtistAlbum(last);
    if (splitLast.artist) {
      info.artist = splitLast.artist;
      info.album = splitLast.album;
    } else {
      const splitPrev = splitArtistAlbum(prev);
      info.artist = splitPrev.artist || prev;
      info.album = last;
    }
  } else if (segments.length === 1) {
    const split = splitArtistAlbum(segments[0]);
    if (split.artist) {
      info.artist = split.artist;
      info.album = split.album;
    } else {
      info.album = segments[0];
    }
  }
  info.year = year;
  return info;
}

const VERSION_ONLY = /^(?:(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+\d{4})?|live|radio edit|single version|album version|extended|acoustic|instrumental|mono|stereo|demo|bonus track|edit|mix|version|hd|hq|explicit|clean|official.*|lyrics?)$/i;

function splitArtistTitle(value) {
  const parts = value.split(/\s+[-–—]\s+/).map(cleanText).filter(Boolean);
  if (parts.length < 2) return { artist: '', title: value };
  const right = parts.slice(1).join(' - ');
  if (VERSION_ONLY.test(right)) return { artist: '', title: value };
  // "Title - Remastered 2011" style suffixes stay in the title.
  if (/^(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster/i.test(right) && parts.length === 2) {
    return { artist: '', title: value };
  }
  return { artist: parts[0], title: right };
}

export function parseFilename(filename) {
  const dot = filename.lastIndexOf('.');
  const baseRaw = dot > 0 ? filename.slice(0, dot) : filename;
  let value = cleanText(baseRaw.replace(/_/g, ' '));
  value = value.replace(/\s*[\[(]\s*(?:official\s*(?:music\s*)?video|official\s*audio|lyric(?:s)?\s*video|with\s+lyrics|lyrics|hq|hd|audio|video|mp3|320\s*kbps|128\s*kbps)\s*[\])]\s*/gi, ' ');
  value = stripCopySuffix(cleanText(value));

  let trackNumber = null;
  let artist = '';
  let title = value;

  // "Artist - 01 - Title"
  let match = value.match(/^(.+?)\s+[-–—]\s+(\d{1,2})\s*(?:[-–—._)\]]\s*|\s+)(.+)$/);
  if (match) {
    artist = cleanText(match[1]);
    trackNumber = Number(match[2]);
    title = cleanText(match[3]);
  } else {
    // "01 - Title", "01. Title", "01 Title", "1) Title"
    match = value.match(/^(?:(\d{2})[\s._\-–—)\]]+|(\d{1,2})\s*[._\-–—)\]]\s*)(.+)$/);
    if (match) {
      trackNumber = Number(match[1] || match[2]);
      const rest = cleanText(match[3]);
      const split = splitArtistTitle(rest);
      artist = split.artist;
      title = split.title;
    } else {
      const split = splitArtistTitle(value);
      artist = split.artist;
      title = split.title;
    }
  }

  if (!title) title = cleanText(value);
  if (!Number.isFinite(trackNumber) || trackNumber < 1 || trackNumber > 199) trackNumber = null;
  return { title: cleanText(title), artist: cleanText(artist), trackNumber };
}

export function guessMetadata(relDir, filename) {
  const file = parseFilename(filename);
  const folder = parseFolderInfo(relDir);
  return {
    title: file.title || '',
    artist: file.artist || folder.artist || '',
    album: folder.album || '',
    albumArtist: folder.artist || '',
    year: folder.year ?? null,
    trackNumber: file.trackNumber ?? null,
    trackTotal: null,
    discNumber: null,
    discTotal: null,
    genre: '',
  };
}

export function isPlaceholderArtist(value) {
  const s = cleanText(value).toLowerCase().replace(/[\[\]()]/g, '').trim();
  if (!s) return true;
  return /^(unknown( artist)?|artist unknown|untitled artist|artist|no artist|none|\?+)$/.test(s);
}

export function isPlaceholderAlbum(value) {
  const s = cleanText(value).toLowerCase().replace(/[\[\]()]/g, '').trim();
  if (!s) return true;
  return /^(unknown( album)?|album unknown|untitled album|album|no album)$/.test(s);
}

export function titleProblem(value) {
  const raw = cleanText(value);
  const s = raw.toLowerCase();
  if (!s) return 'missing';
  if (/^(track\s*)?\d{1,3}(?:\s*(?:\/|of)\s*\d+)?$/.test(s)) return 'placeholder';
  if (/^(unknown( title)?|untitled|audio track|track|title|song|new track)$/.test(s)) return 'placeholder';
  if (raw.includes('_') || /\.(mp3|wav|flac|m4a|m4p|ogg|wma|aac|opus)$/i.test(s)) return 'filename';
  if (/^\d{1,3}\s*[-–—._)]\s*\S/.test(raw)) return 'filename';
  return null;
}

export function isValidYear(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1900 && n <= new Date().getFullYear() + 1;
}

export function scoreFields(fields, hasCover) {
  const issues = [];
  const titleState = titleProblem(fields.title);
  if (titleState === 'missing') {
    issues.push({ code: 'missing-title', message: 'Add a song title', severity: 'warning', field: 'title' });
  } else if (titleState === 'placeholder') {
    issues.push({ code: 'placeholder-title', message: 'Title looks like a placeholder', severity: 'warning', field: 'title' });
  } else if (titleState === 'filename') {
    issues.push({ code: 'filename-title', message: 'Title looks like a file name', severity: 'warning', field: 'title' });
  }

  if (isPlaceholderArtist(fields.artist)) {
    issues.push({
      code: 'missing-artist',
      message: cleanText(fields.artist) ? 'Artist is marked unknown' : 'Add the artist',
      severity: 'warning',
      field: 'artist',
    });
  }
  if (isPlaceholderAlbum(fields.album)) {
    issues.push({
      code: 'missing-album',
      message: cleanText(fields.album) ? 'Album is marked unknown' : 'Add the album',
      severity: 'warning',
      field: 'album',
    });
  }
  if (!fields.trackNumber) {
    issues.push({ code: 'missing-track', message: 'Add the track number', severity: 'warning', field: 'trackNumber' });
  }
  if (fields.year && !isValidYear(fields.year)) {
    issues.push({ code: 'bad-year', message: 'Check the year', severity: 'warning', field: 'year' });
  } else if (!fields.year) {
    issues.push({ code: 'missing-year', message: 'Add a year', severity: 'info', field: 'year' });
  }
  if (!cleanText(fields.genre)) {
    issues.push({ code: 'missing-genre', message: 'Add a genre', severity: 'info', field: 'genre' });
  }
  if (!hasCover) {
    issues.push({ code: 'missing-cover', message: 'Add cover art', severity: 'info', field: 'cover' });
  }

  let points = 0;
  if (!titleState) points += 3;
  if (!isPlaceholderArtist(fields.artist)) points += 3;
  if (!isPlaceholderAlbum(fields.album)) points += 2;
  if (fields.trackNumber) points += 1;
  if (fields.year && isValidYear(fields.year)) points += 1;
  if (cleanText(fields.genre)) points += 1;
  if (hasCover) points += 1;

  return {
    issues,
    needsAttention: issues.some((issue) => issue.severity === 'warning'),
    completeness: Math.round((points / 12) * 100),
  };
}

export function effectiveFields(tags, guessed) {
  const title = !titleProblem(tags.title) ? tags.title : guessed.title || tags.title;
  const artist = !isPlaceholderArtist(tags.artist) ? tags.artist : guessed.artist || '';
  const album = !isPlaceholderAlbum(tags.album) ? tags.album : guessed.album || '';
  return {
    title: cleanText(title),
    artist: cleanText(artist),
    album: cleanText(album),
    albumArtist: cleanText(tags.albumArtist || guessed.albumArtist || ''),
    year: isValidYear(tags.year) ? Number(tags.year) : guessed.year || null,
    trackNumber: tags.trackNumber || guessed.trackNumber || null,
    trackTotal: tags.trackTotal || null,
    discNumber: tags.discNumber || null,
    discTotal: tags.discTotal || null,
    genre: cleanText(tags.genre),
  };
}

function normalizeComparable(value) {
  return cleanText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTitleForSimilarity(value) {
  let s = cleanText(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  s = s
    .replace(/[\(\[]\s*(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+\d{4})?\s*[\)\]]/g, ' ')
    .replace(/\s*[-–—]\s*(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+\d{4})?\s*$/g, ' ')
    .replace(/[\(\[]\s*(?:radio edit|single version|album version|mono|stereo|explicit|clean|original mix)\s*[\)\]]/g, ' ');
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizePersonForSimilarity(value) {
  return normalizeComparable(value);
}

export function hasCopyMarker(relPath) {
  return /(?:^|[\\/_\-\s(])(?:copy|duplicate|backup)(?:$|[\\/_\-\s).0-9])|\(\d{1,2}\)(?:\.|$|[\\/])/i.test(relPath);
}

export function sanitizeSegment(name, fallback = 'Untitled') {
  let s = String(name ?? '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!s) s = fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s)) s = `_${s}`;
  if (s.length > 72) s = s.slice(0, 72).trim();
  return s || fallback;
}

export function extOf(filename) {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
}
