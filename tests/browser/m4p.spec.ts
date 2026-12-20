import { test, expect, goTo, openDemo } from './fixtures';

test('M4P files are marked in the Library and handled safely in Convert', async ({ page, app }) => {
  await openDemo(page, app);
  await goTo(page, 'Library');

  const monaRow = page.getByRole('row', { name: /^Mona Lisa\./ });
  const sendRow = page.getByRole('row', { name: /^You Send Me\./ });
  await expect(monaRow).toBeVisible();
  await expect(sendRow).toBeVisible();
  await expect(monaRow.getByText('M4P · DRM-free', { exact: true })).toBeVisible();
  const protectedBadge = sendRow.getByText('Protected M4P', { exact: true });
  await expect(protectedBadge).toBeVisible();
  await expect(protectedBadge).toHaveAttribute('title', 'DRM-protected M4P. Use a DRM-free copy for conversion.');

  await goTo(page, 'Convert');
  await expect(page.getByRole('heading', { level: 1, name: 'Change the format. Keep the songs.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'M4P files in this folder' })).toBeVisible();

  const m4pPanel = page.locator('.convert-drm');
  await expect(m4pPanel).toContainText('1 DRM-free file');
  await expect(m4pPanel).toContainText('1 protected file');
  await expect(m4pPanel).toContainText('DRM-free · ready to convert');
  await expect(m4pPanel).toContainText('DRM-protected · cannot convert');

  const monaCheck = page.getByRole('checkbox', { name: 'Convert Mona Lisa' });
  const sendCheck = page.getByRole('checkbox', { name: 'Convert You Send Me (DRM-protected, unavailable)' });
  await expect(monaCheck).toBeChecked();
  await expect(monaCheck).toBeEnabled();
  await expect(sendCheck).toBeDisabled();
  await expect(sendCheck).not.toBeChecked();
  await expect(page.getByText('DRM-protected M4P. Use a DRM-free copy for conversion.', { exact: true })).toBeVisible();
  await expect(page.locator('.convert-step-head .count-pill')).toHaveText('1 selected');
  await expect(page.locator('.convert-footer__summary')).toContainText('1 song → MP3 · 320 kbps');

  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(monaCheck).not.toBeChecked();
  await expect(page.locator('.convert-step-head .count-pill')).toHaveText('0 selected');
  await expect(page.locator('.convert-footer .convert-start')).toBeDisabled();
  await expect(page.locator('.page-header .convert-start')).toBeDisabled();

  await page.getByRole('button', { name: 'Select DRM-free M4P (1)' }).click();
  await expect(monaCheck).toBeChecked();
  await expect(sendCheck).not.toBeChecked();
  await expect(page.locator('.convert-step-head .count-pill')).toHaveText('1 selected');
  await expect(page.locator('.convert-footer .convert-start')).toBeEnabled();
});
