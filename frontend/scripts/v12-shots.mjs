// V1.2 visual acceptance captures against the LOCAL stack (synthetic data from scripts/v12-seed.mjs, fake Gemini, DEV login as alice).
//   node scripts/v12-shots.mjs <outDir> [baseUrl] [fakeGeminiUrl]       (app: meetings-stack.sh app with GEMINI_BASE_URL -> fake Gemini)
// Four palette x theme combinations on the key screens, representative widths, phone layouts, assistant states, the cleanup preview.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2] ?? 'shots';
const BASE = process.argv[3] ?? 'http://127.0.0.1:3481';
const FAKE = process.argv[4] ?? 'http://127.0.0.1:55648';
if (!/^http:\/\/127\.0\.0\.1:/.test(BASE)) { console.error('refusing: local app only'); process.exit(2); }
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
const fake = (m) => fetch(`${FAKE}/__mode/${m}`, { method: 'POST' });

async function ctx({ palette = 'original', theme = 'light', viewport = { width: 1440, height: 900 } } = {}) {
  const c = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: theme === 'dark' ? 'dark' : 'light' });
  await c.addInitScript(([pal, th]) => {
    if (sessionStorage.getItem('v12shots')) return;
    sessionStorage.setItem('v12shots', '1');
    localStorage.setItem('clearspace-palette', pal); localStorage.setItem('clearspace-theme', th);
    localStorage.setItem('projects_view_mode', 'list'); localStorage.setItem('board_view_mode', 'dashboard');
    localStorage.setItem('hide_hero_section', 'false');
  }, [palette, theme]);
  const p = await c.newPage();
  await p.goto(`${BASE}/?login=auto`);
  await p.waitForURL(/127\.0\.0\.1:\d+\/(\?.*)?$/, { timeout: 30000 }).catch(() => {});
  await p.locator('[data-testid="project-list"]').waitFor({ timeout: 30000 });
  return { c, p };
}
const settle = (p, ms = 1200) => p.waitForTimeout(ms);
async function shot(p, name, full = false) { await p.screenshot({ path: join(OUT, `${name}.png`), fullPage: full }); console.log('shot', name); }
async function ask(p, q) {
  await p.getByTestId('assistant-input').fill(q);
  await p.getByTestId('assistant-send').click();
  await p.getByTestId('assistant-loading').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  await settle(p, 500);
}

await fake('ok');
for (const palette of ['original', 'flow']) {
  for (const theme of ['light', 'dark']) {
    const tag = `${palette}-${theme}`;
    const { c, p } = await ctx({ palette, theme });
    await settle(p);
    await shot(p, `${tag}-01-projects-list`);
    await p.getByTestId('project-filter').selectOption('attention'); await settle(p, 400);
    await shot(p, `${tag}-02-projects-filtered`);
    await p.getByTestId('project-filter').selectOption('all');
    await p.getByTestId('projects-view-tiles').click(); await settle(p, 600);
    await shot(p, `${tag}-03-projects-tiles`);
    await p.getByTestId('projects-view-list').click();
    await p.getByTestId('util-appearance').click(); await settle(p, 300);
    await shot(p, `${tag}-04-rail-utilities-appearance`);
    await p.keyboard.press('Escape');
    await p.goto(`${BASE}/calendar`); await p.getByTestId('global-calendar').waitFor(); await settle(p, 1500);
    await shot(p, `${tag}-05-global-calendar-month`, true);
    await p.getByTestId('gc-project-filter').selectOption({ label: 'Corvane' }); await p.getByTestId('gc-view-week').click(); await settle(p, 800);
    await shot(p, `${tag}-06-global-calendar-week-filtered`);
    await p.getByTestId('gc-project-filter').selectOption(''); await p.getByTestId('gc-view-month').click();
    await p.goto(`${BASE}/projects/v12-corvane`); await settle(p, 2500);
    await shot(p, `${tag}-07-project-prehled-tabs`);
    await p.getByTestId('util-assistant').click(); await p.getByTestId('assistant-panel').waitFor(); await settle(p, 1200);
    await shot(p, `${tag}-08-assistant-open`);
    if (tag === 'original-light') {
      await p.getByTestId('assistant-new').click(); await settle(p, 300);
      await shot(p, `${tag}-09-assistant-initial`);
      await ask(p, 'Hoří nám někde nějaké termíny?');
      await shot(p, `${tag}-10-assistant-deterministic-sources`);
      await ask(p, 'Připrav mi souhrn aktivních projektů.');
      await shot(p, `${tag}-11-assistant-ai-sources`);
      await fake('slow');
      await p.getByTestId('assistant-input').fill('Na co bych se měl dnes soustředit?'); await p.getByTestId('assistant-send').click(); await settle(p, 800);
      await shot(p, `${tag}-12-assistant-loading`);
      await p.getByTestId('assistant-loading').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await fake('ok');
      // error state (synthetic: the route answer is replaced by a rate-limit response in this browser only)
      await p.route('**/api/intelligence/assistant', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ code: 'rate_limited', error: 'Příliš mnoho AI požadavků. Zkuste to prosím za minutu.' }) }));
      await ask(p, 'Kdo má nejvíce otevřených úkolů?');
      await shot(p, `${tag}-13-assistant-error`);
      await p.unroute('**/api/intelligence/assistant');
    }
    await p.getByTestId('assistant-close').click();
    // task description cleanup preview (new task dialog)
    await p.getByTestId('view-switch-board').click(); await settle(p, 1200);
    await p.getByRole('button', { name: /Nový úkol/i }).first().click(); await settle(p, 500);
    await p.locator('.modal-content input').first().fill('Příprava releasu');
    await p.locator('#card-details').fill('takze musime asi do patku 5.12 pripravit release notes, mozna i video. pokud klient potvrdi tak i preklad do anglictiny.');
    await p.getByTestId('add-describe-ai-btn').click(); await p.getByTestId('add-describe-ai-preview').waitFor({ timeout: 20000 }); await settle(p, 300);
    await shot(p, `${tag}-14-describe-ai-preview`);
    await p.keyboard.press('Escape');
    await c.close();
  }
}

// representative widths (Original Light)
for (const [w, h] of [[1920, 1080], [1366, 768], [1024, 768], [768, 1024]]) {
  const { c, p } = await ctx({ viewport: { width: w, height: h } });
  await settle(p);
  await shot(p, `width-${w}-projects`);
  await p.goto(`${BASE}/calendar`); await p.getByTestId('global-calendar').waitFor(); await settle(p, 1500);
  await shot(p, `width-${w}-calendar`);
  await c.close();
}
// phone
for (const theme of ['light', 'dark']) {
  const { c, p } = await ctx({ theme, viewport: { width: 390, height: 844 } });
  await settle(p);
  await shot(p, `phone-${theme}-projects`, true);
  await p.goto(`${BASE}/calendar`); await p.getByTestId('global-calendar').waitFor(); await settle(p, 1500);
  await shot(p, `phone-${theme}-calendar-list`, true);
  await p.getByTestId('bottom-assistant').click(); await p.getByTestId('assistant-panel').waitFor(); await settle(p, 1200);
  await shot(p, `phone-${theme}-assistant`);
  await p.getByTestId('assistant-close').click();
  await p.goto(`${BASE}/projects/v12-corvane`); await settle(p, 2500);
  await shot(p, `phone-${theme}-project-tabs`);
  await c.close();
}
await browser.close();
console.log('done');
