import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Assistant UX/UI polish end to end against a THROWAWAY local Supabase stack with the LOCAL FAKE Gemini (no real AI, no credits).
 * Skipped unless E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL are set (same environment as e2e/v12-workspace.spec.ts).
 * Checked: the structured answer contract (counts == rows, verified ids only, nothing of another user's project), read-only behaviour
 * (the cards are byte-identical after the answers), text-only intents stay text, persistence of the structured block across a reload,
 * panel position left / centre / right + remembered width + phone layout, working row links, expandable lists and sources, keyboard use,
 * the AI-failure fallback keeping the structured part.
 */
const SB = process.env.E2E_SUPABASE_URL;
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const FAKE = process.env.E2E_FAKE_GEMINI_URL ?? '';
test.skip(!SB || !FAKE, 'needs E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL (isolated local stack + fake Gemini)');
test.describe.configure({ mode: 'serial' });

const run = Date.now().toString(36);
const PASSWORD = 'Test-Password-123';
const P1 = `uxa-${run}`, PB = `uxb-${run}`;
const N1 = `Atlas ${run}`, NB = `Tajný ${run}`;
const prague = (n = 0) => { const d = new Date(Date.now() + n * 86_400_000); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(d); };

async function sb(request: APIRequestContext, path: string, opts: { method?: string; token?: string; data?: unknown; headers?: Record<string, string> } = {}) {
  const res = await request.fetch(`${SB}${path}`, {
    method: opts.method ?? 'GET',
    headers: { apikey: ANON, Authorization: `Bearer ${opts.token ?? ANON}`, 'Content-Type': 'application/json', ...opts.headers },
    data: opts.data === undefined ? undefined : JSON.stringify(opts.data),
  });
  const text = await res.text();
  return { status: res.status(), json: text ? JSON.parse(text) : null };
}
async function signUp(request: APIRequestContext, email: string) {
  const r = await sb(request, '/auth/v1/signup', { method: 'POST', data: { email, password: PASSWORD } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { id: r.json.user.id as string, token: r.json.access_token as string, email };
}
type C = { title: string; due?: string; tag?: string; priority?: string };
async function project(request: APIRequestContext, token: string, id: string, name: string, cards: C[]) {
  expect((await sb(request, '/rest/v1/projects', { method: 'POST', token, headers: { Prefer: 'return=minimal' }, data: { id, name } })).status).toBe(201);
  expect((await sb(request, '/rest/v1/columns', { method: 'POST', token, data: [
    { id: `${id}-c1`, project_id: id, name: 'K řešení', role: 'todo', position: 0 }, { id: `${id}-c2`, project_id: id, name: 'Hotovo', role: 'done', position: 1 }] })).status).toBe(201);
  expect((await sb(request, '/rest/v1/cards', { method: 'POST', token, data: cards.map((c, i) => ({ id: `${id}-k${i}`, column_id: `${id}-c1`, title: c.title, due_date: c.due ?? null, tag: c.tag ?? null, priority: c.priority ?? null, position: i })) })).status).toBe(201);
}
const ask = (request: APIRequestContext, token: string, body: Record<string, unknown>) =>
  request.post('/api/intelligence/assistant', { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, data: JSON.stringify(body) });
const mode = (request: APIRequestContext, m: 'ok' | 'fail') => request.post(`${FAKE}/__mode/${m}`);
async function loginUi(page: Page, email: string) {
  await page.goto('/login');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await expect(page).toHaveURL(/\/$/);
}
// the rail button on desktop, the bottom-bar button at <= 900 px (tablet / phone layout)
const assistantButton = (page: Page) => page.locator('[data-testid="util-assistant"], [data-testid="bottom-assistant"]').filter({ visible: true }).first();
async function send(page: Page, q: string) {
  // the panel restores the stored conversation asynchronously: count only after that load finished
  await expect(page.getByTestId('assistant-messages')).toHaveAttribute('data-history-ready', 'true');
  const n = await page.getByTestId('assistant-answer').count();
  await page.getByTestId('assistant-input').fill(q);
  await page.getByTestId('assistant-send').click();
  await expect(page.getByTestId('assistant-answer')).toHaveCount(n + 1);
}

let A: { id: string; token: string; email: string };
let B: { id: string; token: string; email: string };
const cards = async (request: APIRequestContext) => (await sb(request, `/rest/v1/cards?select=*&column_id=like.${P1}*&order=id`, { token: A.token })).json;

test.beforeAll(async ({ request }) => {
  await mode(request, 'ok');
  A = await signUp(request, `ux-a-${run}@example.test`);
  B = await signUp(request, `ux-b-${run}@example.test`);
  await project(request, A.token, P1, N1, [
    { title: `Migrace ${run}`, due: prague(-3), priority: 'High' },                 // overdue
    { title: `Certifikát ${run}`, due: prague(2), tag: 'Blokováno' },               // soon + blocked
    { title: `Release notes ${run}`, due: prague(0) },                              // today = soon, not overdue
    { title: `Bez termínu ${run}` },
    ...Array.from({ length: 12 }, (_, i) => ({ title: `Dávka ${i} ${run}`, due: prague(-5 - i) })),   // large result
  ]);
  await project(request, B.token, PB, NB, [{ title: `TAJNÉ ${run}`, due: prague(-1) }]);
});

test('structured answer: counts equal the rows, only own verified ids, nothing foreign, cards untouched (read-only)', async ({ request }) => {
  const before = JSON.stringify(await cards(request));
  const r = await (await ask(request, A.token, { message: 'Hoří nám někde nějaké termíny?', projectId: P1 })).json();
  const s = r.answer.structured;
  expect(r.answer.kind).toBe('deterministic');
  expect(s.v).toBe(1);
  expect(s.scope).toMatchObject({ kind: 'project', projectName: N1, projects: 1 });
  expect(s.today).toBe(prague(0));
  const ind = Object.fromEntries(s.indicators.map((i: { key: string; value: number }) => [i.key, i.value]));
  expect(ind).toEqual({ overdue: 13, soon: 2, blocked: 1 });
  const g = Object.fromEntries(s.groups.map((x: { key: string }) => [x.key, x]));
  expect(g.overdue.total).toBe(13);
  expect(g.overdue.rows.length).toBe(13);
  expect(g.soon.rows.map((x: { id: string }) => x.id)).toEqual([`${P1}-k2`, `${P1}-k1`]);   // today, then +2 days
  expect(g.blocked.rows.map((x: { id: string }) => x.id)).toEqual([`${P1}-k1`]);
  const json = JSON.stringify(r);
  expect(json).not.toContain(PB);
  expect(json).not.toContain('TAJNÉ');
  for (const grp of s.groups) for (const row of grp.rows) expect(row.projectId).toBe(P1);
  expect(JSON.stringify(await cards(request))).toBe(before);                              // read-only: nothing changed
  // persisted as the last element of `sources`, split off again by the client
  const stored = await sb(request, `/rest/v1/assistant_messages?select=sources&role=eq.assistant&conversation_id=eq.${r.conversationId}`, { token: A.token });
  expect(stored.json[0].sources.at(-1)).toMatchObject({ type: 'structured', v: 1 });
});

test('ordinary and unsupported questions keep the plain text answer (no forced dashboard)', async ({ request }) => {
  for (const q of ['Kdo má nejvíce otevřených úkolů?', 'Napiš mi básničku o jaru']) {
    const r = await (await ask(request, A.token, { message: q, projectId: P1 })).json();
    expect(r.answer.structured, q).toBeUndefined();
    expect(r.answer.content.length).toBeGreaterThan(10);
  }
});

test('panel position: left / centred / right, remembered across a reload, resizable, phone layout', async ({ page }) => {
  await loginUi(page, A.email);
  await page.setViewportSize({ width: 1440, height: 900 });
  await assistantButton(page).click();
  const panel = page.getByTestId('assistant-panel');
  await expect(panel).toBeVisible();
  // the panel slides / zooms in for 0.26 s: measure only after the animation has settled
  const box = async () => { await page.waitForTimeout(450); return (await panel.boundingBox())!; };
  expect(await panel.getAttribute('data-placement')).toBe('right');
  const r0 = await box();
  expect(r0.x + r0.width).toBeCloseTo(1440, 0);
  await page.getByTestId('assistant-pos-left').click();
  await expect(panel).toHaveAttribute('data-placement', 'left');
  expect((await box()).x).toBeLessThan(80);                                              // at the screen edge (or just right of the nav rail)
  await page.getByTestId('assistant-pos-focused').click();
  const c = await box();
  expect(c.x + c.width / 2).toBeCloseTo(720, 0);                                         // centred floating window
  expect(c.width).toBeLessThanOrEqual(1040);
  await page.getByTestId('assistant-pos-left').click();
  // width: keyboard on the separator, stored and restored
  const sep = page.getByTestId('assistant-resize');
  await sep.focus();
  const w0 = (await box()).width;
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');                   // left panel: right = wider
  await expect.poll(async () => (await box()).width).toBeGreaterThan(w0 + 60);
  const w1 = Math.round((await box()).width);
  await page.reload();
  await expect(panel).toBeVisible();                                                      // the panel itself is restored open across a reload (sessionStorage)
  await expect(panel).toHaveAttribute('data-placement', 'left');
  expect(Math.abs((await box()).width - w1)).toBeLessThanOrEqual(1);
  // drag with the mouse (after the slide-in animation has settled)
  await page.waitForTimeout(500);
  const sb2 = (await sep.boundingBox())!;
  await page.mouse.move(sb2.x + sb2.width / 2, 400); await page.mouse.down(); await page.mouse.move(sb2.x + 160, 400, { steps: 6 }); await page.mouse.up();
  expect((await box()).width).toBeGreaterThan(w1 + 100);
  await sep.dblclick();
  await expect.poll(async () => await page.evaluate(() => localStorage.getItem('assistant_panel_width'))).toBeNull();
  // phone: full screen, no position switch, no resize handle
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByTestId('assistant-position')).toBeHidden();
  const m = await box();
  expect(m.width).toBeCloseTo(390, 0);
  expect(m.x).toBe(0);
  await expect(page.getByTestId('assistant-input')).toBeVisible();
});

test('structured answer in the panel: briefing, expandable lists, working links, sources, persistence', async ({ page, request }) => {
  await loginUi(page, A.email);
  await assistantButton(page).click();
  await page.getByTestId('assistant-pos-focused').click();
  await page.getByTestId('assistant-scope').selectOption(P1);
  await send(page, 'Hoří nám někde nějaké termíny?');
  const a = page.getByTestId('assistant-answer').last();
  await expect(a).toHaveAttribute('data-structured', 'true');
  await expect(a.getByTestId('assistant-scope-chip')).toContainText(`Projekt ${N1}`);
  await expect(a.getByTestId('assistant-indicators')).toContainText('13');
  const overdue = a.getByTestId('assistant-group-overdue');
  await expect(overdue.getByTestId('assistant-row-task')).toHaveCount(5);              // first view: short
  await overdue.getByRole('button', { name: /Zobrazit dalších 8/ }).click();
  await expect(overdue.getByTestId('assistant-row-task')).toHaveCount(13);
  await expect(overdue).toContainText('před');                                           // relative due date
  await expect(a.getByTestId('assistant-group-blocked')).not.toHaveAttribute('open', '');   // secondary group starts collapsed
  await expect(a.getByTestId('assistant-recommendations')).toContainText('Doporučený postup');
  const src = a.getByTestId('assistant-sources');
  await expect(src).toContainText('Zdroje a kontext');
  await src.locator('summary').click();
  await expect(src).toContainText('Europe/Prague');
  await expect(src).toContainText(N1);
  await expect(src.getByTestId('assistant-source-task').first()).toBeVisible();
  // the stored conversation comes back with its structure after a reload
  await page.reload();
  await expect(page.getByTestId('assistant-answer').last()).toHaveAttribute('data-structured', 'true');
  // a row link opens the task in ClearSpace
  const link = page.getByTestId('assistant-group-soon').first().getByTestId('assistant-row-link').first();
  const title = (await link.textContent())!.trim();
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/projects/${P1}`));                               // the app consumes ?task= once it opens the drawer
  await expect(page.getByTestId('task-detail-drawer')).toBeVisible();
  await expect(page.getByTestId('task-detail-drawer').locator('.drawer-title-input')).toHaveValue(title);   // the very task that was listed
  void request;
});

test('keyboard and accessibility: position buttons, separator, sections, Escape', async ({ page }) => {
  await loginUi(page, A.email);
  await assistantButton(page).click();
  await expect(page.getByTestId('assistant-input')).toBeFocused();                       // opens on the input, as before
  const pos = page.getByTestId('assistant-pos-left');
  await pos.focus();
  await page.keyboard.press('Enter');
  await expect(pos).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('assistant-position')).toHaveAttribute('role', 'group');
  await expect(page.getByTestId('assistant-resize')).toHaveAttribute('role', 'separator');
  await send(page, 'Hoří nám někde nějaké termíny?');
  const a = page.getByTestId('assistant-answer').last();
  const sum = a.locator('summary').first();
  await sum.focus();
  await page.keyboard.press('Enter');                                                    // native <details>: keyboard toggles a group
  await expect(a.getByTestId('assistant-group-overdue')).not.toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('assistant-panel')).toBeHidden();
});

test('AI unavailable: the computed answer and its structure are still shown, with the existing note', async ({ page, request }) => {
  await mode(request, 'fail');
  try {
    const r = await (await ask(request, A.token, { message: 'Na co bych se měl dnes soustředit?', projectId: P1 })).json();
    expect(r.answer.kind).toBe('deterministic');
    expect(r.answer.content).toContain('AI interpretace teď není k dispozici');
    expect(r.answer.structured?.v).toBe(1);
    await loginUi(page, A.email);
    await assistantButton(page).click();
    await expect(page.getByTestId('assistant-answer').last()).toContainText('Spočítáno z dat aplikace');
    await expect(page.getByTestId('assistant-ai-note')).toContainText('AI interpretace teď není k dispozici');   // the notice is visible, not lost
  } finally { await mode(request, 'ok'); }
});

test('dark theme: the panel and the briefing are rendered with the dark tokens', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('clearspace-theme', 'dark'));
  await loginUi(page, A.email);
  await assistantButton(page).click();
  const bg = await page.getByTestId('assistant-panel').evaluate((e) => getComputedStyle(e).backgroundColor);
  const [r, g, b] = bg.match(/\d+/g)!.map(Number);
  expect(r + g + b).toBeLessThan(150);
});
