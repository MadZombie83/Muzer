import { test as base, expect, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, spawnMuzerServer, stopServer, waitForHealth } from './server';

export interface MuzerApp {
  baseURL: string;
  root: string;
  exportsDir: string;
}

/**
 * Each test gets a fresh demo-mode server, its own copied demo library and dist files,
 * and its own history and export folders inside a temporary root.
 */
export const test = base.extend<{ app: MuzerApp }>({
  app: async ({}, use) => {
    try {
      await fs.access(path.join(ROOT, 'dist', 'index.html'));
    } catch {
      throw new Error('The web app is not built. Run "npm run build" or "npm run test:browser" first.');
    }
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'muzer-browser-'));
    const exportsDir = path.join(root, 'demo-exports');
    const stateDir = path.join(root, 'state');
    await fs.cp(path.join(ROOT, 'dist'), path.join(root, 'dist'), { recursive: true });
    await fs.cp(path.join(ROOT, 'demo-library'), path.join(root, 'demo-library'), { recursive: true });

    const port = await freePort();
    const baseURL = `http://127.0.0.1:${port}`;
    const { child, getLog, getError } = spawnMuzerServer({
      MUZER_DEMO_ONLY: '1',
      MUZER_ROOT: root,
      MUZER_STATE_DIR: stateDir,
      HOST: '127.0.0.1',
      PORT: String(port),
    });

    try {
      await waitForHealth(baseURL, child, getLog, { getError });
      await use({ baseURL, root, exportsDir });
    } finally {
      await stopServer(child);
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
});

export { expect };

export async function openDemo(page: Page, app: MuzerApp): Promise<void> {
  await page.goto(app.baseURL);
  await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
  await page.getByRole('button', { name: /Try the demo library/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 30_000 });
}

export type NavSection = 'Library' | 'Duplicates' | 'Waveforms' | 'Convert' | 'History' | 'Export';

export async function goTo(page: Page, section: NavSection): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Workspace sections' });
  await nav.getByRole('button', { name: new RegExp(`^${section}\\b`) }).click();
}

export async function listFilesRecursive(dir: string, baseDir = dir): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listFilesRecursive(full, baseDir));
    else files.push(path.relative(baseDir, full).split(path.sep).join('/'));
  }
  return files.sort();
}
