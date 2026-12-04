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
  await page.mouse.click(640, 28);   // empty part of the top bar (RUN 15: the rail is taller, (10, 600) is now 05 Tým)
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

test('rail: exactly 01 Přehled · 02 Projekty · 03 Board · 04 Kalendář · 05 Tým (RUN 15), utilities at the bottom; Porady and Intelligence stay in the project', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto('/team');
  const rail = page.getByRole('navigation', { name: 'Hlavní navigace' });
  await expect(rail.locator('a.mg-tab')).toHaveText(['01Přehled', '02Projekty', '03Board', '04Kalendář', '05Tým']);
  await expect(rail.locator('a.mg-tab[aria-current="page"]')).toHaveText('05Tým');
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
  await expect(util.getByTestId('util-about')).toHaveAttribute('href', '/informace');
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
  // a remembered project that no longer exists is forgotten: Board lands on the project list
  await page.evaluate(() => localStorage.setItem('last_opened_project_id', 'project-deleted-meanwhile'));
  await page.goto('/team');
  await rail.getByTestId('navbar-board-link').click();
  await expect(page).toHaveURL(/\/projects$/);
  expect(await page.evaluate(() => localStorage.getItem('last_opened_project_id'))).toBeNull();
  // 03 Kalendář = the global calendar
  await rail.getByTestId('navbar-calendar-link').click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByTestId('global-calendar')).toBeVisible();
});

test('V1.2 project overview: list by default, tiles on request (remembered), search survives the switch', async ({ page }) => {
  await seed(page);
  await page.goto('/projects');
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
  await expect(page.getByTestId('mobile-menu-about')).toHaveAttribute('href', '/informace');
  await page.getByTestId('mobile-menu-close').click();
  // the same four sections in the bottom bar (no assistant button in demo mode: AI needs a real account)
  await expect(page.getByRole('navigation', { name: 'Hlavní navigace (mobil)' }).locator('a')).toHaveText(['01Přehled', '02Projekty', '03Board', '04Kalendář', '05Tým']);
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
  // focus = Flowcraft --wire; polled: outline-color has a 150 ms transition (a single read was flaky, also before RUN 15)
  await expect.poll(() => page.getByPlaceholder('Hledat karty...').evaluate((el) => getComputedStyle(el).outlineColor)).toBe('rgb(42, 79, 196)');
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

test('V1.2 FP-15: Vzhled popover sits next to its button above every layer, works with the keyboard, the rail utilities stay visible', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 640 });   // laptop: the rail content is taller than the window
  await seed(page);
  await page.goto('/projects/project-default?view=board');
  const inView = (id: string) => page.getByTestId(id).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  expect(await inView('util-about')).toBe(true);
  const btn = page.getByTestId('util-appearance');
  await btn.click();
  const pop = page.getByTestId('appearance-popover');
  await expect(pop).toBeVisible();
  const geo = await page.evaluate(() => {
    const p = document.querySelector('[data-testid=appearance-popover]')!; const b = document.querySelector('[data-testid=util-appearance]')!.getBoundingClientRect(); const r = p.getBoundingClientRect();
    const hit = [...p.querySelectorAll('button')].every((x) => { const q = x.getBoundingClientRect(); return p.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)); });
    return { inBody: p.parentElement === document.body, gap: Math.round(r.left - b.right), inside: r.top >= 0 && r.bottom <= innerHeight, hit };
  });
  expect(geo).toEqual({ inBody: true, gap: 8, inside: true, hit: true });
  await expect(page.getByTestId('appearance-theme-light')).toBeFocused();         // current choice, also in Safari (clicked buttons get no focus there)
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('appearance-theme-dark')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'flow');
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(btn).toBeFocused();
  // the same state as the account menu (one mechanism)
  await page.getByTestId('navbar-avatar-btn').click();
  await expect(page.getByRole('menuitemradio', { name: 'Monograph Flow' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('menuitemradio', { name: 'Tmavý' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  // outside click closes; the popover stays above the assistant-panel layer and dialogs (portal, own z-index)
  await btn.click();
  await page.mouse.click(1200, 320);
  await expect(pop).toHaveCount(0);
});

test('V1.2 FP-16: O aplikaci opens one in-app view with three tabs; shell and session stay; back to projects', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto('/projects');
  await expect(page.getByTestId('project-list')).toBeVisible();
  // keyboard activation (also: in `next dev` the framework's dev badge covers the bottom-left corner; it does not exist in production)
  await page.getByTestId('util-about').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/informace$/);
  const tabs = page.getByRole('navigation', { name: 'Informace' });
  await expect(tabs.locator('a')).toHaveText(['O aplikaci', 'Případová studie', 'Ochrana osobních údajů']);
  await expect(tabs.locator('a[aria-current="page"]')).toHaveText('O aplikaci');
  await expect(page.getByTestId('util-about')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Hlavní navigace' })).toBeVisible();
  await expect(page.getByTestId('navbar-avatar-btn')).toBeVisible();
  await expect(page.getByTestId('about-ai')).toBeVisible();
  await page.getByTestId('info-tab-pripadova-studie').click();
  await expect(page).toHaveURL(/tab=pripadova-studie/);
  await expect(page.locator('#reseni')).toBeVisible();
  await page.getByTestId('info-tab-ochrana-udaju').click();
  await expect(page).toHaveURL(/tab=ochrana-udaju/);
  await expect(page.getByTestId('privacy-ai')).toContainText('nejvýše 90 dní');
  await expect(page.locator('a[href="https://myaccount.google.com/permissions"]')).toHaveCount(1);
  // links inside the in-app view stay in the app
  await page.getByRole('link', { name: 'Zpět na O aplikaci' }).click();
  await expect(page).toHaveURL(/\/informace\?tab=o-aplikaci$/);
  await page.getByTestId('navbar-projects-link').click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByTestId('project-list')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('kanban_mock_session'))).not.toBeNull();
});

test('V1.2 FP-16: public pages stay public without login; the in-app view needs a login', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (const [path, marker] of [['/about', 'about-access'], ['/privacy', 'privacy-ai'], ['/portfolio', null]] as const) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('navigation', { name: 'Veřejné stránky' })).toBeVisible();
    if (marker) await expect(page.getByTestId(marker)).toBeVisible();
    // public pages only link to public pages (never to the app view)
    expect(await page.locator('a[href^="/informace"]').count()).toBe(0);
  }
  await page.goto('/informace');
  await expect(page).toHaveURL(/\/login/);
  await ctx.close();
});

test('V1.2 FP-17: public and in-app information pages use one centred column (headings aligned with content)', async ({ page }) => {
  await seed(page);
  for (const width of [2560, 1920, 1366, 820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/privacy', '/portfolio', '/informace?tab=ochrana-udaju']) {
      await page.goto(path);
      await expect(page.locator('main.public-page')).toBeVisible();
      const m = await page.evaluate(() => {
        const main = document.querySelector('main.public-page')!; const cs = getComputedStyle(main); const r = main.getBoundingClientRect();
        const left = r.left + parseFloat(cs.paddingLeft); const right = r.right - parseFloat(cs.paddingRight);
        const rail = document.querySelector('.mg-rail'); const x0 = rail && getComputedStyle(rail).display !== 'none' ? rail.getBoundingClientRect().right : 0;
        return { title: Math.round(document.querySelector('.public-page-hero .hero-title')!.getBoundingClientRect().left - left),
          symmetric: Math.abs((left - x0) - (innerWidth - right)) <= 1, width: Math.round(right - left), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      expect(m.title, `${path} @${width}`).toBe(0);
      expect(m.symmetric, `${path} @${width}`).toBe(true);
      expect(m.overflow, `${path} @${width}`).toBeLessThanOrEqual(0);
      expect(m.width, `${path} @${width}`).toBeLessThanOrEqual(path === '/portfolio' ? 1120 : 760);
    }
  }
});

test('demo refresh: app pages share one centred column on wide screens (Porady, Tým, Propojené účty, AI Studio, Historie AI)', async ({ page }) => {
  await seed(page);
  const PAGES: [string, string][] = [['/', '.ov-main'], ['/projects', '.pl-main'], ['/calendar', '.gc-main'], ['/projects/project-default/meetings', '.mi-page'], ['/team', '.team-main'],
    ['/settings', 'main.settings-page'], ['/ai-control-center', 'main[style*="max-width"]'], ['/ai-history', 'main[style*="max-width"]']];
  for (const width of [2560, 1920, 1366, 820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, sel] of PAGES) {
      await page.goto(path);
      await expect(page.locator(sel).first()).toBeVisible();
      const m = await page.locator(sel).first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        const rail = document.querySelector('.mg-rail'); const x0 = rail && getComputedStyle(rail).display !== 'none' ? rail.getBoundingClientRect().right : 0;
        return { left: r.left - x0, right: innerWidth - r.right, width: r.width, avail: innerWidth - x0, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      expect(Math.abs(m.left - m.right), `${path} @${width} centred (L ${m.left} / R ${m.right})`).toBeLessThanOrEqual(1);
      expect(Math.round(m.width), `${path} @${width} column width`).toBe(Math.round(Math.min(1600, m.avail)));
      expect(m.overflow, `${path} @${width} no horizontal scroll`).toBeLessThanOrEqual(0);
    }
  }
});
