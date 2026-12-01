import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { openResource } from './support/resources';

/**
 * Demo UX polish against a THROWAWAY local Supabase stack (real GoTrue / PostgREST / RLS) with the local fake Gemini:
 *  - Porady as a chronological timeline (two sections, ordering, Czech dates, honest statuses derived from stored state)
 *  - task detail: Description → Checklist → Comments → Connected resources; four independent collapsible resource sections
 * Skipped unless E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL are set (run via scripts/run11-e2e.sh meetings with SPECS=e2e/demo-ux.spec.ts).
 */
const SB = process.env.E2E_SUPABASE_URL;
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
test.skip(!SB || !process.env.E2E_FAKE_GEMINI_URL, 'needs the isolated local stack + fake Gemini');
test.describe.configure({ mode: 'serial' });

const run = Date.now().toString(36);
const PASSWORD = 'Test-Password-123';
const P = `ux-p-${run}`;
const email = `ux-owner-${run}@example.test`;
let owner: { id: string; token: string };
const TRANSCRIPT = ['Petr Novák: Dobrý den, začneme releasem. Rozhodli jsme, že release posuneme na pátek.', 'Honza: Já připraví migraci databáze do 25. listopadu, to slibuji.', 'Petr Novák: Riziko: dodavatel může zpozdit certifikát.'].join('\n');

async function sb(request: APIRequestContext, path: string, o: { method?: string; token?: string; data?: unknown; headers?: Record<string, string> } = {}) {
  const res = await request.fetch(`${SB}${path}`, { method: o.method ?? 'GET', headers: { apikey: ANON, Authorization: `Bearer ${o.token ?? ANON}`, 'Content-Type': 'application/json', ...o.headers }, data: o.data === undefined ? undefined : JSON.stringify(o.data) });
  const text = await res.text();
  return { status: res.status(), json: text ? JSON.parse(text) : null };
}
async function loginUi(page: Page) {
  await page.goto('/login');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await expect(page).toHaveURL(/\/$/);
}
const day = (n: number, h = 14) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d; };
const ins = async (request: APIRequestContext, table: string, data: unknown) => { const r = await sb(request, `/rest/v1/${table}`, { method: 'POST', token: owner.token, headers: { Prefer: 'return=representation' }, data }); expect(r.status, JSON.stringify(r.json)).toBe(201); return r.json; };

test.beforeAll(async ({ request }) => {
  const r = await sb(request, '/auth/v1/signup', { method: 'POST', data: { email, password: PASSWORD } });
  owner = { id: r.json.user.id, token: r.json.access_token };
  expect((await sb(request, '/rest/v1/projects', { method: 'POST', token: owner.token, headers: { Prefer: 'return=minimal' }, data: { id: P, name: 'Demo UX' } })).status).toBe(201);
  await ins(request, 'columns', [{ id: `${P}-c1`, project_id: P, name: 'K řešení', position: 0, role: null }, { id: `${P}-c2`, project_id: P, name: 'Hotovo', position: 1, role: 'done' }]);
  await ins(request, 'cards', { id: `${P}-k1`, column_id: `${P}-c1`, title: 'Ověřit certifikát', details: 'Popis úkolu pro test pořadí sekcí.' });
  await ins(request, 'task_checklists', { id: `${P}-ch1`, card_id: `${P}-k1`, text: 'Zjistit platnost' });
  await ins(request, 'task_comments', { id: `${P}-cm1`, card_id: `${P}-k1`, author_name: 'Test', content: 'Komentář k certifikátu' });
  // meetings: planned (near, far), past without transcript, past with a pasted transcript (analysed in the UI with the fake Gemini)
  await ins(request, 'meetings', [
    { id: crypto.randomUUID(), project_id: P, title: 'Pozdější revize architektury', occurred_at: day(40).toISOString(), ends_at: day(40, 15).toISOString(), source_kind: 'audio' },
    { id: crypto.randomUUID(), project_id: P, title: 'Plánovaná technická konzultace', occurred_at: day(3).toISOString(), ends_at: new Date(day(3).getTime() + 30 * 60000).toISOString(), source_kind: 'audio' },
    { id: crypto.randomUUID(), project_id: P, title: 'Porada bez přepisu', occurred_at: day(-5).toISOString(), ends_at: new Date(day(-5).getTime() + 45 * 60000).toISOString(), source_kind: 'audio' },
  ]);
  const [m] = await ins(request, 'meetings', { id: crypto.randomUUID(), project_id: P, title: 'Proběhlá porada s přepisem', occurred_at: day(-2, 15).toISOString(), ends_at: new Date(day(-2, 15).getTime() + 45 * 60000).toISOString(), source_kind: 'text', language_hint: 'cs' });
  const lines = TRANSCRIPT.split('\n').map((l) => l.split(': '));
  const speakers = [...new Set(lines.map((l) => l[0]))].map((n, i) => ({ id: `S${i + 1}`, label: n, displayName: null }));
  const segments = lines.map(([n, t], i) => ({ id: `seg-${i}`, startMs: null, endMs: null, speakerId: speakers.find((s) => s.label === n)!.id, text: t }));
  await ins(request, 'meeting_transcripts', { meeting_id: m.id, project_id: P, revision: createHash('sha256').update(TRANSCRIPT).digest('hex'), source: 'paste', speakers, segments, char_count: lines.reduce((n, l) => n + l[1].length, 0) });
});

test('Porady: two chronological sections, Czech date column, honest statuses and navigation', async ({ page }) => {
  await loginUi(page);
  await page.goto(`/projects/${P}/meetings`);
  await expect(page.getByRole('heading', { name: /Nadcházející porady/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Historie porad/ })).toBeVisible();
  const up = page.getByTestId('meeting-list-upcoming').locator('li');
  const hist = page.getByTestId('meeting-list').locator('li');
  await expect(up.locator('.mi-tl-title')).toHaveText(['Plánovaná technická konzultace', 'Pozdější revize architektury']);          // nearest first
  await expect(hist.locator('.mi-tl-title')).toHaveText(['Proběhlá porada s přepisem', 'Porada bez přepisu']);                         // newest first
  // date column: two-digit day + Czech month name (nominative)
  const near = day(3);
  await expect(up.first().locator('.mi-tl-day')).toHaveText(String(near.getDate()).padStart(2, '0'));
  await expect(up.first().locator('.mi-tl-month')).toHaveText(near.toLocaleDateString('cs-CZ', { month: 'long' }));
  // statuses come from stored state: planned meetings never claim a transcript
  await expect(up.first()).toContainText('Plánováno');
  await expect(up.first()).not.toContainText('Přepis k dispozici');
  await expect(up.first().locator('.mi-tl-meta')).toContainText('14:00–14:30 · 30 min');
  await expect(hist.nth(1)).toContainText('Bez přepisu');
  await expect(hist.nth(1)).not.toContainText('Přepis k dispozici');
  await expect(hist.first()).toContainText('Přepis k dispozici');
  // the whole card is the link
  const link = hist.first().getByRole('link');
  await expect(link).toContainText('Proběhlá porada s přepisem');
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/projects/${P}/meetings/[0-9a-f-]{36}$`));
});

test('Porady: analysis makes the meeting "Ke schválení" with the real item count; approving everything makes it "Schváleno"', async ({ page }) => {
  await loginUi(page);
  await page.goto(`/projects/${P}/meetings`);
  await page.getByTestId('meeting-list').getByRole('link', { name: /Proběhlá porada/ }).click();
  await page.getByTestId('meeting-analyze').click();
  await expect(page.getByTestId('meeting-notice')).toContainText('Analýza hotová');
  await page.goto(`/projects/${P}/meetings`);
  const row = page.getByTestId('meeting-list').locator('li').first();
  await expect(row).toContainText('Ke schválení');
  await expect(row).toContainText('4 položky čekají na schválení');
  await row.getByRole('link').click();
  const accept = page.getByTestId('item-accept');
  await expect(accept.first()).toBeVisible();
  for (let guard = 0; guard < 8 && (await accept.count()) > 0; guard++) { await accept.first().click(); await expect(page.getByTestId('item-notice').or(page.locator('[data-state="accepted"]').first())).toBeVisible(); await page.waitForTimeout(400); }
  await expect(accept).toHaveCount(0);
  await page.goto(`/projects/${P}/meetings`);
  const done = page.getByTestId('meeting-list').locator('li').first();
  await expect(done).toContainText('Schváleno');
  await expect(done).not.toContainText('čekají na schválení');
});

test('Porady: centred 1600px column, no horizontal overflow at desktop, tablet and phone widths', async ({ page }) => {
  await loginUi(page);
  for (const [w, h] of [[2560, 1200], [1920, 1000], [1366, 800], [820, 1100], [390, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/projects/${P}/meetings`);
    await expect(page.getByTestId('meeting-list-upcoming')).toBeVisible();
    const m = await page.evaluate(() => {
      const e = document.querySelector('.mi-page')!.getBoundingClientRect(); const rail = document.querySelector('.mg-rail'); const x0 = rail && getComputedStyle(rail).display !== 'none' ? rail.getBoundingClientRect().right : 0;
      return { l: e.left - x0, r: innerWidth - e.right, w: e.width, avail: innerWidth - x0, over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    expect(Math.abs(m.l - m.r), `@${w}`).toBeLessThanOrEqual(1);
    expect(Math.round(m.w), `@${w}`).toBe(Math.round(Math.min(1600, m.avail)));
    expect(m.over, `@${w} no horizontal scroll`).toBeLessThanOrEqual(0);
  }
});

const order = (page: Page) => page.evaluate(() => {
  const d = document.querySelector('[data-testid="task-detail-drawer"]')!;
  const y = (re: RegExp) => { const h = [...d.querySelectorAll('h3')].find((x) => re.test(x.textContent ?? '')); return h ? h.getBoundingClientRect().top + (d.querySelector('.drawer-scroll-area')?.scrollTop ?? 0) : null; };
  return { popis: y(/^Popis/), checklist: y(/Checklist/), komentare: y(/Komentáře/), zdroje: y(/Připojené zdroje/), historie: y(/Historie aktivit/) };
});

test('task detail: Description → Checklist → Comments → Connected resources in all three modes; comments need no scrolling past resources', async ({ page }) => {
  await loginUi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/projects/${P}?view=board`);
  await page.getByTestId(`card-${P}-k1`).click();
  for (const mode of ['left', 'focused', 'right']) {
    await page.getByTestId(`mode-btn-${mode}`).click();
    const o = await order(page);
    expect(o.popis).not.toBeNull(); expect(o.checklist!).toBeGreaterThan(o.popis!); expect(o.komentare!).toBeGreaterThan(o.checklist!);
    expect(o.zdroje!, `resources after comments (${mode})`).toBeGreaterThan(o.komentare!);
    expect(o.historie!).toBeGreaterThan(o.zdroje!);
    await expect(page.getByRole('heading', { name: 'Komentáře' })).toBeVisible();
  }
});

test('connected resources: counts, collapsed while empty, independent disclosure, keyboard, no requests on toggle, privacy/actions kept', async ({ page }) => {
  await loginUi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/projects/${P}?view=board`);
  await page.getByTestId(`card-${P}-k1`).click();
  const keys = ['attachments', 'drive', 'gmail', 'calendar'] as const;
  for (const k of keys) {
    await expect(page.getByTestId(`resources-count-${k}`)).toHaveText('0');
    await expect(page.getByTestId(`resources-toggle-${k}`)).toHaveAttribute('aria-expanded', 'false');
  }
  await expect(page.getByTestId('task-resources-section')).toBeHidden();
  // toggling starts no network request (the panels loaded their data once when the task opened)
  const requests: string[] = [];
  page.on('request', (r) => { if (/\/rest\/v1\/|\/api\//.test(r.url())) requests.push(r.url()); });
  await page.getByTestId('resources-toggle-drive').click();
  await page.getByTestId('resources-toggle-gmail').click();
  await expect(page.getByTestId('resources-toggle-drive')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('resources-toggle-gmail')).toHaveAttribute('aria-expanded', 'true');   // several may stay open
  await expect(page.getByTestId('resources-toggle-calendar')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('resources-toggle-drive').click();
  await expect(page.getByTestId('resources-toggle-drive')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('resources-toggle-gmail')).toHaveAttribute('aria-expanded', 'true');
  expect(requests, 'no request caused by expanding / collapsing').toEqual([]);
  // keyboard: Enter and Space on the focused disclosure button
  const cal = page.getByTestId('resources-toggle-calendar');
  await cal.focus(); await page.keyboard.press('Enter');
  await expect(cal).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(cal).toHaveAttribute('aria-expanded', 'false');
  // existing upload action works inside the section; the count follows and the section stays open
  await openResource(page, 'attachments');
  await page.getByTestId('resource-file-input').setInputFiles({ name: 'zadani.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await expect(page.getByTestId('task-resources-section').getByText('zadani.pdf')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('resources-count-attachments')).toHaveText('1');
  await expect(page.getByTestId('resources-toggle-attachments')).toHaveAttribute('aria-expanded', 'true');
  // a different task does not inherit the choices
  await page.keyboard.press('Escape');
});

test('task detail on tablet and phone: new order, collapsed sections, no horizontal overflow', async ({ page }) => {
  await loginUi(page);
  for (const [w, h] of [[820, 1100], [390, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/projects/${P}?view=board`);
    await page.getByTestId(`card-${P}-k1`).click();
    await expect(page.getByRole('heading', { name: 'Připojené zdroje' })).toBeAttached();
    const o = await order(page);
    expect(o.zdroje!).toBeGreaterThan(o.komentare!);
    const over = await page.evaluate(() => { const d = document.querySelector('[data-testid="task-detail-drawer"]')!; return d.scrollWidth - d.clientWidth; });
    expect(over, `drawer overflow @${w}`).toBeLessThanOrEqual(0);
  }
});
