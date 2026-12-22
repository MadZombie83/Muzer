import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseFile } from 'music-metadata';
import {
  AUDIO_EXTENSIONS,
  WRITABLE_EXTENSIONS,
  cleanText,
  effectiveFields,
  extOf,
  guessMetadata,
  hasCopyMarker,
  normalizePersonForSimilarity,
  normalizeTitleForSimilarity,
  scoreFields,
  stripCopySuffix,
  titleProblem,
} from './metadata.mjs';
import { checkM4pProtection } from './convert.mjs';
import { stampFromStat, normalizeRoots, isLinkLikeStat } from './safety.mjs';
import {
  saveCatalog,
  getFileRecord,
  upsertFileRecord,
  markFileRevision,
  deleteStaleFiles,
  clearProblemsForRoots,
  setProblem,
  saveCover,
  getCover,
  getCovers,
  getFilesForRoots,
  getLatestScanMeta,
  saveScanMeta,
  logCatalogEvent,
  hasCover,
} from './catalog.mjs';

const MAX_FILES = process.env.MUZER_NATIVE_DB === '1' ? Infinity : 4000;
const comparePath = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const SKIP_DIRS = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information', '@eaDir', '__MACOSX', 'demo-exports', '.tmp']);
const SIMILAR_DURATION_TOLERANCE = 2.5;
const TAPE_NAME_RE = /(?:^|[^A-Za-z0-9])(tape|cassette|reel|cassette rip|tape rip|side\s*[ab]|side[ab]|[ab][\s._-]?side|answering machine)(?=$|[^A-Za-z])/i;
const CD_NAME_RE = /(?:^|[^A-Za-z0-9])(cds?|cd\d+|compact\s*discs?|disc\s*(?:rip|image|mix))(?=$|[^A-Za-z])/i;
const VINYL_NAME_RE = /(?:^|[^A-Za-z0-9])(vinyls?|lps?|rpm|needle\s*drops?|turntables?|phonographs?|gramophones?|shellac|records?\s*(?:rip|player|capture|side|\d)|vinyl\s*(?:rip))(?=$|[^A-Za-z])/i;
const MEDIA_REASON_LABEL = { tape: 'Tape name', cd: 'CD name', vinyl: 'Vinyl or record name' };
const READ_RETRY_DELAY_MS = 150;
const MAX_COVER_BYTES = 6 * 1024 * 1024;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function emptyTags() {
  return { title: '', artist: '', albumArtist: '', album: '', year: null, trackNumber: null, trackTotal: null, discNumber: null, discTotal: null, genre: '' };
}

/**
 * Decide whether a file looks like a full tape, CD or vinyl/record capture.
 * Such files often hold several songs in one long recording.
 */
function mediaCandidateInfo(track) {
  const duration = track.duration || 0;
  const localPath = track.localRel || [track.dir, track.filename].filter(Boolean).join('/');
  const haystack = [track.rootName, localPath].filter(Boolean).join('/');
  let namedKind = '';
  if (VINYL_NAME_RE.test(haystack)) namedKind = 'vinyl';
  else if (CD_NAME_RE.test(haystack)) namedKind = 'cd';
  else if (TAPE_NAME_RE.test(haystack)) namedKind = 'tape';
  if (duration >= 480) {
    return {
      candidate: true,
      kind: namedKind || 'tape',
      reason: namedKind ? `${MEDIA_REASON_LABEL[namedKind]} and long recording` : 'Long recording',
    };
  }
  if (namedKind && duration >= 30) return { candidate: true, kind: namedKind, reason: MEDIA_REASON_LABEL[namedKind] };
  if (duration >= 240 && track.channels === 1 && (track.sampleRate || 0) <= 24000) {
    return { candidate: true, kind: 'tape', reason: 'Long mono recording' };
  }
  return { candidate: false, kind: '', reason: '' };
}

/** Recompute media type for reused or restored catalog data with current rules. */
function withFreshMediaInfo(data, { filename, localRel, rootName }) {
  const mediaInfo = mediaCandidateInfo({
    rootName,
    localRel,
    filename,
    duration: data.duration,
    channels: data.channels,
    sampleRate: data.sampleRate,
  });
  return {
    ...data,
    tapeCandidate: mediaInfo.candidate,
    tapeReason: mediaInfo.reason,
    mediaKind: mediaInfo.kind,
  };
}

function toInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function normalizePictureFormat(format, data) {
  if (data && (Buffer.isBuffer(data) || data instanceof Uint8Array)) {
    if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
    if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png';
    if (data.length >= 6 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif';
    if (data.length >= 12 && data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46 && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return 'image/webp';
  }
  const f = cleanText(format).toLowerCase();
  if (f === 'jpg' || f === 'jpeg' || f === 'image/jpg' || f === 'image/jpeg') return 'image/jpeg';
  if (f === 'png' || f === 'image/png') return 'image/png';
  if (f === 'webp' || f === 'image/webp') return 'image/webp';
  if (f === 'gif' || f === 'image/gif') return 'image/gif';
  return null;
}

function extractTags(common) {
  let artist = '';
  if (Array.isArray(common.artists) && common.artists.length) artist = cleanText(common.artists.filter(Boolean).join(', '));
  else artist = cleanText(common.artist || '');
  const genres = Array.isArray(common.genres) ? common.genres : Array.isArray(common.genre) ? common.genre : [];
  const dateYear = common.date ? Number(String(common.date).slice(0, 4)) : null;
  const validYear = (value) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1900 && n <= new Date().getFullYear() + 1;
  };
  return {
    title: cleanText(common.title || ''),
    artist,
    albumArtist: cleanText(common.albumArtist || common.albumartist || ''),
    album: cleanText(common.album || ''),
    year: validYear(common.year) ? Math.round(Number(common.year)) : validYear(dateYear) ? dateYear : null,
    trackNumber: toInt(common.trackNumber ?? common.track?.no),
    trackTotal: toInt(common.trackTotal ?? common.track?.of),
    discNumber: toInt(common.discNumber ?? common.disk?.no),
    discTotal: toInt(common.discTotal ?? common.disk?.of),
    genre: cleanText(genres.filter(Boolean).join(', ')),
  };
}

function walkAudioFiles(rootDir) {
  const files = [];
  const warnings = [];
  const visited = new Set();
  let skippedLinks = 0;
  let skippedOther = 0;

  function walk(dir, relDir) {
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);

    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      warnings.push(`Could not open "${relDir || dir}": ${error.code || error.message}`);
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) {
        skippedLinks++;
        continue;
      }
      const abs = path.join(dir, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(abs, rel);
      } else if (entry.isFile()) {
        if (AUDIO_EXTENSIONS.has(extOf(entry.name))) files.push({ abs, rel });
        else skippedOther++;
      }
    }
  }

  walk(rootDir, '');
  files.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' }));
  return { files, warnings, skippedLinks, skippedOther };
}

async function sha256Handle(handle) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let position = 0;
  for (;;) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
    if (!bytesRead) break;
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return hash.digest('hex');
}

function sameStat(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function buildInspection({ parsed, parseError, protection, ext, hash }) {
  let tags = emptyTags();
  let cover = null;
  let duration = null;
  let bitrate = null;
  let sampleRate = null;
  let channels = null;
  let lossless = false;
  let codec = '';
  let container = '';
  let tagTypes = [];
  if (parsed) {
    const common = parsed.common || {};
    tags = extractTags(common);
    const format = parsed.format || {};
    duration = Number.isFinite(format.duration) ? Number(format.duration.toFixed(2)) : null;
    bitrate = Number.isFinite(format.bitrate) ? Math.round(format.bitrate) : null;
    sampleRate = Number.isFinite(format.sampleRate) ? format.sampleRate : null;
    channels = Number.isFinite(format.numberOfChannels) ? format.numberOfChannels : null;
    lossless = Boolean(format.lossless);
    codec = cleanText(format.codec || '');
    container = cleanText(format.container || '');
    tagTypes = Array.isArray(format.tagTypes) ? [...format.tagTypes] : [];
    if (!parseError && Array.isArray(common.picture) && common.picture.length) {
      const pic = common.picture.find((item) => item && item.data && item.data.length) || common.picture[0];
      if (pic && pic.data && pic.data.length) {
        const data = Buffer.isBuffer(pic.data) ? pic.data : Buffer.from(pic.data);
        if (data.length <= MAX_COVER_BYTES) {
          const formatMime = normalizePictureFormat(pic.format, data);
          if (formatMime) {
            const key = `c${createHash('sha1').update(data).digest('hex').slice(0, 16)}`;
            cover = { key, format: formatMime, data };
          }
        }
      }
    }
  }
  const drmProtected = Boolean(protection?.protected);
  const drmReason = drmProtected ? protection.reason || 'DRM-protected M4P. Use a DRM-free copy for conversion.' : '';
  const scoring = scoreFields(tags, Boolean(cover?.key));
  if (drmProtected) {
    scoring.issues = [...(scoring.issues || []), { code: 'drm-protected', message: drmReason, severity: 'info', field: '' }];
  }
  return { hash, tags, cover, duration, bitrate, sampleRate, channels, lossless, codec, container, tagTypes, drmProtected, drmReason, parseError: parseError || null, ...scoring };
}

/**
 * Read one audio file, hash it, read its tags and check DRM. If the file changes
 * while it is being read (writer, sync or copy in progress), wait briefly and
 * try once more. The test hook `duringRead` runs after an attempt is read and
 * before the stability check.
 */
export async function inspectAudioFile(filePath, ext, { duringRead = null, retryDelayMs = READ_RETRY_DELAY_MS } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const beforePath = await fsp.lstat(filePath);
    if (isLinkLikeStat(beforePath)) throw new Error('Linked item refused.');
    if (!beforePath.isFile()) throw new Error('The item is no longer a normal file.');
    let handle;
    let changed = false;
    try {
      const noFollow = process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW || 0);
      try {
        handle = await fsp.open(filePath, fs.constants.O_RDONLY | noFollow);
      } catch (error) {
        if (error.code === 'ELOOP' || error.code === 'EMLINK') throw new Error('Linked item refused.');
        throw error;
      }
      const before = await handle.stat();
      const hash = await sha256Handle(handle);
      let parsed = null;
      let parseError = null;
      try {
        parsed = await parseFile(filePath, { duration: true });
      } catch (error) {
        parseError = error?.message || 'Could not read tags';
      }
      let protection = { protected: false, reason: '' };
      if (ext === 'm4p') {
        try {
          protection = await checkM4pProtection(filePath);
        } catch {
          // A file that cannot be read for DRM checks is left to the playback and conversion tools.
        }
      }
      if (duringRead) await duringRead(attempt, filePath);
      const after = await handle.stat();
      const current = await fsp.lstat(filePath);
      const stable = !isLinkLikeStat(current) && current.isFile() && sameStat(before, after) && sameStat(after, current);
      if (!stable) changed = true;
      else {
        const inspection = buildInspection({ parsed, parseError, protection, ext, hash });
        return { ...inspection, size: Number(current.size), mtimeMs: Math.round(current.mtimeMs), retried: attempt > 0, stamp: stampFromStat(await fsp.lstat(filePath, { bigint: true })) };
      }
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
    if (changed) {
      if (attempt === 0) {
        await sleep(retryDelayMs);
        continue;
      }
      throw new Error('File changed twice while reading. Let writing or syncing finish, then click Rescan.');
    }
  }
  throw new Error('Could not read the file.');
}

function keeperRank(track) {
  let score = 0;
  const localRel = track.localRel || track.relPath;
  if (hasCopyMarker(localRel)) score -= 30;
  if (hasCopyMarker(track.filename)) score -= 12;
  score -= Math.min(12, track.dir ? track.dir.split('/').length : 0);
  score -= track.filename.length * 0.02;
  score += track.completeness * 0.08;
  return score;
}

function folderLabel(folder, rootName) {
  if (!folder || folder === '.') return rootName;
  const parts = folder.split('/');
  return parts[parts.length - 1] || rootName;
}

function analyzeExactDuplicates(tracks) {
  const byHash = new Map();
  for (const track of tracks) {
    if (!byHash.has(track.hash)) byHash.set(track.hash, []);
    byHash.get(track.hash).push(track);
  }
  const groups = [];
  for (const [hash, members] of byHash) {
    if (members.length < 2) continue;
    const sorted = [...members].sort((a, b) => keeperRank(b) - keeperRank(a) || a.relPath.localeCompare(b.relPath));
    groups.push({
      id: `dup-${hash.slice(0, 10)}`,
      hash,
      trackIds: sorted.map((track) => track.id),
      keeperId: sorted[0].id,
      size: sorted[0].size,
      wastedBytes: sorted[0].size * (sorted.length - 1),
    });
  }
  groups.sort((a, b) => b.wastedBytes - a.wastedBytes || a.id.localeCompare(b.id));
  return { byHash, groups };
}

function analyzeSimilarDuplicates(tracks, byHash, exactGroups) {
  const keeperByHash = new Map(exactGroups.map((group) => [group.hash, group.keeperId]));
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const buckets = new Map();

  for (const [hash, members] of byHash) {
    const rep = byId.get(keeperByHash.get(hash) || members[0].id);
    if (!rep || !rep.duration || rep.duration <= 0) continue;
    const eff = effectiveFields(rep.tags, rep.guessed);
    const normTitle = normalizeTitleForSimilarity(eff.title);
    if (normTitle.length < 2) continue;
    const normArtist = normalizePersonForSimilarity(eff.artist);
    const key = `${normTitle}|${normArtist || '__noartist__'}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ rep, eff, normTitle, normArtist });
  }

  const similarGroups = [];
  for (const items of buckets.values()) {
    if (items.length < 2) continue;
    items.sort((a, b) => a.rep.duration - b.rep.duration);
    let cluster = [];
    let clusterStart = null;
    const flush = () => {
      if (cluster.length < 2) return;
      const noArtist = !cluster[0].normArtist;
      if (noArtist) {
        if (cluster[0].normTitle.length < 5) return;
        const minDur = cluster[0].rep.duration;
        const maxDur = cluster[cluster.length - 1].rep.duration;
        if (maxDur - minDur > 1.2) return;
      }
      const sorted = [...cluster].sort((a, b) => b.rep.completeness - a.rep.completeness || (b.rep.bitrate || 0) - (a.rep.bitrate || 0));
      const first = sorted[0];
      const durations = cluster.map((item) => item.rep.duration);
      const spread = Math.max(...durations) - Math.min(...durations);
      const artist = sorted.find((item) => item.eff.artist)?.eff.artist || '';
      const variants = sorted.map((item) => ({
        hash: item.rep.hash,
        representativeId: item.rep.id,
        trackIds: byHash.get(item.rep.hash).map((track) => track.id),
        title: item.eff.title,
        artist: item.eff.artist,
        album: item.eff.album,
        bitrate: item.rep.bitrate,
        duration: item.rep.duration,
        format: item.rep.format,
        completeness: item.rep.completeness,
      }));
      similarGroups.push({
        id: `sim-${similarGroups.length + 1}`,
        title: first.eff.title,
        artist,
        reason: artist
          ? `Same title and artist · lengths within ${Math.max(0.1, spread).toFixed(1)}s`
          : `Same title · lengths within ${Math.max(0.1, spread).toFixed(1)}s`,
        variants,
      });
    };

    for (const item of items) {
      if (cluster.length === 0) {
        cluster = [item];
        clusterStart = item.rep.duration;
      } else if (item.rep.duration - clusterStart <= SIMILAR_DURATION_TOLERANCE) {
        cluster.push(item);
      } else {
        flush();
        cluster = [item];
        clusterStart = item.rep.duration;
      }
    }
    flush();
  }
  similarGroups.sort((a, b) => b.variants.length - a.variants.length || a.title.localeCompare(b.title));
  return similarGroups;
}

function analyzeDuplicateFolders(tracks, rootName) {
  const byDir = new Map();
  for (const track of tracks) {
    const key = track.dir || '.';
    if (!byDir.has(key)) byDir.set(key, []);
    byDir.get(key).push(track);
  }
  const folders = [...byDir.entries()].map(([folder, list]) => ({
    folder,
    label: folderLabel(folder, rootName),
    trackIds: list.map((track) => track.id),
    hashes: new Set(list.map((track) => track.hash)),
    sizeByHash: new Map(list.map((track) => [track.hash, track.size])),
    avgCompleteness: list.reduce((sum, track) => sum + track.completeness, 0) / Math.max(1, list.length),
  }));
  const n = folders.length;
  const parent = Array.from({ length: n }, (_, index) => index);
  const find = (index) => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  // A pair with no common hash cannot meet the overlap threshold.
  // Keep counts for only the current folder and index earlier folders by hash.
  const previous = new Map();
  for (let i = 0; i < n; i++) {
    const counts = new Map();
    for (const hash of folders[i].hashes) {
      const matches = previous.get(hash) ?? [];
      for (const j of matches) {
        if (find(i) !== find(j)) counts.set(j, (counts.get(j) || 0) + 1);
      }
      matches.push(i);
      previous.set(hash, matches);
    }
    for (const [j, shared] of counts) {
      const smaller = Math.min(folders[i].hashes.size, folders[j].hashes.size);
      if (smaller === 1 || (shared >= 2 && shared / smaller >= 0.6)) union(j, i);
    }
  }

  const components = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(folders[i]);
  }

  const trackById = new Map(tracks.map((track) => [track.id, track]));
  const groups = [];
  for (const members of components.values()) {
    if (members.length < 2) continue;
    const sortedMembers = [...members].sort((a, b) => {
      const diff = b.hashes.size - a.hashes.size;
      if (diff !== 0) return diff;
      const copyA = hasCopyMarker(a.folder) ? 1 : 0;
      const copyB = hasCopyMarker(b.folder) ? 1 : 0;
      if (copyA !== copyB) return copyA - copyB;
      if (a.avgCompleteness !== b.avgCompleteness) return b.avgCompleteness - a.avgCompleteness;
      return a.folder.length - b.folder.length || a.folder.localeCompare(b.folder);
    });
    const keeper = sortedMembers[0];

    const hashTracks = new Map();
    const hashFolders = new Map();
    for (const member of sortedMembers) {
      for (const trackId of member.trackIds) {
        const track = trackById.get(trackId);
        if (!track) continue;
        if (!hashTracks.has(track.hash)) hashTracks.set(track.hash, []);
        hashTracks.get(track.hash).push(track);
        if (!hashFolders.has(track.hash)) hashFolders.set(track.hash, new Set());
        hashFolders.get(track.hash).add(member.folder);
      }
    }
    let duplicateFiles = 0;
    let wastedBytes = 0;
    for (const [hash, hashMembers] of hashTracks) {
      if ((hashFolders.get(hash)?.size || 0) < 2) continue;
      const extras = hashMembers.length - 1;
      if (extras > 0) {
        duplicateFiles += extras;
        wastedBytes += extras * (hashMembers[0].size || 0);
      }
    }

    const outputMembers = sortedMembers.map((member) => {
      let sharedWithKeeper = 0;
      for (const hash of member.hashes) if (keeper.hashes.has(hash)) sharedWithKeeper++;
      return {
        folder: member.folder,
        label: member.label,
        trackIds: member.trackIds,
        uniqueHashes: member.hashes.size,
        totalBytes: member.trackIds.reduce((sum, id) => sum + (trackById.get(id)?.size || 0), 0),
        sharedWithKeeper,
        overlapPercent: Math.round((sharedWithKeeper / Math.max(1, member.hashes.size)) * 100),
      };
    });

    const cleanName = stripCopySuffix(keeper.label);
    groups.push({
      id: `folders-${groups.length + 1}`,
      name: cleanName || keeper.label,
      keeperFolder: keeper.folder,
      members: outputMembers,
      keeperHashes: [...keeper.hashes],
      duplicateFiles,
      wastedBytes,
      folderCount: sortedMembers.length,
    });
  }
  groups.sort((a, b) => b.wastedBytes - a.wastedBytes || a.name.localeCompare(b.name));
  return groups;
}

function buildStats(tracks, byHash, exactGroups, similarGroups, duplicateFolders, extra = {}) {
  const duplicateFiles = tracks.length - byHash.size;
  const duplicateBytes = exactGroups.reduce((sum, group) => sum + group.wastedBytes, 0);
  return {
    totalFiles: tracks.length,
    totalBytes: tracks.reduce((sum, track) => sum + (track.size || 0), 0),
    uniqueFiles: byHash.size,
    duplicateFiles,
    duplicateBytes,
    exactGroups: exactGroups.length,
    similarGroups: similarGroups.length,
    duplicateFolderGroups: duplicateFolders.length,
    rawNeedsAttention: tracks.filter((track) => track.needsAttention).length,
    writableFiles: tracks.filter((track) => track.writable).length,
    tapeCandidates: tracks.filter((track) => track.tapeCandidate && (track.mediaKind || 'tape') === 'tape').length,
    cdCandidates: tracks.filter((track) => track.tapeCandidate && track.mediaKind === 'cd').length,
    vinylCandidates: tracks.filter((track) => track.tapeCandidate && track.mediaKind === 'vinyl').length,
    drmProtected: tracks.filter((track) => track.drmProtected).length,
    skippedFolders: 0,
    reusedFiles: 0,
    scannedFiles: tracks.length,
    retriedFiles: 0,
    failedReads: 0,
    rootsCount: 1,
    skippedLinks: 0,
    parseErrors: tracks.filter((track) => track.parseError).length,
    ...extra,
  };
}

function localDirOf(localRel) {
  const dir = path.posix.dirname(localRel);
  return dir === '.' ? '' : dir;
}

function makeTrack({ root, multiRoot, id, localRel, filename, ext, size, mtimeMs, hash, data }) {
  const localDir = localDirOf(localRel);
  const relPath = multiRoot ? `${root.name}/${localRel}` : localRel;
  const dir = multiRoot ? (localDir ? `${root.name}/${localDir}` : root.name) : localDir;
  return {
    id,
    relPath,
    dir,
    localRel,
    rootPath: root.path,
    rootName: root.name,
    filename,
    ext,
    format: ext === 'oga' ? 'OGG' : ext.toUpperCase(),
    size,
    mtimeMs,
    hash,
    duration: data.duration ?? null,
    bitrate: data.bitrate ?? null,
    sampleRate: data.sampleRate ?? null,
    channels: data.channels ?? null,
    lossless: Boolean(data.lossless),
    codec: data.codec || '',
    container: data.container || '',
    tagTypes: Array.isArray(data.tagTypes) ? data.tagTypes : [],
    writable: data.writable ?? WRITABLE_EXTENSIONS.has(ext),
    drmProtected: Boolean(data.drmProtected),
    drmReason: data.drmReason || '',
    coverKey: data.coverKey || null,
    hasCover: Boolean(data.coverKey),
    tags: data.tags || emptyTags(),
    guessed: data.guessed || emptyTags(),
    parseError: data.parseError || null,
    issues: Array.isArray(data.issues) ? data.issues : [],
    needsAttention: Boolean(data.needsAttention),
    completeness: Number(data.completeness) || 0,
    tapeCandidate: Boolean(data.tapeCandidate),
    tapeReason: data.tapeReason || '',
    mediaKind: data.mediaKind || (data.tapeCandidate ? 'tape' : ''),
  };
}

function deriveAnalysis(tracks, rootName) {
  const { byHash, groups: exactGroups } = analyzeExactDuplicates(tracks);
  const similarGroups = analyzeSimilarDuplicates(tracks, byHash, exactGroups);
  const duplicateFolders = analyzeDuplicateFolders(tracks, rootName);
  return { byHash, exactGroups, similarGroups, duplicateFolders };
}

function dataFromInspection(inspection, file, guessed) {
  const formatName = file.ext === 'oga' ? 'OGG' : file.ext.toUpperCase();
  const publicDir = file.localDir;
  const mediaInfo = mediaCandidateInfo({
    rootName: file.root?.name || '',
    localRel: file.localRel,
    dir: publicDir,
    filename: file.filename,
    duration: inspection.duration,
    channels: inspection.channels,
    sampleRate: inspection.sampleRate,
  });
  return {
    filename: file.filename,
    ext: file.ext,
    format: formatName,
    duration: inspection.duration,
    bitrate: inspection.bitrate,
    sampleRate: inspection.sampleRate,
    channels: inspection.channels,
    lossless: inspection.lossless,
    codec: inspection.codec,
    container: inspection.container,
    tagTypes: inspection.tagTypes,
    writable: WRITABLE_EXTENSIONS.has(file.ext),
    drmProtected: inspection.drmProtected,
    drmReason: inspection.drmReason,
    coverKey: inspection.cover?.key || null,
    hasCover: Boolean(inspection.cover?.key),
    tags: inspection.tags,
    guessed,
    parseError: inspection.parseError,
    issues: inspection.issues,
    needsAttention: inspection.needsAttention,
    completeness: inspection.completeness,
    tapeCandidate: mediaInfo.candidate,
    tapeReason: mediaInfo.reason,
    mediaKind: mediaInfo.kind,
  };
}

function restoreDataDefaults(data, filename, ext) {
  return {
    filename,
    ext,
    format: ext === 'oga' ? 'OGG' : ext.toUpperCase(),
    writable: WRITABLE_EXTENSIONS.has(ext),
    tags: emptyTags(),
    guessed: emptyTags(),
    issues: [],
    needsAttention: false,
    completeness: 0,
    drmProtected: false,
    drmReason: '',
    tapeCandidate: false,
    tapeReason: '',
    mediaKind: '',
    ...data,
  };
}

/**
 * Scan one or more source folders with the SQLite catalog.
 * Unchanged files (same device, inode, size, mtime and ctime) reuse stored
 * metadata; changed or new files are read again. Files that change while being
 * read are retried once.
 */
export async function scanLibrary({ roots = null, rootDir = '', rootName = '', demo = false, persist = true, onProgress = () => {}, hooks = {} }) {
  const started = Date.now();
  const inputRoots = normalizeRoots(roots && roots.length ? roots : rootDir ? [{ path: rootDir, name: rootName }] : []);
  if (!inputRoots.length) throw new Error('Add a music folder first.');
  const multiRoot = inputRoots.length > 1;
  const rootPaths = inputRoots.map((root) => root.path);
  const displayRootName = multiRoot ? `${inputRoots.length} music folders` : inputRoots[0].name;
  const revision = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  onProgress({ phase: 'Finding music files', processed: 0, total: 0, current: '' });
  const found = [];
  const warnings = [];
  let skippedLinks = 0;
  let skippedFolders = 0;
  for (let rootIndex = 0; rootIndex < inputRoots.length; rootIndex++) {
    const root = inputRoots[rootIndex];
    const walked = walkAudioFiles(root.path);
    warnings.push(...walked.warnings);
    skippedLinks += walked.skippedLinks;
    for (const file of walked.files) {
      found.push({
        abs: file.abs,
        localRel: file.rel.split(path.sep).join('/'),
        localDir: path.posix.dirname(file.rel.split(path.sep).join('/')) === '.' ? '' : path.posix.dirname(file.rel.split(path.sep).join('/')),
        filename: path.basename(file.rel),
        ext: extOf(path.basename(file.rel)),
        rootPath: root.path,
        root,
        rootIndex,
      });
    }
  }
  found.sort((a, b) => a.rootIndex - b.rootIndex || comparePath(a.localRel, b.localRel));
  if (skippedLinks > 0) warnings.push(`Skipped ${skippedLinks} linked item${skippedLinks === 1 ? '' : 's'} inside the music folders.`);
  const truncated = found.length > MAX_FILES;
  const files = truncated ? found.slice(0, MAX_FILES) : found;
  if (truncated) warnings.push(`These folders have more than ${MAX_FILES} audio files. Only the first ${MAX_FILES} were scanned.`);
  skippedFolders = found.length - files.length;
  const total = files.length;
  if (persist) clearProblemsForRoots(rootPaths, { save: false });

  const built = new Array(total);
  const lazy = persist && process.env.MUZER_NATIVE_DB === "1";
  const coverMap = new Map();
  let processed = 0;
  let nextIndex = 0;
  let reusedFiles = 0;
  let retriedFiles = 0;
  let failedReads = 0;
  let scannedFiles = 0;
  let lastCheckpoint = Date.now();
  const checkpoint = () => {
    if (Date.now() - lastCheckpoint < 2000) return;
    saveCatalog();
    lastCheckpoint = Date.now();
  };

  const worker = async () => {
    for (;;) {
      const index = nextIndex++;
      if (index >= total) return;
      const file = files[index];
      const localDir = file.localDir;
      const guessed = guessMetadata(localDir, file.filename);
      let stat;
      let stamp;
      try {
        const lst = await fsp.lstat(file.abs, { bigint: true });
        if (isLinkLikeStat(lst) || !lst.isFile()) throw new Error('Linked or non-regular item skipped.');
        stat = { size: Number(lst.size), mtimeMs: Math.round(Number(lst.mtimeNs / 1000000n)) };
        stamp = stampFromStat(lst);
      } catch (error) {
        failedReads++;
        if (persist) setProblem({ path: file.abs, rootPath: file.rootPath, relPath: file.localRel, reason: error.message || 'Could not read the file.' }, { save: false });
        processed++;
        if (persist) checkpoint();
        continue;
      }

      if (persist) {
        const cached = getFileRecord(file.abs);
        if (
          cached
          && cached.stamp === stamp
          && cached.kind === 'Music'
          && cached.data
          && !cached.data.parseError
          && (!cached.data.coverKey || hasCover(cached.data.coverKey) || coverMap.has(cached.data.coverKey))
        ) {
          markFileRevision(file.abs, revision, { save: false });
          reusedFiles++;
          const data = withFreshMediaInfo(
            restoreDataDefaults(cached.data, file.filename, file.ext),
            { filename: file.filename, localRel: file.localRel, rootName: file.root?.name || '' },
          );
          built[index] = makeTrack({
            root: file.root, multiRoot, id: '', localRel: file.localRel, filename: file.filename, ext: file.ext,
            size: cached.size, mtimeMs: cached.mtimeMs, hash: cached.hash, data,
          });
          processed++;
          if (processed === total || processed % 3 === 0) {
            onProgress({ phase: 'Reading tags and comparing files', processed, total, current: file.localRel });
          }
          checkpoint();
          continue;
        }
      }

      let inspection;
      try {
        inspection = await inspectAudioFile(file.abs, file.ext, { duringRead: hooks.duringRead });
      } catch (error) {
        failedReads++;
        if (persist) setProblem({ path: file.abs, rootPath: file.rootPath, relPath: file.localRel, reason: error.message || 'Could not read the file.' }, { save: false });
        warnings.push(`${file.localRel}: ${error.message || 'Could not read the file.'}`);
        processed++;
        if (persist) checkpoint();
        continue;
      }
      if (inspection.retried) retriedFiles++;
      scannedFiles++;
      if (inspection.cover) {
        if (!lazy) coverMap.set(inspection.cover.key, { format: inspection.cover.format, data: inspection.cover.data });
        if (persist) saveCover(inspection.cover.key, inspection.cover.format, inspection.cover.data, { save: false });
      }
      const data = dataFromInspection(inspection, file, guessed);
      if (data.parseError && persist) {
        setProblem({ path: file.abs, rootPath: file.rootPath, relPath: file.localRel, reason: data.parseError }, { save: false });
      }
      if (persist) {
        upsertFileRecord({
          path: file.abs,
          rootPath: file.rootPath,
          relPath: file.localRel,
          stamp: inspection.stamp,
          size: inspection.size,
          mtimeMs: inspection.mtimeMs,
          hash: inspection.hash,
          kind: data.parseError ? 'Error' : 'Music',
          parseError: data.parseError,
          data,
          revision,
        }, { save: false });
      }
      built[index] = makeTrack({
        root: file.root, multiRoot, id: '', localRel: file.localRel, filename: file.filename, ext: file.ext,
        size: inspection.size, mtimeMs: inspection.mtimeMs, hash: inspection.hash, data,
      });
      processed++;
      if (processed === total || processed % 3 === 0) {
        onProgress({ phase: 'Reading tags and comparing files', processed, total, current: file.localRel });
      }
      if (persist) checkpoint();
    }
  };

  const workerCount = Math.min(6, Math.max(1, total));
  await Promise.all(Array.from({ length: workerCount }, worker));

  if (persist) {
    deleteStaleFiles(rootPaths, revision, { save: false });
    logCatalogEvent('scan', `Scan finished: ${total} files, ${reusedFiles} unchanged`, rootPaths.join('\n'), { save: false });
  }

  // Reused files need their stored cover art loaded back for the API.
  if (!lazy) for (const item of built) {
    if (!item || !item.coverKey || coverMap.has(item.coverKey)) continue;
    const cover = getCover(item.coverKey);
    if (cover) coverMap.set(item.coverKey, cover);
  }

  const tracks = built.filter(Boolean).map((track, index) => ({ ...track, id: `t${index + 1}` }));
  if (persist) saveCatalog();
  onProgress({ phase: 'Finding duplicate folders', processed: total, total, current: '' });

  const { byHash, exactGroups, similarGroups, duplicateFolders } = deriveAnalysis(tracks, displayRootName);
  const stats = buildStats(tracks, byHash, exactGroups, similarGroups, duplicateFolders, {
    skippedFolders,
    reusedFiles,
    scannedFiles,
    retriedFiles,
    failedReads,
    rootsCount: inputRoots.length,
    skippedLinks,
  });

  const result = {
    id: '',
    rootPath: inputRoots[0].path,
    rootName: demo && rootName ? rootName : displayRootName,
    rootPaths,
    roots: inputRoots,
    demo,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    suggestedOutput: '',
    tracks,
    duplicateGroups: exactGroups,
    similarGroups,
    duplicateFolders,
    stats,
    warnings,
  };
  if (persist) {
    saveScanMeta({
      id: `scan-${started}-${revision.slice(-6)}`,
      createdAt: new Date(started).toISOString(),
      completedAt: new Date().toISOString(),
      rootName: result.rootName,
      roots: inputRoots,
      demo,
      durationMs: result.durationMs,
      warnings,
      stats,
      trackCount: tracks.length,
    }, { save: false });
    saveCatalog();
  }
  onProgress({ phase: 'Done', processed: total, total, current: '' });
  return { result, covers: lazy ? { get: getCover } : coverMap };
}

/** Rebuild a scan result from the SQLite catalog without reading the audio files again. */
export function restoreScanFromCatalog(meta) {
  if (!meta) return null;
  const rawRoots = Array.isArray(meta.roots) ? meta.roots.map((root) => (typeof root === 'string' ? { path: root, name: path.basename(root) || 'Music' } : root)) : [];
  const roots = normalizeRoots(rawRoots);
  if (!roots.length) return null;
  const multiRoot = roots.length > 1;
  const rootByPath = new Map(roots.map((root) => [root.path, root]));
  const rows = getFilesForRoots(roots.map((root) => root.path)).sort((a, b) => (
    a.rootOrder - b.rootOrder || comparePath(a.localRel, b.localRel)
  ));
  const tracks = [];
  for (const row of rows) {
    const root = rootByPath.get(row.rootPath);
    if (!root) continue;
    const filename = path.posix.basename(row.localRel);
    const ext = extOf(filename);
    const data = withFreshMediaInfo(
      restoreDataDefaults(row.data, filename, ext),
      { filename, localRel: row.localRel, rootName: root.name },
    );
    tracks.push(makeTrack({
      root, multiRoot, id: `t${tracks.length + 1}`, localRel: row.localRel, filename, ext,
      size: row.size, mtimeMs: row.mtimeMs, hash: row.hash, data,
    }));
  }
  const rootName = meta.rootName || (multiRoot ? `${roots.length} music folders` : roots[0].name);
  const { byHash, exactGroups, similarGroups, duplicateFolders } = deriveAnalysis(tracks, rootName);
  const stats = buildStats(tracks, byHash, exactGroups, similarGroups, duplicateFolders, {
    ...(meta.stats || {}),
    totalFiles: tracks.length,
    totalBytes: tracks.reduce((sum, track) => sum + (track.size || 0), 0),
    uniqueFiles: byHash.size,
    duplicateFiles: tracks.length - byHash.size,
    duplicateBytes: exactGroups.reduce((sum, group) => sum + group.wastedBytes, 0),
    exactGroups: exactGroups.length,
    similarGroups: similarGroups.length,
    duplicateFolderGroups: duplicateFolders.length,
    rootsCount: roots.length,
  });
  const result = {
    id: '',
    rootPath: roots[0].path,
    rootName,
    rootPaths: roots.map((root) => root.path),
    roots,
    demo: Boolean(meta.demo),
    scannedAt: meta.createdAt || new Date().toISOString(),
    durationMs: Number(meta.durationMs) || 0,
    suggestedOutput: '',
    tracks,
    duplicateGroups: exactGroups,
    similarGroups,
    duplicateFolders,
    stats,
    warnings: Array.isArray(meta.warnings) ? meta.warnings : [],
  };
  if (process.env.MUZER_NATIVE_DB === "1") return { result, covers: { get: getCover } };
  const covers = getCovers(tracks.map((track) => track.coverKey));
  const storedCovers = new Map();
  for (const [key, value] of covers) storedCovers.set(key, { format: value.format, data: Buffer.from(value.data) });
  return { result, covers: storedCovers };
}

export function latestSavedScanMeta() {
  return getLatestScanMeta();
}
