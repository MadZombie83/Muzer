import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures';
import { launchLocalApp } from './localApp';

async function addCdAndVinylCaptures(musicDir: string): Promise<void> {
  await fs.mkdir(path.join(musicDir, 'CDs'), { recursive: true });
  await fs.mkdir(path.join(musicDir, 'Vinyl'), { recursive: true });
  await fs.copyFile(
    path.join(musicDir, 'Tapes', 'Tape 1 - Side A.mp3'),
    path.join(musicDir, 'CDs', 'CD 1 - Live Mix.mp3'),
  );
  await fs.copyFile(
    path.join(musicDir, 'Tapes', 'Tape 2 - Side A.mp3'),
    path.join(musicDir, 'Vinyl', 'Record 1 - Side A.mp3'),
  );
}

test('CDs and Vinyl / Records open in their own studios and the top menu stays inside the window', async ({ page }) => {
  const app = await launchLocalApp();
  try {
    await addCdAndVinylCaptures(app.musicDir);
    await page.goto(app.baseURL);
    await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
    await page.getByLabel('Folder path on this computer').fill(app.musicDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });

    const nav = page.getByRole('navigation', { name: 'Workspace sections' });
    await expect(nav.getByRole('button', { name: /^Tapes\b/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /^CDs\b/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /^Vinyl \/ Records\b/ })).toBeVisible();

    await nav.getByRole('button', { name: /^CDs\b/ }).click();
    await expect(page.locator('.tape-view .eyebrow').first()).toHaveText('CD Studio');
    await expect(page.getByRole('heading', { level: 1, name: 'Turn CD captures into songs.' })).toBeVisible();
    await expect(page.locator('.tape-list')).toContainText('CD recordings');
    await expect(page.locator('.tape-list')).toContainText('CD 1 - Live Mix.mp3');
    await expect(page.locator('.tape-detective')).toContainText('Found 4 songs', { timeout: 30_000 });
    await expect(page.getByText('Songs on this CD', { exact: true })).toBeVisible();
    await expect(page.getByText('Also keep the full CD capture as one file', { exact: true })).toBeVisible();

    await nav.getByRole('button', { name: /^Vinyl \/ Records\b/ }).click();
    await expect(page.locator('.tape-view .eyebrow').first()).toHaveText('Vinyl & Records Studio');
    await expect(page.getByRole('heading', { level: 1, name: 'Turn vinyl and records into songs.' })).toBeVisible();
    await expect(page.locator('.tape-list')).toContainText('Vinyl & record recordings');
    await expect(page.locator('.tape-list')).toContainText('Record 1 - Side A.mp3');
    await expect(page.locator('.tape-detective')).toContainText('Found 3 songs', { timeout: 30_000 });
    await expect(page.getByText('Also keep the full record side as one file', { exact: true })).toBeVisible();

    // At tablet widths the workspace sidebar becomes a top menu. Every item must wrap inside the viewport.
    for (const width of [1024, 800, 600, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => page.evaluate(() => {
        const navItems = Array.from(document.querySelectorAll<HTMLElement>('.sidebar__nav .nav-item'));
        const menu = document.querySelector<HTMLElement>('.sidebar__nav');
        if (!menu || navItems.length === 0) return 'missing menu';
        const menuBox = menu.getBoundingClientRect();
        const clippedHorizontally = navItems.filter((item) => {
          const box = item.getBoundingClientRect();
          return box.left < -0.5 || box.right > window.innerWidth + 0.5;
        }).length;
        const clippedVertically = navItems.filter((item) => {
          const box = item.getBoundingClientRect();
          return box.top < -0.5 || box.bottom > window.innerHeight + 0.5;
        }).length;
        const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
        return clippedHorizontally || clippedVertically || overflow || menu.scrollWidth > menu.clientWidth + 1
          ? `clipped at ${width}: ${clippedHorizontally} horizontal, ${clippedVertically} vertical, overflow=${overflow}, menu=${menu.scrollWidth}/${menu.clientWidth}, box=${menuBox.width}`
          : 'ok';
      })).toBe('ok');
    }
  } finally {
    await app.stop();
  }
});

test('Help finds the new CD and Vinyl / Records topics', async ({ page, app }) => {
  await page.goto(`${app.baseURL}/help`);
  await expect(page.getByRole('dialog', { name: 'Muzer Help' })).toBeVisible();

  const search = page.locator('#info-help-search');
  await search.fill('vinyl');
  await expect(page.getByRole('heading', { name: 'Vinyl / Records Studio', exact: true })).toBeVisible();
  await expect(page.getByText(/Files or folders with vinyl, LP, record 1/)).toBeVisible();

  await search.fill('compact disc');
  await expect(page.getByRole('heading', { name: 'CD Studio', exact: true })).toBeVisible();
  await expect(page.getByText(/CD Studio handles long CD captures/)).toBeVisible();

  // The Information tabs must also wrap and stay inside a narrow window.
  await page.setViewportSize({ width: 320, height: 720 });
  const clipped = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('.info-tabs .info-tab'));
    return tabs.filter((tab) => {
      const box = tab.getBoundingClientRect();
      return box.left < -0.5 || box.right > window.innerWidth + 0.5 || box.top < -0.5;
    }).length;
  });
  expect(clipped).toBe(0);
});
