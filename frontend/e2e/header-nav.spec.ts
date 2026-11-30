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

test('palette (FINAL POLISH 1.1): Original by default, Flow chosen in the account menu with a swatch, independent of the theme, survives reload and sign-out / sign-in', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default');
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/);
  await page.getByTestId('navbar-avatar-btn').click();
  await expect(page.getByRole('menuitemradio', { name: 'Monograph Original' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('menu-palette-flow').locator('.palette-swatch')).toBeVisible();
  await page.getByRole('menuitemradio', { name: 'Monograph Flow' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(244, 244, 243)');                                         // Flowcraft --bg (light)
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('Hledat karty...').focus();
  expect(await page.getByPlaceholder('Hledat karty...').evaluate((el) => getComputedStyle(el).outlineColor)).toBe('rgb(42, 79, 196)');   // focus = Flowcraft --wire
  await page.getByTestId('navbar-avatar-btn').click();
  await page.getByRole('menuitemradio', { name: 'Tmavý' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(8, 8, 8)');   // Flowcraft --bg (dark)
  // reload: no frame with the wrong palette -- the palette is applied by an inline script in <head>, before <body> is parsed
  const htmlText = await (await page.request.get('/projects/project-default')).text();
  const at = htmlText.indexOf("getItem('clearspace-palette')");
  expect(at).toBeGreaterThan(-1);
  expect(at).toBeLessThan(htmlText.indexOf('<body'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  // sign out and in again
  await page.getByTestId('navbar-avatar-btn').click();
  await page.getByRole('menuitem', { name: 'Odhlásit se' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.evaluate(() => localStorage.setItem('kanban_mock_session', JSON.stringify({ user: { id: 'e2e-user', email: 'e2e@clearspace.test', user_metadata: { display_name: 'E2E Tester' } }, access_token: 'mock-jwt-token-e2e-user' })));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // back to Original
  await page.getByTestId('navbar-avatar-btn').click();
  await page.getByRole('menuitemradio', { name: 'Monograph Original' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/);
});

test('motion (FINAL POLISH 1.1): menus and panels use transform/opacity only; reduced motion turns everything off', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default');
  await page.getByTestId('navbar-avatar-btn').click();
  const anim = await page.getByTestId('navbar-dropdown').evaluate((el) => { const s = getComputedStyle(el); return `${s.animationName} ${s.animationDuration}`; });
  expect(anim).toBe('mg-menu-in 0.16s');
  // the shared transition token no longer animates "all" (layout properties)
  const tb = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--transition-base'));
  expect(tb).not.toMatch(/\ball\b/);
  expect(tb).toContain('transform');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Escape');
  await page.getByTestId('navbar-avatar-btn').click();
  expect(await page.getByTestId('navbar-dropdown').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});
