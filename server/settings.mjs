// Persistent app settings, kept beside the catalog and history in the state folder.
import fs from 'node:fs';
import path from 'node:path';
import { ensurePrivateDirSync, atomicWritePrivateFileSync } from './safety.mjs';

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
  ensurePrivateDirSync(path.dirname(SETTINGS_FILE));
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
  atomicWritePrivateFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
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
