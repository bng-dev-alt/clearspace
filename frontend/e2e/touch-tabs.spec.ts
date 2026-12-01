import { test, expect, type Page } from '@playwright/test';

/**
 * RUN 13 (owner finding on a real iPad: the Board tab sometimes only turned "active" and needed a second tap).
 * Cause (strong hypothesis, WebKit-known): a :hover rule that starts a transition makes iPadOS Safari treat the first tap as a hover and
 * swallow the click. Fix: tab hover styles only under @media (hover: hover). This spec guards the behaviour we CAN measure:
 *   - touch-only devices (hover: none): hovering a tab does not restyle it; hover-capable pointers keep their hover feedback;
 *   - the view switch changes the view on EVERY first tap/click (6 alternations).
 * It does not reproduce the iOS content-change observer itself: the real iPad check stays an owner step.
 */
const MOCK_UID = 'e2e-user';
async function seedAuth(page: Page) {
  await page.addInitScript((uid) => {
    localStorage.setItem('kanban_mock_session', JSON.stringify({
      user: { id: uid, email: 'e2e@clearspace.test', user_metadata: { display_name: 'E2E Tester' } }, access_token: 'mock-jwt-token-' + uid }));
    localStorage.setItem('kanban_mock_profiles', JSON.stringify([
      { id: uid, email: 'e2e@clearspace.test', display_name: 'E2E Tester', created_at: new Date().toISOString() }]));
  }, MOCK_UID);
}

test('view switch: first tap changes the view; hover styling only where a pointer can hover', async ({ page }) => {
  await seedAuth(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/projects/project-default?view=board');
  const board = page.getByTestId('view-switch-board');
  const cal = page.getByTestId('view-switch-calendar');
  await expect(board).toBeVisible();
  await expect(board).toHaveAttribute('aria-pressed', 'true');

  const canHover = await page.evaluate(() => window.matchMedia('(hover: hover)').matches);
  const color = (loc: typeof cal) => loc.evaluate((e) => getComputedStyle(e).color);
  const before = await color(cal);
  await cal.hover({ force: true });
  await page.waitForTimeout(400);                       // longer than the 250 ms transition
  const during = await color(cal);
  if (canHover) expect(during, 'a hover-capable pointer keeps its hover feedback').not.toBe(before);
  else expect(during, 'touch-only device: no hover restyle (iPadOS first-tap swallow)').toBe(before);

  for (let i = 0; i < 6; i++) {
    const [on, off] = i % 2 === 0 ? [cal, board] : [board, cal];
    await (canHover ? on.click() : on.tap());
    await expect(on).toHaveAttribute('aria-pressed', 'true');           // first tap switches
    await expect(off).toHaveAttribute('aria-pressed', 'false');
  }
});
