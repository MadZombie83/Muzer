import { openDemo, test, expect } from './fixtures';

test('Help, About and Legal pages open from the home screen and workspace sidebar', async ({ page, app }) => {
  await page.goto(app.baseURL);
  await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();

  const homeLinks = page.getByRole('navigation', { name: 'Help and legal' });
  const homeHelpButton = homeLinks.getByRole('button', { name: 'Help' });
  await homeHelpButton.click();
  await expect(page.getByRole('dialog', { name: 'Muzer Help' })).toBeVisible();
  await expect(page.locator('.app-shell')).toHaveAttribute('inert', '');
  await expect(page.getByRole('button', { name: 'Back to Muzer' })).toBeFocused();
  await expect(page.getByRole('heading', { level: 1, name: 'How can Muzer help?' })).toBeVisible();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.locator('#info-help-search')).toBeVisible();
  await page.locator('#info-help-search').fill('M4P');
  await expect(page.getByRole('heading', { name: 'Convert formats and M4P files' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tape Studio', exact: true })).toHaveCount(0);
  await page.locator('#info-help-search').fill('no-such-topic-xyz');
  await expect(page.getByText('No help topics match that search.')).toBeVisible();

  await page.getByRole('navigation', { name: 'Information sections' }).getByRole('button', { name: 'About' }).click();
  await expect(page.getByRole('dialog', { name: 'About Muzer' })).toBeVisible();
  await expect(page.getByText('Version 2.0.0').first()).toBeVisible();
  await expect(page.getByText('Chezburber Studios').first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Latest release/ })).toHaveAttribute('href', 'https://github.com/MadZombie83/Muzer/releases/latest');

  await page.getByRole('navigation', { name: 'Information sections' }).getByRole('button', { name: 'Legal' }).click();
  await expect(page.getByRole('dialog', { name: 'Muzer Legal' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Legal' })).toBeVisible();
  await expect(page.getByText('source-available proprietary software').first()).toBeVisible();
  await expect(page.getByText('Muzer Source-Available Proprietary License, version 1.0')).toBeVisible();
  await expect(page.locator('details').filter({ hasText: 'Privacy policy — full text' })).toContainText('Muzer privacy');
  await expect(page.getByRole('link', { name: /Third-party notices/ })).toHaveAttribute('href', '/legal-files/THIRD-PARTY-NOTICES.txt');

  await page.getByRole('button', { name: 'Back to Muzer' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.app-shell')).not.toHaveAttribute('inert', '');
  await expect(homeHelpButton).toBeFocused();
  await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();

  await page.getByRole('button', { name: /Try the demo library/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible({ timeout: 30_000 });
  const sidebarLinks = page.getByRole('navigation', { name: 'Help and legal' });
  await sidebarLinks.getByRole('button', { name: 'Legal' }).click();
  await expect(page.getByRole('dialog', { name: 'Muzer Legal' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible();
});

test('Help page opens directly from /help and Back returns to the app', async ({ page, app }) => {
  await page.goto(`${app.baseURL}/help`);
  await expect(page.getByRole('dialog', { name: 'Muzer Help' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'How can Muzer help?' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Muzer' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: /Give every song/ })).toBeVisible();
});

test('workspace Help page keeps the scanned library', async ({ page, app }) => {
  await openDemo(page, app);
  await page.getByRole('navigation', { name: 'Help and legal' }).getByRole('button', { name: 'Help' }).click();
  await expect(page.getByRole('dialog', { name: 'Muzer Help' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { level: 1, name: 'Your collection, at a glance.' })).toBeVisible();
  await expect(page.locator('.sidebar__folder-name')).toHaveText('demo-library');
});
