// Public-domain recording: "Second Hand Rose" (Victor 45263, 1921) sung by Fanny Brice.
// Source and public-domain notes: docs/SCAN-MUSIC.md.
import { api } from '../api';

export const SCAN_MUSIC_URL = '/audio/second-hand-rose-fanny-brice-1921.mp3';

let saveQueue: Promise<void> = Promise.resolve();

export async function loadScanMusicMuted(): Promise<boolean> {
  const settings = await api.getSettings();
  return settings.scanMusicMuted === true;
}

export function saveScanMusicMuted(muted: boolean): Promise<void> {
  saveQueue = saveQueue.then(async () => {
    try {
      await api.saveSettings({ scanMusicMuted: muted });
    } catch {
      // The scan still mutes or unmutes; the choice may not be saved.
    }
  });
  return saveQueue;
}

export function createScanAudio({ muted = false }: { muted?: boolean } = {}): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  const audio = new Audio(SCAN_MUSIC_URL);
  audio.loop = true;
  audio.preload = 'auto';
  audio.muted = muted;
  return audio;
}

export function stopAudioPlayback(audio: HTMLAudioElement | null): void {
  if (!audio) return;
  audio.pause();
  try {
    audio.currentTime = 0;
  } catch {
    // Metadata may not be loaded yet.
  }
}
