// File-protection helpers: canonical folders, no-link checks, source identity checks,
// no-overwrite publishing, temporary files and free-space checks.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export function isInside(child, parent) {
  const rel = path.relative(parent, child);
  // Only the exact '..' segment climbs out. A real folder such as '..oldrips' is inside its parent.
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function samePath(a, b) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

export function safetyError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

export function stampFromStat(stat) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

export async function lstatOrNull(target, options) {
  try {
    return await fsp.lstat(target, options);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** Symlinks, junctions and (when exposed by the runtime) Windows reparse points are links. */
export function isLinkLikeStat(stat) {
  if (!stat) return false;
  if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) return true;
  const attributes = Number(stat.fileAttributes ?? stat.file_attributes ?? 0);
  return Number.isFinite(attributes) && (attributes & 0x400) !== 0;
}

function hashReadStream(stream) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Resolve the real path of the closest existing ancestor, then reattach missing
 * tail components. The result is used for overlap checks and all writes.
 */
export function canonicalizePath(input) {
  let probe = path.resolve(input);
  const tail = [];
  for (;;) {
    try {
      const real = fs.realpathSync(probe);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      const parent = path.dirname(probe);
      if (parent === probe) return path.resolve(input);
      tail.push(path.basename(probe));
      probe = parent;
    }
  }
}

export function hashFile(filePath) {
  return hashReadStream(fs.createReadStream(filePath));
}

/** Validate a user-selected source folder and return its canonical path. */
export async function validateMusicRoot(inputPath, { stateDir = '' } = {}) {
  const resolved = path.resolve(inputPath);
  let lst;
  try {
    lst = await fsp.lstat(resolved);
  } catch {
    throw safetyError(400, 'That folder was not found. Check the path and try again.');
  }
  if (isLinkLikeStat(lst)) throw safetyError(400, 'Linked folders are not allowed. Choose the folder itself, not a link.');
  if (!lst.isDirectory()) throw safetyError(400, 'That path is not a folder. Check the path and try again.');
  try {
    await fsp.access(resolved, fs.constants.R_OK);
  } catch {
    throw safetyError(403, 'Muzer cannot read that folder. Check its permissions and try again.');
  }
  let canonical;
  try {
    canonical = await fsp.realpath(resolved);
  } catch {
    canonical = resolved;
  }
  const diskRoot = path.parse(canonical).root;
  if (canonical === diskRoot) throw safetyError(400, 'Choose a music folder inside the disk, not the whole disk.');
  if (samePath(canonical, os.homedir())) {
    throw safetyError(400, 'Choose your music folder inside this folder, not the whole home folder.');
  }
  const stateCanonical = stateDir ? canonicalizePath(stateDir) : '';
  if (stateCanonical && (isInside(canonical, stateCanonical) || isInside(stateCanonical, canonical))) {
    throw safetyError(400, 'Choose a music folder separate from app data.');
  }
  return canonical;
}

/** Remove nested or duplicate roots, keeping the outer folders, with unique names. */
export function normalizeRoots(roots) {
  const seen = [];
  for (const root of roots) {
    const resolved = path.resolve(root.path);
    if (seen.some((item) => samePath(item.path, resolved) || isInside(resolved, item.path))) continue;
    seen.push({ path: resolved, name: String(root.name || path.basename(resolved) || 'Music') });
  }
  // If an earlier path was inside a later path, drop the inner one.
  const outer = seen.filter((item, index) => !seen.some((other, otherIndex) => otherIndex !== index && other.path !== item.path && isInside(item.path, other.path)));
  const used = new Map();
  return outer.map((root) => {
    let name = root.name;
    const count = (used.get(name.toLowerCase()) || 0) + 1;
    used.set(name.toLowerCase(), count);
    if (count > 1) name = `${name} (${count})`;
    return { path: root.path, name };
  });
}

/** Resolve a track's own root and local path. Supports older single-root scans too. */
export function resolveTrackSource(scan, track) {
  const root = path.resolve(track.rootPath || scan.rootPath || '');
  const localRel = track.localRel || track.relPath;
  if (!root || typeof localRel !== 'string' || !localRel) throw safetyError(400, 'The source file path is not valid.');
  const parts = localRel.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..') || path.isAbsolute(localRel)) {
    throw safetyError(400, 'The source file is outside the scanned folder.');
  }
  const fullPath = path.resolve(root, ...parts);
  if (fullPath === root || !isInside(fullPath, root)) throw safetyError(400, 'The source file is outside the scanned folder.');
  return { rootPath: root, localRel, fullPath };
}

export function trackAbsolutePath(scan, track) {
  return resolveTrackSource(scan, track).fullPath;
}

/**
 * Check every component below the root with lstat. Linked folders or files are
 * refused, so a scan or export cannot be redirected by a link inside a music tree.
 */
export async function assertNoLinksBelow(rootPath, localRel, { final = 'any' } = {}) {
  const root = path.resolve(rootPath);
  const parts = String(localRel || '').split('/').filter(Boolean);
  if (parts.some((part) => part === '.' || part === '..')) throw safetyError(400, 'The source file path is not valid.');
  let current = root;
  for (let index = 0; index < parts.length; index++) {
    current = path.join(current, parts[index]);
    const stat = await lstatOrNull(current);
    if (!stat) throw safetyError(404, 'The source file could not be found.');
    if (isLinkLikeStat(stat)) throw safetyError(409, `Linked item refused: ${parts.slice(0, index + 1).join('/')}`);
    const last = index === parts.length - 1;
    if (last) {
      if (final === 'file' && !stat.isFile()) throw safetyError(409, 'The source is no longer a normal file.');
      if (final === 'dir' && !stat.isDirectory()) throw safetyError(409, 'The target is not a normal folder.');
    } else if (!stat.isDirectory()) {
      throw safetyError(409, 'The source path is not a normal folder.');
    }
  }
  return current;
}

/**
 * Verify that a scanned source is still a normal, unchanged file.
 * The hash check proves that the bytes match the scan before any copy or decode.
 */
export async function validateTrackSource(scan, track, { checkHash = true } = {}) {
  const { rootPath, localRel, fullPath } = resolveTrackSource(scan, track);
  await assertNoLinksBelow(rootPath, localRel, { final: 'file' });
  // Open once without following links (where supported) and verify size, time and
  // hash from that same handle, so the checked bytes are the bytes that pass.
  const noFollow = process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW || 0);
  let handle;
  try {
    handle = await fsp.open(fullPath, fs.constants.O_RDONLY | noFollow);
  } catch (error) {
    if (error.code === 'ELOOP' || error.code === 'EMLINK') throw safetyError(409, 'Linked item refused.');
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new Error('The original file could not be found.');
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (isLinkLikeStat(stat) || !stat.isFile()) throw new Error('The original file could not be found.');
    if (Math.round(stat.size) !== Number(track.size) || Math.round(stat.mtimeMs) !== Number(track.mtimeMs)) {
      throw new Error('The original file changed. Scan the folder again.');
    }
    let hash = null;
    if (checkHash) {
      const stream = handle.createReadStream({ autoClose: false });
      hash = await hashReadStream(stream);
      if (hash !== track.hash) throw new Error('The original file changed. Scan the folder again.');
    }
    return { rootPath, localRel, fullPath, stat, hash };
  } finally {
    await handle.close().catch(() => {});
  }
}

/** Validate an output folder. Returns the canonical path that must be used for writes. */
export async function validateDestination(outputDir, { roots = [], stateDir = '', label = 'output' } = {}) {
  const raw = path.resolve(outputDir);
  const lst = await lstatOrNull(raw);
  if (isLinkLikeStat(lst)) throw safetyError(400, 'Choose a normal folder, not a link.');
  if (lst && !lst.isDirectory()) {
    if (label === 'recovery') throw safetyError(400, 'The recovery path is a file, not a folder.');
    throw safetyError(409, 'That location is a file, not a folder. Choose another path.');
  }
  const candidate = canonicalizePath(raw);
  if (candidate === path.parse(candidate).root) {
    throw safetyError(400, label === 'recovery' ? 'Choose a folder other than the disk root for recovery.' : 'Choose a folder other than the disk root.');
  }
  const rootList = roots.map((root) => canonicalizePath(typeof root === 'string' ? root : root.path));
  for (const root of rootList) {
    if (isInside(candidate, root) || isInside(root, candidate)) {
      throw safetyError(400, label === 'recovery'
        ? 'Choose a recovery folder outside your music folders.'
        : 'Choose a folder outside the music folder you scanned so the clean copy does not get mixed back in.');
    }
  }
  const stateCanonical = stateDir ? canonicalizePath(stateDir) : '';
  if (stateCanonical && (isInside(candidate, stateCanonical) || isInside(stateCanonical, candidate))) {
    throw safetyError(400, label === 'recovery'
      ? "Choose a recovery folder outside Muzer's app data folder."
      : "Choose an output folder outside Muzer's app data folder.");
  }
  return candidate;
}

/** Create only the needed subfolders below a validated output folder, refusing links. */
export async function ensureSafeSubdirs(outputDir, relativeDir = '') {
  const root = path.resolve(outputDir);
  let current = root;
  const parts = String(relativeDir || '').split(/[\\/]+/).filter(Boolean);
  for (const part of parts) {
    if (part === '.' || part === '..') throw safetyError(400, 'The target path is outside the output folder.');
    current = path.join(current, part);
    let stat = await lstatOrNull(current);
    if (!stat) {
      try {
        await fsp.mkdir(current, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      stat = await lstatOrNull(current);
    }
    if (!stat || isLinkLikeStat(stat) || !stat.isDirectory()) {
      throw safetyError(409, 'The target folder contains a link or file where a folder is expected.');
    }
  }
  if (!isInside(current, root)) throw safetyError(400, 'The target path is outside the output folder.');
  return current;
}

export function partialPathFor(destination, tag = 'part') {
  const dir = path.dirname(destination);
  const ext = path.extname(destination);
  const stem = path.basename(destination, ext);
  return path.join(dir, `.muzer-${tag}-${randomUUID()}-${stem.slice(0, 24)}${ext}`);
}

/** Create a state directory only readable by the current user. */
export function ensurePrivateDirSync(directory) {
  const resolved = path.resolve(directory);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try { fs.chmodSync(resolved, 0o700); } catch { /* best effort on filesystems without POSIX modes */ }
  }
  return resolved;
}

/** Atomically replace a private state file, refusing links and temporary-name collisions. */
export function atomicWritePrivateFileSync(filePath, data, { mode = 0o600 } = {}) {
  const resolved = path.resolve(filePath);
  ensurePrivateDirSync(path.dirname(resolved));
  const temp = `${resolved}.tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
  const noFollow = process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW || 0);
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow;
  let fd;
  try {
    fd = fs.openSync(temp, flags, mode);
    fs.writeFileSync(fd, data);
    try { fs.fsyncSync(fd); } catch { /* not supported on every filesystem */ }
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, resolved);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(resolved, mode); } catch { /* best effort */ }
    }
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

/** Publish a new text file without overwriting or following links at the destination. */
export async function writePublishedTextFile(destination, content, { tag = 'notes', mode = 0o600 } = {}) {
  const dir = path.dirname(destination);
  await ensureSafeSubdirs(dir, '');
  const temp = partialPathFor(destination, tag);
  const noFollow = process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW || 0);
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow;
  let handle;
  try {
    handle = await fsp.open(temp, flags, mode);
    await handle.writeFile(content, 'utf8');
    await handle.sync().catch(() => {});
    await handle.close();
    handle = null;
    await publishVerifiedFile(temp, destination);
    return await verifyWrittenFile(destination);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await fsp.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Publish a fully written temporary file without replacing an existing name.
 * Hard-link publish is atomic on POSIX and NTFS; COPYFILE_EXCL is the fallback
 * for filesystems without hard links.
 */
export async function publishVerifiedFile(tempPath, destination) {
  const existing = await lstatOrNull(destination);
  if (existing) throw safetyError(409, `A file with that name already exists: ${path.basename(destination)}`);
  const tempStat = await lstatOrNull(tempPath);
  if (!tempStat || isLinkLikeStat(tempStat) || !tempStat.isFile()) throw new Error('The temporary output file is missing or not a normal file.');
  const exists = () => safetyError(409, `A file with that name already exists: ${path.basename(destination)}`);
  try {
    await fsp.link(tempPath, destination);
    await fsp.unlink(tempPath).catch(() => {});
  } catch (error) {
    if (error.code === 'EEXIST') throw exists();
    if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL'].includes(error.code)) throw error;
    try {
      await fsp.copyFile(tempPath, destination, fs.constants.COPYFILE_EXCL);
    } catch (copyError) {
      if (copyError.code === 'EEXIST') throw exists();
      throw copyError;
    }
    await fsp.unlink(tempPath).catch(() => {});
  }
  const finalStat = await lstatOrNull(destination);
  if (!finalStat || isLinkLikeStat(finalStat) || !finalStat.isFile()) throw new Error('The saved file is not a normal file.');
  return finalStat;
}

export async function verifyWrittenFile(filePath, expectedHash, expectedSize) {
  const stat = await lstatOrNull(filePath);
  if (!stat || isLinkLikeStat(stat) || !stat.isFile()) throw new Error('The saved file is missing or not a normal file.');
  if (expectedSize !== undefined && stat.size !== expectedSize) throw new Error('The saved file has the wrong size.');
  if (expectedHash) {
    const actual = await hashFile(filePath);
    if (actual !== expectedHash) throw new Error('The saved file does not match the verified checksum.');
  }
  return stat;
}

export async function checkFreeSpace(directory, neededBytes) {
  if (!Number.isFinite(neededBytes) || neededBytes <= 0) return;
  const margin = 4 * 1024 * 1024;
  let probe = path.resolve(directory);
  for (;;) {
    try {
      const stats = await fsp.statfs(probe, { bigint: true });
      const available = Number(stats.bavail) * Number(stats.bsize);
      if (Number.isFinite(available) && available < neededBytes + margin) {
        throw safetyError(409, 'Not enough free space in the output folder.');
      }
      return;
    } catch (error) {
      if (error.status) throw error;
      const parent = path.dirname(probe);
      if (parent === probe || (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')) return;
      probe = parent;
    }
  }
}
