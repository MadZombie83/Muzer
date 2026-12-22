// Format conversion, including DRM-free M4P files, with DRM detection and verification.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseFile } from 'music-metadata';
import { cleanText, titleProblem } from './metadata.mjs';
import { requireFfmpeg } from './tape.mjs';
import { normalizeMetadata, writeTags, sanitizeSegment, titleFallback, extensionOf, csvCell } from './exporter.mjs';
import { FFMPEG_INPUT_GUARDS } from './ffmpeg-safety.mjs';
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

export const DRM_REASON = 'DRM-protected M4P. Use a DRM-free copy for conversion.';

export const CONVERT_FORMATS = {
  'mp3-320': {
    label: 'MP3 · 320 kbps', short: 'MP3', ext: 'mp3', codec: 'libmp3lame', muxer: 'mp3', args: ['-b:a', '320k'],
    lossy: true, note: 'Plays almost everywhere. Lossy: the sound is re-encoded.',
  },
  flac: {
    label: 'FLAC', short: 'FLAC', ext: 'flac', codec: 'flac', muxer: 'flac', args: [],
    lossy: false, note: 'Lossless compression. Good for an archive copy.',
  },
  'wav24': {
    label: 'WAV · 24-bit', short: 'WAV', ext: 'wav', codec: 'pcm_s24le', muxer: 'wav', args: [],
    lossy: false, note: 'Uncompressed audio for editing. Files are much larger.',
  },
  'm4a-aac': {
    label: 'M4A · AAC 256 kbps', short: 'M4A', ext: 'm4a', codec: 'aac', muxer: 'mp4', args: ['-b:a', '256k'],
    lossy: true, note: 'Small files for Apple devices. Lossy.',
  },
};

const PROTECTED_ENTRIES = new Set(['drms', 'drmi', 'enca', 'encv']);
const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta', 'wave']);

function findProtectedSampleEntry(buffer, start = 0, end = buffer.length) {
  let pos = start;
  while (pos + 8 <= end) {
    let size = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) return null;
      size = Number(buffer.readBigUInt64BE(pos + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) return null;
    const contentStart = pos + headerSize;
    const contentEnd = pos + size;
    if (type === 'stsd') {
      if (contentStart + 8 <= contentEnd) {
        const count = buffer.readUInt32BE(contentStart + 4);
        let entryPos = contentStart + 8;
        for (let i = 0; i < count && entryPos + 8 <= contentEnd; i++) {
          const entrySize = buffer.readUInt32BE(entryPos);
          const entryType = buffer.toString('ascii', entryPos + 4, entryPos + 8);
          if (PROTECTED_ENTRIES.has(entryType)) return entryType;
          if (entrySize < 8 || entryPos + entrySize > contentEnd) break;
          // Some encrypted tracks keep the plain sample entry and add a sinf box inside it.
          for (let p = entryPos + 8; p + 8 <= entryPos + entrySize; p += 4) {
            if (buffer.toString('ascii', p + 4, p + 8) === 'sinf') {
              const sinfSize = buffer.readUInt32BE(p);
              if (sinfSize >= 8 && p + sinfSize <= entryPos + entrySize) return 'sinf';
            }
          }
          entryPos += entrySize;
        }
      }
    } else if (CONTAINER_BOXES.has(type)) {
      const found = findProtectedSampleEntry(buffer, contentStart, contentEnd);
      if (found) return found;
    }
    pos = contentEnd;
  }
  return null;
}

/** Read the MP4 sample table and look for encrypted audio entries. Never changes the file. */
export async function checkM4pProtection(filePath) {
  let handle = null;
  try {
    handle = await fsp.open(filePath, 'r');
    const stat = await handle.stat();
    const fileSize = stat.size;
    const header = Buffer.alloc(16);
    let pos = 0;
    let moov = null;
    while (pos + 8 <= fileSize) {
      await handle.read(header, 0, 8, pos);
      let size = header.readUInt32BE(0);
      const type = header.toString('ascii', 4, 8);
      let headerSize = 8;
      if (size === 1) {
        if (pos + 16 > fileSize) break;
        await handle.read(header, 8, 8, pos + 8);
        size = Number(header.readBigUInt64BE(8));
        headerSize = 16;
      } else if (size === 0) {
        size = fileSize - pos;
      }
      if (size < headerSize) break;
      if (type === 'moov') {
        const length = Math.min(size - headerSize, 64 * 1024 * 1024);
        moov = Buffer.alloc(length);
        await handle.read(moov, 0, length, pos + headerSize);
        break;
      }
      pos += size;
    }
    if (moov) {
      const entry = findProtectedSampleEntry(moov);
      if (entry) return { protected: true, reason: DRM_REASON, entry };
    }
    return { protected: false, reason: '', entry: '' };
  } catch {
    return { protected: false, reason: '', entry: '' };
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function runFfmpeg(args, timeoutMs = 600000) {
  const ffmpeg = requireFfmpeg();
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new Error(`FFmpeg could not start: ${error.message}`));
      return;
    }
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let fallbackTimer = null;
    const rejectOnce = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      reject(error);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      fallbackTimer = setTimeout(() => rejectOnce(new Error('Conversion took too long.')), 2000);
      if (typeof fallbackTimer.unref === 'function') fallbackTimer.unref();
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 8000) stderr += chunk.toString();
    });
    child.on('error', (error) => {
      rejectOnce(new Error(`FFmpeg could not start: ${error.message}`));
    });
    child.on('close', (code) => {
      if (timedOut) return rejectOnce(new Error('Conversion took too long.'));
      if (settled) return;
      if (code === 0) {
        settled = true;
        clearTimeout(timer);
        return resolve();
      }
      const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const message = lines.find((line) => !/^ffmpeg version/i.test(line)) || `FFmpeg stopped with code ${code}.`;
      rejectOnce(new Error(message.slice(0, 300)));
    });
  });
}

function fileStem(track) {
  const dot = track.filename.lastIndexOf('.');
  return dot > 0 ? track.filename.slice(0, dot) : track.filename;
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

function buildConvertDestination({ track, meta, ext, outputDir, usedPaths }) {
  let relative;
  if (titleProblem(meta.title) === null && meta.album && (meta.artist || meta.albumArtist)) {
    const segments = [
      sanitizeSegment(meta.albumArtist || meta.artist || 'Unknown Artist', 'Unknown Artist'),
      sanitizeSegment(meta.album, 'Singles'),
    ];
    if (meta.discNumber && meta.discNumber > 1) segments.push(`Disc ${meta.discNumber}`);
    const prefix = meta.trackNumber ? `${String(meta.trackNumber).padStart(2, '0')} - ` : '';
    relative = path.join(...segments, `${sanitizeSegment(`${prefix}${meta.title}`, titleFallback(track))}.${ext}`);
  } else {
    relative = path.join('Unresolved', `${sanitizeSegment(`${fileStem(track)} - ${track.hash.slice(0, 12)}`, 'Untitled')}.${ext}`);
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

function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function writeConvertReports(outputDir, formatKey, def, items, counts, outputDirForManifest) {
  const header = ['Original file', 'Converted file', 'Format', 'Status', 'Title', 'Artist', 'Album', 'Notes'];
  const lines = [header.map(csvCell).join(',')];
  for (const item of items) {
    const notes = [...new Set([item.error, ...(item.warnings || [])].filter(Boolean))];
    lines.push([
      item.from || '',
      item.to || '',
      def.label,
      item.ok ? 'Converted and verified' : 'Not converted',
      item.title || '',
      item.artist || '',
      item.album || '',
      notes.join('; '),
    ].map(csvCell).join(','));
  }
  const reportPath = path.join(outputDir, '_Muzer-convert-report.csv');
  await writePublishedTextFile(reportPath, `\ufeff${lines.join('\r\n')}\r\n`, { tag: 'convert-report' });
  const manifestPath = path.join(outputDir, '_Muzer-manifest.json');
  await writePublishedTextFile(manifestPath, JSON.stringify({
    tool: 'Muzer',
    version: '2.0.0',
    kind: 'conversion',
    createdAt: new Date().toISOString(),
    format: formatKey,
    formatLabel: def.label,
    outputDir: outputDirForManifest,
    counts,
    items,
  }, null, 2), { tag: 'convert-manifest' });
  return { reportFile: path.basename(reportPath), manifestFile: path.basename(manifestPath) };
}

/**
 * Convert selected tracks (DRM-free M4P and other supported formats) into a new empty folder.
 * Originals are only read. Each converted file is decoded again and checked before it is reported.
 */
export async function convertTracks({ scan, covers, entries, formatKey, outputDir, onProgress = () => {} }) {
  const def = CONVERT_FORMATS[formatKey];
  if (!def) throw Object.assign(new Error('Choose a format for the converted songs.'), { status: 400 });
  if (!Array.isArray(entries) || entries.length === 0) {
    throw Object.assign(new Error('Select at least one song to convert.'), { status: 400 });
  }
  if (!outputDir || typeof outputDir !== 'string') {
    throw Object.assign(new Error('Choose a folder for the converted songs.'), { status: 400 });
  }
  const rootPaths = Array.isArray(scan.roots) && scan.roots.length ? scan.roots.map((root) => root.path) : [scan.rootPath];
  const resolvedOut = await validateDestination(outputDir, { roots: rootPaths, stateDir: getStateDir() });
  requireFfmpeg();

  // Refuse to mix converted files with existing files.
  let existing = null;
  try {
    existing = await fsp.readdir(resolvedOut);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      if (error.code === 'ENOTDIR') throw Object.assign(new Error('That location is a file, not a folder. Choose another path.'), { status: 409 });
      throw Object.assign(new Error(`The output folder cannot be used: ${error.message}`), { status: 400 });
    }
  }
  if (existing && existing.length > 0) {
    throw Object.assign(new Error('That folder already has files. Choose a new, empty folder.'), { status: 409 });
  }
  if (!existing) await fsp.mkdir(resolvedOut, { recursive: true, mode: 0o700 });
  const outStatCheck = await lstatOrNull(resolvedOut);
  if (!outStatCheck || isLinkLikeStat(outStatCheck) || !outStatCheck.isDirectory()) {
    throw Object.assign(new Error('That location is not a normal folder. Choose another path.'), { status: 409 });
  }

  const byId = new Map(scan.tracks.map((track) => [track.id, track]));
  const usedPaths = new Set();
  const items = [];
  const allWarnings = [];
  let convertedCount = 0;
  let failedCount = 0;
  let totalBytes = 0;
  const total = entries.length;
  let estimatedNeed = 8 * 1024 * 1024;
  for (const entry of entries) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    const track = byId.get(id);
    if (!track) continue;
    if (formatKey === 'wav24') {
      const seconds = Number(track.duration) || 0;
      const rate = Number(track.sampleRate) || 48000;
      const channels = Math.max(1, Number(track.channels) || 2);
      estimatedNeed += Math.max(Number(track.size) || 0, seconds * rate * channels * 3);
    } else {
      estimatedNeed += (Number(track.size) || 0) * 2;
    }
  }
  await checkFreeSpace(resolvedOut, estimatedNeed);

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index] || {};
    const sourceId = typeof entry === 'string' ? entry : entry.id;
    const track = byId.get(sourceId);
    if (!track) {
      failedCount++;
      const message = 'This song is no longer part of the current scan.';
      items.push({ trackId: sourceId || '', ok: false, from: '', to: '', format: formatKey, error: message, warnings: [message] });
      allWarnings.push(message);
      onProgress({ processed: index + 1, total, current: '' });
      continue;
    }
    const meta = normalizeMetadata(entry && typeof entry === 'object' ? entry.metadata : null, track);
    let dest = '';
    let tempDest = '';
    let published = false;
    let relOutGuess = '';
    const itemWarnings = [];
    const progressLabel = track.relPath;
    try {
      if (track.drmProtected) throw new Error(track.drmReason || DRM_REASON);
      const verified = await validateTrackSource(scan, track, { checkHash: true });
      const source = verified.fullPath;
      if (track.ext === 'm4p' || track.ext === 'm4a' || track.ext === 'mp4' || track.ext === 'm4b') {
        const protection = await checkM4pProtection(source);
        if (protection.protected) throw new Error(DRM_REASON);
      }
      const sourceDuration = Number(track.duration) || 0;

      dest = buildConvertDestination({ track, meta, ext: def.ext, outputDir: resolvedOut, usedPaths });
      const parentRel = path.relative(resolvedOut, path.dirname(dest));
      if (!isInside(path.dirname(dest), resolvedOut)) throw new Error('The target path is outside the converted songs folder.');
      await ensureSafeSubdirs(resolvedOut, parentRel);
      relOutGuess = path.relative(resolvedOut, dest).split(path.sep).join('/');
      tempDest = partialPathFor(dest, 'convert');

      await runFfmpeg([
        '-nostdin', '-v', 'error', '-xerror', '-n',
        ...FFMPEG_INPUT_GUARDS,
        '-i', source,
        '-map', '0:a:0', '-vn',
        '-map_metadata', '0',
        '-c:a', def.codec, ...def.args,
        '-f', def.muxer, tempDest,
      ]);

      const outStat = await fsp.stat(tempDest).catch(() => null);
      if (!outStat || !outStat.isFile() || outStat.size === 0) throw new Error('The converted file was not written.');

      // Decode the new file again to prove that it plays.
      await runFfmpeg(['-nostdin', '-v', 'error', '-xerror', ...FFMPEG_INPUT_GUARDS, '-i', tempDest, '-f', 'null', '-']);

      let outDuration = 0;
      try {
        const parsed = await parseFile(tempDest, { duration: true });
        outDuration = Number(parsed.format?.duration) || 0;
      } catch {
        outDuration = 0;
      }
      if (sourceDuration > 0) {
        const tolerance = Math.max(1, sourceDuration * 0.02);
        if (!outDuration || Math.abs(outDuration - sourceDuration) > tolerance) {
          throw new Error(`Converted length (${outDuration ? formatClock(outDuration) : 'unknown'}) differs from the original (${formatClock(sourceDuration)}).`);
        }
      }

      let tagsUpdated = false;
      try {
        // A new file has no embedded art yet, so a "keep" cover choice copies the scanned picture into it.
        await writeTags(tempDest, track, { ...meta, cover: meta.cover && typeof meta.cover === 'object' && meta.cover.kind ? meta.cover : { kind: 'keep' } }, covers, itemWarnings, def.ext, true);
        tagsUpdated = true;
      } catch (error) {
        itemWarnings.push(`Tags could not be written to the converted file. (${cleanText(error.message)})`);
      }
      const tempStat = await fsp.stat(tempDest);
      if (!tempStat.isFile() || tempStat.size === 0) throw new Error('The converted file was not written.');
      const finalHash = await hashFile(tempDest);
      const finalStat = await publishVerifiedFile(tempDest, dest);
      published = true;
      await verifyWrittenFile(dest, finalHash, finalStat.size);
      totalBytes += finalStat.size;
      convertedCount++;
      if (itemWarnings.length) allWarnings.push(`${progressLabel}: ${itemWarnings.join(' ')}`);
      items.push({
        trackId: track.id,
        ok: true,
        from: track.relPath,
        to: relOutGuess,
        format: formatKey,
        title: meta.title || titleFallback(track),
        artist: meta.artist,
        album: meta.album,
        tagsUpdated,
        sha256: finalHash,
        size: finalStat.size,
        warnings: itemWarnings,
        note: `${def.label} · ${formatClock(outDuration || sourceDuration)}`,
      });
    } catch (error) {
      failedCount++;
      const message = cleanText(error?.message) || 'Could not convert this file.';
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
        } catch { /* leave empty folder for inspection */ }
      }
      items.push({
        trackId: track.id || sourceId || '',
        ok: false,
        from: track.relPath,
        to: relOutGuess,
        format: formatKey,
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        error: message,
        warnings: [],
      });
    }
    onProgress({ processed: index + 1, total, current: progressLabel });
  }

  let reportFile = null;
  let manifestFile = null;
  try {
    const written = await writeConvertReports(resolvedOut, formatKey, def, items, { converted: convertedCount, failed: failedCount, total }, resolvedOut);
    reportFile = written.reportFile;
    manifestFile = written.manifestFile;
  } catch (error) {
    allWarnings.push(`The conversion report could not be saved: ${error.message}`);
  }

  return {
    outputDir: resolvedOut,
    format: formatKey,
    formatLabel: def.label,
    convertedCount,
    failedCount,
    totalBytes,
    reportFile,
    manifestFile,
    items,
    warnings: allWarnings,
  };
}
