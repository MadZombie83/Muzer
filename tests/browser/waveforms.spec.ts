import fs from 'node:fs/promises';
import path from 'node:path';
import * as musicMetadata from 'music-metadata';
import { test, expect, goTo, openDemo } from './fixtures';

// music-metadata exports updateFile at runtime, but its package exports map hides it from TypeScript.
const updateFile = (musicMetadata as unknown as {
  updateFile: (filePath: string, patch: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
}).updateFile;

test('Waveforms checks only the selected songs and draws both waveforms', async ({ page, app }) => {
  await openDemo(page, app);
  await goTo(page, 'Waveforms');

  await expect(page.getByRole('heading', { level: 1, name: 'Spot the same song, even in another format.' })).toBeVisible();
  await expect(page.getByText('No comparison yet')).toBeVisible();

  const protectedTrack = page.locator('.waves-track', { hasText: 'iTunes/Sam Cooke - Portrait of a Legend/02 - You Send Me.m4p' });
  await expect(protectedTrack.locator('.waves-track__status')).toContainText('Protected M4P');

  const original = page.locator('.waves-track', { hasText: 'Jazz Favorites/01 - Take Five.mp3' });
  const copy = page.locator('.waves-track', { hasText: 'Jazz Favorites - Copy (1)/01 - Take Five.mp3' });
  await original.click();
  await copy.click();
  await expect(page.getByText('2 songs selected in the list')).toBeVisible();
  const checkSelected = page.getByRole('button', { name: 'Check selected (2)' });
  await expect(checkSelected).toBeEnabled();
  await checkSelected.click();

  await expect(page.getByRole('heading', { name: '1 audio match found' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('img', { name: 'Waveform for Take Five', exact: true })).toHaveCount(2);
  const verdict = page.locator('.waves-verdict');
  await expect(verdict).toContainText('Identical files and audio');
  await expect(verdict).toContainText('byte-for-byte identical');
  await expect(page.locator('.waves-section__head .count-pill')).toHaveText('2 of 27 checked');
  await expect(original.locator('.waves-track__status')).toContainText('Audio match 1');
  await expect(copy.locator('.waves-track__status')).toContainText('Audio match 1');
  await expect(page.locator('.waves-failed')).toHaveCount(0);
});

test('Waveforms recognises a remaster by sound even though its audio samples differ', async ({ page, app }) => {
  await openDemo(page, app);
  await goTo(page, 'Waveforms');

  const original = page.locator('.waves-track', { hasText: 'Jazz Favorites/01 - Take Five.mp3' });
  const remastered = page.locator('.waves-track', { hasText: 'Unsorted/Take Five (Remastered).mp3' });
  await original.click();
  await remastered.click();
  await page.getByRole('button', { name: 'Check selected (2)' }).click();

  const verdict = page.locator('.waves-verdict');
  await expect(verdict).toContainText('Same recording • audio differs', { timeout: 30_000 });
  await expect(verdict).toContainText('sound recognition matched the same recording');
  await expect(page.getByRole('heading', { name: '1 acoustic match found' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Waveform for Take Five', exact: true })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Waveform for Take Five (Remastered)', exact: true })).toHaveCount(1);
  await expect(remastered.locator('.waves-track__status')).toContainText('Acoustic match 1');

  const acousticCard = page.locator('article.wave-sound', { hasText: 'Take Five (Remastered).mp3' });
  await expect(acousticCard).toContainText('3 files matched by sound');
  await expect(acousticCard).toContainText('Same recording · different audio');
  await acousticCard.getByRole('button', { name: 'Keep only this copy' }).last().click();
  await expect(acousticCard.locator('.wave-match__decision')).toContainText('Keeping only “Take Five (Remastered)”.');
  await expect(verdict.getByRole('button', { name: 'Keeping B' })).toBeDisabled();
  await expect(verdict.getByRole('button', { name: 'Keep only A' })).toBeEnabled();
  await expect(acousticCard.getByRole('button', { name: 'Reset group' })).toBeVisible();

  // The decoded result also reuses the cached sound of the original's byte-identical copy.
  const copyCard = page.locator('article.wave-match', { hasText: 'Jazz Favorites - Copy (1)/01 - Take Five.mp3' });
  await expect(copyCard).toContainText('2 files with identical audio');
  await expect(copyCard).not.toContainText('Remastered');
});

test('Waveforms shows exact audio with different file bytes and lets both side-by-side copies be kept', async ({ page, app }) => {
  const source = path.join(app.root, 'demo-library', 'Jazz Favorites', '01 - Take Five.mp3');
  const retagged = path.join(app.root, 'demo-library', 'Unsorted', 'Take Five (retagged).mp3');
  await fs.copyFile(source, retagged);
  await updateFile(
    retagged,
    { title: 'Take Five (retagged)', artists: ['Dave Brubeck'] },
    { id3Version: 3, replaceId3: true, padding: 4096 },
  );

  await openDemo(page, app);
  await goTo(page, 'Waveforms');

  const original = page.locator('.waves-track', { hasText: 'Jazz Favorites/01 - Take Five.mp3' });
  const retaggedTrack = page.locator('.waves-track', { hasText: 'Unsorted/Take Five (retagged).mp3' });
  await original.click();
  await retaggedTrack.click();
  await page.getByRole('button', { name: 'Check selected (2)' }).click();

  await expect(page.getByRole('heading', { name: '1 audio match found' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('img', { name: 'Waveform for Take Five', exact: true })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Waveform for Take Five (retagged)', exact: true })).toHaveCount(1);

  const verdict = page.locator('.waves-verdict');
  await expect(verdict).toContainText('Exact audio • file bytes differ');
  await expect(verdict).toContainText('Only the container, format or tags differ');
  const keepA = verdict.getByRole('button', { name: 'Keep only A' });
  const keepB = verdict.getByRole('button', { name: 'Keep only B' });
  await expect(keepA).toBeVisible();
  await expect(keepB).toBeVisible();

  await keepA.click();
  await expect(verdict.getByRole('button', { name: 'Keeping A' })).toBeDisabled();
  await expect(keepB).toBeEnabled();
  const decision = page.locator('.wave-match__decision');
  await expect(decision).toContainText('Keeping only “Take Five”.');

  await keepB.click();
  await expect(verdict.getByRole('button', { name: 'Keeping B' })).toBeDisabled();
  await expect(verdict.getByRole('button', { name: 'Keep only A' })).toBeEnabled();
  await expect(decision).toContainText('Keeping only “Take Five (retagged)”.');
  await expect(page.locator('article.wave-match')).toContainText('2 different file versions');
});

test('Waveforms checks all audio, reports protected M4P, and syncs its keeper with Duplicates', async ({ page, app }) => {
  await openDemo(page, app);
  await goTo(page, 'Waveforms');
  await page.getByRole('button', { name: 'Check all audio' }).click();

  await expect(page.getByRole('heading', { name: '9 audio matches found' })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.waves-notice')).toContainText('1 audio file could not be checked. See the note under the matches.');
  await expect(page.locator('.waves-section__head .count-pill')).toHaveText('26 of 27 checked');
  await expect(page.locator('article.wave-match')).toHaveCount(9);
  await expect(page.getByRole('heading', { name: '2 acoustic matches found' })).toBeVisible();
  await expect(page.locator('article.wave-sound')).toHaveCount(2);
  await expect(page.locator('article.wave-sound', { hasText: 'Take Five (Remastered).mp3' })).toContainText('3 files matched by sound');
  await expect(page.locator('article.wave-sound', { hasText: 'iTunes/Sam Cooke - Portrait of a Legend/01 - Mona Lisa.m4p' })).toContainText('3 files matched by sound');

  const failed = page.locator('.waves-failed');
  await expect(failed).toContainText('1 file could not be checked');
  await expect(failed).toContainText('iTunes/Sam Cooke - Portrait of a Legend/02 - You Send Me.m4p');
  await expect(failed).toContainText('DRM-protected M4P. Use a DRM-free copy for conversion.');

  const protectedTrack = page.locator('.waves-track', { hasText: 'iTunes/Sam Cooke - Portrait of a Legend/02 - You Send Me.m4p' });
  await expect(protectedTrack.locator('.waves-track__status')).toContainText('Could not check');
  await expect(protectedTrack.locator('.waves-track__status .badge')).toHaveAttribute('title', /DRM-protected M4P/);

  const takeCard = page.locator('article.wave-match', { hasText: 'Jazz Favorites/01 - Take Five.mp3' });
  await expect(takeCard).toHaveCount(1);
  await expect(takeCard).toContainText('2 files with identical audio');
  await takeCard.getByRole('button', { name: 'Compare' }).click();
  await expect(page.getByRole('img', { name: 'Waveform for Take Five' })).toHaveCount(2);
  await expect(page.locator('.waves-verdict')).toContainText('Identical files and audio');

  const originalMember = takeCard.locator('.wave-match__item', { hasText: 'Jazz Favorites/01 - Take Five.mp3' });
  const copyMember = takeCard.locator('.wave-match__item', { hasText: 'Jazz Favorites - Copy (1)/01 - Take Five.mp3' });
  await originalMember.getByRole('button', { name: 'Keep only this copy' }).click();
  await expect(takeCard.locator('.wave-match__decision')).toContainText('Keeping only “Take Five”.');
  await expect(originalMember).toContainText('Kept');
  await expect(copyMember).toContainText('Left out');
  await expect(takeCard.getByRole('button', { name: 'Reset group' })).toBeVisible();

  await goTo(page, 'Duplicates');
  const activeNote = page.locator('.dup-audio-active');
  await expect(activeNote).toContainText('1 Waveforms match decided.');
  await expect(activeNote).toContainText('1 song is kept out by Waveforms choices.');

  const takeGroup = page.getByRole('radiogroup', { name: 'Choose which copy of Take Five to keep' });
  const originalOption = takeGroup.locator('.copy-option', {
    has: page.locator('.copy-option__file[title="Jazz Favorites/01 - Take Five.mp3"]'),
  });
  const copyOption = takeGroup.locator('.copy-option', {
    has: page.locator('.copy-option__file[title="Jazz Favorites - Copy (1)/01 - Take Five.mp3"]'),
  });
  await expect(originalOption.getByRole('radio')).toBeChecked();
  await expect(copyOption.getByRole('radio')).not.toBeChecked();
  await expect(originalOption.getByText('Keeping', { exact: true })).toBeVisible();

  // Changing the exact-copy pick clears the decoded-audio choice it touches.
  await copyOption.click();
  await expect(copyOption.getByRole('radio')).toBeChecked();
  await expect(activeNote).toHaveCount(0);

  await goTo(page, 'Waveforms');
  await expect(page.getByRole('heading', { name: '9 audio matches found' })).toBeVisible();
  await expect(page.locator('article.wave-match.is-decided')).toHaveCount(0);
  const takeCardAgain = page.locator('article.wave-match', { hasText: 'Jazz Favorites/01 - Take Five.mp3' });
  await expect(takeCardAgain.getByRole('button', { name: 'Reset group' })).toHaveCount(0);

  await takeCardAgain.locator('.wave-match__item', { hasText: 'Jazz Favorites/01 - Take Five.mp3' })
    .getByRole('button', { name: 'Keep only this copy' })
    .click();
  await expect(takeCardAgain.getByRole('button', { name: 'Reset group' })).toBeVisible();
  await takeCardAgain.getByRole('button', { name: 'Reset group' }).click();
  await expect(takeCardAgain.getByRole('button', { name: 'Reset group' })).toHaveCount(0);
  await expect(takeCardAgain).not.toHaveClass(/is-decided/);
});
