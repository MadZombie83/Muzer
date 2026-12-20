import fs from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, goTo, listFilesRecursive, openDemo } from './fixtures';

const CONVERT_FILES = (ext: string) => [
  `Sam Cooke/Portrait of a Legend/01 - Mona Lisa.${ext}`,
  '_Muzer-convert-report.csv',
  '_Muzer-manifest.json',
];

async function expectReceipt(runCard: Locator, fileCount: number, expectedTexts: string[]): Promise<void> {
  const receipt = runCard.locator('details.history-run__files');
  await receipt.locator('summary').click();
  await expect(receipt).toContainText(`Receipt · ${fileCount} files with SHA-256 checksums`);
  for (const text of expectedTexts) await expect(receipt).toContainText(text);
}

async function openUndoPanel(page: Page, runCard: Locator): Promise<Locator> {
  await runCard.getByRole('button', { name: /^Undo/ }).click();
  const panel = page.locator('.history-undo');
  await expect(panel.getByRole('heading', { name: 'Move this run to recovery?' })).toBeVisible();
  await expect(panel).toContainText('In this preview, the run moves into the demo recovery folder.');
  return panel;
}

async function expectUndoFinished(page: Page, savedIn: string, exportsDir: string, expectedFiles: string[]): Promise<string> {
  const banner = page.locator('.history-banner');
  await expect(banner).toContainText('Moved to recovery. Nothing was deleted.');
  const recoveredTo = await banner.locator('code').innerText();
  expect(path.dirname(recoveredTo)).toBe(path.join(exportsDir, 'recovered'));
  expect(path.basename(recoveredTo)).toBe(path.basename(savedIn));

  const undoneCard = page.locator('article.history-run').first();
  await expect(undoneCard).toHaveClass(/is-undone/);
  await expect(undoneCard).toContainText('Moved to recovery');
  await expect(undoneCard).toContainText('Recovered to');
  await expect(undoneCard).toContainText(recoveredTo);
  await expect(undoneCard.getByRole('button', { name: /^Undo/ })).toHaveCount(0);

  await expect(fs.access(savedIn)).rejects.toThrow();
  expect(await listFilesRecursive(recoveredTo)).toEqual(expectedFiles);
  return recoveredTo;
}

test('Convert turns DRM-free M4P into FLAC, keeps the result across views, and History undo moves it to recovery', async ({ page, app }) => {
  await openDemo(page, app);

  await goTo(page, 'History');
  await expect(page.getByRole('heading', { level: 1, name: 'Every clean copy and conversion, with a way back.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No runs yet' })).toBeVisible();
  await expect(page.locator('.history-empty')).toContainText('Nothing logged yet.');

  await goTo(page, 'Convert');
  const monaCheck = page.getByRole('checkbox', { name: 'Convert Mona Lisa' });
  await expect(monaCheck).toBeChecked();
  const flacOption = page.locator('label.convert-format', { hasText: 'FLAC' });
  await flacOption.click();
  await expect(flacOption.getByRole('radio')).toBeChecked();
  await expect(page.locator('.convert-footer__summary')).toContainText('1 song → FLAC');

  // Hold the first status poll briefly so the test can leave the page while the job is still running.
  let delayed = false;
  await page.route('**/api/convert-jobs/*', async (route) => {
    if (!delayed) {
      delayed = true;
      await new Promise<void>((resolve) => setTimeout(resolve, 900));
    }
    await route.continue();
  });

  await page.locator('.convert-footer .convert-start').click();
  await expect(page.locator('.convert-progress')).toBeVisible();
  await expect(page.locator('.convert-progress')).toContainText('Encoding, writing tags and checking playback…');

  await goTo(page, 'Library');
  await expect(page.getByRole('heading', { level: 1, name: 'Every song, in one place.' })).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: 'Converted 1 song to FLAC.' })).toBeVisible({ timeout: 30_000 });

  await goTo(page, 'Convert');
  await page.unroute('**/api/convert-jobs/*');
  await expect(page.getByRole('heading', { name: '1 song converted to FLAC.' })).toBeVisible({ timeout: 30_000 });

  const success = page.locator('.convert-success');
  await expect(success).toContainText('Every new file was decoded again to check that it plays.');
  await expect(success.locator('.convert-results')).toContainText('Mona Lisa');
  await expect(success.locator('.convert-results')).toContainText('Sam Cooke/Portrait of a Legend/01 - Mona Lisa.flac');
  await expect(success.locator('.convert-results')).toContainText('Verified');
  await expect(success).toContainText('_Muzer-manifest.json');
  await expect(success).toContainText('_Muzer-convert-report.csv');

  const savedIn = await success.locator('.export-success__dest strong').innerText();
  expect(path.dirname(savedIn)).toBe(app.exportsDir);
  expect(path.basename(savedIn)).toMatch(/^converted-\d{8}-\d{6}/);
  expect(await listFilesRecursive(savedIn)).toEqual(CONVERT_FILES('flac'));

  await page.getByRole('button', { name: 'Convert more songs' }).click();
  await expect(page.getByRole('heading', { name: 'Choose songs' })).toBeVisible();
  await expect(page.locator('.convert-success')).toHaveCount(0);
  await expect(monaCheck).toBeChecked();

  await goTo(page, 'History');
  await expect(page.locator('article.history-run')).toHaveCount(1);
  const runCard = page.locator('article.history-run').first();
  await expect(runCard).toContainText('Conversion');
  await expect(runCard).toContainText('Completed');
  await expect(runCard).toContainText('1 song converted to FLAC');
  await expect(runCard).toContainText(savedIn);
  await expectReceipt(runCard, 3, CONVERT_FILES('flac'));

  const journal = page.locator('.history-activity');
  await expect(journal).toContainText('Converted 1 file to FLAC');
  await expect(journal).toContainText(savedIn);

  const undoPanel = await openUndoPanel(page, runCard);
  await undoPanel.getByRole('button', { name: 'Move to recovery' }).click();
  const recoveredTo = await expectUndoFinished(page, savedIn, app.exportsDir, CONVERT_FILES('flac'));
  await expect(journal).toContainText('Converted run moved to recovery');

  // History is persistent: reload the app, scan the demo again, and the undone run is still there.
  await openDemo(page, app);
  await goTo(page, 'History');
  const persistedCard = page.locator('article.history-run').first();
  await expect(persistedCard).toHaveClass(/is-undone/);
  await expect(persistedCard).toContainText('1 song converted to FLAC');
  await expect(persistedCard).toContainText(recoveredTo);
  await expect(page.locator('.history-activity')).toContainText('Converted run moved to recovery');
});

test('Convert can save a DRM-free M4P file in each supported format', async ({ page, app }) => {
  await openDemo(page, app);
  await goTo(page, 'Convert');
  const monaCheck = page.getByRole('checkbox', { name: 'Convert Mona Lisa' });

  const formats = [
    { label: 'MP3 · 320 kbps', ext: 'mp3' },
    { label: 'FLAC', ext: 'flac' },
    { label: 'WAV · 24-bit', ext: 'wav' },
    { label: 'M4A · AAC 256 kbps', ext: 'm4a' },
  ];

  for (const item of formats) {
    await expect(monaCheck).toBeChecked();
    const formatOption = page.locator('label.convert-format', { hasText: item.label });
    await formatOption.click();
    await expect(formatOption.getByRole('radio')).toBeChecked();
    await expect(page.locator('.convert-footer__summary')).toContainText(`1 song → ${item.label}`);

    await page.locator('.convert-footer .convert-start').click();
    await expect(page.getByRole('heading', { name: `1 song converted to ${item.label}.` })).toBeVisible({ timeout: 45_000 });
    const success = page.locator('.convert-success');
    await expect(success.locator('.convert-results')).toContainText('Mona Lisa');
    await expect(success.locator('.convert-results')).toContainText(`Sam Cooke/Portrait of a Legend/01 - Mona Lisa.${item.ext}`);
    await expect(success.locator('.convert-results')).toContainText('Verified');

    const savedIn = await success.locator('.export-success__dest strong').innerText();
    expect(path.dirname(savedIn)).toBe(app.exportsDir);
    expect(await listFilesRecursive(savedIn)).toEqual(CONVERT_FILES(item.ext));

    await page.getByRole('button', { name: 'Convert more songs' }).click();
    await expect(page.getByRole('heading', { name: 'Choose songs' })).toBeVisible();
    await expect(page.locator('.convert-success')).toHaveCount(0);
  }
});

test('Clean copy runs appear in History, refuse undo after a folder change, and undo cleanly', async ({ page, app }) => {
  await openDemo(page, app);
  await goTo(page, 'Export');
  await expect(page.getByRole('heading', { level: 1, name: 'Make a clean copy.' })).toBeVisible();

  const createButton = page.getByRole('button', { name: /Create clean copy/ });
  await expect(createButton).toContainText('18 songs');
  await createButton.click();
  await expect(page.getByRole('heading', { name: 'Your clean copy is ready.' })).toBeVisible({ timeout: 60_000 });

  const success = page.locator('.export-success');
  await expect(success.locator('.export-success__hero')).toContainText('18 songs copied into a tidy new library.');
  await expect(success).toContainText('_Muzer-report.csv');
  await expect(success).toContainText('_Muzer-manifest.json');

  const savedIn = await success.locator('.export-success__dest strong').innerText();
  expect(path.dirname(savedIn)).toBe(app.exportsDir);
  expect(path.basename(savedIn)).toMatch(/^clean-copy-\d{8}-\d{6}/);
  const exportedFiles = await listFilesRecursive(savedIn);
  expect(exportedFiles).toContain('_Muzer-report.csv');
  expect(exportedFiles).toContain('_Muzer-manifest.json');
  expect(exportedFiles).toContain('Sam Cooke/Portrait of a Legend/01 - Mona Lisa.m4p');
  expect(exportedFiles.filter((file) => /\.(mp3|m4p)$/.test(file))).toHaveLength(18);

  await success.getByRole('button', { name: /History & undo/ }).click();
  await expect(page.locator('article.history-run')).toHaveCount(1);
  const runCard = page.locator('article.history-run').first();
  await expect(runCard).toContainText('Clean copy');
  await expect(runCard).toContainText('Completed');
  await expect(runCard).toContainText('18 songs');
  await expect(runCard).toContainText(savedIn);
  await expectReceipt(runCard, 20, [
    '_Muzer-report.csv',
    '_Muzer-manifest.json',
    'Sam Cooke/Portrait of a Legend/01 - Mona Lisa.m4p',
  ]);

  const journal = page.locator('.history-activity');
  await expect(journal).toContainText('Clean copy saved: 18 files');
  await expect(journal).toContainText(savedIn);

  // An extra file must stop undo before anything moves, and the panel must show why.
  const undoPanel = await openUndoPanel(page, runCard);
  await fs.writeFile(path.join(savedIn, 'extra.txt'), 'not part of the receipt');
  await undoPanel.getByRole('button', { name: 'Move to recovery' }).click();
  await expect(undoPanel.getByRole('alert')).toContainText(/unexpected file extra\.txt/i);
  await expect(runCard).toContainText('Completed');
  await expect(page.locator('.history-banner')).toHaveCount(0);
  await fs.access(savedIn);

  // Removing the extra file lets the same undo request complete.
  await fs.rm(path.join(savedIn, 'extra.txt'));
  await undoPanel.getByRole('button', { name: 'Move to recovery' }).click();
  const recoveredTo = await expectUndoFinished(page, savedIn, app.exportsDir, exportedFiles);
  await expect(journal).toContainText('Clean copy run moved to recovery');
  await expect(journal).toContainText(recoveredTo);
});
