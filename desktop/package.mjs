// Assemble an unpacked desktop build. Supply matching official Electron and
// FFmpeg distributions for cross-builds. Never bundle node_modules or app data.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { RELEASE_DOCS } from '../scripts/release-docs.mjs';
import { NtExecutable, NtExecutableResource } from 'pe-library';
import { Data, Resource } from 'resedit';
const require = createRequire(import.meta.url);
const pkg = require('../package.json');
const platform = process.env.DESKTOP_PLATFORM || process.platform;
if (!['win32', 'linux', 'darwin'].includes(platform)) throw Error('Expected Windows, Linux or macOS');
const win = platform === 'win32';
const mac = platform === 'darwin';
const electronEntry = require('electron');
const dist = process.env.ELECTRON_DIST || (mac ? path.resolve(path.dirname(electronEntry), '..', '..', '..') : path.dirname(electronEntry));
const version = fs.readFileSync(path.join(dist, 'version'), 'utf8').trim();
if (version !== pkg.devDependencies.electron) throw Error('Electron version mismatch');
const out = path.resolve('release', 'desktop-' + platform);
const ffmpegSource = process.env.FFMPEG_PATH || require('ffmpeg-static');
const ffmpegName = win ? 'ffmpeg.exe' : 'ffmpeg';
const MAC_BUNDLE = 'Muzer Desktop.app';
const MAC_EXECUTABLE = 'Muzer Desktop';
const MAC_BUNDLE_ID = 'com.chezburber.MuzerDesktop';

function copyAppResources(appDir) {
  for (const source of ['desktop/main.cjs', 'desktop/preload.cjs', 'desktop/service.cjs', 'dist', 'demo-library', 'licenses', ...RELEASE_DOCS]) {
    fs.cpSync(source, path.join(appDir, source), { recursive: true });
  }
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, main: pkg.main, productName: 'Muzer Desktop' }));
  fs.mkdirSync(path.join(appDir, 'bin'), { recursive: true });
  fs.copyFileSync(ffmpegSource, path.join(appDir, 'bin', ffmpegName));
  if (!win) fs.chmodSync(path.join(appDir, 'bin', ffmpegName), 0o755);
}

function setPlistString(plistPath, key, value, { add = false } = {}) {
  const escaped = String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  let xml = fs.readFileSync(plistPath, 'utf8');
  const pattern = new RegExp(`(<key>${key}</key>\\s*<string>)[\\s\\S]*?(</string>)`);
  if (!pattern.test(xml)) {
    if (!add) throw new Error(`The plist key ${key} was not found in ${plistPath}`);
    const closing = /\s*<\/dict>\s*<\/plist>\s*$/;
    if (!closing.test(xml)) throw new Error(`The plist end was not found in ${plistPath}`);
    xml = xml.replace(closing, `\n\t<key>${key}</key>\n\t<string>${escaped}</string>\n\t</dict>\n</plist>\n`);
    fs.writeFileSync(plistPath, xml);
    return;
  }
  fs.writeFileSync(plistPath, xml.replace(pattern, (_, start, end) => `${start}${escaped}${end}`));
}

function packageMac() {
  const sourceApp = path.join(dist, 'Electron.app');
  if (!fs.existsSync(sourceApp)) {
    throw new Error(`Electron.app was not found in ${dist}. Use an extracted macOS Electron ${pkg.devDependencies.electron}.`);
  }
  fs.rmSync(out, { recursive: true, force: true });
  const outApp = path.join(out, MAC_BUNDLE);
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(sourceApp, outApp, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  const contents = path.join(outApp, 'Contents');
  const resources = path.join(contents, 'Resources');
  const oldBinary = path.join(contents, 'MacOS', 'Electron');
  const newBinary = path.join(contents, 'MacOS', MAC_EXECUTABLE);
  if (!fs.existsSync(oldBinary)) throw new Error(`Electron executable was not found at ${oldBinary}.`);
  fs.renameSync(oldBinary, newBinary);
  fs.chmodSync(newBinary, 0o755);
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });

  const plistPath = path.join(contents, 'Info.plist');
  setPlistString(plistPath, 'CFBundleDisplayName', 'Muzer Desktop');
  setPlistString(plistPath, 'CFBundleName', 'Muzer Desktop');
  setPlistString(plistPath, 'CFBundleExecutable', MAC_EXECUTABLE);
  setPlistString(plistPath, 'CFBundleIdentifier', MAC_BUNDLE_ID);
  setPlistString(plistPath, 'CFBundleShortVersionString', pkg.version);
  setPlistString(plistPath, 'CFBundleVersion', pkg.version);
  setPlistString(plistPath, 'LSApplicationCategoryType', 'public.app-category.utilities');
  setPlistString(plistPath, 'NSHumanReadableCopyright', '© Chezburber Studios', { add: true });

  const helperIds = new Map([
    ['Electron Helper.app', `${MAC_BUNDLE_ID}.helper`],
    ['Electron Helper (GPU).app', `${MAC_BUNDLE_ID}.helper.GPU`],
    ['Electron Helper (Plugin).app', `${MAC_BUNDLE_ID}.helper.Plugin`],
    ['Electron Helper (Renderer).app', `${MAC_BUNDLE_ID}.helper.Renderer`],
  ]);
  for (const [helper, bundleId] of helperIds) {
    const helperPlist = path.join(contents, 'Frameworks', helper, 'Contents', 'Info.plist');
    if (!fs.existsSync(helperPlist)) continue;
    const xml = fs.readFileSync(helperPlist, 'utf8');
    if (!xml.includes('com.github.Electron.helper')) throw new Error(`Unexpected helper identifier in ${helperPlist}`);
    fs.writeFileSync(helperPlist, xml.replaceAll('com.github.Electron.helper', bundleId));
  }

  // Electron's own license files ship beside the app resources, as on the other platforms.
  for (const file of ['LICENSE', 'LICENSES.chromium.html']) {
    const from = path.join(dist, file);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(resources, file === 'LICENSE' ? 'LICENSE.electron.txt' : file));
  }

  const app = path.join(resources, 'app');
  copyAppResources(app);
  console.log('Ready:', outApp);
}

if (mac) {
  packageMac();
} else {
  const app = path.join(out, 'resources', 'app');
  fs.mkdirSync(path.join(out, 'resources'), { recursive: true });
  const binary = win ? 'electron.exe' : 'electron';
  for (const name of fs.readdirSync(dist)) {
    if (name === binary || name === 'resources') continue;
    fs.cpSync(path.join(dist, name), path.join(out, name), { recursive: true });
  }
  if (win) {
    const exe = NtExecutable.from(fs.readFileSync(path.join(dist, binary)), { ignoreCert: true });
    const resources = NtExecutableResource.from(exe);
    const icons = Data.IconFile.from(fs.readFileSync('scripts/windows/muzer.ico')).icons.map(i => i.data);
    for (const group of Resource.IconGroupEntry.fromEntries(resources.entries)) {
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons);
    }
    for (const info of Resource.VersionInfo.fromEntries(resources.entries)) {
      for (const lang of info.getAllLanguagesForStringValues()) {
        info.setStringValues(lang, { FileDescription: 'Muzer Desktop', ProductName: 'Muzer', CompanyName: 'Chezburber Studios', OriginalFilename: 'Muzer.exe', InternalName: 'Muzer' });
      }
      info.outputToResourceEntries(resources.entries);
    }
    resources.outputResource(exe);
    fs.writeFileSync(path.join(out, 'Muzer.exe'), Buffer.from(exe.generate()));
  } else fs.copyFileSync(path.join(dist, binary), path.join(out, 'muzer'));
  copyAppResources(app);
  console.log('Ready:', out);
  if (win) {
    const entries = fs.readdirSync(out, { recursive: true }).sort((a, b) => b.length - a.length);
    fs.writeFileSync('release/uninstall.nsh', entries.map(name => {
      const op = fs.statSync(path.join(out, name)).isDirectory() ? 'RMDir' : 'Delete';
      return op + ' "$INSTDIR\\' + name.replaceAll('/', '\\').replaceAll('$', '$$$$') + '"';
    }).join('\n'));
  }
}
