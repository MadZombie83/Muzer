// Entry point for the single-file Muzer executable.
// It unpacks the web app, demo library and FFmpeg into a local cache folder,
// starts the local server and opens the browser. Nothing leaves the computer.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import sea from 'node:sea';

const VERSION = typeof __MUZER_VERSION__ !== 'undefined' ? __MUZER_VERSION__ : '2.0.0';
const args = process.argv.slice(2);
const hasFlag = (...names) => names.some((name) => args.includes(name));
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : '';
};

function showHelp() {
  console.log(`Muzer ${VERSION} — tidy music folders and turn old tape, CD and record captures into songs.

  Muzer                 Start on a free local port and open your browser
  Muzer --demo          Only allow the bundled demo library
  Muzer --port 3000     Use a specific port (default: first free port from 3000)
  Muzer --no-open       Do not open the browser
  Muzer --version       Show the Muzer version
  Muzer --help          Show this help

Help, About and Legal are built into the app. Support: chezburbermerch@gmail.com
Project and releases: https://github.com/MadZombie83/Muzer

Everything runs on this computer. Your music is never uploaded or changed.`);
}

function showVersion() {
  console.log(`Muzer ${VERSION}`);
}

function cacheBase() {
  if (process.env.MUZER_CACHE_DIR) return path.resolve(process.env.MUZER_CACHE_DIR);
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Muzer');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'Muzer');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'muzer');
}

async function extractAssets(appDir) {
  const marker = path.join(appDir, '.ready');
  try {
    if ((await fsp.readFile(marker, 'utf8')).trim() === __MUZER_BUILD_ID__) return;
  } catch {
    // Not unpacked yet.
  }
  await fsp.rm(appDir, { recursive: true, force: true });
  await fsp.mkdir(appDir, { recursive: true });
  for (const asset of __MUZER_ASSETS__) {
    const target = path.join(appDir, ...asset.rel.split('/'));
    await fsp.mkdir(path.dirname(target), { recursive: true });
    let raw;
    if (typeof sea.getRawAsset === 'function') raw = sea.getRawAsset(asset.key);
    else if (typeof sea.getAssetAsBlob === 'function') raw = await (await sea.getAssetAsBlob(asset.key)).arrayBuffer();
    else raw = await sea.getAsset(asset.key);
    await fsp.writeFile(target, Buffer.from(raw));
    if (asset.executable && process.platform !== 'win32') await fsp.chmod(target, 0o755);
  }
  await fsp.writeFile(marker, __MUZER_BUILD_ID__);
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

async function choosePort(preferred) {
  if (preferred) {
    if (await portIsFree(preferred)) return preferred;
    throw new Error(`Port ${preferred} is already in use. Choose another port with --port.`);
  }
  for (let port = 3000; port <= 3020; port++) {
    if (await portIsFree(port)) return port;
  }
  throw new Error('No free port was found between 3000 and 3020. Close another program or pass --port.');
}

function openBrowser(url) {
  try {
    let command;
    let commandArgs;
    if (process.platform === 'win32') {
      command = 'cmd';
      commandArgs = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      command = 'open';
      commandArgs = [url];
    } else {
      command = 'xdg-open';
      commandArgs = [url];
    }
    const child = spawn(command, commandArgs, { stdio: 'ignore', detached: true, windowsHide: true });
    child.once('error', () => {});
    child.unref();
  } catch {
    // Opening the browser is a convenience. The URL is printed below.
  }
}

async function main() {
  if (hasFlag('--help', '-h')) {
    showHelp();
    return;
  }
  if (hasFlag('--version', '-v')) {
    showVersion();
    return;
  }
  const demoOnly = hasFlag('--demo');
  const noOpen = hasFlag('--no-open') || /^(1|true|yes)$/i.test(process.env.MUZER_NO_OPEN || '');
  const preferredPort = Number(valueOf('--port') || process.env.PORT || 0) || null;
  const port = await choosePort(preferredPort);

  const base = cacheBase();
  const appDir = path.join(base, `app-${__MUZER_BUILD_ID__}`);
  await extractAssets(appDir);

  const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const ffmpegPath = path.join(appDir, 'bin', ffmpegName);

  process.env.MUZER_ROOT = appDir;
  // History and undo receipts live beside the app cache, not inside a build-specific app folder.
  process.env.MUZER_STATE_DIR = process.env.MUZER_STATE_DIR || path.join(base, 'state');
  process.env.MUZER_DEMO_ONLY = demoOnly ? '1' : '0';
  delete process.env.TIDY_DEMO_ONLY;
  process.env.MUZER_PACKAGED = '1';
  process.env.FFMPEG_PATH = ffmpegPath;
  process.env.PORT = String(port);
  process.env.HOST = process.env.HOST || '127.0.0.1';

  await import('../../server/index.mjs');

  const url = `http://127.0.0.1:${port}/`;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${url}api/health`);
      if (response.ok) break;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  console.log('');
  console.log(`  Muzer is ready at ${url}`);
  console.log(demoOnly ? '  Demo mode is on: only the bundled demo library can be scanned.' : '  Your music stays on this computer. Nothing is uploaded.');
  console.log('  Keep this window open while you use Muzer. Press Ctrl+C to stop it.');
  console.log('');
  if (!noOpen) openBrowser(url);
}

main().catch((error) => {
  console.error('');
  console.error('Muzer could not start:', error?.message || error);
  console.error('');
  process.exitCode = 1;
});
