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
const PAGES = ['/projects/project-default', '/', '/projects', '/team', '/calendar', '/informace', '/informace?tab=pripadova-studie', '/informace?tab=ochrana-udaju'];   // V1.2: + global calendar
const PUBLIC_PAGES = ['/portfolio', '/about'];

// Portfolio MINI: every same-origin link and asset of the case study answers, every image decodes, the video has a poster and a
// download fallback, nothing animates (also under reduced motion), and no public page offers a sign-up.
test('portfolio: links, media, reduced motion, no sign-up', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/portfolio');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const urls = await page.evaluate(() => [...new Set([
    ...[...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href')!.split('#')[0]),
    ...[...document.querySelectorAll('img[src^="/"], source[src^="/"]')].map((e) => e.getAttribute('src')!),
    document.querySelector('video')?.getAttribute('poster') ?? '',
  ].filter(Boolean))]);
  expect(urls.length).toBeGreaterThan(10);
  for (const u of urls) expect((await request.get(u)).status(), u).toBeLessThan(400);
  for (const img of await page.locator('main img').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0)).toBe(true);
  }
  const video = page.locator('main video');
  await expect(video).toHaveAttribute('poster', /walkthrough-poster/);
  expect(await video.getAttribute('autoplay')).toBeNull();
  await expect(video.locator('a[href$=".mp4"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  for (const p of ['/portfolio', '/about']) {
    await page.goto(p);
    await expect(page.locator('a[href="/register"]')).toHaveCount(0);
  }
  // keyboard: the table of contents is reachable and moves to its section
  await page.goto('/portfolio');
  await page.locator('nav[aria-label="Obsah případové studie"] a[href="#testovani"]').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#testovani$/);
});

// FP-02: the public lead (and the privacy "Verze z" line) stays visible on laptop heights; app screens keep the compact hero.
for (const vp of [{ width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`public lead visible @${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/about');
      await expect(page.locator('.public-page-hero .hero-desc')).toBeVisible();
      await page.goto('/privacy');
      await expect(page.locator('.public-page-hero .hero-desc')).toContainText('Verze z');
      await expect(page.locator('.public-page-hero .hero-desc')).toBeVisible();
    }
    if (vp.height <= 900 && vp.width >= 1280) {
      await seedAuth(page);
      await page.goto('/projects/project-default?view=board');
      const desc = page.locator('.app-hero:not(.public-page-hero) .hero-desc');
      if (await desc.count()) await expect(desc.first()).toBeHidden();
    }
  });
}

for (const vp of VIEWPORTS) {
  test(`a11y + reflow @${vp.name}`, async ({ page }, info) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const report: string[] = [];

    await page.goto('/login');
    await expect(page.locator('form, main').first()).toBeVisible();
    const login = await axe(page);
    report.push(`/login\n${fmt(login) || 'no violations'}`);
    expect(blocking(login), fmt(blocking(login))).toEqual([]);

    // Portfolio MINI: the public pages (no login) -- axe, no horizontal overflow
    for (const path of PUBLIC_PAGES) {
      await page.goto(path);
      await expect(page.locator('main h1, .hero-title').first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(0);
      const vs = await axe(page);
      report.push(`${path}\n${fmt(vs) || 'no violations'}`);
      expect(blocking(vs), `${path}\n${fmt(blocking(vs))}`).toEqual([]);
    }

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
    await page.goto('/projects/project-default?view=board');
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

// every palette passes the same axe WCAG 2.1 A/AA check (light and dark) on the main screens
for (const [palette, theme] of ['petrol', 'slate', 'classic', 'graphite'].flatMap((p) => ['light', 'dark'].map((t) => [p, t]))) {
  test(`a11y palette ${palette} @${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(([p, t]) => { localStorage.setItem('clearspace-palette', p); localStorage.setItem('clearspace-theme', t); }, [palette, theme]);
    await seedAuth(page);
    for (const path of ['/projects/project-default', '/', '/team', '/calendar', '/about']) {
      await page.goto(path);
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.palette ?? 'classic')).toBe(path === '/about' ? 'graphite' : palette);   // public page
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const vs = await axe(page);
      expect(blocking(vs), `${path}\n${fmt(blocking(vs))}`).toEqual([]);
    }
    await page.evaluate(() => localStorage.setItem('board_view_mode', 'dashboard'));
    await page.goto('/projects/project-default');
    await expect(page.getByTestId('project-dashboard-grid')).toBeVisible();
    const dash = await axe(page);
    expect(blocking(dash), fmt(blocking(dash))).toEqual([]);
    await page.getByTestId('navbar-avatar-btn').click();
    const menu = await axe(page);
    expect(blocking(menu), fmt(blocking(menu))).toEqual([]);
  });
}
