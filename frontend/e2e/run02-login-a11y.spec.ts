import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

/**
 * RUN 02 accessibility of the sign-in page (WCAG 2.0/2.1 A+AA via axe-core, plus keyboard and phone checks). Runs against the RUN 02
 * preview (scripts/run02-preview.sh, demo enabled): PLAYWRIGHT_TEST_BASE_URL=http://127.0.0.1:3525 E2E_RUN02=1. The file name matches the
 * webkit-iphone testMatch, so it also runs on the phone profile.
 */
test.skip(process.env.E2E_RUN02 !== '1', 'needs the RUN 02 preview (E2E_RUN02=1)');

const AXE = path.resolve('node_modules/axe-core/axe.min.js');   // devDependency; specs run from frontend/

async function violations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: unknown) => Promise<{ violations: { id: string; impact?: string; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    // the Next.js dev overlay is not part of the product
    return r.violations.flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id} ${String(n.target)}`)).filter((s) => !s.includes('nextjs'));
  });
}
async function open(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ reducedMotion: 'reduce' });   // scan the settled page, not a half-faded entrance
  await page.addInitScript((t) => { localStorage.setItem('clearspace-theme', t); }, theme);
  await page.goto('/login?login=manual');
  await expect(page.getByTestId('login-page')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.getByTestId('open-demo')).toBeEnabled();
}

for (const theme of ['light', 'dark'] as const) {
  test(`login ${theme}: no WCAG A/AA violation, also with the error message shown`, async ({ page }) => {
    await open(page, theme);
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Přihlásit se' }).click();      // empty form -> inline error (role=alert)
    await expect(page.getByTestId('login-page').getByRole('alert')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}

test('structure and names: one h1, labelled fields, described demo button, named appearance choice, no horizontal scroll', async ({ page }) => {
  await open(page, 'light');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(page.getByLabel('E-mail')).toBeVisible();
  await expect(page.getByLabel('Heslo')).toBeVisible();
  await expect(page.getByTestId('open-demo')).toHaveAttribute('aria-describedby', 'lg-demo-hint');
  await expect(page.getByRole('radiogroup', { name: 'Vzhled' }).getByRole('radio')).toHaveCount(3);
  await expect(page.locator('html')).toHaveAttribute('lang', 'cs');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // iOS zooms the page when a focused field is under 16 px
  expect(await page.getByLabel('E-mail').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(page.viewportSize()!.width < 768 ? 16 : 14);
});

test('keyboard: fields, submit, demo, footer links and the appearance radio group are reachable and show focus', async ({ page, browserName }) => {
  await open(page, 'light');
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';   // Safari moves to buttons and links with Option+Tab
  await page.getByLabel('E-mail').focus();
  const seen: string[] = [];
  for (let i = 0; i < 14; i += 1) {
    await page.keyboard.press(tab);
    seen.push(await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
      return `${el.getAttribute('aria-label') ?? el.id ?? ''}|${el.textContent?.trim() ?? ''}|${ring ? 'ring' : 'NORING'}`;
    }));
    if (seen[seen.length - 1].startsWith('Světlý')) break;
  }
  const all = seen.join('\n');
  for (const part of ['password', 'Přihlásit se', 'Otevřít demo', 'O aplikaci', 'Ochrana osobních údajů', 'Světlý režim']) expect(all, part).toContain(part);
  expect(seen.filter((s) => s.endsWith('NORING')), 'every stop shows a focus indicator').toEqual([]);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Tmavý režim' })).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
