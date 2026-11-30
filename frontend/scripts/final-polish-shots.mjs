// FINAL POLISH visual review: screenshots of the new UI from the LOCAL synthetic stack (meetings-stack + mocks + fake Gemini).
// No real accounts, messages or provider data. Usage (stack app on 3481 with DEV login, fake Gemini on 55648):
//   node scripts/final-polish-shots.mjs <outDir> [baseUrl] [fakeGeminiUrl]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2] ?? 'shots';
const BASE = process.argv[3] ?? 'http://127.0.0.1:3481';
const FAKE = process.argv[4] ?? 'http://127.0.0.1:55648';
const PROJECT = 'project-collab-demo';
mkdirSync(OUT, { recursive: true });
const exe = process.env.PW_CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath: exe });
const mode = (m) => fetch(`${FAKE}/__mode/${m}`, { method: 'POST' });

async function ctx(theme, viewport) {
  const c = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: theme === 'dark' ? 'dark' : 'light' });
  await c.addInitScript(([t]) => { try { localStorage.setItem('clearspace-theme', t); } catch { /* */ } }, [theme]);
  const p = await c.newPage();
  await p.goto(`${BASE}/?login=auto`);
  await p.waitForURL((u) => !u.searchParams.has('login'), { timeout: 30_000 }).catch(() => {});
  await p.waitForTimeout(1500);
  return { c, p };
}
const settle = (p) => p.waitForTimeout(1200);
async function shot(p, name, full = false) { await p.screenshot({ path: join(OUT, `${name}.png`), fullPage: full }); console.log('shot', name); }
async function dashboard(p) {
  await p.evaluate(() => localStorage.setItem('board_view_mode', 'dashboard'));
  await p.goto(`${BASE}/projects/${PROJECT}`);
  await p.getByTestId('project-dashboard-grid').waitFor({ timeout: 30_000 });
  await settle(p);
}

const SIZES = { '1920': { width: 1920, height: 1080 }, '1440': { width: 1440, height: 900 }, '1366': { width: 1366, height: 768 }, 'tablet-portrait': { width: 820, height: 1180 }, 'tablet-landscape': { width: 1180, height: 820 }, '390': { width: 390, height: 844 } };

// 1. dashboard default at every size (light) + dark 1440
for (const [k, vp] of Object.entries(SIZES)) {
  const { c, p } = await ctx('light', vp);
  await dashboard(p);
  await shot(p, `dashboard-default-${k}-light`, true);
  if (k === '1440') {
    // header menu open
    await p.getByTestId('navbar-avatar-btn').click();
    await settle(p);
    await shot(p, 'header-profile-menu-open-1440-light');
    await p.keyboard.press('Escape');
    // edit mode, catalog, a resized and a reordered widget (then restored)
    await p.getByTestId('dash-edit').click();
    await p.getByTestId('dash-wider-velocity').click();
    await p.getByTestId('dash-edit-burndown').getByRole('button', { name: /posunout dřív/ }).click();
    await settle(p);
    await shot(p, 'dashboard-edit-mode-resized-reordered-1440-light');
    await p.getByTestId('dash-catalog-toggle').click();
    await settle(p);
    await shot(p, 'dashboard-widget-catalog-1440-light');
    await p.getByTestId('dash-reset').click();
    await p.getByTestId('dash-edit-done').click();
    await p.waitForTimeout(900);
  }
  await c.close();
}
{
  const { c, p } = await ctx('dark', SIZES['1440']);
  await dashboard(p);
  await shot(p, 'dashboard-default-1440-dark', true);
  await p.getByTestId('navbar-avatar-btn').click();
  await settle(p);
  await shot(p, 'header-profile-menu-open-1440-dark');
  await c.close();
}
// 2. Integration Center
for (const [theme, k] of [['light', '1440'], ['dark', '1440'], ['light', '390'], ['light', '1920']]) {
  const { c, p } = await ctx(theme, SIZES[k]);
  await p.goto(`${BASE}/settings`);
  await p.getByTestId('settings-overview').waitFor({ timeout: 30_000 });
  await settle(p);
  await shot(p, `integration-center-${k}-${theme}`, true);
  await c.close();
}
// 3. rail project layer from another page
{
  const { c, p } = await ctx('light', SIZES['1440']);
  await p.goto(`${BASE}/projects/${PROJECT}`);
  await p.waitForTimeout(2500);
  await p.goto(`${BASE}/team`);
  await p.getByTestId('rail-project-layer').waitFor({ timeout: 30_000 });
  await settle(p);
  await shot(p, 'nav-rail-project-layer-team-1440-light');
  await c.close();
}
// 4. AI output states (daily brief): fresh, regenerating (previous kept), failure (previous kept), possibly outdated
{
  const { c, p } = await ctx('light', SIZES['1440']);
  await mode('ok');
  await p.evaluate(() => localStorage.setItem('board_view_mode', 'board'));
  await p.goto(`${BASE}/projects/${PROJECT}`);
  await p.locator('.app-container[data-hydrated="true"]').waitFor({ timeout: 30_000 });
  const open = async () => {
    await p.keyboard.press('Control+i');
    await p.getByTestId('open-ai-daily-brief-btn').click();
    await p.getByTestId('daily-brief-status').waitFor({ timeout: 30_000 });
    await settle(p);
  };
  await open();
  await shot(p, 'ai-daily-brief-fresh-1440-light');
  await mode('slow');
  await p.getByTestId('daily-brief-status-regenerate').click();
  await p.waitForTimeout(800);
  await shot(p, 'ai-daily-brief-regenerating-1440-light');
  await p.getByText('Aktuální').waitFor({ timeout: 20_000 });
  await mode('fail');
  await p.getByTestId('daily-brief-status-regenerate').click();
  await p.getByTestId('daily-brief-status').getByRole('alert').waitFor({ timeout: 20_000 });
  await shot(p, 'ai-daily-brief-failure-keeps-previous-1440-light');
  await mode('ok');
  // make it outdated: a relevant board change (rename a card through the UI is not needed; the seed's card priority via the drawer)
  await p.getByRole('button', { name: 'Rozumím, pokračovat' }).click();
  const card = p.locator('[data-testid^="card-"]').first();
  await card.click();
  const title = p.getByTestId('task-detail-drawer').locator('input, textarea').first();
  await title.fill(`${await title.inputValue()} (upraveno)`);
  await title.press('Tab');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(1500);
  await p.reload();
  await p.locator('.app-container[data-hydrated="true"]').waitFor({ timeout: 30_000 });
  await open();
  await shot(p, 'ai-daily-brief-stale-1440-light');
  await c.close();
}
await browser.close();
