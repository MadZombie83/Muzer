#!/usr/bin/env node
// Builds the macOS DMG for Muzer Desktop from release/desktop-darwin/Muzer Desktop.app.
// Run on macOS. The app is signed ad-hoc (not notarized). Optional flags: --app <dir>, --out <file>.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const APP_NAME = 'Muzer Desktop.app';

function valueOf(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : '';
}

if (process.platform !== 'darwin') {
  console.error('macOS packages must be built on macOS (sips, iconutil, codesign and hdiutil are needed).');
  process.exit(1);
}

function run(command, args, { inherit = false } = {}) {
  try {
    return execFileSync(command, args, { stdio: inherit ? 'inherit' : 'pipe', encoding: 'utf8' });
  } catch (error) {
    const detail = [error.stderr, error.stdout].filter(Boolean).join('\n').trim() || error.message;
    console.error(`${command} failed: ${detail}`);
    process.exit(1);
  }
}

const appPath = path.resolve(valueOf('--app') || path.join(ROOT, 'release', 'desktop-darwin', APP_NAME));
const dmgPath = path.resolve(valueOf('--out') || path.join(ROOT, 'release', `Muzer-Desktop-macOS-${process.arch}.dmg`));
if (!fs.existsSync(path.join(appPath, 'Contents', 'Info.plist'))) {
  console.error(`Muzer Desktop app not found at ${appPath}. Run "DESKTOP_PLATFORM=darwin node desktop/package.mjs" first.`);
  process.exit(1);
}

// Build the .icns icon from the shared 256px Muzer icon.
const iconSource = path.join(ROOT, 'public', 'muzer-icon.png');
if (!fs.existsSync(iconSource)) {
  console.error(`App icon not found at ${iconSource}.`);
  process.exit(1);
}
const iconWork = path.join(ROOT, '.tmp', 'muzer.iconset');
fs.rmSync(iconWork, { recursive: true, force: true });
fs.mkdirSync(iconWork, { recursive: true });
const iconSizes = [
  ['icon_16x16.png', 16], ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024],
];
for (const [name, pixels] of iconSizes) {
  run('sips', ['-z', String(pixels), String(pixels), iconSource, '--out', path.join(iconWork, name)]);
}
const icnsPath = path.join(ROOT, '.tmp', 'Muzer.icns');
run('iconutil', ['-c', 'icns', iconWork, '-o', icnsPath]);
fs.copyFileSync(icnsPath, path.join(appPath, 'Contents', 'Resources', 'electron.icns'));
fs.rmSync(iconWork, { recursive: true, force: true });
fs.rmSync(icnsPath, { force: true });
console.log('Built the Muzer app icon.');

// Ad-hoc sign the bundled FFmpeg and the whole app. No Apple Developer ID is used.
run('xattr', ['-cr', appPath]);
const ffmpegPath = path.join(appPath, 'Contents', 'Resources', 'app', 'bin', 'ffmpeg');
if (fs.existsSync(ffmpegPath)) run('codesign', ['--force', '--sign', '-', ffmpegPath]);
run('codesign', ['--force', '--deep', '--sign', '-', appPath]);
run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath]);
console.log('Signed Muzer Desktop with an ad-hoc signature (not notarized).');

// Stage the app and an Applications shortcut, then create a compressed DMG.
fs.mkdirSync(path.dirname(dmgPath), { recursive: true });
const stage = path.join(ROOT, '.tmp', `macos-dmg-${process.arch}`);
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
run('ditto', [appPath, path.join(stage, APP_NAME)]);
fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
run('hdiutil', ['create', '-volname', 'Muzer Desktop', '-srcfolder', stage, '-ov', '-format', 'UDZO', dmgPath], { inherit: true });
fs.rmSync(stage, { recursive: true, force: true });

if (!fs.existsSync(dmgPath)) {
  console.error(`Expected output is missing: ${dmgPath}`);
  process.exit(1);
}
const sizeMb = (fs.statSync(dmgPath).size / (1024 * 1024)).toFixed(1);
console.log(`Built ${path.relative(ROOT, dmgPath)} (${sizeMb} MB) for Muzer ${pkg.version}.`);
