import { test, expect, type Page } from '@playwright/test';

// FP-06.04 Dashboard 2.0 in demo mode (localStorage persistence has the same per-user/per-project structure as the DB table, whose
// isolation is covered by supabase/tests/90_final_polish_user_state.test.sql).
async function seed(page: Page, uid = 'e2e-user') {
  await page.addInitScript((u) => {
    localStorage.setItem('kanban_mock_session', JSON.stringify({ user: { id: u, email: `${u}@clearspace.test`, user_metadata: { display_name: 'E2E' } }, access_token: 'mock-jwt-token-' + u }));
    localStorage.setItem('kanban_mock_profiles', JSON.stringify([{ id: u, email: `${u}@clearspace.test`, display_name: 'E2E', created_at: new Date().toISOString() }]));
    localStorage.setItem('board_view_mode', 'dashboard');
  }, uid);
}
const visibleKeys = (page: Page) => page.locator('[data-widget]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.widget));

test('default dashboard: charts kept, no duplicate summary row, honest empty states', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default');
  await expect(page.getByTestId('project-dashboard-grid')).toBeVisible();
  const keys = await visibleKeys(page);
  for (const k of ['metric-total', 'metric-in-progress', 'metric-done', 'health', 'velocity', 'burndown', 'deadlines', 'workload', 'daily-brief']) expect(keys).toContain(k);
  await expect(page.locator('.app-stats-row')).toHaveCount(0);                 // the board summary row is not repeated above the dashboard
  await expect(page.getByTestId('dashboard-metric-in-progress')).toContainText('1');
  await expect(page.getByTestId('dash-widget-meetings')).toContainText('v ukázkovém režimu');   // demo: no fake meetings
});

test('edit: remove, add from the catalog, resize and keyboard move persist across reloads; reset restores', async ({ page }) => {
  await seed(page);
  await page.goto('/projects/project-default');
  await page.getByTestId('dash-edit').click();
  await page.getByTestId('dash-remove-metric-blocked').click();
  await page.getByTestId('dash-wider-metric-total').click();
  await page.getByTestId('dash-catalog-toggle').click();
  await expect(page.getByTestId('dash-catalog')).toBeVisible();
  await page.getByTestId('dash-catalog-metric-overdue').click();
  await expect(page.getByTestId('dash-catalog-metric-overdue')).toHaveText('Odebrat');
  // keyboard: the grip moves the widget with the arrow keys
  await page.getByTestId('dash-edit-metric-in-progress').getByRole('button', { name: /Přesunout V průběhu/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: 'V průběhu: pozice 1' })).toHaveCount(1);
  await page.getByTestId('dash-edit-done').click();
  await page.waitForTimeout(900);   // debounced save
  await page.reload();
  await expect(page.getByTestId('project-dashboard-grid')).toBeVisible();
  const keys = await visibleKeys(page);
  expect(keys[0]).toBe('metric-in-progress');
  expect(keys).toContain('metric-overdue');
  expect(keys).not.toContain('metric-blocked');
  await expect(page.getByTestId('dash-widget-metric-total')).toHaveAttribute('style', /--w: ?4/);
  // reset
  await page.getByTestId('dash-edit').click();
  await page.getByTestId('dash-reset').click();
  await expect.poll(() => visibleKeys(page)).toContain('metric-blocked');
});

test('per project and per user: one layout never changes another project or another person', async ({ page, browser }) => {
  await seed(page);
  await page.goto('/projects/project-default');
  await page.getByTestId('dash-edit').click();
  await page.getByTestId('dash-remove-velocity').click();
  await page.waitForTimeout(900);
  // another project of the same person: still the default
  await page.evaluate(() => {
    const id = 'project-e2e-other';
    const projects = JSON.parse(localStorage.getItem('kanban_projects') || '[]');
    if (!projects.some((p: { id: string }) => p.id === id)) localStorage.setItem('kanban_projects', JSON.stringify([...projects, { id, name: 'Druhý', createdAt: new Date().toISOString() }]));
  });
  await page.goto('/projects/project-e2e-other');
  await expect(page.getByTestId('dash-widget-velocity')).toBeVisible();
  // another person in another browser context
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await seed(other, 'e2e-user-2');
  await other.goto('/projects/project-default');
  await expect(other.getByTestId('dash-widget-velocity')).toBeVisible();
  await ctx.close();
  // "use in all projects" makes it the person's default where no own layout exists
  await page.goto('/projects/project-default');
  await page.getByTestId('dash-edit').click();
  await page.getByTestId('dash-save-default').click();
  await page.waitForTimeout(300);
  await page.goto('/projects/project-e2e-other');
  await expect(page.getByTestId('project-dashboard-grid')).toBeVisible();
  await expect(page.getByTestId('dash-widget-velocity')).toHaveCount(0);
  await expect(page.getByText('Používá se vaše výchozí rozložení.')).toBeVisible();
});

test('mobile: one column flow, no horizontal overflow, edit controls reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await page.goto('/projects/project-default');
  await expect(page.getByTestId('project-dashboard-grid')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByTestId('dash-edit').click();
  await expect(page.getByTestId('dash-remove-velocity')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('typography (FINAL POLISH 1.1): every widget heading is 14-16 px, the same in all widgets, larger than its description and any empty-state title, never clipped', async ({ page }) => {
  for (const [palette, theme] of [['original', 'light'], ['flow', 'dark']] as const) {
    await page.addInitScript(([p, t]) => { localStorage.setItem('clearspace-palette', p); localStorage.setItem('clearspace-theme', t); }, [palette, theme]);
    await seed(page);
    await page.goto('/projects/project-default');
    await expect(page.getByTestId('project-dashboard-grid')).toBeVisible();
    const r = await page.evaluate(() => {
      const px = (e: Element) => parseFloat(getComputedStyle(e).fontSize);
      const heads = [...document.querySelectorAll('.dash-widget__title')];
      return {
        sizes: [...new Set(heads.map((h) => `${getComputedStyle(h).fontSize} ${getComputedStyle(h).fontWeight}`))],
        min: Math.min(...heads.map(px)), max: Math.max(...heads.map(px)),
        sub: Math.max(...[...document.querySelectorAll('.dash-widget__sub')].map(px)),
        empty: Math.max(0, ...[...document.querySelectorAll('.dash-grid .cs-empty-title')].map(px)),
        clipped: heads.filter((h) => h.scrollWidth > h.clientWidth + 1).length,
      };
    });
    expect(r.sizes).toHaveLength(1);
    expect(r.min).toBeGreaterThanOrEqual(14);
    expect(r.max).toBeLessThanOrEqual(16);
    expect(r.sub).toBeLessThan(r.min);
    expect(r.empty).toBeLessThan(r.min);
    expect(r.clipped).toBe(0);
  }
});
