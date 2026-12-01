import { test, expect, type Page } from '@playwright/test';

// FP-06.02 header + profile menu, FP-06.03 Monograph only, V1.2 FP-08/09/10/12/13 navigation, overview, calendar (demo mode).
async function seed(page: Page, extra: Record<string, string> = {}) {
  await page.addInitScript((x) => {
    localStorage.setItem('kanban_mock_session', JSON.stringify({ user: { id: 'e2e-user', email: 'e2e@clearspace.test', user_metadata: { display_name: 'E2E Tester' } }, access_token: 'mock-jwt-token-e2e-user' }));
    localStorage.setItem('kanban_mock_profiles', JSON.stringify([{ id: 'e2e-user', email: 'e2e@clearspace.test', display_name: 'E2E Tester', created_at: new Date().toISOString() }]));
    if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); }
  }, extra);
}

test('header: no appearance or style switch in the bar; the account menu is keyboard operable', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default?view=board');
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
  await page.goto('/projects/project-default?view=board');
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

test('V1.2 rail: exactly 01 Projekty · 02 Board · 03 Kalendář · 04 Tým, utilities at the bottom; Porady and Intelligence stay in the project', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto('/team');
  const rail = page.getByRole('navigation', { name: 'Hlavní navigace' });
  await expect(rail.locator('a.mg-tab')).toHaveText(['01Projekty', '02Board', '03Kalendář', '04Tým']);
  await expect(rail.locator('a.mg-tab[aria-current="page"]')).toHaveText('04Tým');
  await expect(page.getByTestId('rail-project-layer')).toHaveCount(0);
  await expect(rail.getByText('AI Studio')).toHaveCount(0);
  // utilities: Vzhled uses the same appearance state as the account menu; O aplikaci is the public About page
  const util = page.getByRole('group', { name: 'Nástroje' });
  await util.getByTestId('util-appearance').click();
  await page.getByTestId('appearance-palette-flow').click();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  await page.getByTestId('appearance-theme-dark').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('appearance-popover')).toHaveCount(0);
  await expect(util.getByTestId('util-appearance')).toBeFocused();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  expect((await page.request.get((await util.getByTestId('util-about').getAttribute('href'))!)).status()).toBe(200);
  // project: Přehled is the initial view without a stored choice; tabs in the approved order; Porady + Intelligence reachable
  await page.evaluate(() => localStorage.removeItem('board_view_mode'));
  await page.goto('/projects/project-default');
  await expect(page.locator('.view-switch-btn')).toHaveText(['Přehled', 'Board', 'Kalendář', 'Porady']);
  await expect(page.getByTestId('view-switch-dashboard')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('view-switch-meetings')).toHaveAttribute('href', '/projects/project-default/meetings');
  await page.getByTestId('project-intelligence-btn').click();
  await expect(page.getByTestId('project-intelligence-drawer')).toBeVisible();
  // 02 Board from another page reopens the last project's BOARD
  await page.goto('/team');
  await rail.getByTestId('navbar-board-link').click();
  await expect(page).toHaveURL(/\/projects\/project-default$/);
  await expect(page.getByTestId('view-switch-board')).toHaveAttribute('aria-pressed', 'true');
  // a remembered project that no longer exists is forgotten: Board lands on the overview
  await page.evaluate(() => localStorage.setItem('last_opened_project_id', 'project-deleted-meanwhile'));
  await page.goto('/team');
  await rail.getByTestId('navbar-board-link').click();
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => localStorage.getItem('last_opened_project_id'))).toBeNull();
  // 03 Kalendář = the global calendar
  await rail.getByTestId('navbar-calendar-link').click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByTestId('global-calendar')).toBeVisible();
});

test('V1.2 project overview: list by default, tiles on request (remembered), search survives the switch', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.getByTestId('project-list')).toBeVisible();
  await expect(page.getByTestId('projects-view-list')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('project-search').fill('mvp');
  await page.getByTestId('projects-view-tiles').click();
  await expect(page.getByTestId('project-list')).toHaveCount(0);
  await expect(page.getByTestId('project-search')).toHaveValue('mvp');
  await page.reload();
  await expect(page.getByTestId('projects-view-tiles')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('project-search').fill('neexistuje');
  await expect(page.getByText('Nic neodpovídá')).toBeVisible();
});

test('V1.2 global calendar (demo data): month / week / list, project filter, a task opens in its project', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto('/calendar');
  await expect(page.getByTestId('global-calendar')).toBeVisible();
  // the demo board's deadlines are in July 2026: page back/forward to that month
  for (let i = 0; i < 24 && !(await page.locator('.calendar-month-title').innerText()).toLowerCase().includes('červenec 2026'); i++) {
    const t = (await page.locator('.calendar-month-title').innerText()).toLowerCase();
    await page.getByTestId(/2027|2028/.test(t) || /srpen|září|říjen|listopad|prosinec/.test(t) ? 'gc-prev' : 'gc-next').click();
  }
  const chips = page.locator('.gc-chip--task:not(.gc-chip--legend)');
  await expect(chips.first()).toBeVisible();
  const n = await chips.count();
  await page.getByTestId('gc-kind-task').uncheck();
  await expect(chips).toHaveCount(0);
  await page.getByTestId('gc-kind-task').check();
  await expect(chips).toHaveCount(n);
  await page.getByTestId('gc-view-agenda').click();
  await expect(page.getByTestId('gc-agenda')).toBeVisible();
  await chips.first().click();
  await expect(page.getByTestId('gc-event-dialog')).toBeVisible();
  await page.getByTestId('gc-open-task').click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('view-switch-board')).toHaveAttribute('aria-pressed', 'true');
});

test('phone: bar fits, menu reachable, no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await seed(page);
  await page.goto('/projects/project-default?view=board');
  await expect(page.getByTestId('navbar-burger')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByTestId('navbar-burger').click();
  await expect(page.getByTestId('mobile-menu-notify-prefs')).toBeVisible();
  await expect(page.getByTestId('mobile-menu-about')).toHaveAttribute('href', '/about');
  await page.getByTestId('mobile-menu-close').click();
  // the same four sections in the bottom bar (no assistant button in demo mode: AI needs a real account)
  await expect(page.getByRole('navigation', { name: 'Hlavní navigace (mobil)' }).locator('a')).toHaveText(['01Projekty', '02Board', '03Kalendář', '04Tým']);
});

test('palette (FINAL POLISH 1.1): Original by default, Flow chosen in the account menu with a swatch, independent of the theme, survives reload and sign-out / sign-in', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default?view=board');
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
  await page.goto('/projects/project-default?view=board');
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
