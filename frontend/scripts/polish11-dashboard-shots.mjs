// FINAL POLISH 1.1 acceptance: final dashboard screenshots after the widget typography correction (demo mode, synthetic data).
//   node scripts/polish11-dashboard-shots.mjs <outDir> [baseUrl]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
const OUT = process.argv[2] ?? 'shots'; const BASE = process.argv[3] ?? 'http://127.0.0.1:3493';
mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
const S = JSON.stringify({ user: { id: 'e2e-user', email: 'e2e@clearspace.test', user_metadata: { display_name: 'Eva Vlčková' } }, access_token: 'mock-jwt-token-e2e-user' });
for (const pal of ['original', 'flow']) for (const theme of ['light', 'dark']) for (const [tag, vp] of [['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }], ['390', { width: 390, height: 844 }]]) {
  const c = await b.newContext({ viewport: vp, colorScheme: theme });
  await c.addInitScript(([s, p, t]) => { localStorage.setItem('kanban_mock_session', s); localStorage.setItem('clearspace-palette', p); localStorage.setItem('clearspace-theme', t); localStorage.setItem('board_view_mode', 'dashboard'); }, [S, pal, theme]);
  const p = await c.newPage();
  await p.goto(`${BASE}/projects/project-default`); await p.getByTestId('project-dashboard-grid').waitFor(); await p.waitForTimeout(1200);
  await p.screenshot({ path: join(OUT, `final-${pal}-${theme}-dashboard-${tag}.png`), fullPage: true });
  if (tag === '1440') {
    await p.getByTestId('dash-edit').click();
    await p.getByTestId('dash-narrower-deadlines').click();
    await p.getByTestId('dash-wider-velocity').click(); await p.waitForTimeout(600);
    await p.screenshot({ path: join(OUT, `final-${pal}-${theme}-dashboard-edit-resized-1440.png`), fullPage: false });
    await p.getByTestId('dash-reset').click(); await p.getByTestId('dash-edit-done').click();
  }
  console.log('shot', pal, theme, tag);
  await c.close();
}
await b.close();
