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
if (!['win32', 'linux'].includes(platform)) throw Error('Expected Windows or Linux');
const win = platform === 'win32';
const dist = process.env.ELECTRON_DIST || path.dirname(require('electron'));
const version = fs.readFileSync(path.join(dist, 'version'), 'utf8').trim();
if (version !== pkg.devDependencies.electron) throw Error('Electron version mismatch');
const out = path.resolve('release', 'desktop-' + platform);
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
for (const source of ['desktop/main.cjs', 'desktop/preload.cjs', 'desktop/service.cjs', 'dist', 'demo-library', 'licenses', ...RELEASE_DOCS]) {
  fs.cpSync(source, path.join(app, source), { recursive: true });
}
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, main: pkg.main, productName: 'Muzer Desktop' }));
fs.mkdirSync(path.join(app,'bin'), { recursive:true });
fs.copyFileSync(process.env.FFMPEG_PATH || require('ffmpeg-static'), path.join(app,'bin',win ? 'ffmpeg.exe' : 'ffmpeg'));
console.log('Ready:', out);
if (win) {
  const entries = fs.readdirSync(out, {recursive:true}).sort((a,b)=>b.length-a.length);
  fs.writeFileSync('release/uninstall.nsh', entries.map(name=>{
    const op = fs.statSync(path.join(out,name)).isDirectory() ? 'RMDir' : 'Delete';
    return op+' "$INSTDIR\\'+name.replaceAll('/','\\').replaceAll('$','$$$$')+'"';
  }).join('\n'));
}
