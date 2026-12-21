// Public-domain recording: "Second Hand Rose" (Victor 45263, 1921) sung by Fanny Brice.
// Source and public-domain notes: docs/SCAN-MUSIC.md.
export const SCAN_MUSIC_URL = '/audio/second-hand-rose-fanny-brice-1921.mp3';

export function createScanAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  const audio = new Audio(SCAN_MUSIC_URL);
  audio.loop = true;
  audio.preload = 'auto';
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
