// Persistent app settings, kept beside the catalog and history in the state folder.
import fs from 'node:fs';
import path from 'node:path';

let SETTINGS_FILE = '';
let loaded = false;
let settings = { scanMusicMuted: false };

export function configureSettings({ stateDir }) {
  const resolved = path.join(path.resolve(stateDir), 'settings.json');
  if (resolved !== SETTINGS_FILE) {
    SETTINGS_FILE = resolved;
    loaded = false;
    settings = { scanMusicMuted: false };
  }
}

function ensureDir() {
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
}

function ensureLoaded() {
  if (loaded || !SETTINGS_FILE) return;
  ensureDir();
  try {
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    settings = { scanMusicMuted: parsed?.scanMusicMuted === true };
  } catch {
    settings = { scanMusicMuted: false };
  }
  loaded = true;
}

function persist() {
  ensureDir();
  const tmp = `${SETTINGS_FILE}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, SETTINGS_FILE);
}

export function getSettings() {
  ensureLoaded();
  return { ...settings };
}

export function setSettings({ scanMusicMuted }) {
  ensureLoaded();
  settings = { ...settings, scanMusicMuted: scanMusicMuted === true };
  persist();
  return { ...settings };
}
