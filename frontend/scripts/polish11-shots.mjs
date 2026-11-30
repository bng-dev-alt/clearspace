// FINAL POLISH 1.1 review captures (demo mode, synthetic data only): the four palette x theme combinations on the key screens,
// System mode, phone width, and one video of the refined micro-interactions.
//   node scripts/polish11-shots.mjs <outDir> [baseUrl]          (demo server: NEXT_PUBLIC_FORCE_DEMO=1 next dev)
import { chromium } from '@playwright/test';
import { mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2] ?? 'shots';
const BASE = process.argv[3] ?? 'http://127.0.0.1:3493';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
const SESSION = JSON.stringify({ user: { id: 'e2e-user', email: 'e2e@clearspace.test', user_metadata: { display_name: 'Eva Vlčková' } }, access_token: 'mock-jwt-token-e2e-user' });
const PROFILES = JSON.stringify([{ id: 'e2e-user', email: 'e2e@clearspace.test', display_name: 'Eva Vlčková', created_at: '2026-11-01T00:00:00Z' }]);

async function ctx({ palette, theme, viewport = { width: 1440, height: 900 }, scheme = 'light', video = null }) {
  const c = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: scheme, recordVideo: video ? { dir: video, size: viewport } : undefined });
  await c.addInitScript(([s, p, pal, th]) => {
    localStorage.setItem('kanban_mock_session', s); localStorage.setItem('kanban_mock_profiles', p);
    localStorage.setItem('clearspace-palette', pal); localStorage.setItem('clearspace-theme', th);
  }, [SESSION, PROFILES, palette, theme]);
  return { c, p: await c.newPage() };
}
const view = (p, mode) => p.evaluate((m) => localStorage.setItem('board_view_mode', m), mode);
const ready = async (p) => { await p.locator('.app-container').first().waitFor(); await p.waitForTimeout(1400); };
async function shot(p, name, full = false) { await p.screenshot({ path: join(OUT, `${name}.png`), fullPage: full }); console.log('shot', name); }

for (const palette of ['original', 'flow']) {
  for (const theme of ['light', 'dark']) {
    const tag = `${palette}-${theme}`;
    const { c, p } = await ctx({ palette, theme, scheme: theme });
    await p.goto(`${BASE}/projects/project-default`); await view(p, 'dashboard'); await p.reload(); await ready(p);
    await shot(p, `${tag}-01-dashboard`, true);
    await p.getByTestId('navbar-avatar-btn').click(); await p.waitForTimeout(400);
    await shot(p, `${tag}-02-account-menu`);
    await p.keyboard.press('Escape');
    await p.getByTestId('dash-edit').click(); await p.getByTestId('dash-catalog-toggle').click(); await p.waitForTimeout(500);
    await shot(p, `${tag}-03-dashboard-edit-catalog`);
    await p.getByTestId('dash-edit-done').click();
    await view(p, 'board'); await p.reload(); await ready(p);
    await shot(p, `${tag}-04-board`);
    await p.getByTestId('card-card-3').click(); await p.waitForTimeout(700);
    await shot(p, `${tag}-05-task-drawer`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await p.getByRole('button', { name: /Nový úkol/i }).first().click(); await p.waitForTimeout(600);
    await shot(p, `${tag}-06-modal-form`);
    await p.keyboard.press('Escape');
    await p.goto(`${BASE}/team`); await ready(p);
    await shot(p, `${tag}-07-team`);
    await c.close();
    // phone
    const m = await ctx({ palette, theme, scheme: theme, viewport: { width: 390, height: 844 } });
    await m.p.goto(`${BASE}/projects/project-default`); await view(m.p, 'dashboard'); await m.p.reload(); await ready(m.p);
    await shot(m.p, `${tag}-08-phone-dashboard`);
    await m.p.getByTestId('navbar-burger').click(); await m.p.waitForTimeout(500);
    await shot(m.p, `${tag}-09-phone-menu`);
    await m.c.close();
  }
}
// System mode: no explicit theme choice + a dark OS -> dark, with each palette
for (const palette of ['original', 'flow']) {
  const { c, p } = await ctx({ palette, theme: 'system', scheme: 'dark' });
  await p.goto(`${BASE}/projects/project-default`); await view(p, 'dashboard'); await p.reload(); await ready(p);
  await shot(p, `${palette}-system-os-dark-dashboard`);
  await c.close();
}

// Video: the refined micro-interactions (Flow light), at real speed
const VID = join(OUT, 'video-tmp'); mkdirSync(VID, { recursive: true });
{
  const { c, p } = await ctx({ palette: 'flow', theme: 'light', video: VID });
  await p.goto(`${BASE}/projects/project-default`); await view(p, 'dashboard'); await p.reload(); await ready(p);
  const pause = (ms = 700) => p.waitForTimeout(ms);
  await p.getByTestId('navbar-avatar-btn').hover(); await pause(300);
  await p.getByTestId('navbar-avatar-btn').click(); await pause(900);            // account menu opens from its trigger
  await p.getByRole('menuitemradio', { name: 'Monograph Original' }).click(); await pause(900);   // palette switch, no colour cross-fade
  await p.getByRole('menuitemradio', { name: 'Monograph Flow' }).click(); await pause(700);
  await p.keyboard.press('Escape'); await pause(500);
  await p.getByTestId('dash-edit').click(); await pause(900);                   // edit strips arrive
  await p.getByTestId('dash-edit-burndown').getByRole('button', { name: /posunout dřív/ }).click(); await pause(900);   // FLIP reorder
  await p.getByTestId('dash-edit-burndown').getByRole('button', { name: /posunout později/ }).click(); await pause(900);
  await p.getByTestId('dash-catalog-toggle').click(); await pause(900);         // catalog settles in
  await p.getByTestId('dash-catalog-toggle').click(); await pause(400);
  await p.getByTestId('dash-edit-done').click(); await pause(500);
  await p.getByTestId('view-switch-board').click(); await pause(900);
  await p.getByTestId('card-card-3').hover(); await pause(700);                 // card details on hover
  await p.getByTestId('card-card-3').click(); await pause(1000);               // drawer enters
  await p.keyboard.press('Escape'); await pause(800);                          // drawer leaves faster
  await p.getByRole('button', { name: /Nový úkol/i }).first().click(); await pause(900);   // dialog: scrim fades, panel rises
  await p.keyboard.press('Escape'); await pause(600);
  await c.close();
  const f = readdirSync(VID).find((n) => n.endsWith('.webm'));
  if (f) { renameSync(join(VID, f), join(OUT, 'motion-flow-light.webm')); console.log('video motion-flow-light.webm'); }
}
await browser.close();
