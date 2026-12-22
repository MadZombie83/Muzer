import { test, expect } from '@playwright/test';
import { launchLocalApp, type LocalMuzerApp } from './localApp';

test.use({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } });

function makeGate(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function savedMuteChoice(baseURL: string): Promise<boolean> {
  const response = await fetch(`${baseURL}/api/settings`);
  return ((await response.json()) as { scanMusicMuted: boolean }).scanMusicMuted;
}

async function scanAudioState(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const audios = (window as Window & { __scanAudios?: HTMLAudioElement[] }).__scanAudios || [];
    const audio = audios.at(-1);
    return audio ? { muted: audio.muted, src: audio.src, paused: audio.paused, currentTime: audio.currentTime } : null;
  });
}

async function captureScanAudio(page: import('@playwright/test').Page, blockFirstPlay = false) {
  await page.addInitScript((blockPlay: boolean) => {
    const NativeAudio = window.Audio;
    const audios: HTMLAudioElement[] = [];
    (window as Window & { __scanAudios?: HTMLAudioElement[] }).__scanAudios = audios;
    window.Audio = function (src?: string) {
      const audio = new NativeAudio(src);
      audios.push(audio);
      return audio;
    } as unknown as typeof Audio;
    if (blockPlay) {
      let blocked = false;
      const nativePlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (!blocked) {
          blocked = true;
          return Promise.reject(new DOMException('Autoplay blocked for test', 'NotAllowedError'));
        }
        return nativePlay.call(this);
      };
    }
  }, blockFirstPlay);
}

test('Mute music silences the scan song, resumes it and stops playback when the scan ends', async ({ page }) => {
  await captureScanAudio(page);
  const app = await launchLocalApp();
  try {
    let gate = makeGate();
    await page.route('**/api/scan', async (route) => {
      await gate.promise;
      await route.continue();
    });

    await page.goto(app.baseURL);
    await page.getByLabel('Folder path on this computer').fill(app.musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();

    const muteButton = page.getByRole('button', { name: 'Mute music', exact: true });
    await expect(muteButton).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({
      muted: false,
      paused: false,
      src: /second-hand-rose-fanny-brice-1921\.mp3$/,
    });
    await expect.poll(async () => (await scanAudioState(page))?.currentTime || 0, { timeout: 10_000 }).toBeGreaterThan(0.05);

    await muteButton.click();
    await expect(page.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: true, paused: false });
    const mutedAt = (await scanAudioState(page))?.currentTime || 0;
    await expect.poll(async () => (await scanAudioState(page))?.currentTime || 0).toBeGreaterThan(mutedAt + 0.05);

    await page.getByRole('button', { name: 'Unmute music', exact: true }).click();
    await expect(muteButton).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: false, paused: false });
    const unmutedAt = (await scanAudioState(page))?.currentTime || 0;
    await expect.poll(async () => (await scanAudioState(page))?.currentTime || 0).toBeGreaterThan(unmutedAt + 0.05);

    // Leave the music muted, then let the first scan finish.
    await muteButton.click();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: true, paused: false });
    await expect.poll(() => savedMuteChoice(app.baseURL)).toBe(true);
    gate.release();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => scanAudioState(page)).toMatchObject({ paused: true, currentTime: 0 });

    // The next scan starts muted and can be unmuted with the same button.
    await page.getByRole('button', { name: 'Change folder' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open saved catalog' })).toBeVisible({ timeout: 10_000 });

    gate = makeGate();
    await page.getByLabel('Folder path on this computer').fill(app.musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();
    await expect(page.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: true, paused: false });

    await page.getByRole('button', { name: 'Unmute music', exact: true }).click();
    await expect(muteButton).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: false, paused: false });
    const secondScanAt = (await scanAudioState(page))?.currentTime || 0;
    await expect.poll(async () => (await scanAudioState(page))?.currentTime || 0).toBeGreaterThan(secondScanAt + 0.05);
    await expect.poll(() => savedMuteChoice(app.baseURL)).toBe(false);
    gate.release();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => scanAudioState(page)).toMatchObject({ paused: true, currentTime: 0 });
  } finally {
    await app.stop();
  }
});

test('Mute music choice stays set after closing and reopening the app', async ({ page }) => {
  await captureScanAudio(page);
  const app = await launchLocalApp();
  let reopened: LocalMuzerApp | null = null;
  try {
    let gate = makeGate();
    await page.route('**/api/scan', async (route) => {
      await gate.promise;
      await route.continue();
    });

    await page.goto(app.baseURL);
    await page.getByLabel('Folder path on this computer').fill(app.musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();
    await expect(page.getByRole('button', { name: 'Mute music', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Mute music', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect.poll(() => savedMuteChoice(app.baseURL)).toBe(true);
    gate.release();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });

    // Close the app, start it again on a new port and open it in a fresh browser origin.
    await page.unroute('**/api/scan');
    await app.stop({ keepRoot: true });
    reopened = await launchLocalApp({ root: app.root });
    expect(reopened.baseURL).not.toBe(app.baseURL);
    gate = makeGate();
    await page.route('**/api/scan', async (route) => {
      await gate.promise;
      await route.continue();
    });
    await page.goto(reopened.baseURL);
    await page.getByLabel('Folder path on this computer').fill(reopened.musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();
    await expect(page.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mute music', exact: true })).toHaveCount(0);
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: true, paused: false });
    expect(await page.evaluate(() => localStorage.getItem('muzer:scanMusicMuted'))).toBeNull();
    gate.release();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => savedMuteChoice(reopened!.baseURL)).toBe(true);
  } finally {
    await reopened?.stop();
    await app.stop();
  }
});

test('Unmute music starts the song when the browser blocked automatic playback', async ({ page }) => {
  await captureScanAudio(page, true);
  const app = await launchLocalApp();
  try {
    const gate = makeGate();
    await page.route('**/api/scan', async (route) => {
      await gate.promise;
      await route.continue();
    });

    await page.goto(app.baseURL);
    await page.getByLabel('Folder path on this computer').fill(app.musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();

    await expect(page.getByRole('button', { name: 'Mute music', exact: true })).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: false, paused: true });

    await page.getByRole('button', { name: 'Mute music', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: true, paused: true });

    await page.getByRole('button', { name: 'Unmute music', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Mute music', exact: true })).toBeVisible();
    await expect.poll(() => scanAudioState(page)).toMatchObject({ muted: false, paused: false });
    await expect.poll(async () => (await scanAudioState(page))?.currentTime || 0, { timeout: 10_000 }).toBeGreaterThan(0.05);

    gate.release();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });
  } finally {
    await app.stop();
  }
});
