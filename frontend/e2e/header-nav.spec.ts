import { test, expect, type Page } from '@playwright/test';

// FP-06.02 header + profile menu, FP-06.03 Monograph only, FP-06.06 rail project layer (demo mode).
async function seed(page: Page, extra: Record<string, string> = {}) {
  await page.addInitScript((x) => {
    localStorage.setItem('kanban_mock_session', JSON.stringify({ user: { id: 'e2e-user', email: 'e2e@clearspace.test', user_metadata: { display_name: 'E2E Tester' } }, access_token: 'mock-jwt-token-e2e-user' }));
    localStorage.setItem('kanban_mock_profiles', JSON.stringify([{ id: 'e2e-user', email: 'e2e@clearspace.test', display_name: 'E2E Tester', created_at: new Date().toISOString() }]));
    if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); }
  }, extra);
}

test('header: no appearance or style switch in the bar; the account menu is keyboard operable', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default');
  const bar = page.locator('header.app-navbar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-testid^="style-"], .navbar-appearance')).toHaveCount(0);
  await expect(bar.getByTestId('open-global-search-btn')).toBeVisible();
  const btn = page.getByTestId('navbar-avatar-btn');
  await expect(btn).toHaveAttribute('aria-haspopup', 'menu');
  await btn.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Účet a nastavení' });
  await expect(menu).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menuitem', { name: 'Propojené účty' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Odhlásit se' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Propojené účty' })).toBeFocused();   // wraps
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(btn).toBeFocused();
  // outside click closes
  await btn.click();
  await expect(menu).toBeVisible();
  await page.mouse.click(10, 600);
  await expect(menu).toBeHidden();
  // every link of the menu lands on an existing page (no dead ends)
  await btn.click();
  for (const name of ['Propojené účty', 'Předvolby oznámení']) {
    const href = await page.getByRole('menuitem', { name }).getAttribute('href');
    expect((await page.request.get(href!)).status(), name).toBe(200);
  }
});

test('appearance: Light by default, the choice in the menu persists; Monograph is enforced even with a stored Classic', async ({ page }) => {
  await seed(page, { 'clearspace-style': 'existing' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/projects/project-default');
  await expect(page.locator('html')).toHaveAttribute('data-style', 'monograph');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');      // nothing saved -> Light, not the system's dark
  expect(await page.evaluate(() => localStorage.getItem('clearspace-style'))).toBeNull();
  await page.getByTestId('navbar-avatar-btn').click();
  await expect(page.getByRole('menuitemradio', { name: 'Světlý' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: 'Tmavý' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('navbar-avatar-btn').click();
  await page.getByRole('menuitemradio', { name: 'Podle systému' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');      // system = dark here
  expect(await page.evaluate(() => localStorage.getItem('clearspace-theme'))).toBe('system');
});

test('rail project layer: Porady and Intel act on the project; from other pages on the last opened one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto('/projects/project-default');
  const layer = page.getByTestId('rail-project-layer');
  await expect(layer).toHaveAttribute('aria-label', 'Tento projekt');
  await expect(page.getByTestId('rail-meetings')).toHaveAttribute('href', '/projects/project-default/meetings');
  await page.getByTestId('rail-intelligence').click();
  await expect(page.getByTestId('project-intelligence-drawer')).toBeVisible();
  await page.goto('/team');
  await expect(page.getByTestId('rail-project-layer')).toHaveAttribute('aria-label', 'Naposledy otevřený projekt');
  await page.getByTestId('rail-intelligence').click();
  await expect(page).toHaveURL(/\/projects\/project-default$/);
  await expect(page.getByTestId('project-intelligence-drawer')).toBeVisible();
});

test('phone: bar fits, menu reachable, no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await seed(page);
  await page.goto('/projects/project-default');
  await expect(page.getByTestId('navbar-burger')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByTestId('navbar-burger').click();
  await expect(page.getByTestId('mobile-menu-notify-prefs')).toBeVisible();
});
