#!/usr/bin/env node
// Portfolio MINI: seeds ONE synthetic project on the LOCAL meetings stack and captures the curated /portfolio screenshots.
// Everything is local: Supabase on 127.0.0.1, Google MOCK (scripts/google-mock.mjs), fake Soniox, fake Gemini. No paid call, no real account.
//   eval "$(MEETINGS_STACK_NAME=cs-portfolio-sb scripts/meetings-stack.sh env)"      # E2E_SUPABASE_* of the local stack
//   ACC=<stack dir>/collab-accounts.env OUT=public/portfolio/raw node scripts/portfolio-capture.mjs [seed|shots|all]
// The app must run via `meetings-stack.sh app` with NEXT_PUBLIC_ENABLE_MONOGRAPH=1 and GEMINI_BASE_URL -> fake Gemini (dev login as alice).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const env = (k, d) => { const v = process.env[k] ?? d; if (!v) throw new Error(`missing ${k}`); return v; };
const SB = env('E2E_SUPABASE_URL'), ANON = env('E2E_SUPABASE_ANON_KEY'), SERVICE = env('E2E_SUPABASE_SERVICE_KEY');
const BASE = env('BASE_URL', 'http://127.0.0.1:3481'), SONIOX = env('FAKE_SONIOX_URL', 'http://127.0.0.1:55643');
const OUT = path.resolve(env('OUT', 'public/portfolio/raw'));
const CHROMIUM = env('PW_CHROMIUM_PATH', `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell`);
for (const u of [SB, BASE, SONIOX]) if (!/^http:\/\/127\.0\.0\.1:\d+/.test(u)) throw new Error(`refusing: ${u} is not local`);
const MODE = process.argv[2] || 'all';
const ANNA = '100000000000000000001';   // Google mock account "Anna (simulace)"
const P = 'pf-corvane';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isoDay = (offset) => { const d = new Date(Date.UTC(2026, 10, 29 + offset)); return d.toISOString().slice(0, 10); };

const admin = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
async function rest(p, { method = 'GET', token = SERVICE, data, prefer = 'return=minimal' } = {}) {
  const r = await fetch(`${SB}${p}`, { method, headers: { apikey: token === SERVICE ? SERVICE : ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: prefer }, body: data === undefined ? undefined : JSON.stringify(data) });
  const t = await r.text(); let json = null; try { json = t ? JSON.parse(t) : null; } catch { json = t; }
  if (r.status >= 300) throw new Error(`${method} ${p}: ${r.status} ${t.slice(0, 200)}`);
  return json;
}

async function seedData() {
  const users = (await (await fetch(`${SB}/auth/v1/admin/users?per_page=100`, { headers: admin })).json()).users;
  const alice = users.find((u) => u.email === 'alice@collab.test');
  if (!alice) throw new Error('alice@collab.test missing: start the app via meetings-stack.sh app first');
  // synthetic identity for the screenshots (display name only; the account stays the local test account)
  await fetch(`${SB}/auth/v1/admin/users/${alice.id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ user_metadata: { display_name: 'Eva Vlčková' } }) });
  await rest(`/rest/v1/profiles?id=eq.${alice.id}`, { method: 'PATCH', data: { display_name: 'Eva Vlčková' } });
  await rest(`/rest/v1/workspace_members?profile_id=eq.${alice.id}`, { method: 'PATCH', data: { full_name: 'Eva Vlčková', initials: 'EV', job_title: 'Projektová manažerka' } });
  const pass = fs.readFileSync(env('ACC'), 'utf8').match(/^COLLAB_PASSWORD=(.*)$/m)[1];
  const tok = (await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'alice@collab.test', password: pass }) })).json()).access_token;

  const exists = await rest(`/rest/v1/projects?id=eq.${P}&select=id`, { prefer: 'return=representation' });
  if (exists.length) { console.log('project already seeded'); return; }
  await rest('/rest/v1/projects', { method: 'POST', token: tok, data: { id: P, name: 'Redesign zákaznického portálu' } });
  const cols = [['c1', 'K řešení', 'todo'], ['c2', 'V průběhu', 'doing'], ['c3', 'Ke kontrole', 'review'], ['c4', 'Hotovo', 'done']];
  await rest('/rest/v1/columns', { method: 'POST', token: tok, data: cols.map(([k, n, role], i) => ({ id: `${P}-${k}`, project_id: P, name: n, position: i, role, role_source: 'user' })) });
  const team = [['wm-pf-honza', 'Honza Novák', 'HN', 'Backend vývojář'], ['wm-pf-petra', 'Petra Šimková', 'PŠ', 'UX designérka'], ['wm-pf-lukas', 'Lukáš Horák', 'LH', 'Tester']];
  await rest('/rest/v1/workspace_members', { method: 'POST', token: tok, data: team.map(([id, full_name, initials, job_title]) => ({ id, owner_id: alice.id, full_name, initials, job_title })) });
  await rest('/rest/v1/project_members', { method: 'POST', token: tok, data: team.map(([id]) => ({ project_id: P, member_id: id })) });
  const who = Object.fromEntries(team.map(([id, n, i]) => [id, { name: n, initials: i }]));
  const cards = [
    ['k1', 'c1', 'Připravit podklady pro kickoff s klientem', 'High', 'wm-pf-petra', 2, 'Klient'],
    ['k2', 'c1', 'Sepsat akceptační kritéria pro přihlášení zákazníka', 'Medium', 'wm-pf-lukas', 6, 'QA'],
    ['k3', 'c1', 'Zajistit školení týmu podpory', 'Low', null, 16, 'Provoz'],
    ['k4', 'c2', 'Wireframy nové objednávkové stránky', 'High', 'wm-pf-petra', 1, 'UX'],
    ['k5', 'c2', 'API pro historii objednávek', 'Medium', 'wm-pf-honza', 4, 'Vývoj'],
    ['k6', 'c3', 'Přístupnost formulářů (WCAG 2.1 AA)', 'Medium', 'wm-pf-lukas', -1, 'QA'],
    ['k7', 'c3', 'Návrh rozpočtu fáze 2', 'Low', null, 9, 'Klient'],
    ['k8', 'c4', 'Smlouva o dílo podepsána', 'Low', null, -6, 'Klient'],
    ['k9', 'c4', 'Analýza současného portálu', 'Medium', 'wm-pf-petra', -10, 'UX'],
  ];
  await rest('/rest/v1/cards', { method: 'POST', token: tok, data: cards.map(([k, c, title, priority, m, due, tag], i) => ({
    id: `${P}-${k}`, column_id: `${P}-${c}`, project_id: P, title, priority, tag, position: i, due_date: isoDay(due),
    assignee_name: m ? who[m].name : null, assignee_initials: m ? who[m].initials : null,
  })) });
  const assigned = cards.filter((c) => c[4]);
  await rest('/rest/v1/card_assignees', { method: 'POST', token: tok, data: assigned.map(([k, , , , m]) => ({ card_id: `${P}-${k}`, member_id: m, position: 0 })) });
  console.log('seeded data');
}

async function signedIn(browser, { width = 1440, height = 900, theme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme });
  await ctx.addInitScript(([t]) => { localStorage.setItem('clearspace-theme', t); localStorage.setItem('clearspace-style', 'monograph'); }, [theme]);
  await ctx.addInitScript(() => { const s = document.createElement('style'); s.textContent = 'nextjs-portal,[data-nextjs-toast],[data-next-badge-root]{display:none !important}'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s)); });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?login=auto`);
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)) && !location.pathname.startsWith('/login'), null, { timeout: 60000 });
  return { ctx, page };
}
const ready = async (page) => {
  await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 15000 });
  await page.waitForFunction(() => !/Načít(ání|ám)|Zjišťuji stav/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
  await wait(500);
};
async function consent(page, extra) {
  await page.getByTestId('mock-banner').waitFor();
  await page.getByTestId('mock-account').selectOption(ANNA);
  if (extra) await extra(page);
  await page.getByTestId('mock-allow').click();
}

async function seedUi(browser) {
  const { ctx, page } = await signedIn(browser);
  // 1. Google (SIMULATION): Drive, then Gmail and Calendar incrementally
  await page.goto(`${BASE}/settings`); await ready(page);
  const card = page.getByTestId('google-connection-card');
  if (!(await page.getByTestId('drive-service-state').textContent()).includes('Povoleno')) { await card.getByTestId('google-connect').click(); await consent(page); }
  await page.getByTestId('drive-service-state').filter({ hasText: 'Povoleno' }).waitFor();
  if (!(await page.getByTestId('gmail-service-state').textContent()).includes('Povoleno')) { await page.getByTestId('gmail-connect-settings').click(); await consent(page); }
  await page.getByTestId('gmail-service-state').filter({ hasText: 'Povoleno' }).waitFor();
  await ready(page);
  if (await page.getByTestId('calendar-connect-settings').count()) { await page.getByTestId('calendar-connect-settings').click(); await consent(page); }
  await page.getByTestId('google-connection-card').filter({ hasText: 'Google Kalendář' }).waitFor();
  await page.getByTestId('calendar-connect-settings').waitFor({ state: 'detached', timeout: 20000 });
  await ready(page);
  // 2. task context: Drive files, one e-mail conversation, one calendar event
  await page.goto(`${BASE}/projects/${P}`); await ready(page);
  await page.getByTestId(`card-${P}-k1`).click();
  const drawer = page.getByTestId('task-detail-drawer');
  const drive = drawer.getByTestId('task-drive-section');
  if (!(await drive.getByTestId('drive-list').locator('li').count().catch(() => 0))) {
    await drive.getByTestId('drive-attach').click();
    const picker = page.getByTestId('mock-picker'); await picker.waitFor();
    for (const id of ['mockDoc_SmlouvaCorvane01', 'mockDoc_Harmonogram0001']) await picker.getByTestId(`mock-pick-${id}`).check();
    await picker.getByTestId('mock-picker-select').click();
    await drive.getByTestId('drive-list').locator('li').nth(1).waitFor();
  }
  const gm = drawer.getByTestId('task-gmail-section');
  if ((await gm.innerText()).includes('(0)')) {
  await gm.getByTestId('gmail-attach').click();
  const gp = page.getByTestId('gmail-picker');
  await gp.getByTestId('gmail-filter-text').fill('redesign');
  await gp.getByTestId('gmail-search-submit').click();
  await gp.getByTestId('gmail-results').locator('li').first().waitFor();
  await gp.locator('input[type="checkbox"]').first().check();
  await gp.getByTestId('gmail-attach-selected').click();
  await wait(1200);
  }
  const cal = drawer.getByTestId('task-calendar-section');
  if ((await cal.innerText()).includes('(0)')) {
  await cal.getByTestId('calendar-attach').click();
  const cp = page.getByTestId('calendar-picker');
  await cp.getByTestId('calendar-filter-from').fill('2026-12-01');
  await cp.getByTestId('calendar-filter-to').fill('2026-12-31');
  await cp.getByTestId('calendar-filter-q').fill('Kickoff');
  await cp.getByTestId('calendar-search-submit').click();
  await cp.getByTestId('calendar-pick-kickoffcorvane0001').check();
  await cp.getByTestId('calendar-attach-selected').click();
  await wait(1200);
  }
  await page.keyboard.press('Escape');
  // 3. meeting: audio upload -> fake Soniox transcript -> fake Gemini analysis -> human decisions
  const TURNS = [
    { speaker: '1', text: 'Projdeme plán spuštění portálu. Rozhodli jsme, že release posuneme na pátek, aby byl čas na testy.' },
    { speaker: '2', text: 'Honza připraví migraci databáze do 4. prosince, to slibuji.' },
    { speaker: '1', text: 'Testovací prostředí zatím necháme, zůstává až do spuštění.' },
    { speaker: '2', text: 'Riziko: dodavatel může zpozdit certifikát pro novou doménu.' },
    { speaker: '1', text: 'Kdo zajistí školení týmu? Nevíme zatím, vrátíme se k tomu příští týden.' },
    { speaker: '2', text: 'Wireframy objednávkové stránky budou ke kontrole ve středu.' },
  ];
  await fetch(`${SONIOX}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reset: true, mode: 'ok', pollsUntilDone: 1, durationMs: 1_260_000, fetchAudio: true, turns: TURNS }) });
  await page.goto(`${BASE}/projects/${P}/meetings`); await ready(page);
  await page.getByTestId('meeting-new').click();
  await page.getByTestId('mode-audio').click();
  await page.getByLabel('Název porady').fill('Plánování spuštění portálu');
  await page.getByTestId('audio-file').setInputFiles({ name: 'porada.mp3', mimeType: 'audio/mpeg', buffer: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(125)]) });
  await page.getByTestId('audio-consent').check();
  await page.getByTestId('meeting-create').click();
  await page.waitForURL(new RegExp(`/projects/${P}/meetings/[0-9a-f-]{36}$`), { timeout: 30000 });
  const meetingId = page.url().split('/').pop();
  await page.getByTestId('stt-start').click();
  for (let i = 0; i < 15; i++) {
    if (await page.getByTestId('stt-state').filter({ hasText: /Přepis hotov/ }).count()) break;
    const b = page.getByTestId('stt-check'); if (await b.count()) await b.click();
    await wait(700);
  }
  await page.locator('summary', { hasText: 'Jména mluvčích' }).click();
  await page.locator('#sp-S1').fill('Eva Vlčková');
  await page.locator('#sp-S2').fill('Honza Novák');
  await page.getByTestId('save-speakers').click();
  await page.getByTestId('segment-seg-0-0').waitFor();
  await page.getByTestId('meeting-analyze').click();
  await page.getByTestId('meeting-notice').filter({ hasText: 'Analýza hotová' }).waitFor({ timeout: 30000 });
  const item = (t) => page.locator('[data-testid^="item-"][data-kind]', { hasText: t });
  await item('Release se posouvá na pátek.').getByTestId('item-accept').click();
  const migr = item('Připravit migraci databáze.');
  await migr.getByTestId('item-create').click();
  await migr.getByTestId('use-suggested-assignee').click();
  await migr.getByTestId('create-due').fill('2026-12-04');
  await migr.getByTestId('create-confirm').click();
  await migr.getByTestId('applied-info').waitFor();
  fs.writeFileSync(path.join(OUT, 'ctx.json'), JSON.stringify({ meetingId }));
  await ctx.close();
  console.log('seeded ui, meeting', meetingId);
}

async function shots(browser) {
  const { meetingId } = JSON.parse(fs.readFileSync(path.join(OUT, 'ctx.json'), 'utf8'));
  const report = [];
  const take = async (name, fn, opts) => {
    const { ctx, page } = await signedIn(browser, opts);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));
    try { await fn(page); report.push(`ok   ${name}${errors.length ? ' pageerrors: ' + errors.join(' | ') : ''}`); }
    catch (e) { report.push(`FAIL ${name}: ${String(e.message).split('\n')[0]}`); }
    await ctx.close();
  };
  const file = (n) => path.join(OUT, `${n}.png`);
  const board = async (page) => { await page.goto(`${BASE}/projects/${P}`); await page.locator('[data-hydrated="true"] [data-testid="board-container"]').waitFor(); await ready(page); };

  await take('01-nastenka', async (page) => { await board(page); await page.screenshot({ path: file('01-nastenka') }); });
  await take('02-detail-ukolu', async (page) => {
    await board(page);
    await page.getByTestId(`card-${P}-k1`).click();
    const drawer = page.getByTestId('task-detail-drawer'); await drawer.waitFor(); await ready(page);
    const note = drawer.getByTestId('task-calendar-section').getByTestId('calendar-privacy-note');
    await note.getByTestId('calendar-privacy-note-toggle').click(); await wait(400);
    await drawer.getByTestId('task-drive-section').scrollIntoViewIfNeeded(); await wait(300);
    await page.screenshot({ path: file('02-detail-ukolu') });
  }, { width: 1440, height: 1000 });
  await take('03-kalendar', async (page) => {
    await board(page);
    await page.getByTestId('view-switch-calendar').click(); await ready(page);
    await page.getByTestId('calendar-next').click(); await ready(page);
    await page.locator('.calendar-month-title').evaluate((el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -40); }); await wait(300);
    await page.screenshot({ path: file('03-kalendar') });
  });
  await take('04-porada', async (page) => {
    await page.goto(`${BASE}/projects/${P}/meetings/${meetingId}`); await page.getByTestId('meeting-detail').waitFor(); await ready(page);
    await page.locator('[data-testid^="item-"][data-kind]').first().scrollIntoViewIfNeeded(); await wait(300);
    await page.evaluate(() => window.scrollBy(0, -120)); await wait(300);
    await page.screenshot({ path: file('04-porada') });
  }, { width: 1440, height: 1000 });
  await take('05-intelligence', async (page) => {
    await board(page);
    await page.keyboard.press('Control+i');
    await page.getByTestId('project-intelligence-drawer').waitFor(); await ready(page);
    await page.evaluate(() => document.activeElement?.blur()); await wait(800);
    await page.getByTestId('project-intelligence-drawer').screenshot({ path: file('05-intelligence') });
  });
  await take('06-propojene-ucty', async (page) => {
    await page.goto(`${BASE}/settings`); await page.getByTestId('google-connection-card').waitFor(); await ready(page);
    await page.getByTestId('google-connection-card').screenshot({ path: file('06-propojene-ucty') });
  });
  await take('07-mobil', async (page) => { await board(page); await page.screenshot({ path: file('07-mobil') }); }, { width: 390, height: 844 });
  await take('08-tmavy-rezim', async (page) => { await board(page); await page.evaluate(() => window.scrollTo(0, 600)); await wait(300); await page.screenshot({ path: file('08-tmavy-rezim') }); }, { theme: 'dark' });
  console.log(report.join('\n'));
}

// Communication Hub (SIMULATION): after `e2e/hub.spec.ts` ran on the local hub stack (scripts/hub-stack.sh, port 3471), sign in as the
// synthetic owner that spec created (HUB_EMAIL, password from the spec) and capture the project integrations modal.
async function hubShots(browser) {
  const email = env('HUB_EMAIL'), password = env('HUB_PASSWORD');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { localStorage.setItem('clearspace-theme', 'light'); localStorage.setItem('clearspace-style', 'monograph'); });
  await ctx.addInitScript(() => { const s = document.createElement('style'); s.textContent = 'nextjs-portal,[data-nextjs-toast],[data-next-badge-root]{display:none !important}'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s)); });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login?login=manual`);
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.goto(`${BASE}/projects/${env('HUB_PROJECT')}`); await page.locator('[data-hydrated="true"] [data-testid="board-container"]').waitFor(); await ready(page);
  await page.getByTestId('project-integrations-btn').click(); await wait(1200);
  const modal = page.getByRole('dialog').first();
  await modal.evaluate((el) => { const sc = el.querySelector('[class*="body"], .modal-body') || el; sc.scrollTop = 0; });
  await wait(400);
  await modal.screenshot({ path: path.join(OUT, '09-komunikacni-hub.png') });
  await ctx.close();
  console.log('ok   09-komunikacni-hub');
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROMIUM });
try {
  if (MODE === 'seed' || MODE === 'all') { await seedData(); await seedUi(browser); }
  if (MODE === 'ui') await seedUi(browser);
  if (MODE === 'hub') await hubShots(browser);
  if (MODE === 'shots' || MODE === 'all') await shots(browser);
} finally { await browser.close(); }
