import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

/**
 * RUN 02 demo welcome dialog, against the RUN 02 preview (scripts/run02-preview.sh): E2E_RUN02=1, E2E_COLLAB_PASSWORD, base URL :3525.
 * The file name matches the webkit-iphone testMatch. Most tests sign the demo visitor in through the form: /api/demo/enter keeps its own
 * limit of 8 entries / 10 min, so only ONE test per browser uses the real "Otevřít demo" button.
 */
const PW = process.env.E2E_COLLAB_PASSWORD ?? '';
test.skip(process.env.E2E_RUN02 !== '1' || !PW, 'needs the RUN 02 preview (E2E_RUN02=1, E2E_COLLAB_PASSWORD)');

const AXE = path.resolve('node_modules/axe-core/axe.min.js');
const dialog = (page: Page) => page.getByTestId('demo-welcome');

async function signIn(page: Page, email: string) {
  await page.goto('/login?login=manual');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.getByPlaceholder('••••••••').fill(PW);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await page.waitForURL((u) => u.pathname === '/');
}
async function violations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: string, o: unknown) => Promise<{ violations: { id: string; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run('[data-testid="demo-welcome"]', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${String(n.target)}`));
  });
}

test('"Otevřít demo" shows the welcome once: not on navigation, not after a reload, and nothing is stored in the account', async ({ page }) => {
  await page.goto('/login?login=manual');
  await expect(dialog(page)).toHaveCount(0);                                  // never on the sign-in page
  await page.getByTestId('open-demo').click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Vítejte v demu ClearSpace' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/);
  await expect(dialog(page).getByRole('heading', { level: 3 })).toHaveText(['Každodenní práce', 'Porady a AI', 'Týmová spolupráce']);
  await expect(dialog(page).locator('li svg')).toHaveCount(3);
  expect(await dialog(page).innerText()).not.toMatch(/\p{Extended_Pictographic}/u);
  await page.getByRole('button', { name: 'Prozkoumat demo' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.goto('/projects');
  await expect(page.getByTestId('project-list')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await page.goto('/');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-demo', '1');
  await expect(dialog(page)).toHaveCount(0);
  const state = await page.evaluate(() => {
    const meta = JSON.parse(localStorage.getItem('sb-127-auth-token') ?? 'null')?.user?.user_metadata ?? {};
    return { meta: Object.keys(meta).filter((k) => /welcome|seen/i.test(k)), local: Object.keys(localStorage).filter((k) => /welcome/i.test(k)), session: sessionStorage.getItem('clearspace-demo-welcome') };
  });
  expect(state).toEqual({ meta: [], local: [], session: '1' });
});

test('a normal signed-in user never sees it', async ({ page }) => {
  await signIn(page, 'alice@collab.test');
  await expect(page.getByTestId('overview-project-table')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('clearspace-demo-welcome'))).toBeNull();
});

test('keyboard: focus starts on the primary action, stays inside, Escape closes', async ({ page, browserName }) => {
  await signIn(page, 'demo@collab.test');
  const primary = page.getByRole('button', { name: 'Prozkoumat demo' });
  await expect(primary).toBeFocused();
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press(tab);
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="demo-welcome"]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
});

test('"O aplikaci" closes the dialog and opens the in-app information page', async ({ page }) => {
  await signIn(page, 'demo@collab.test');
  await dialog(page).getByRole('link', { name: 'O aplikaci' }).click();
  await expect(page).toHaveURL(/\/informace/);
  await expect(dialog(page)).toHaveCount(0);
});

for (const theme of ['light', 'dark', 'system'] as const) {
  test(`${theme}: readable (axe A/AA), fits the screen, both actions reachable`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await page.addInitScript((t) => localStorage.setItem('clearspace-theme', t), theme);
    await signIn(page, 'demo@collab.test');
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'light' ? 'light' : 'dark');   // system follows the OS (dark here)
    await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/);
    expect(await violations(page)).toEqual([]);
    expect(await dialog(page).locator('li').first().evaluate((el) => getComputedStyle(el).animationName)).toBe('none');   // reduced motion
    const fits = await page.evaluate(() => {
      const d = document.querySelector('[data-testid="demo-welcome"]')!.getBoundingClientRect();
      return { x: d.left >= 0 && d.right <= window.innerWidth + 1, y: d.top >= 0 && d.bottom <= window.innerHeight + 1, scroll: document.documentElement.scrollWidth <= window.innerWidth };
    });
    expect(fits).toEqual({ x: true, y: true, scroll: true });
    for (const name of ['Prozkoumat demo', 'O aplikaci']) {
      const el = dialog(page).getByText(name, { exact: true });
      await el.scrollIntoViewIfNeeded();
      await expect(el).toBeInViewport();
    }
  });
}

test('motion is on by default and the dialog fits a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await signIn(page, 'demo@collab.test');
  expect(await dialog(page).locator('li').first().evaluate((el) => getComputedStyle(el).animationName)).toBe('dw-rise');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Prozkoumat demo' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Prozkoumat demo' }).click();
  await expect(dialog(page)).toHaveCount(0);
});
