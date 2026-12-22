import { execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { ROOT } from './server';

const require = createRequire(import.meta.url);

test.beforeAll(() => {
  if (!fsSync.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('The web app is not built. Run "npm run build" or "npm run test:browser" first.');
  }
  execFileSync(process.execPath, ['desktop/build.mjs'], { cwd: ROOT, stdio: 'pipe' });
});

function tinyWav(seed: number): Buffer {
  const wave = Buffer.alloc(556);
  wave.write('RIFF', 0);
  wave.writeUInt32LE(548, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(512, 40);
  wave.writeUInt32LE(seed, 44);
  return wave;
}

async function addPagingTracks(musicDir: string, count: number): Promise<void> {
  const dir = path.join(musicDir, 'zz Tone Set');
  await fs.mkdir(dir, { recursive: true });
  for (let index = 1; index <= count; index++) {
    await fs.writeFile(path.join(dir, `Tone ${String(index).padStart(6, '0')}.wav`), tinyWav(index));
  }
}

async function expectPage(page: Page, rows: Locator, start: number, end: number, total: number): Promise<void> {
  const pager = page.locator('.list-pager');
  await expect(pager).toBeVisible();
  await expect(pager.locator('span')).toHaveText(`${start}–${end} of ${total.toLocaleString()} songs`);
  await expect(rows).toHaveCount(end - start + 1);
  const previous = pager.getByRole('button', { name: 'Previous' });
  const next = pager.getByRole('button', { name: 'Next' });
  if (start === 1) await expect(previous).toBeDisabled();
  else await expect(previous).toBeEnabled();
  if (end === total) await expect(next).toBeDisabled();
  else await expect(next).toBeEnabled();
}

test('Muzer Desktop protects its session, keeps a native catalog, scans local files and pages songs', async () => {
  const electronPath = require('electron') as string;
  if (!fsSync.existsSync(electronPath)) {
    throw new Error('Electron is not installed. Run "node node_modules/electron/install.js" before the browser tests.');
  }

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'muzer-desktop-test-'));
  const musicDir = path.join(tempRoot, 'Music');
  const profileDir = path.join(tempRoot, 'profile');
  await fs.cp(path.join(ROOT, 'demo-library'), musicDir, { recursive: true });
  await addPagingTracks(musicDir, 78);

  const env = { ...process.env } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  if (process.platform === 'linux') env.TMPDIR = '/tmp';

  const args = ['--user-data-dir=' + profileDir, '--autoplay-policy=no-user-gesture-required', ROOT];
  if (process.platform === 'linux') args.unshift('--no-sandbox', '--ozone-platform=headless', '--disable-gpu');

  type ElectronApp = Awaited<ReturnType<typeof electron.launch>>;
  let app: ElectronApp | undefined;
  try {
    app = await electron.launch({ args, cwd: ROOT, env, executablePath: electronPath, timeout: 30_000 });
    const page = await app.firstWindow({ timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible({ timeout: 30_000 });
    const origin = new URL(page.url()).origin;

    // Direct requests need the session header; Electron adds it inside the window.
    expect((await fetch(`${origin}/api/health`)).status).toBe(403);
    expect(await page.evaluate(async () => (await fetch('/api/health')).status)).toBe(200);

    // Scan 105 local files (27 demo files plus 78 small WAV files) into the native catalog.
    // Hold the scan start briefly so the scan music can be muted from the scanning screen.
    let releaseScan: () => void = () => {};
    const scanGate = new Promise<void>((resolve) => { releaseScan = resolve; });
    await page.route('**/api/scan', async (route) => {
      await scanGate;
      await route.continue();
    });
    await page.getByLabel('Folder path on this computer').fill(musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();
    await expect(page.getByRole('button', { name: 'Mute music', exact: true })).toBeVisible();
    const savedMute = page.waitForResponse((response) => (
      new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'PUT' && response.ok()
    ));
    await page.getByRole('button', { name: 'Mute music', exact: true }).click();
    await savedMute;
    await expect(page.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mute music', exact: true })).toHaveCount(0);
    releaseScan();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 60_000 });
    await page.unroute('**/api/scan');
    await expect(page.locator('.overview-view .eyebrow')).toContainText('105 files');
    const settingsPath = path.join(profileDir, 'library-state', 'settings.json');
    expect(JSON.parse(await fs.readFile(settingsPath, 'utf8'))).toEqual({ scanMusicMuted: true });

    const catalogPath = path.join(profileDir, 'library-state', 'catalog.sqlite3');
    const header = Buffer.alloc(16);
    const headerHandle = await fs.open(catalogPath, 'r');
    try {
      await headerHandle.read(header, 0, 16, 0);
    } finally {
      await headerHandle.close();
    }
    expect(header.toString('utf8')).toBe('SQLite format 3\0');

    const catalogResponse = await page.evaluate(async () => {
      const response = await fetch('/api/catalog');
      return { status: response.status, body: await response.text() };
    });
    expect(catalogResponse.status, catalogResponse.body).toBe(200);
    const catalogBody = JSON.parse(catalogResponse.body) as { counts: { files: number } };
    expect(catalogBody.counts.files).toBe(105);

    // Library pages mount at most 100 rows and reset to the first page when the search changes.
    const nav = page.getByRole('navigation', { name: 'Workspace sections' });
    await nav.getByRole('button', { name: /^Library\b/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Every song, in one place.' })).toBeVisible();
    const songRows = page.locator('.track-table .track-row:not(.track-row--head)');
    await expectPage(page, songRows, 1, 100, 105);
    await expect(page.locator('.track-table')).not.toContainText('Tone 000078');
    const libraryPager = page.locator('.list-pager');
    await libraryPager.getByRole('button', { name: 'Next' }).click();
    await expectPage(page, songRows, 101, 105, 105);
    await expect(page.locator('.track-table')).toContainText('Tone 000078');
    await libraryPager.getByRole('button', { name: 'Previous' }).click();
    await expectPage(page, songRows, 1, 100, 105);

    await libraryPager.getByRole('button', { name: 'Next' }).click();
    await expectPage(page, songRows, 101, 105, 105);
    await page.getByPlaceholder('Search songs, artists or albums').fill('Tone 000078');
    await expect(songRows).toHaveCount(1);
    await expect(page.locator('.list-pager')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expectPage(page, songRows, 1, 100, 105);

    // Convert uses the same pager for its song picker.
    await nav.getByRole('button', { name: /^Convert\b/ }).click();
    await expect(page.getByRole('heading', { name: 'Choose songs', exact: true })).toBeVisible();
    const convertRows = page.locator('.convert-row');
    await expectPage(page, convertRows, 1, 100, 105);
    await page.locator('.list-pager').getByRole('button', { name: 'Next' }).click();
    await expectPage(page, convertRows, 101, 105, 105);

    // Reloading the window reopens the saved native catalog.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
    await expect(page.locator('.saved-catalog')).toContainText('105 files', { timeout: 15_000 });
    await page.getByRole('button', { name: 'Open saved catalog' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.overview-view .page-header p')).toContainText('Loaded from the saved catalog.');
    await expect(page.locator('.overview-view .eyebrow')).toContainText('105 files');

    // Closing and reopening the desktop app on a new port keeps the mute choice.
    await app.close();
    app = undefined;
    app = await electron.launch({ args, cwd: ROOT, env, executablePath: electronPath, timeout: 30_000 });
    const reopened = await app.firstWindow({ timeout: 30_000 });
    await expect(reopened.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible({ timeout: 30_000 });
    expect(new URL(reopened.url()).origin).not.toBe(origin);
    let releaseReopenScan: () => void = () => {};
    const reopenGate = new Promise<void>((resolve) => { releaseReopenScan = resolve; });
    await reopened.route('**/api/scan', async (route) => {
      await reopenGate;
      await route.continue();
    });
    await reopened.getByLabel('Folder path on this computer').fill(musicDir);
    await reopened.getByRole('button', { name: 'Scan this folder' }).click();
    await expect(reopened.getByRole('button', { name: 'Unmute music', exact: true })).toBeVisible();
    await expect(reopened.getByRole('button', { name: 'Mute music', exact: true })).toHaveCount(0);
    releaseReopenScan();
    await expect(reopened.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 60_000 });
    await reopened.unroute('**/api/scan');
  } finally {
    if (app) await app.close().catch(() => {});
    await fs.rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
