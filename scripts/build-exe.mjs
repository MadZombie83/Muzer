#!/usr/bin/env node
// Builds ONE self-contained Muzer executable for the current operating system.
// It contains the server, the web app, the demo library and FFmpeg.
// Run "npm run exe" on Windows to get a Windows .exe, or on Linux/macOS for that system.
// Cross-build example on Linux (needs a Node binary for the target, its matching
// host Node for the SEA blob, and FFmpeg):
//   node scripts/build-exe.mjs --target win-x64 --node .tmp/exe-win/node.exe --node-version v24.22.1 --node-builder .tmp/node24-linux/bin/node --ffmpeg .tmp/exe-win/ffmpeg.exe

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, stop as stopEsbuild } from 'esbuild';
import { nodeVersion, verifySeaNodeVersions } from './exe/sea-version.mjs';
import { RELEASE_DOCS } from './release-docs.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function valueOf(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : '';
}

function parseTarget(raw) {
  if (!raw) return { platform: process.platform, arch: process.arch };
  const match = /^(win|win32|windows|linux|mac|macos|darwin)-(.+)$/i.exec(raw);
  if (!match) throw new Error(`Unknown --target "${raw}". Use for example win-x64, linux-x64 or mac-arm64.`);
  const name = match[1].toLowerCase();
  const platform = name === 'win' || name === 'win32' || name === 'windows' ? 'win32' : name === 'mac' || name === 'macos' || name === 'darwin' ? 'darwin' : 'linux';
  return { platform, arch: match[2] };
}

const codesign = valueOf('--codesign') || process.env.CODESIGN || (process.platform === 'darwin' ? 'codesign' : '');
function signAdhoc(file) {
  if (platform !== 'darwin') return;
  if (!codesign) throw new Error('codesign is needed for a macOS build. Run this build on macOS, or pass --codesign <file>.');
  try {
    execFileSync(codesign, ['--force', '--sign', '-', file], { stdio: 'pipe', encoding: 'utf8' });
  } catch (error) {
    throw new Error(`codesign could not sign ${path.basename(file)}: ${error.stderr || error.message}`);
  }
}

const target = parseTarget(valueOf('--target'));
const platform = target.platform;
const arch = target.arch;
const nativeTarget = platform === process.platform && arch === process.arch;
const osName = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux';
const exeExt = platform === 'win32' ? '.exe' : '';
const outPath = path.resolve(valueOf('--out') || path.join(ROOT, 'release', `Muzer-${osName}-${arch}${exeExt}`));
const keepTemp = process.argv.includes('--keep-temp');
const workDir = path.join(ROOT, '.tmp', 'exe');
const nodeBuilder = path.resolve(valueOf('--node-builder') || process.execPath);

if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
  throw new Error('The web app is not built yet. Run "npm run build" first.');
}
if (typeof require('node:sea').isSea !== 'function') {
  throw new Error('This Node.js version cannot build a single executable. Use Node.js 24 or newer.');
}

let ffmpeg;
if (valueOf('--ffmpeg')) ffmpeg = path.resolve(valueOf('--ffmpeg'));
else if (process.env.FFMPEG_BIN) ffmpeg = process.env.FFMPEG_BIN;
else if (nativeTarget) ffmpeg = require('ffmpeg-static');
else if (platform === 'win32' && arch === 'x64') ffmpeg = path.join(ROOT, '.tmp', 'exe-win', 'ffmpeg.exe');
if (!ffmpeg || !fs.existsSync(ffmpeg)) {
  throw new Error('FFmpeg was not found. Run "npm install" again so ffmpeg-static is installed, or pass --ffmpeg <file>.');
}

let nodeBinary = process.execPath;
if (!nativeTarget) {
  nodeBinary = path.resolve(valueOf('--node') || path.join(ROOT, '.tmp', platform === 'win32' ? 'exe-win' : 'exe-cross', platform === 'win32' ? 'node.exe' : 'node'));
  if (!fs.existsSync(nodeBinary)) {
    throw new Error(`A Node.js ${platform}-${arch} binary is needed for a cross-build. Pass --node <file> (for example --node .tmp/exe-win/node.exe).`);
  }
}

// Node SEA embeds data tied to the exact Node.js version. A cross-build must generate
// its blob with a host Node of the same version as nodeBinary, or the target crashes.
const builderVersion = nodeVersion(nodeBuilder);
const targetNodeVersion = nativeTarget ? process.version : (valueOf('--node-version') || nodeVersion(nodeBinary));
verifySeaNodeVersions({ targetNodeVersion, builderPath: nodeBuilder, builderVersion });

fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });

// macOS requires a valid code signature to run Apple Silicon binaries. Sign the FFmpeg
// copy before it is embedded, then sign the finished executable after postject.
if (platform === 'darwin') {
  const signedFfmpeg = path.join(workDir, 'ffmpeg');
  fs.copyFileSync(ffmpeg, signedFfmpeg);
  fs.chmodSync(signedFfmpeg, 0o755);
  signAdhoc(signedFfmpeg);
  ffmpeg = signedFfmpeg;
}

const manifest = [];
const seaAssets = {};
const hash = crypto.createHash('sha256');
hash.update(`${pkg.name}@${pkg.version}|${platform}|${arch}|${fs.statSync(nodeBinary).size}`);

function addFile(filePath, key, rel, executable = false) {
  const entry = { key, rel };
  if (executable) entry.executable = true;
  manifest.push(entry);
  seaAssets[key] = filePath;
  const stat = fs.statSync(filePath);
  hash.update(key);
  hash.update(String(stat.size));
  hash.update(String(Math.round(stat.mtimeMs)));
}

function walk(dir, visit, base = dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit, base);
    else if (entry.isFile()) visit(full, path.relative(base, full).split(path.sep).join('/'));
  }
}

walk(path.join(ROOT, 'dist'), (full, rel) => {
  if (rel.endsWith('.map')) return;
  addFile(full, `dist/${rel}`, `dist/${rel}`);
});

const demoDir = path.join(ROOT, 'demo-library');
if (fs.existsSync(demoDir)) {
  walk(demoDir, (full, rel) => addFile(full, `demo/${rel}`, `demo-library/${rel}`));
}

const ffmpegName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
addFile(ffmpeg, 'ffmpeg', `bin/${ffmpegName}`, true);

// Release metadata and legal documents travel inside the executable so Help, About and
// Legal stay available offline and license files accompany the distributed binary.
addFile(path.join(ROOT, 'package.json'), 'package.json', 'package.json');
for (const doc of RELEASE_DOCS) {
  const full = path.join(ROOT, doc);
  if (!fs.existsSync(full)) throw new Error(`Required distribution document is missing: ${doc}`);
  addFile(full, doc, doc);
}
const licensesDir = path.join(ROOT, 'licenses');
if (!fs.existsSync(licensesDir)) throw new Error('The licenses folder is missing. Run "npm run licenses:build" first.');
walk(licensesDir, (full, rel) => addFile(full, `licenses/${rel}`, `licenses/${rel}`));

// sql.js loads its WebAssembly SQLite engine at runtime. Keep it beside FFmpeg inside the app.
const sqlWasm = path.join(ROOT, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
if (!fs.existsSync(sqlWasm)) {
  throw new Error('sql.js WebAssembly engine was not found. Run "npm ci" first.');
}
addFile(sqlWasm, 'sql-wasm.wasm', 'bin/sql-wasm.wasm');

const buildId = hash.digest('hex').slice(0, 12);
const bundlePath = path.join(workDir, 'bundle.cjs');
const blobPath = path.join(workDir, 'sea-prep.blob');
const configPath = path.join(workDir, 'sea-config.json');

console.log(`Bundling the server and web app (${manifest.length} files)...`);
await build({
  absWorkingDir: ROOT,
  entryPoints: [path.join(ROOT, 'scripts', 'exe', 'entry.mjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: bundlePath,
  define: {
    __MUZER_ASSETS__: JSON.stringify(manifest),
    __MUZER_BUILD_ID__: JSON.stringify(buildId),
    __MUZER_VERSION__: JSON.stringify(pkg.version),
  },
  external: ['ffmpeg-static'],
  legalComments: 'none',
  logLevel: 'warning',
});
// Free the esbuild helper process before postject runs; large targets (Windows) need the memory.
stopEsbuild();

fs.writeFileSync(
  configPath,
  JSON.stringify(
    {
      main: bundlePath,
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
      assets: seaAssets,
    },
    null,
    2,
  ),
);

console.log(`Packing app files, demo library and FFmpeg into one executable (Node ${targetNodeVersion})...`);
execFileSync(nodeBuilder, ['--experimental-sea-config', configPath], { stdio: 'inherit', cwd: ROOT });

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.copyFileSync(nodeBinary, outPath);
if (platform !== 'win32') fs.chmodSync(outPath, 0o755);

const postjectCli = require.resolve('postject/dist/cli.js');
const postjectArgs = [
  postjectCli,
  outPath,
  'NODE_SEA_BLOB',
  blobPath,
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
];
if (platform === 'darwin') postjectArgs.push('--macho-segment-name', 'NODE_SEA');
execFileSync(process.execPath, postjectArgs, { stdio: 'inherit', cwd: ROOT });

if (platform === 'darwin') {
  signAdhoc(outPath);
  try {
    execFileSync(codesign, ['--verify', '--strict', outPath], { stdio: 'pipe', encoding: 'utf8' });
  } catch (error) {
    throw new Error(`The signed macOS executable did not verify: ${error.stderr || error.message}`);
  }
}

if (!keepTemp) fs.rmSync(workDir, { recursive: true, force: true });

const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(1);
console.log('');
console.log(`Built ${path.relative(ROOT, outPath)} (${sizeMb} MB)`);
console.log(`  Run it, or try "${path.basename(outPath)} --demo".`);
