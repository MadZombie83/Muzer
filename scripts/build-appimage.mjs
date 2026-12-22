#!/usr/bin/env node
// Packages the built Linux executable into a single-file AppImage.
// Run "npm run exe" first (or "npm run build && node scripts/build-exe.mjs").
// Optional flags: --out <file>, --exe <file>, --icon <file>, --appimagetool <file>.

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const TOOL_URL = 'https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage';
const TOOL_SHA256 = 'ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0';
const TOOL_MAX_BYTES = 32 * 1024 * 1024;

function valueOf(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : '';
}

const exePath = path.resolve(valueOf('--exe') || path.join(ROOT, 'release', 'Muzer-Linux-x64'));
const iconPath = path.resolve(valueOf('--icon') || path.join(ROOT, 'public', 'muzer-icon.png'));
const outPath = path.resolve(valueOf('--out') || path.join(ROOT, 'release', 'Muzer-Linux-x64.AppImage'));
const localToolPath = valueOf('--appimagetool') || process.env.APPIMAGETOOL_PATH || '';

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function downloadVerifiedTool(dest) {
  process.stdout.write('Downloading appimagetool 1.9.1...\n');
  const response = await fetch(TOOL_URL, { redirect: 'follow', signal: AbortSignal.timeout(60000) });
  if (!response.ok || !response.body) throw new Error(`Could not download appimagetool (${response.status}).`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > TOOL_MAX_BYTES) throw new Error('The appimagetool download is too large.');
  const temp = `${dest}.download-${process.pid}-${Date.now()}`;
  const fd = fs.openSync(temp, 'wx', 0o700);
  const hash = crypto.createHash('sha256');
  let total = 0;
  try {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > TOOL_MAX_BYTES) throw new Error('The appimagetool download is too large.');
        const chunk = Buffer.from(value);
        hash.update(chunk);
        fs.writeFileSync(fd, chunk);
      }
    } finally {
      reader.releaseLock();
    }
    const digest = hash.digest('hex');
    if (digest !== TOOL_SHA256) throw new Error(`appimagetool checksum mismatch: expected ${TOOL_SHA256}, got ${digest}.`);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(temp, dest);
    await fsp.chmod(dest, 0o755);
  } catch (error) {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

async function main() {
  if (!fs.existsSync(exePath)) {
    throw new Error(`Linux executable not found at ${exePath}. Run "npm run exe" first.`);
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error(`App icon not found at ${iconPath}.`);
  }

  const workDir = path.join(ROOT, '.tmp', 'appimage');
  const appDir = path.join(workDir, 'Muzer.AppDir');
  await fsp.rm(appDir, { recursive: true, force: true });
  await fsp.mkdir(path.join(appDir, 'usr', 'bin'), { recursive: true });
  await fsp.mkdir(path.join(appDir, 'usr', 'share', 'applications'), { recursive: true });
  await fsp.mkdir(path.join(appDir, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps'), { recursive: true });
  await fsp.mkdir(path.join(appDir, 'usr', 'share', 'doc', 'muzer'), { recursive: true });

  await fsp.copyFile(exePath, path.join(appDir, 'usr', 'bin', 'muzer'));
  await fsp.chmod(path.join(appDir, 'usr', 'bin', 'muzer'), 0o755);

  const desktop = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Muzer',
    'Comment=Private music library cleaner',
    `X-AppImage-Version=${pkg.version}`,
    'Exec=muzer',
    'Icon=muzer',
    'Terminal=false',
    'Categories=AudioVideo;Audio;Utility;',
    'StartupNotify=true',
    '',
  ].join('\n');
  await fsp.writeFile(path.join(appDir, 'muzer.desktop'), desktop);
  await fsp.writeFile(path.join(appDir, 'usr', 'share', 'applications', 'muzer.desktop'), desktop);

  for (const target of [
    path.join(appDir, 'muzer.png'),
    path.join(appDir, '.DirIcon'),
    path.join(appDir, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps', 'muzer.png'),
  ]) {
    await fsp.copyFile(iconPath, target);
  }

  const appRun = [
    '#!/bin/sh',
    'HERE="$(dirname "$(readlink -f "$0")")"',
    'exec "$HERE/usr/bin/muzer" "$@"',
    '',
  ].join('\n');
  await fsp.writeFile(path.join(appDir, 'AppRun'), appRun);
  await fsp.chmod(path.join(appDir, 'AppRun'), 0o755);

  for (const doc of ['LICENSE.txt', 'PRIVACY.md', 'THIRD-PARTY-NOTICES.txt', 'SECURITY.md', 'SUPPORT.md']) {
    const source = path.join(ROOT, doc);
    if (fs.existsSync(source)) {
      await fsp.copyFile(source, path.join(appDir, 'usr', 'share', 'doc', 'muzer', doc));
    }
  }

  const toolsDir = path.join(ROOT, '.tmp', 'tools');
  const toolFile = localToolPath ? path.resolve(localToolPath) : path.join(toolsDir, 'appimagetool-x86_64.AppImage');
  const extractDir = path.join(toolsDir, 'squashfs-root');
  const toolRun = path.join(extractDir, 'AppRun');
  await fsp.mkdir(toolsDir, { recursive: true });
  if (localToolPath) {
    if (!fs.existsSync(toolFile)) throw new Error(`appimagetool not found at ${toolFile}.`);
    const digest = await sha256File(toolFile);
    if (digest !== TOOL_SHA256) throw new Error(`appimagetool checksum mismatch: expected ${TOOL_SHA256}, got ${digest}.`);
  } else {
    let verified = false;
    if (fs.existsSync(toolFile)) verified = (await sha256File(toolFile)) === TOOL_SHA256;
    if (!verified) {
      await fsp.rm(toolFile, { force: true });
      await downloadVerifiedTool(toolFile);
    }
  }
  await fsp.rm(extractDir, { recursive: true, force: true });
  const extracted = spawnSync(toolFile, ['--appimage-extract'], { cwd: toolsDir, encoding: 'utf8' });
  if (extracted.status !== 0 || !fs.existsSync(toolRun)) {
    throw new Error(`Could not extract appimagetool:\n${extracted.stdout}\n${extracted.stderr}`);
  }

  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.rm(outPath, { force: true });
  const result = spawnSync(toolRun, ['--no-appstream', appDir, outPath], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ARCH: 'x86_64', VERSION: pkg.version, APPIMAGE_EXTRACT_AND_RUN: '1' },
  });
  if (result.status !== 0) {
    throw new Error(`appimagetool failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
  }
  if (!fs.existsSync(outPath)) throw new Error('appimagetool finished but the AppImage file is missing.');
  await fsp.chmod(outPath, 0o755);
  const data = await fsp.readFile(outPath);
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  const sizeMb = (data.length / (1024 * 1024)).toFixed(1);
  process.stdout.write(`Built ${path.relative(ROOT, outPath)} (${sizeMb} MB, SHA-256 ${sha})\n`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
