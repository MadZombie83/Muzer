#!/usr/bin/env node
// Compiles scripts/windows/installer.nsi with NSIS (makensis).
// Works on Windows and on Linux/macOS when NSIS and a Windows app executable are present.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function valueOf(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : '';
}

const appExe = path.resolve(valueOf('--app') || process.env.MUZER_WIN_EXE || path.join(ROOT, 'release', 'Muzer-Windows-x64.exe'));
const outFile = path.resolve(valueOf('--out') || process.env.MUZER_SETUP_EXE || path.join(ROOT, 'release', 'Muzer-Setup-Windows-x64.exe'));
const makensis = valueOf('--makensis') || process.env.MAKENSIS || 'makensis';

if (!fs.existsSync(appExe)) {
  console.error(`Windows app executable not found: ${appExe}`);
  console.error('Build it first with "npm run exe" on Windows, or pass --app <Muzer-Windows-x64.exe>.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
const versionParts = String(pkg.version || '2.0.0').split('.').map((part) => Number(part) || 0);
while (versionParts.length < 4) versionParts.push(0);
const args = [
  '-V2',
  `-DAPP_EXE=${appExe}`,
  `-DOUT_FILE=${outFile}`,
  `-DAPP_VERSION=${pkg.version || '2.0.0'}`,
  `-DAPP_VERSION_QUAD=${versionParts.slice(0, 4).join('.')}`,
  path.join(ROOT, 'scripts', 'windows', 'installer.nsi'),
];
console.log(`Compiling installer with ${makensis}...`);
const result = spawnSync(makensis, args, { cwd: ROOT, stdio: 'inherit' });
if (result.error) {
  console.error(result.error.code === 'ENOENT'
    ? 'NSIS (makensis) was not found. Install NSIS 3.x, then run this script again.'
    : result.error.message);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status || 1);
const sizeMb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(1);
console.log(`Built ${path.relative(ROOT, outFile)} (${sizeMb} MB)`);
