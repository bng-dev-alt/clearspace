import { test, expect, type Page, type Browser } from '@playwright/test';

/**
 * The public demo visitor starts in Classic and may switch between the four palettes and Light / Dark / System; the choice stays in this browser.
 * Needs a deployment with the public demo (local RUN 02 stack, staged build or production); it only reads the shared demo account:
 *   PLAYWRIGHT_TEST_BASE_URL=... E2E_DEMO=1 npx playwright test e2e/run03-demo-appearance.spec.ts
 * The signed-in member test also needs the local stack (E2E_COLLAB_PASSWORD).
 */
test.skip(process.env.E2E_DEMO !== '1', 'needs a deployment with the public demo (E2E_DEMO=1)');
const PW = process.env.E2E_COLLAB_PASSWORD ?? '';
const PALETTES = ['petrol', 'slate', 'classic', 'graphite'] as const;

const shown = (page: Page) => page.evaluate(() => {
  const h = document.documentElement;
  return { palette: h.dataset.palette ?? 'classic', theme: h.dataset.theme, bg: getComputedStyle(document.body).backgroundColor };
});
const keys = (page: Page) => page.evaluate(() => ({ demo: localStorage.getItem('clearspace-demo-palette'), member: localStorage.getItem('clearspace-palette') }));
const expectShown = (page: Page, palette: string, theme: string) => expect.poll(async () => { const s = await shown(page); return `${s.palette}/${s.theme}`; }).toBe(`${palette}/${theme}`);

async function fresh(browser: Browser, baseURL: string | undefined, storageState?: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>) {
  const context = await browser.newContext({ baseURL, storageState, colorScheme: 'light' });
  return { context, page: await context.newPage() };
}
async function enterDemo(page: Page, welcome = true) {
  await page.goto('/login?login=manual');
  await page.getByTestId('open-demo').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('html')).toHaveAttribute('data-demo', '1');
  if (welcome) await page.getByRole('button', { name: 'Prozkoumat demo' }).click();
}
/** the rail popover; leaves it closed */
async function choose(page: Page, ...ids: string[]) {
  await page.getByTestId('util-appearance').click();
  for (const id of ids) {
    await page.getByTestId(`appearance-${id}`).click();
    await expect(page.getByTestId(`appearance-${id}`)).toHaveAttribute('aria-checked', 'true');
  }
  await page.keyboard.press('Escape');
}
async function expectChecked(page: Page, palette: string, theme: string) {
  await page.getByTestId('util-appearance').click();
  await expect(page.getByTestId(`appearance-palette-${palette}`)).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId(`appearance-theme-${theme}`)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
}

test('two independent visitors: every palette and mode applies at once, persists, stays local, and writes nothing to the server', async ({ browser, baseURL }) => {
  const a = await fresh(browser, baseURL);
  const b = await fresh(browser, baseURL);
  await enterDemo(a.page);
  await enterDemo(b.page);
  for (const v of [a, b]) { await expectShown(v.page, 'classic', 'light'); await expectChecked(v.page, 'classic', 'light'); }

  await a.page.waitForLoadState('networkidle');
  const writes: string[] = [];
  a.page.on('request', (r) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });

  const bg: Record<string, string> = {};
  for (const palette of PALETTES) {
    for (const mode of ['light', 'dark'] as const) {
      await choose(a.page, `palette-${palette}`, `theme-${mode}`);
      await expectShown(a.page, palette, mode);
      bg[`${palette}/${mode}`] = (await shown(a.page)).bg;
    }
    await choose(a.page, `palette-${palette}`, 'theme-system');
    for (const scheme of ['dark', 'light'] as const) { await a.page.emulateMedia({ colorScheme: scheme }); await expectShown(a.page, palette, scheme); }
  }
  expect(new Set(Object.values(bg)).size, JSON.stringify(bg)).toBe(8);   // eight really different looks, not only attributes

  // the second entry point (account menu) drives the same state
  await a.page.getByTestId('navbar-avatar-btn').click();
  await a.page.getByTestId('menu-palette-slate').click();
  await expectShown(a.page, 'slate', 'light');
  await a.page.getByTestId('menu-palette-petrol').click();
  await a.page.getByTestId('menu-theme-dark').click();
  await expectShown(a.page, 'petrol', 'dark');
  await a.page.keyboard.press('Escape');
  expect(writes).toEqual([]);

  // the other visitor saw none of it
  await b.page.reload();
  await expectShown(b.page, 'classic', 'light');
  expect(await keys(b.page)).toEqual({ demo: null, member: null });

  // reload
  await a.page.reload();
  await expectShown(a.page, 'petrol', 'dark');
  await expectChecked(a.page, 'petrol', 'dark');
  expect(await keys(a.page)).toEqual({ demo: 'petrol', member: null });

  // client navigation keeps it
  await a.page.locator('a[href="/projects"]').filter({ visible: true }).first().click();
  await a.page.waitForURL('**/projects');
  await expectShown(a.page, 'petrol', 'dark');

  // repeated visit: a new browser session with the same local storage, then a new demo entry from the public login
  const kept = await a.context.storageState();
  const again = await fresh(browser, baseURL, kept);                     // still signed in to the demo
  await again.page.goto('/');
  await expectShown(again.page, 'petrol', 'dark');
  const signedOut = { ...kept, origins: kept.origins.map((o) => ({ ...o, localStorage: o.localStorage.filter((e) => !e.name.startsWith('sb-')) })) };
  const later = await fresh(browser, baseURL, signedOut);                // session gone, the preference is not
  await later.page.goto('/login?login=manual');
  await expectShown(later.page, 'graphite', 'dark');                     // public pages stay in the public palette
  await enterDemo(later.page);
  await expectShown(later.page, 'petrol', 'dark');
  await expectChecked(later.page, 'petrol', 'dark');

  // B chooses something else; A is still A
  await choose(b.page, 'theme-system');
  await a.page.reload();
  await expectShown(a.page, 'petrol', 'dark');
  await Promise.all([a, b, again, later].map((v) => v.context.close()));
});

test('phone layout: the demo visitor switches palette and mode from the menu', async ({ browser, baseURL }) => {
  const { context, page } = await fresh(browser, baseURL);
  await page.setViewportSize({ width: 390, height: 844 });
  await enterDemo(page);
  await page.locator('[aria-controls="mobile-menu"]').click();
  await page.getByTestId('mobile-palette-petrol').click();
  await page.getByTestId('mobile-menu').getByTestId('theme-dark').click();
  await expectShown(page, 'petrol', 'dark');
  await page.getByTestId('mobile-palette-slate').click();
  await expectShown(page, 'slate', 'dark');
  await page.reload();
  await expectShown(page, 'slate', 'dark');
  // values saved by the previous version keep their look
  for (const [old, now] of [['original', 'classic'], ['flow', 'graphite']]) {
    await page.evaluate((v) => localStorage.setItem('clearspace-demo-palette', v), old);
    await page.reload();
    await expectShown(page, now, 'dark');
  }
  await context.close();
});

test('signed-in member keeps full control, and a demo visit in the same browser does not change it', async ({ browser, baseURL }) => {
  test.skip(!PW, 'needs the local stack account (E2E_COLLAB_PASSWORD)');
  const { context, page } = await fresh(browser, baseURL);
  const signIn = async () => {
    await page.goto('/login?login=manual');
    await page.getByPlaceholder('jmeno@firma.cz').fill('alice@collab.test');
    await page.getByPlaceholder('••••••••').fill(PW);
    await page.getByRole('button', { name: 'Přihlásit se' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  };
  const signOut = async () => {
    await page.getByTestId('navbar-avatar-btn').click();
    await page.getByTestId('logout-btn').click();
    await page.waitForURL('**/login**');
  };
  await signIn();
  await expectShown(page, 'classic', 'light');                           // the member default keeps its colours
  for (const palette of PALETTES) { await choose(page, `palette-${palette}`, 'theme-dark'); await expectShown(page, palette, 'dark'); }
  await page.reload();
  await expectShown(page, 'graphite', 'dark');
  await choose(page, 'palette-slate', 'theme-light');
  await expectShown(page, 'slate', 'light');
  await signOut();

  await enterDemo(page);
  await expectShown(page, 'classic', 'light');
  await expectChecked(page, 'classic', 'light');
  await signOut();

  await signIn();
  await expect(page.locator('html')).not.toHaveAttribute('data-demo', '1');
  await expectShown(page, 'slate', 'light');
  await expectChecked(page, 'slate', 'light');
  expect((await keys(page)).member).toBe('slate');
  await context.close();
});
