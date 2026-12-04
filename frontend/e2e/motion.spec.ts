import { test, expect, type Page } from '@playwright/test';

/**
 * RUN 15.1 -- motion system v2 (docs/MOTION.md). Demo mode (localStorage, mock auth) like kanban.spec.
 * Asserts the rules that can regress silently: what moves and how (transform only for text-bearing surfaces), that reduced motion
 * stops everything, that a moved card is marked where it landed, that back returns to the list position, and that the two column
 * stacks of Přehled are independent (no hole under a short list).
 */
const MOCK_UID = 'e2e-user';

async function seedAuth(page: Page) {
  await page.addInitScript((uid) => {
    const session = { user: { id: uid, email: 'e2e@clearspace.test', user_metadata: { display_name: 'E2E Tester' } }, access_token: 'mock-jwt-token-' + uid };
    window.localStorage.setItem('kanban_mock_session', JSON.stringify(session));
    window.localStorage.setItem('kanban_mock_profiles', JSON.stringify([{ id: uid, email: 'e2e@clearspace.test', display_name: 'E2E Tester', created_at: new Date().toISOString() }]));
  }, MOCK_UID);
}

/** names + animated properties of the CSS animations running right now on `selector` (and below) */
const running = (page: Page, selector = 'body') => page.evaluate((sel) => {
  const root = document.querySelector(sel);
  if (!root) return [];
  return root.getAnimations({ subtree: true }).map((a) => {
    const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'waapi';
    const props = (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k).filter((x) => !['offset', 'easing', 'composite', 'computedOffset'].includes(x)));
    return { name, props: [...new Set(props)] };
  });
}, selector);

test.describe('Motion system (RUN 15.1)', () => {
  test.beforeEach(async ({ page }) => { await seedAuth(page); });

  test('a page change settles its content by transform only; the rail answers at once', async ({ page }) => {
    await page.goto('/projects');
    await expect(page.locator('main.pl-main')).toBeVisible();
    await page.getByTestId('navbar-calendar-link').click();
    await page.waitForURL('**/calendar');
    const anims = await running(page, 'main');
    const settle = anims.filter((a) => a.name === 'mg-view-in');
    expect(settle.length, JSON.stringify(anims)).toBe(1); // one settle, not one nested in another
    expect(settle[0].props).toEqual(['transform']);
  });

  test('the task drawer glides in by transform only and closes', async ({ page }) => {
    await page.goto('/projects/project-default?view=board');
    await page.getByTestId('card-card-3').click();
    const drawer = page.getByTestId('task-detail-drawer');
    await expect(drawer).toBeVisible();
    const anims = await running(page, '.drawer-content');
    const glide = anims.find((a) => a.name === 'mg-panel-in-right');
    expect(glide, JSON.stringify(anims)).toBeTruthy();
    expect(glide!.props).toEqual(['transform']); // solid panel from the first frame
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });

  test('a card moved to another column is marked where it landed (only that card)', async ({ page }) => {
    await page.goto('/projects/project-default?view=board');
    const card = page.getByTestId('card-card-3');
    const target = page.getByTestId('column-column-4');
    await expect(card).toBeVisible();
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await card.dispatchEvent('dragstart', { dataTransfer: dt });
    await target.dispatchEvent('dragenter', { dataTransfer: dt });
    await target.dispatchEvent('dragover', { dataTransfer: dt });
    await target.dispatchEvent('drop', { dataTransfer: dt });
    await card.dispatchEvent('dragend', { dataTransfer: dt });
    const landed = page.getByTestId('cards-list-column-4').getByTestId('card-card-3');
    await expect(landed).toHaveClass(/card--landed/);
    await expect(page.locator('.card--landed')).toHaveCount(1);
  });

  test('back from a project returns to the same place in the project list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto('/projects');
    await expect(page.locator('.pl-row').first()).toBeVisible();
    // a list long enough to scroll (demo projects live in localStorage)
    await page.evaluate(() => {
      const projects = JSON.parse(localStorage.getItem('kanban_projects') || '[]');
      for (let i = 1; i <= 14; i++) projects.push({ id: `project-e2e-${i}`, name: `Projekt ${i}`, user_id: 'e2e-user', created_at: new Date().toISOString() });
      localStorage.setItem('kanban_projects', JSON.stringify(projects));
    });
    await page.reload();
    await expect(page.locator('.pl-row')).toHaveCount(15);
    const max = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(max).toBeGreaterThan(300);
    const y = 300;
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(100);
    // a plain click (Playwright's own click would first scroll the link into view and change the position under test)
    await page.locator('.pl-row .pl-name a').nth(6).evaluate((a) => (a as HTMLAnchorElement).click());
    await page.waitForURL(/\/projects\/[^/?]+/);
    await page.goBack();
    await expect(page.locator('.pl-row').first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(y);
  });

  test('Přehled: the two columns stack independently (no hole under a short list)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByTestId('overview-projects')).toBeVisible();
    await expect(page.locator('.ov-col')).toHaveCount(2);
    const gap = await page.evaluate(() => {
      const a = document.querySelector('[data-testid="overview-attention"]')!.getBoundingClientRect();
      const p = document.querySelector('[data-testid="overview-projects"]')!.getBoundingClientRect();
      return Math.round(p.top - a.bottom);
    });
    expect(gap).toBe(36); // exactly the column gap (2.25rem), whatever the height of Dnes a nadcházející
    // reading and keyboard order = visual order: left column first, then the time column
    const order = await page.$$eval('.ov-grid section', (s) => s.map((x) => x.getAttribute('data-testid')));
    expect(order).toEqual(['overview-attention', 'overview-projects', 'overview-agenda', 'overview-activity']);
  });

  test('reduced motion: nothing animates (page change, drawer)', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await seedAuth(page);
    await page.goto('/projects/project-default?view=board');
    await page.getByTestId('card-card-3').click();
    await expect(page.getByTestId('task-detail-drawer')).toBeVisible();
    expect(await running(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByTestId('navbar-projects-link').click();
    await page.waitForURL('**/projects');
    expect(await running(page)).toEqual([]);
    await ctx.close();
  });
});
