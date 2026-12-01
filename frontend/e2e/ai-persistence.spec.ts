import { test, expect, type APIRequestContext, type Page, type Browser } from '@playwright/test';

/**
 * FP-06.07 saved AI results end to end against a THROWAWAY local Supabase stack with the LOCAL FAKE Gemini (no real AI, no credits).
 * Skipped unless E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL are set (scripts/run11-e2e.sh meetings).
 * What is checked: a generated result survives closing, another route, another project, a reload and a new session WITHOUT a model call;
 * it is marked possibly outdated when its inputs change; a failed / invalid regeneration keeps it; a double click makes one call;
 * task-level results follow the task; nobody else can read them.
 */
const SB = process.env.E2E_SUPABASE_URL;
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const FAKE = process.env.E2E_FAKE_GEMINI_URL ?? '';
test.skip(!SB || !FAKE, 'needs E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL (isolated local stack + fake Gemini)');
test.describe.configure({ mode: 'serial' });

const run = Date.now().toString(36);
const PASSWORD = 'Test-Password-123';
const P1 = `aip-a-${run}`;
const P2 = `aip-b-${run}`;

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
  return { id: r.json.user.id as string, token: r.json.access_token as string };
}
async function loginUi(page: Page, email: string) {
  await page.goto('/login');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await expect(page).toHaveURL(/\/$/);
}
const calls = async (request: APIRequestContext) => (await request.get(`${FAKE}/__stats`).then((r) => r.json())).calls as number;
const mode = (request: APIRequestContext, m: 'ok' | 'fail' | 'invalid' | 'slow') => request.post(`${FAKE}/__mode/${m}`);
async function makeProject(request: APIRequestContext, token: string, id: string, name: string, cardTitle: string) {
  expect((await sb(request, '/rest/v1/projects', { method: 'POST', token, headers: { Prefer: 'return=minimal' }, data: { id, name } })).status).toBe(201);
  expect((await sb(request, '/rest/v1/columns', { method: 'POST', token, data: [{ id: `${id}-c1`, project_id: id, name: 'K řešení', role: 'todo', position: 0 }, { id: `${id}-c2`, project_id: id, name: 'Hotovo', role: 'done', position: 1 }] })).status).toBe(201);
  expect((await sb(request, '/rest/v1/cards', { method: 'POST', token, data: [
    { id: `${id}-k1`, column_id: `${id}-c1`, title: cardTitle, position: 0 },
    { id: `${id}-k2`, column_id: `${id}-c1`, title: `${cardTitle} – druhý`, position: 1 },
  ] })).status).toBe(201);
}
async function board(page: Page, id: string) {
  await page.goto(`/projects/${id}?view=board`);
  await expect(page.locator('.app-container')).toHaveAttribute('data-hydrated', 'true');
}
async function openBrief(page: Page) {
  await page.keyboard.press('Control+i');
  await expect(page.getByTestId('project-intelligence-drawer')).toBeVisible();
  await page.getByTestId('open-ai-daily-brief-btn').click();
  await expect(page.getByTestId('ai-daily-brief-modal')).toBeVisible();
}
const closeBrief = (page: Page) => page.getByTestId('ai-daily-brief-modal').getByRole('button', { name: 'Rozumím, pokračovat' }).click();
const briefText = (page: Page) => page.getByTestId('ai-daily-brief-modal').locator('p').filter({ hasText: /^ok \(odpověď \d+\)$/ }).first();

const ownerEmail = `aip-owner-${run}@example.test`;
let owner: Awaited<ReturnType<typeof signUp>>;
let stranger: Awaited<ReturnType<typeof signUp>>;
let p1Text = '';

test.beforeAll(async ({ request }) => {
  owner = await signUp(request, ownerEmail);
  stranger = await signUp(request, `aip-stranger-${run}@example.test`);
  await makeProject(request, owner.token, P1, 'Persistence A', 'Analýza požadavků');
  await makeProject(request, owner.token, P2, 'Persistence B', 'Návrh rozhraní');
  await mode(request, 'ok');
});
test.afterAll(async ({ request }) => { await mode(request, 'ok'); });

test('daily brief: generated once, then shown after close, route change, project A -> B -> A, reload -- no further model call', async ({ page, request }) => {
  await loginUi(page, ownerEmail);
  await board(page, P1);
  const c0 = await calls(request);
  await openBrief(page);
  await expect(briefText(page)).toBeVisible({ timeout: 20_000 });
  p1Text = (await briefText(page).textContent())!;
  expect(await calls(request)).toBe(c0 + 1);
  await expect(page.getByTestId('daily-brief-status')).toContainText('Aktuální');
  await closeBrief(page);
  await openBrief(page);                                                     // close + reopen
  await expect(briefText(page)).toHaveText(p1Text);
  await closeBrief(page);
  await page.goto('/team');                                                  // another route
  await board(page, P2);                                                     // another project: its own brief
  await openBrief(page);
  await expect(briefText(page)).toBeVisible({ timeout: 20_000 });
  expect(await briefText(page).textContent()).not.toBe(p1Text);
  expect(await calls(request)).toBe(c0 + 2);
  await closeBrief(page);
  await board(page, P1);                                                     // back to A: A's saved brief, no call
  await openBrief(page);
  await expect(briefText(page)).toHaveText(p1Text);
  await page.reload();
  await expect(page.locator('.app-container')).toHaveAttribute('data-hydrated', 'true');
  await openBrief(page);
  await expect(briefText(page)).toHaveText(p1Text);
  expect(await calls(request)).toBe(c0 + 2);
  // the dashboard shows the SAME saved brief (one result per person and project)
  await closeBrief(page);
  await page.getByTestId('view-switch-dashboard').click();
  await expect(page.getByTestId('executive-summary-card')).toContainText(p1Text);
  await page.getByTestId('view-switch-board').click();
});

test('a new session (sign in again in a fresh browser) still has the saved brief, without a model call', async ({ browser, request }) => {
  const ctx = await (browser as Browser).newContext();
  const page = await ctx.newPage();
  const c0 = await calls(request);
  await loginUi(page, ownerEmail);
  await board(page, P1);
  await openBrief(page);
  await expect(briefText(page)).toHaveText(p1Text);
  expect(await calls(request)).toBe(c0);
  await ctx.close();
});

test('freshness: a change in another project keeps A current; a change in A marks it possibly outdated -- never regenerated automatically', async ({ page, request }) => {
  await loginUi(page, ownerEmail);
  await sb(request, `/rest/v1/cards?id=eq.${P2}-k2`, { method: 'PATCH', token: owner.token, data: { title: 'Jiný projekt změněn' } });
  await board(page, P1);
  await openBrief(page);
  await expect(page.getByTestId('daily-brief-status')).toContainText('Aktuální');
  await closeBrief(page);
  await sb(request, `/rest/v1/cards?id=eq.${P1}-k2`, { method: 'PATCH', token: owner.token, data: { title: 'Změněný úkol v A', priority: 'High' } });
  const c0 = await calls(request);
  await page.reload();
  await expect(page.locator('.app-container')).toHaveAttribute('data-hydrated', 'true');
  await openBrief(page);
  await expect(page.getByTestId('daily-brief-status')).toContainText('může být zastaralý');
  await expect(briefText(page)).toHaveText(p1Text);
  expect(await calls(request)).toBe(c0);
});

test('regeneration: failure and an invalid answer keep the saved brief; a double click makes ONE call; success replaces it', async ({ page, request }) => {
  await loginUi(page, ownerEmail);
  await board(page, P1);
  await openBrief(page);
  await expect(briefText(page)).toHaveText(p1Text);
  const regen = page.getByTestId('daily-brief-status-regenerate');
  await mode(request, 'fail');
  await regen.click();
  await expect(page.getByTestId('daily-brief-status').getByRole('alert')).toBeVisible({ timeout: 20_000 });
  await expect(briefText(page)).toHaveText(p1Text);
  await mode(request, 'invalid');
  await regen.click();
  await expect(page.getByTestId('daily-brief-status').getByRole('alert')).toContainText('Předchozí', { timeout: 20_000 });
  await expect(briefText(page)).toHaveText(p1Text);
  const saved = await sb(request, `/rest/v1/ai_outputs?select=output&project_id=eq.${P1}&feature=eq.daily_brief`, { token: owner.token });
  expect(saved.json[0].output.executiveSummary).toBe(p1Text);              // the database still holds the previous one
  await mode(request, 'slow');
  const c0 = await calls(request);
  await regen.click();
  await regen.click({ force: true });                                      // disabled while running: no second request
  await expect(page.getByTestId('daily-brief-status')).toContainText('Generuji');
  await expect(page.getByTestId('daily-brief-status')).toContainText('Aktuální', { timeout: 20_000 });
  expect(await calls(request)).toBe(c0 + 1);
  await expect(briefText(page)).not.toHaveText(p1Text);
  await mode(request, 'ok');
});

test('task level: the suggestion follows its task (A -> B -> A), survives a reload, and leaves with the task', async ({ page, request }) => {
  await loginUi(page, ownerEmail);
  await board(page, P1);
  const c0 = await calls(request);
  await page.getByTestId(`card-${P1}-k1`).click();
  await page.getByTestId('ai-improve-btn').click();
  await expect(page.getByTestId('ai-preview')).toContainText('Lepší popis', { timeout: 20_000 });
  expect(await calls(request)).toBe(c0 + 1);
  await page.keyboard.press('Escape');
  await page.getByTestId(`card-${P1}-k2`).click();
  await expect(page.getByTestId('ai-improve-btn')).toBeVisible();
  await expect(page.getByTestId('ai-preview')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.app-container')).toHaveAttribute('data-hydrated', 'true');
  await page.getByTestId(`card-${P1}-k1`).click();
  await expect(page.getByTestId('ai-preview')).toContainText('Lepší popis');
  await expect(page.getByTestId('improve-status')).toContainText('Aktuální');
  expect(await calls(request)).toBe(c0 + 1);
  await page.keyboard.press('Escape');
  expect((await sb(request, `/rest/v1/ai_outputs?select=subject&subject=eq.${P1}-k1`, { token: owner.token })).json).toHaveLength(1);
  await sb(request, `/rest/v1/cards?id=eq.${P1}-k1`, { method: 'DELETE', token: owner.token });
  expect((await sb(request, `/rest/v1/ai_outputs?select=subject&subject=eq.${P1}-k1`, { token: owner.token })).json).toHaveLength(0);
});

test('isolation: another account can neither read the saved results nor load them through the route', async ({ request }) => {
  expect((await sb(request, '/rest/v1/ai_outputs?select=id', { token: stranger.token })).json).toEqual([]);
  const r = await request.post('/api/intelligence/saved?feature=daily_brief', { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stranger.token}` }, data: { projectId: P1 } });
  expect(JSON.stringify(await r.json().catch(() => ({})))).not.toContain(p1Text || 'ok (odpověď');
  const anon = await request.post('/api/intelligence/saved?feature=daily_brief', { headers: { 'Content-Type': 'application/json' }, data: { projectId: P1 } });
  expect(anon.status()).toBe(401);
  // nobody can write a result directly
  const w = await sb(request, '/rest/v1/ai_outputs', { method: 'POST', token: owner.token, data: { project_id: P1, feature: 'daily_brief', output: {}, input_fingerprint: 'a'.repeat(64), request_started_at: new Date().toISOString() } });
  expect(w.status).toBeGreaterThanOrEqual(400);
});
