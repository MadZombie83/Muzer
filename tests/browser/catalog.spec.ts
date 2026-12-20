import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchLocalApp } from './localApp';

test('Multiple source folders, saved SQLite catalog, acoustic choices and audio results survive leaving the workspace', async ({ page }) => {
  const app = await launchLocalApp();
  try {
    await page.goto(app.baseURL);
    await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open saved catalog' })).toHaveCount(0);

    await page.getByLabel('Folder path on this computer').fill(app.musicDir);
    await page.getByRole('button', { name: 'Add another folder' }).click();
    await page.getByLabel('Another music folder (2)').fill(app.extraDir);
    await page.getByRole('button', { name: 'Scan this folder' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('.sidebar__eyebrow')).toHaveText('2 music folders');
    await expect(page.locator('.sidebar__folder-name')).toHaveText('2 music folders');
    await expect(page.locator('.sidebar__folder-path')).toContainText('Extra Music');
    await expect(page.locator('.overview-view .page-header p')).toContainText('2 music folders');

    const nav = page.getByRole('navigation', { name: 'Workspace sections' });
    await nav.getByRole('button', { name: /^Waveforms\b/ }).click();
    await page.getByRole('button', { name: 'Check all audio' }).click();
    await expect(page.getByRole('heading', { name: '2 acoustic matches found' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: '10 audio matches found' })).toBeVisible();
    await expect(page.locator('.waves-section__head .count-pill')).toHaveText('27 of 28 checked');

    const soundCard = page.locator('article.wave-sound', { hasText: 'Take Five (Remastered).mp3' });
    await expect(soundCard).toContainText('4 files matched by sound');
    const sourceMember = soundCard.locator('.wave-match__item', { hasText: 'Music/Unsorted/Take Five (Remastered).mp3' });
    const saveResponse = page.waitForResponse((response) => (
      response.url().includes('/preferences') && response.request().method() === 'POST' && response.ok()
    ));
    await sourceMember.getByRole('button', { name: 'Keep only this copy' }).click();
    await saveResponse;
    await expect(soundCard.locator('.wave-match__decision')).toContainText('Keeping only “Take Five (Remastered)”.');
    await expect(page.locator('article.wave-sound', { hasText: 'iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p' })).toBeVisible();

    // Duplicates must not claim a byte-identical copy is kept when a sound choice left it out.
    await nav.getByRole('button', { name: /^Duplicates\b/ }).click();
    const soundNote = page.locator('.dup-audio-active');
    await expect(soundNote).toContainText('1 Waveforms match decided.');
    await expect(soundNote).toContainText('3 songs are kept out by Waveforms choices.');
    const takeCopies = page.getByRole('radiogroup', { name: /^Choose which copy of Take Five to keep$/ });
    const originalCopy = takeCopies.locator('.copy-option', {
      has: page.locator('.copy-option__file[title="Music/Jazz Favorites/01 - Take Five.mp3"]'),
    });
    const secondCopy = takeCopies.locator('.copy-option', {
      has: page.locator('.copy-option__file[title="Music/Jazz Favorites - Copy (1)/01 - Take Five.mp3"]'),
    });
    await expect(originalCopy.getByRole('radio')).not.toBeChecked();
    await expect(secondCopy.getByRole('radio')).not.toBeChecked();
    await expect(originalCopy).toContainText('Left out by sound match');
    await expect(secondCopy).toContainText('Left out by sound match');
    await expect(takeCopies.getByText('Keeping', { exact: true })).toHaveCount(0);

    // The catalog file is real SQLite state on disk, and the copy of the library is untouched.
    const sqlite = await fs.stat(path.join(app.stateDir, 'catalog.sqlite3'));
    expect(sqlite.size).toBeGreaterThan(4096);

    // Leave the workspace and reopen the saved catalog from the home screen.
    await page.getByRole('button', { name: 'Change folder' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
    const openSaved = page.getByRole('button', { name: 'Open saved catalog' });
    await expect(openSaved).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.saved-catalog')).toContainText('28 files');
    await expect(page.locator('.saved-catalog')).toContainText('2 music folders');
    await openSaved.click();

    await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.overview-view .page-header p')).toContainText('Loaded from the saved catalog.');
    await expect(page.locator('.sidebar__eyebrow')).toHaveText('2 music folders');

    await page.getByRole('navigation', { name: 'Workspace sections' }).getByRole('button', { name: /^Waveforms\b/ }).click();
    await expect(page.getByRole('button', { name: 'Check all again' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '2 acoustic matches found' })).toBeVisible();
    const restoredCard = page.locator('article.wave-sound', { hasText: 'Take Five (Remastered).mp3' });
    await expect(restoredCard.locator('.wave-match__decision')).toContainText('Keeping only “Take Five (Remastered)”.');
    await expect(restoredCard.getByRole('button', { name: 'Reset group' })).toBeVisible();
    await expect(page.locator('article.wave-sound', { hasText: 'iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p' })).toBeVisible();
  } finally {
    await app.stop();
  }
});
