import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

/**
 * RUN 13: automated accessibility + responsive acceptance (demo mode, runs in Chromium AND WebKit: E2E_WEBKIT=1).
 * axe-core WCAG 2.0/2.1 A+AA on the main screens, keyboard path into the task drawer and back, no horizontal overflow.
 * This is NOT a screen-reader test: a real VoiceOver pass stays a manual owner step.
 */
const AXE = path.resolve('node_modules/axe-core/axe.min.js');   // devDependency; specs run from frontend/
const MOCK_UID = 'e2e-user';

async function seedAuth(page: Page) {
  await page.addInitScript((uid) => {
    localStorage.setItem('kanban_mock_session', JSON.stringify({
      user: { id: uid, email: 'e2e@clearspace.test', user_metadata: { display_name: 'E2E Tester' } }, access_token: 'mock-jwt-token-' + uid }));
    localStorage.setItem('kanban_mock_profiles', JSON.stringify([
      { id: uid, email: 'e2e@clearspace.test', display_name: 'E2E Tester', created_at: new Date().toISOString() }]));
  }, MOCK_UID);
}

type Violation = { id: string; impact: string | null; help: string; nodes: { target: string[] }[] };
async function axe(page: Page): Promise<Violation[]> {
  // contrast is measured on settled frames: an opening animation (opacity) would report false contrast failures
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    // @ts-expect-error injected global
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((v: Violation) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target })) }));
  });
}
const blocking = (vs: Violation[]) => vs.filter((v) => v.impact === 'critical' || v.impact === 'serious');
const fmt = (vs: Violation[]) => vs.map((v) => `${v.impact} ${v.id}: ${v.help} @ ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`).join('\n');

const VIEWPORTS = [{ name: 'desktop', width: 1280, height: 800 }, { name: 'tablet', width: 820, height: 1180 }, { name: 'mobile', width: 390, height: 844 }];
const PAGES = ['/projects/project-default', '/', '/team'];

for (const vp of VIEWPORTS) {
  test(`a11y + reflow @${vp.name}`, async ({ page }, info) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const report: string[] = [];

    await page.goto('/login');
    await expect(page.locator('form, main').first()).toBeVisible();
    const login = await axe(page);
    report.push(`/login\n${fmt(login) || 'no violations'}`);
    expect(blocking(login), fmt(blocking(login))).toEqual([]);

    await seedAuth(page);
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator('.app-navbar')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(0);
      const vs = await axe(page);
      report.push(`${path}\n${fmt(vs) || 'no violations'}`);
      expect(blocking(vs), `${path}\n${fmt(blocking(vs))}`).toEqual([]);
    }

    // task drawer: reachable from the keyboard, a labelled modal dialog, Escape closes it and focus returns to the card
    await page.goto('/projects/project-default');
    const card = page.getByTestId('card-card-3');
    await card.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByTestId('task-detail-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('role', 'dialog');
    await expect(drawer).toHaveAttribute('aria-modal', 'true');
    const drawerAxe = await axe(page);
    report.push(`task drawer\n${fmt(drawerAxe) || 'no violations'}`);
    expect(blocking(drawerAxe), fmt(blocking(drawerAxe))).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(card).toBeFocused();

    console.log(`== axe ${info.project.name} @${vp.name}\n${report.join('\n')}`);   // non-blocking (moderate/minor) findings as evidence
  });
}
