import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import { updateFile } from 'music-metadata';
import { cleanText, extOf } from './metadata.mjs';
import { isAllowedImageUrl } from './lookup.mjs';
import { encodeTapeSegment } from './tape.mjs';
import { getStateDir } from './history.mjs';
import {
  validateDestination,
  validateTrackSource,
  isInside,
  ensureSafeSubdirs,
  partialPathFor,
  publishVerifiedFile,
  verifyWrittenFile,
  writePublishedTextFile,
  checkFreeSpace,
  hashFile,
  lstatOrNull,
  isLinkLikeStat,
} from './safety.mjs';

const MAX_COVER_BYTES = 6 * 1024 * 1024;

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function intOrNull(value, max = 9999) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

function trackNoOrNull(value, max = 199) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
}

export function normalizeMetadata(input, track) {
  const m = input && typeof input === 'object' ? input : {};
  const title = cleanText(m.title ?? track.tags.title);
  const artist = cleanText(m.artist ?? track.tags.artist);
  const albumArtist = cleanText(m.albumArtist ?? '');
  const album = cleanText(m.album ?? track.tags.album);
  const genre = cleanText(m.genre ?? track.tags.genre);
  const year = intOrNull(m.year, 9999);
  const cover = m.cover && typeof m.cover === 'object' ? m.cover : { kind: 'keep' };
  return {
    title,
    artist,
    albumArtist,
    album,
    genre,
    year: year && year >= 1000 ? year : null,
    trackNumber: trackNoOrNull(m.trackNumber),
    trackTotal: trackNoOrNull(m.trackTotal, 999),
    discNumber: trackNoOrNull(m.discNumber, 99),
    discTotal: trackNoOrNull(m.discTotal, 99),
    cover,
  };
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

export function extensionOf(track) {
  const ext = track.ext || extOf(track.filename) || 'mp3';
  return ext.toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
}

export function titleFallback(track) {
  const dot = track.filename.lastIndexOf('.');
  return cleanText((dot > 0 ? track.filename.slice(0, dot) : track.filename).replace(/_/g, ' ')) || 'Untitled';
}

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function fileStem(track) {
  const dot = track.filename.lastIndexOf('.');
  return dot > 0 ? track.filename.slice(0, dot) : track.filename;
}

const CAPTURE_INFO = {
  tape: { reportName: 'tape', album: 'Tape recordings', clipNote: 'hiss reduced', fallbackName: 'Tape' },
  cd: { reportName: 'CD', album: 'CD recordings', clipNote: 'noise reduced', fallbackName: 'CD' },
  vinyl: { reportName: 'vinyl record', album: 'Vinyl recordings', clipNote: 'noise reduced', fallbackName: 'Record' },
};

function captureInfoOf(source) {
  const kind = source && typeof source === 'object' ? source.mediaKind : '';
  return CAPTURE_INFO[kind] || CAPTURE_INFO.tape;
}

/** Metadata for a song cut out of a tape, CD or vinyl/record capture. Missing title and artist stay empty. */
function normalizeTapeMetadata(input, source) {
  const m = input && typeof input === 'object' ? input : {};
  const capture = captureInfoOf(source);
  const title = cleanText(m.title ?? '');
  const artist = cleanText(m.artist ?? '');
  const albumArtist = cleanText(m.albumArtist ?? '');
  const album = cleanText(m.album ?? source.tags.album ?? source.tags.title ?? '') || capture.album;
  const genre = cleanText(m.genre ?? source.tags.genre ?? '');
  const year = intOrNull(m.year, 9999);
  const cover = m.cover && typeof m.cover === 'object' ? m.cover : { kind: 'keep' };
  return {
    title: title || 'Untitled song',
    artist,
    albumArtist,
    album,
    genre,
    year: year && year >= 1000 ? year : null,
    trackNumber: trackNoOrNull(m.trackNumber),
    trackTotal: trackNoOrNull(m.trackTotal, 999),
    discNumber: trackNoOrNull(m.discNumber, 99),
    discTotal: trackNoOrNull(m.discTotal, 99),
    cover,
  };
}

/** Destination for one song cut from a capture: Artist/Album/NN - Title, or beside the source folder. */
function buildTapeDestination({ source, meta, organize, outputDir, usedPaths, outExt }) {
  const capture = captureInfoOf(source);
  const prefix = meta.trackNumber ? `${String(meta.trackNumber).padStart(2, '0')} - ` : '';
  const fileName = `${sanitizeSegment(`${prefix}${meta.title || 'Untitled song'}`, 'Untitled song')}.${outExt}`;
  let relative;
  if (organize) {
    const segments = [
      sanitizeSegment(meta.artist || 'Unknown Artist', 'Unknown Artist'),
      sanitizeSegment(meta.album || capture.album, capture.album),
    ];
    if (meta.discNumber && meta.discNumber > 1) segments.push(`Disc ${meta.discNumber}`);
    relative = path.join(...segments, fileName);
  } else {
    const sourceDir = source.relPath
      .split('/')
      .filter(Boolean)
      .slice(0, -1)
      .map((part) => sanitizeSegment(part, 'Folder'));
    relative = path.join(...sourceDir, sanitizeSegment(fileStem(source), capture.fallbackName), fileName);
  }
  let candidate = path.join(outputDir, relative);
  const baseNoExt = candidate.slice(0, candidate.length - outExt.length - 1);
  let suffix = 2;
  while (usedPaths.has(candidate.toLowerCase()) || fs.existsSync(candidate)) {
    candidate = `${baseNoExt} (${suffix}).${outExt}`;
    suffix++;
  }
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}

function buildDestination({ track, meta, organize, outputDir, usedPaths }) {
  const ext = extensionOf(track);
  const originalRel = track.relPath.split('/').filter(Boolean);
  let relative;
  if (organize) {
    const segments = [
      sanitizeSegment(meta.artist || 'Unknown Artist', 'Unknown Artist'),
      sanitizeSegment(meta.album || 'Singles', 'Singles'),
    ];
    if (meta.discNumber && meta.discNumber > 1) segments.push(`Disc ${meta.discNumber}`);
    const prefix = meta.trackNumber ? `${String(meta.trackNumber).padStart(2, '0')} - ` : '';
    const base = sanitizeSegment(`${prefix}${meta.title || titleFallback(track)}`, 'Untitled');
    relative = path.join(...segments, `${base}.${ext}`);
  } else {
    const safe = originalRel.map((part, index) => {
      if (index === originalRel.length - 1) {
        const dot = part.lastIndexOf('.');
        const base = dot > 0 ? part.slice(0, dot) : part;
        return `${sanitizeSegment(base, 'Untitled')}.${ext}`;
      }
      return sanitizeSegment(part, 'Folder');
    });
    relative = path.join(...safe);
  }

  let candidate = path.join(outputDir, relative);
  const baseNoExt = candidate.slice(0, candidate.length - ext.length - 1);
  let suffix = 2;
  while (usedPaths.has(candidate.toLowerCase()) || fs.existsSync(candidate)) {
    candidate = `${baseNoExt} (${suffix}).${ext}`;
    suffix++;
  }
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}

function pictureFromBuffer(buffer, format) {
  return {
    format,
    data: buffer,
    description: 'Cover',
    type: 'Cover (front)',
  };
}

function sniffImageFormat(buffer, contentType) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg') return 'image/jpeg';
  if (type === 'image/png') return 'image/png';
  if (type === 'image/webp') return 'image/webp';
  return null;
}

async function fetchCoverFromUrl(url) {
  if (!isAllowedImageUrl(url)) throw new Error('The cover address is not from a supported catalog.');
  let current = url;
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (!isAllowedImageUrl(current)) throw new Error('The cover download redirected to an unsupported address.');
    const response = await fetch(current, {
      headers: { Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8', 'User-Agent': 'Muzer/2.0 (local music library organizer)' },
      signal: AbortSignal.timeout(9000),
      redirect: 'manual',
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get('location');
      if (!location || redirects === 4) throw new Error('The cover download redirected too many times.');
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Cover download failed (HTTP ${response.status}).`);
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_COVER_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new Error('The cover image is too large.');
    }
    if (!response.body) throw new Error('The cover image is empty or too large.');
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_COVER_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error('The cover image is too large.');
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    const buffer = Buffer.concat(chunks, total);
    if (!buffer.length) throw new Error('The cover image is empty or too large.');
    const format = sniffImageFormat(buffer, response.headers.get('content-type'));
    if (!format) throw new Error('The cover file is not a JPEG, PNG or WebP image.');
    return { data: buffer, format };
  }
  throw new Error('The cover download redirected too many times.');
}

function decodeDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('The uploaded cover is not valid.');
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) throw new Error('Upload a JPEG or PNG cover image.');
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length || buffer.length > MAX_COVER_BYTES) throw new Error('The cover image is empty or too large.');
  const format = sniffImageFormat(buffer, match[1]);
  if (!format || !['image/jpeg', 'image/png'].includes(format)) throw new Error('Upload a JPEG or PNG cover image.');
  return { data: buffer, format };
}

async function resolveCover(coverSpec, track, covers, ext, warnings, embedStored = false) {
  const kind = coverSpec?.kind || 'keep';
  const keepPicture = () => {
    if (!track.coverKey) return null;
    const stored = covers.get(track.coverKey);
    if (!stored) return null;
    return pictureFromBuffer(Buffer.from(stored.data), stored.format || 'image/jpeg');
  };

  if (kind === 'none') return { mode: 'remove' };
  // New files (conversions) start without art, so "keep" must embed the stored cover.
  if (kind === 'keep' && embedStored) {
    const storedPicture = keepPicture();
    if (storedPicture) return { mode: 'replace', picture: storedPicture };
  }
  if (kind === 'url') {
    try {
      const fetched = await fetchCoverFromUrl(coverSpec.url);
      return { mode: 'replace', picture: pictureFromBuffer(fetched.data, fetched.format) };
    } catch (error) {
      warnings.push(`Cover art could not be downloaded, so the existing cover was kept: ${error.message}`);
      return { mode: 'keep' };
    }
  }
  if (kind === 'data') {
    try {
      const uploaded = decodeDataUrl(coverSpec.dataUrl);
      return { mode: 'replace', picture: pictureFromBuffer(uploaded.data, uploaded.format) };
    } catch (error) {
      warnings.push(`The uploaded cover could not be used, so the existing cover was kept: ${error.message}`);
      return { mode: 'keep' };
    }
  }
  return { mode: 'keep' };
}

function buildTagPatch(meta) {
  return {
    title: meta.title || null,
    artists: meta.artist ? [meta.artist] : null,
    albumArtist: meta.albumArtist || null,
    album: meta.album || null,
    year: meta.year || null,
    genres: meta.genre ? [meta.genre] : null,
    track: { no: meta.trackNumber, of: meta.trackTotal },
    disk: { no: meta.discNumber, of: meta.discTotal },
  };
}

export async function writeTags(dest, track, meta, covers, warnings, extOverride, embedStored = false) {
  const ext = extOverride || extensionOf(track);
  const patch = buildTagPatch(meta);
  const cover = await resolveCover(meta.cover, track, covers, ext, warnings, embedStored);
  let options = {};

  if (ext === 'mp3') {
    // A fresh ID3v2.3 tag is the most widely read by car stereos and older players.
    // replaceId3 also removes stale ID3v1 values from the copy.
    options = { id3Version: 3, replaceId3: true, padding: 4096 };
    if (cover.mode === 'replace') {
      patch.picture = [cover.picture];
    } else if (cover.mode === 'remove') {
      patch.picture = null;
    } else if (track.coverKey) {
      const stored = covers.get(track.coverKey);
      patch.picture = stored ? [pictureFromBuffer(Buffer.from(stored.data), stored.format || 'image/jpeg')] : null;
    } else {
      patch.picture = null;
    }
  } else {
    if (cover.mode === 'replace') patch.picture = [cover.picture];
    else if (cover.mode === 'remove') patch.picture = null;
    // "keep" leaves an existing embedded cover untouched for FLAC, Ogg, MP4, WAV and others.
  }

  await updateFile(dest, patch, options);
}

async function pruneEmptyDirs(outputDir, startDir) {
  const root = path.resolve(outputDir);
  let dir = path.resolve(startDir);
  while (dir !== root && dir.startsWith(root + path.sep)) {
    try {
      await fsp.rmdir(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

export function csvCell(value) {
  let s = value == null ? '' : String(value);
  // Prevent spreadsheet programs from treating a metadata value as a formula.
  if (/^[\s]*[=+\-@]/.test(s) || /^[\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function writeReport(outputDir, items) {
  const header = ['Original file', 'Clean copy', 'Status', 'Title', 'Artist', 'Album', 'Track', 'Year', 'Genre', 'Notes'];
  const lines = [header.map(csvCell).join(',')];
  for (const item of items) {
    let status = 'Not copied';
    if (item.ok) {
      if (item.kind === 'tapeSegment') {
        const reportName = (CAPTURE_INFO[item.mediaKind] || CAPTURE_INFO.tape).reportName;
        status = item.tagsUpdated ? `Split from ${reportName} with new tags` : `Split from ${reportName}; tags not written`;
      } else status = item.tagsUpdated ? 'Copied with updated tags' : 'Copied with original tags';
    }
    lines.push([
      item.from,
      item.to || '',
      status,
      item.metadata.title || '',
      item.metadata.artist || '',
      item.metadata.album || '',
      item.metadata.trackNumber ? `${item.metadata.trackNumber}${item.metadata.trackTotal ? ` of ${item.metadata.trackTotal}` : ''}` : '',
      item.metadata.year || '',
      item.metadata.genre || '',
      [item.note, ...(item.warnings || [])].filter(Boolean).join('; '),
    ].map(csvCell).join(','));
  }
  const reportPath = path.join(outputDir, '_Muzer-report.csv');
  await writePublishedTextFile(reportPath, `\ufeff${lines.join('\r\n')}\r\n`, { tag: 'report' });
  return reportPath;
}

export async function exportLibrary({ scan, covers, outputDir, organize = true, entries = [], onProgress = () => {} }) {
  if (!outputDir || typeof outputDir !== 'string') throw httpError(400, 'Choose a folder for the clean copy.');
  if (!Array.isArray(entries) || entries.length === 0) throw httpError(400, 'There are no songs selected for export.');
  const rootPaths = Array.isArray(scan.roots) && scan.roots.length ? scan.roots.map((root) => root.path) : [scan.rootPath];
  const resolvedOut = await validateDestination(outputDir, { roots: rootPaths, stateDir: getStateDir() });

  // Refuse to mix a clean copy with existing files.
  let existing = null;
  try {
    existing = await fsp.readdir(resolvedOut);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      if (error.code === 'ENOTDIR') throw httpError(409, 'That location is a file, not a folder. Choose another path.');
      throw httpError(400, `The output folder cannot be used: ${error.message}`);
    }
  }
  if (existing && existing.length > 0) {
    throw httpError(409, 'That folder already has files. Choose a new, empty folder.');
  }
  if (!existing) await fsp.mkdir(resolvedOut, { recursive: true, mode: 0o700 });
  const outStatCheck = await lstatOrNull(resolvedOut);
  if (!outStatCheck || isLinkLikeStat(outStatCheck) || !outStatCheck.isDirectory()) {
    throw httpError(409, 'That location is not a normal folder. Choose another path.');
  }

  const byId = new Map(scan.tracks.map((track) => [track.id, track]));
  let estimatedNeed = 16 * 1024 * 1024;
  for (const entry of entries) {
    if (entry?.kind === 'tapeSegment') {
      estimatedNeed += Math.max(8 * 1024 * 1024, (Number(entry.end) - Number(entry.start) || 0) * 1024 * 1024);
    } else {
      const track = byId.get(entry?.id);
      if (track) estimatedNeed += (Number(track.size) || 0) * 2;
    }
  }
  await checkFreeSpace(resolvedOut, estimatedNeed);

  const usedPaths = new Set();
  const items = [];
  const allWarnings = [];
  let copiedBytes = 0;
  let tagsUpdatedCount = 0;
  let failedCount = 0;
  let unchangedCount = 0;
  const total = entries.length;

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index] || {};
    const isTapeSegment = entry.kind === 'tapeSegment';
    const sourceId = isTapeSegment ? entry.sourceTrackId : entry.id;
    const track = byId.get(sourceId);
    if (!track) {
      failedCount++;
      items.push({
        trackId: sourceId || '',
        kind: isTapeSegment ? 'tapeSegment' : 'track',
        mediaKind: entry.mediaKind || 'tape',
        ok: false,
        from: '',
        to: '',
        metadata: {},
        warnings: ['This song is no longer part of the current scan.'],
        error: 'Unknown track',
      });
      onProgress({ processed: index + 1, total, current: '' });
      continue;
    }
    const meta = isTapeSegment ? normalizeTapeMetadata(entry.metadata, track) : normalizeMetadata(entry.metadata, track);
    const fromRel = track.relPath;
    const startSec = Number(entry.start);
    const progressLabel = isTapeSegment && Number.isFinite(startSec) ? `${track.relPath} (${formatClock(startSec)})` : track.relPath;
    let dest = '';
    let tempDest = '';
    let published = false;
    let itemWarnings = [];
    let itemNote = '';
    let start = 0;
    let end = 0;
    try {
              const verified = await validateTrackSource(scan, track, { checkHash: true });
      const source = verified.fullPath;
      const capture = captureInfoOf(track);
      if (isTapeSegment) {
        end = Number(entry.end);
        const sourceDuration = Number(track.duration) || 0;
        if (!Number.isFinite(startSec) || !Number.isFinite(end) || startSec < 0 || end <= startSec) {
          throw new Error('That song segment has invalid start or end times.');
        }
        if (end - startSec < 0.5) throw new Error('That song segment is too short to export.');
        if (sourceDuration && startSec >= sourceDuration) throw new Error('That song segment starts after the end of the recording.');
        start = startSec;
        if (sourceDuration) end = Math.min(end, sourceDuration);
        const outExt = track.lossless ? 'flac' : 'mp3';
        dest = buildTapeDestination({ source: track, meta, organize: Boolean(organize), outputDir: resolvedOut, usedPaths, outExt });
        const parentRel = path.relative(resolvedOut, path.dirname(dest));
        if (!isInside(path.dirname(dest), resolvedOut)) throw new Error('The target path is outside the clean copy folder.');
        await ensureSafeSubdirs(resolvedOut, parentRel);
        tempDest = partialPathFor(dest, 'tape');
        await encodeTapeSegment({ sourcePath: source, start, end, destPath: tempDest, cleanup: Boolean(entry.cleanup) });
        let tagsUpdated = false;
        try {
          await writeTags(tempDest, track, meta, covers, itemWarnings, outExt);
          tagsUpdated = true;
          tagsUpdatedCount++;
        } catch (error) {
          itemWarnings.push(`Tags could not be written to this new track. (${cleanText(error.message)})`);
          unchangedCount++;
        }
        itemNote = `Cut from ${track.relPath}, ${formatClock(start)} to ${formatClock(end)}${entry.cleanup ? `, ${capture.clipNote}` : ''}`;
        const finalHash = await hashFile(tempDest);
        const finalStat = await publishVerifiedFile(tempDest, dest);
        published = true;
        await verifyWrittenFile(dest, finalHash, finalStat.size);
        copiedBytes += finalStat.size || 0;
        if (itemWarnings.length) allWarnings.push(`${progressLabel}: ${itemWarnings.join(' ')}`);
        items.push({
          trackId: track.id,
          kind: 'tapeSegment',
          mediaKind: track.mediaKind || 'tape',
          ok: true,
          from: track.relPath,
          to: path.relative(resolvedOut, dest).split(path.sep).join('/'),
          metadata: meta,
          tagsUpdated,
          warnings: itemWarnings,
          note: itemNote,
          start,
          end,
          sha256: finalHash,
          size: finalStat.size,
        });
      } else {
        dest = buildDestination({ track, meta, organize: Boolean(organize), outputDir: resolvedOut, usedPaths });
        const parentRel = path.relative(resolvedOut, path.dirname(dest));
        if (!isInside(path.dirname(dest), resolvedOut)) throw new Error('The target path is outside the clean copy folder.');
        await ensureSafeSubdirs(resolvedOut, parentRel);
        tempDest = partialPathFor(dest, 'copy');
        await fsp.copyFile(source, tempDest, fs.constants.COPYFILE_EXCL);
        let tagsUpdated = false;
        if (entry.dirty) {
          try {
            await writeTags(tempDest, track, meta, covers, itemWarnings);
            tagsUpdated = true;
            tagsUpdatedCount++;
          } catch (error) {
            itemWarnings.push(`Tags could not be updated in this format; the copy keeps its original tags. (${cleanText(error.message)})`);
            unchangedCount++;
          }
        } else {
          unchangedCount++;
        }
        // Verify the temporary copy before it is published. With unchanged tags it must match the scanned bytes exactly.
        const actualHash = await hashFile(tempDest);
        if (!tagsUpdated && actualHash !== track.hash) {
          throw new Error('Verification failed: the copy does not match the original file.');
        }
        const finalStat = await publishVerifiedFile(tempDest, dest);
        published = true;
        await verifyWrittenFile(dest, actualHash, finalStat.size);
        copiedBytes += finalStat.size || 0;
        if (itemWarnings.length) allWarnings.push(`${progressLabel}: ${itemWarnings.join(' ')}`);
        items.push({
          trackId: track.id,
          kind: 'track',
          ok: true,
          from: track.relPath,
          to: path.relative(resolvedOut, dest).split(path.sep).join('/'),
          metadata: meta,
          tagsUpdated,
          warnings: itemWarnings,
          sha256: actualHash,
          size: finalStat.size,
        });
      }
    } catch (error) {
      failedCount++;
      const message = cleanText(error.message) || (isTapeSegment ? 'Could not cut this song from the tape.' : 'Could not copy this file.');
      allWarnings.push(`${progressLabel}: ${message}`);
      if (tempDest) {
        try { await fsp.rm(tempDest, { force: true }); } catch { /* ignore */ }
      }
      if (published && dest) {
        try { await fsp.rm(dest, { force: true }); } catch { /* leave for inspection */ }
      }
      if (dest) {
        try {
          // Remove folders created only for this failed file so the run receipt stays complete.
          await pruneEmptyDirs(resolvedOut, path.dirname(dest));
        } catch {
          // Leave any partial file for the user to inspect.
        }
      }
      items.push({
        trackId: sourceId,
        kind: isTapeSegment ? 'tapeSegment' : 'track',
        mediaKind: track.mediaKind || entry.mediaKind || 'tape',
        ok: false,
        from: fromRel,
        to: dest ? path.relative(resolvedOut, dest).split(path.sep).join('/') : '',
        metadata: meta,
        warnings: [message],
        error: message,
        note: itemNote,
      });
    }
    onProgress({ processed: index + 1, total, current: progressLabel });
  }

  let reportPath = null;
  try {
    reportPath = await writeReport(resolvedOut, items);
  } catch (error) {
    allWarnings.push(`The CSV report could not be saved: ${error.message}`);
  }

  const exportedCount = items.filter((item) => item.ok).length;
  let manifestFile = null;
  try {
    const manifestPath = path.join(resolvedOut, '_Muzer-manifest.json');
    await writePublishedTextFile(manifestPath, JSON.stringify({
      tool: 'Muzer',
      version: '2.0.0',
      kind: 'clean-copy',
      createdAt: new Date().toISOString(),
      outputDir: resolvedOut,
      counts: { exported: exportedCount, failed: failedCount, total: items.length, tagsUpdated: tagsUpdatedCount, unchanged: unchangedCount },
      totalBytes: copiedBytes,
      items,
      warnings: allWarnings,
    }, null, 2), { tag: 'manifest' });
    manifestFile = path.basename(manifestPath);
  } catch (error) {
    allWarnings.push(`The manifest could not be saved: ${error.message}`);
  }

  return {
    outputDir: resolvedOut,
    exportedCount,
    failedCount,
    tagsUpdatedCount,
    unchangedCount,
    totalBytes: copiedBytes,
    reportFile: reportPath ? path.basename(reportPath) : null,
    manifestFile,
    items,
    warnings: allWarnings,
  };
}
