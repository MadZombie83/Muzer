// Online catalog lookup. Only the search text (typed words, or title and artist) leaves the computer.
// Apple's iTunes Search API is used first; Deezer is the fallback.

const CACHE_TTL_MS = 20 * 60 * 1000;
const RAW_CACHE_TTL_MS = 15 * 60 * 1000;
const ITUNES_MIN_INTERVAL_MS = 380;
const ITUNES_BLOCK_MS = 2 * 60 * 1000;
const USER_AGENT = 'Muzer/2.0 (local music library organizer)';

const MAX_PENDING_LOOKUPS = 12;
const rawSearchCache = new Map();
const lookupCache = new Map();
let pendingLookups = 0;
let itunesLastCall = 0;
let itunesBlockedUntil = 0;
let itunesGate = Promise.resolve();

export const ALLOWED_IMAGE_HOSTS = ['mzstatic.com', 'dzcdn.net', 'deezer.com', 'apple.com'];

export function isAllowedImageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_IMAGE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

const ALLOWED_LINK_HOSTS = ['music.apple.com', 'itunes.apple.com', 'deezer.com'];

export function isAllowedCatalogLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_LINK_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export function cleanCoverUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const upgraded = upgradeArtwork(value.trim());
  return upgraded && isAllowedImageUrl(upgraded) ? upgraded : null;
}

export function cleanCatalogLink(value) {
  return typeof value === 'string' && isAllowedCatalogLink(value) ? value : null;
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalize(value) {
  return clean(String(value ?? ''))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function upgradeArtwork(url) {
  if (!url) return null;
  return String(url).replace(/\/\d+x\d+bb\.(jpe?g|png)$/i, '/600x600bb.$1');
}

async function fetchJson(url, timeoutMs = 8000) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });
  if (!response.ok) {
    const error = new Error(`Catalog returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function getRawCache(key) {
  const entry = rawSearchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    rawSearchCache.delete(key);
    return null;
  }
  return entry.value;
}

function setRawCache(key, value) {
  if (rawSearchCache.size > 400) {
    const oldest = rawSearchCache.keys().next().value;
    rawSearchCache.delete(oldest);
  }
  rawSearchCache.set(key, { value, expires: Date.now() + RAW_CACHE_TTL_MS });
}

function waitForItunesSlot() {
  itunesGate = itunesGate.then(async () => {
    const wait = Math.max(0, itunesLastCall + ITUNES_MIN_INTERVAL_MS - Date.now());
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    itunesLastCall = Date.now();
  });
  return itunesGate;
}

async function searchItunes(term) {
  const cacheKey = `itunes:${term.toLowerCase()}`;
  const cached = getRawCache(cacheKey);
  if (cached) return cached;
  if (Date.now() < itunesBlockedUntil) {
    const error = new Error('iTunes lookup is cooling down');
    error.status = 429;
    throw error;
  }
  await waitForItunesSlot();
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', term);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '12');
  url.searchParams.set('country', 'US');
  let data;
  try {
    data = await fetchJson(url.toString());
  } catch (error) {
    if (error.status === 403 || error.status === 429) itunesBlockedUntil = Date.now() + ITUNES_BLOCK_MS;
    throw error;
  }
  const results = Array.isArray(data?.results) ? data.results : [];
  const mapped = results
    .filter((r) => r && r.trackName && (r.kind === 'song' || r.wrapperType === 'track'))
    .map((r) => {
      const yearNum = Number(String(r.releaseDate || '').slice(0, 4));
      return {
        id: `itunes-${r.trackId}`,
        source: 'itunes',
        sourceLabel: 'Apple iTunes',
        title: clean(r.trackName),
        artist: clean(r.artistName),
        albumArtist: clean(r.artistName),
        album: clean(r.collectionName),
        year: Number.isInteger(yearNum) && yearNum >= 1900 && yearNum <= new Date().getFullYear() + 1 ? yearNum : null,
        genre: clean(r.primaryGenreName),
        trackNumber: Number.isFinite(Number(r.trackNumber)) && Number(r.trackNumber) > 0 ? Number(r.trackNumber) : null,
        trackTotal: Number.isFinite(Number(r.trackCount)) && Number(r.trackCount) > 0 ? Number(r.trackCount) : null,
        discNumber: Number.isFinite(Number(r.discNumber)) && Number(r.discNumber) > 0 ? Number(r.discNumber) : null,
        discTotal: Number.isFinite(Number(r.discCount)) && Number(r.discCount) > 0 ? Number(r.discCount) : null,
        durationSec: Number.isFinite(Number(r.trackTimeMillis)) ? Math.round(Number(r.trackTimeMillis) / 100) / 10 : null,
        coverUrl: cleanCoverUrl(r.artworkUrl100 || r.artworkUrl60 || r.artworkUrl30 || null),
        link: cleanCatalogLink(r.trackViewUrl),
      };
    });
  setRawCache(cacheKey, mapped);
  return mapped;
}

async function searchDeezer(term) {
  const cacheKey = `deezer:${term.toLowerCase()}`;
  const cached = getRawCache(cacheKey);
  if (cached) return cached;
  const url = new URL('https://api.deezer.com/search');
  url.searchParams.set('q', term);
  url.searchParams.set('limit', '12');
  const data = await fetchJson(url.toString());
  const results = Array.isArray(data?.data) ? data.data : [];
  const mapped = results
    .filter((r) => r && r.title)
    .map((r) => ({
      id: `deezer-${r.id}`,
      source: 'deezer',
      sourceLabel: 'Deezer',
      title: clean(r.title),
      artist: clean(r.artist?.name || ''),
      albumArtist: clean(r.artist?.name || ''),
      album: clean(r.album?.title || ''),
      year: null,
      genre: '',
      trackNumber: null,
      trackTotal: null,
      discNumber: null,
      discTotal: null,
      durationSec: Number.isFinite(Number(r.duration)) ? Number(r.duration) : null,
      coverUrl: cleanCoverUrl(r.album?.cover_big || r.album?.cover_medium || r.album?.cover_xl || null),
      link: cleanCatalogLink(r.link),
    }));
  setRawCache(cacheKey, mapped);
  return mapped;
}

async function searchRaw(term) {
  let itunesError = null;
  try {
    const results = await searchItunes(term);
    if (results.length) return { results, provider: 'itunes' };
  } catch (error) {
    itunesError = error;
  }
  try {
    const results = await searchDeezer(term);
    if (results.length) return { results, provider: 'deezer' };
    if (itunesError) throw itunesError;
    return { results: [], provider: 'deezer' };
  } catch (error) {
    const failure = new Error('Online lookup is not available right now. Check your internet connection and try again.');
    failure.cause = error;
    throw failure;
  }
}

function tokenList(value) {
  return normalize(value).split(' ').filter(Boolean);
}

function textSimilarity(hintValue, candidateValue) {
  const a = normalize(hintValue);
  const b = normalize(candidateValue);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.78;
  const aTokens = new Set(tokenList(hintValue));
  const bTokens = new Set(tokenList(candidateValue));
  if (!aTokens.size || !bTokens.size) return 0;
  let shared = 0;
  for (const token of aTokens) if (bTokens.has(token)) shared++;
  const dice = (2 * shared) / (aTokens.size + bTokens.size);
  return dice * 0.9;
}

const UNDESIRABLE = /(karaoke|tribute|originally performed|made famous|in the style of|cover version|instrumental version|the hit crew|studio group|party tyme)/i;

function scoreMatch(candidate, hints) {
  const hasTitle = Boolean(clean(hints.title));
  const hasArtist = Boolean(clean(hints.artist));
  const hasAlbum = Boolean(clean(hints.album));
  const titleSim = hasTitle ? textSimilarity(hints.title, candidate.title) : 0;
  const artistSim = hasArtist ? textSimilarity(hints.artist, candidate.artist) : 0;
  const albumSim = hasAlbum ? textSimilarity(hints.album, candidate.album) : 0;

  let score = 0;
  if (hasTitle) score += titleSim * 0.62;
  if (hasArtist) score += artistSim * 0.26;
  if (hasAlbum) score += albumSim * 0.06;

  if (hints.durationSec && Number(hints.durationSec) >= 60 && candidate.durationSec) {
    const diff = Math.abs(Number(hints.durationSec) - candidate.durationSec);
    if (diff <= 3) score += 0.07;
    else if (diff <= 10) score += 0.045;
    else if (diff <= 25) score += 0.01;
    else score -= 0.08;
  }

  if (hasArtist && artistSim < 0.2) score -= 0.26;
  const undesirable = UNDESIRABLE.test(`${candidate.title} ${candidate.artist}`);
  const hintText = `${hints.title || ''} ${hints.artist || ''}`;
  if (undesirable && !UNDESIRABLE.test(hintText)) score -= 0.42;

  score = Math.max(0, Math.min(0.99, score));
  return Math.round(score * 100) / 100;
}

function confidenceFor(score) {
  if (score >= 0.78) return 'strong';
  if (score >= 0.5) return 'possible';
  return 'weak';
}

export async function lookupTracks({ q = '', title = '', artist = '', album = '', durationSec = null, manual = false } = {}) {
  const query = clean(q).slice(0, 180);
  const hints = {
    title: clean(title).slice(0, 180),
    artist: clean(artist).slice(0, 180),
    album: clean(album).slice(0, 180),
    durationSec: Number.isFinite(Number(durationSec)) && Number(durationSec) > 0 ? Number(durationSec) : null,
  };
  const term = query || [hints.artist, hints.title].filter(Boolean).join(' ') || hints.title;
  if (!term) {
    const error = new Error('Type a song title or artist to search.');
    error.status = 400;
    throw error;
  }
  const hasHints = Boolean(hints.title || hints.artist || hints.album);
  const isRelevance = manual || !hasHints;
  const cacheKey = JSON.stringify([term.toLowerCase(), isRelevance ? 'rel' : hints]);
  const cached = lookupCache.get(cacheKey);
  if (cached && Date.now() <= cached.expires) return cached.value;

  if (pendingLookups >= MAX_PENDING_LOOKUPS) {
    const busy = new Error('Online lookup is busy. Try again in a moment.');
    busy.status = 429;
    throw busy;
  }
  pendingLookups++;
  let results, provider;
  try {
    ({ results, provider } = await searchRaw(term));
  } finally {
    pendingLookups--;
  }
  let output;
  if (isRelevance) {
    output = results.slice(0, 8).map((item) => ({ ...item, score: 0, confidence: 'relevance' }));
  } else {
    const seen = new Set();
    const scored = results.map((item, index) => {
      const score = scoreMatch(item, hints);
      return { ...item, score, confidence: confidenceFor(score), _order: index };
    });
    scored.sort((a, b) => b.score - a.score || a._order - b._order);
    output = [];
    for (const item of scored) {
      const dedupeKey = `${normalize(item.title)}|${normalize(item.artist)}|${normalize(item.album)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const { _order, ...rest } = item;
      output.push(rest);
      if (output.length >= 8) break;
    }
  }

  const value = { query: term, provider, results: output };
  if (lookupCache.size > 500) lookupCache.delete(lookupCache.keys().next().value);
  lookupCache.set(cacheKey, { value, expires: Date.now() + CACHE_TTL_MS });
  return value;
}
