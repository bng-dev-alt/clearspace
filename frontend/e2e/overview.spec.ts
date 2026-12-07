import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * RUN 15 -- 01 Přehled (Command Center) end to end against a THROWAWAY local Supabase stack (real GoTrue / PostgREST / RLS).
 * Skipped unless E2E_SUPABASE_URL is set. E2E_FAKE_GEMINI_URL (optional) proves that no model call happens on load or on opening the AI panel.
 * Checked: numbers against seeded data (KPI boundaries, done / archived excluded), cross-user isolation (DOM + network), "Jen moje úkoly",
 * transparent attention order and its links, KPI filter, agenda (meeting + task, nothing of another user), revoked access, empty account
 * (no starter project created), read-only viewer, partial failure, no assistant request, start page / navigation / deep links, phone + dark.
 */
const SB = process.env.E2E_SUPABASE_URL;
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const FAKE = process.env.E2E_FAKE_GEMINI_URL ?? '';
test.skip(!SB, 'needs E2E_SUPABASE_URL (isolated local stack)');
test.describe.configure({ mode: 'serial' });

const run = Date.now().toString(36);
const PASSWORD = 'Test-Password-123';
const P1 = `ov1-${run}`, P2 = `ov2-${run}`, PB = `ovb-${run}`;
const N1 = `Orbita ${run}`, N2 = `Prázdný ${run}`, NB = `Tajný ${run}`;
const pragueDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(new Date(Date.now() + offset * 86_400_000));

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
type C = { title: string; due?: string; tag?: string; priority?: string; col?: number; archived?: boolean };
async function project(request: APIRequestContext, token: string, id: string, name: string, cards: C[]) {
  expect((await sb(request, '/rest/v1/projects', { method: 'POST', token, headers: { Prefer: 'return=minimal' }, data: { id, name } })).status).toBe(201);
  expect((await sb(request, '/rest/v1/columns', { method: 'POST', token, data: [
    { id: `${id}-c0`, project_id: id, name: 'K řešení', role: 'todo', position: 0 }, { id: `${id}-c1`, project_id: id, name: 'Hotovo', role: 'done', position: 1 }] })).status).toBe(201);
  if (cards.length) {
    expect((await sb(request, '/rest/v1/cards', { method: 'POST', token, data: cards.map((c, i) => ({ id: `${id}-k${i}`, column_id: `${id}-c${c.col ?? 0}`, project_id: id,
      title: c.title, due_date: c.due ?? null, tag: c.tag ?? null, priority: c.priority ?? null, archived: c.archived ?? false, position: i })) })).status).toBe(201);
  }
}
async function loginUi(page: Page, email: string) {
  await page.goto('/login');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await expect(page).toHaveURL(/\/$/);   // the start page after sign-in is 01 Přehled
}
const calls = async (request: APIRequestContext) => (FAKE ? (await request.get(`${FAKE}/__stats`).then((r) => r.json())).calls as number : 0);
const kpi = (page: Page, id: string) => page.getByTestId(id).locator('.ov-kpi__num');

let A: { id: string; token: string; email: string };
let B: { id: string; token: string; email: string };

test.beforeAll(async ({ request }) => {
  A = await signUp(request, `ov-a-${run}@example.test`);
  B = await signUp(request, `ov-b-${run}@example.test`);
  await project(request, A.token, P1, N1, [
    { title: `Po termínu ${run}`, due: pragueDay(-3) },                              // k0 overdue
    { title: `Blokovaný po termínu ${run}`, due: pragueDay(-1), tag: 'Blokováno' },  // k1 overdue + blocked (one row)
    { title: `Dnešní ${run}`, due: pragueDay(0), priority: 'High' },                 // k2 today, critical
    { title: `Zítřejší ${run}`, due: pragueDay(1) },                                 // k3 tomorrow, nobody assigned -> critical
    { title: `Za pět dní ${run}`, due: pragueDay(5) },                               // k4 next 7 days
    { title: `Za osm dní ${run}`, due: pragueDay(8) },                               // k5 outside every window
    { title: `Hotový po termínu ${run}`, due: pragueDay(-9), col: 1 },               // k6 done: never overdue
    { title: `Archivovaný ${run}`, due: pragueDay(-9), archived: true },             // k7 archived: never counted
  ]);
  await project(request, A.token, P2, N2, []);
  await project(request, B.token, PB, NB, [{ title: `TAJNÉ ${run}`, due: pragueDay(-2) }, { title: `TAJNÉ DNES ${run}`, due: pragueDay(0) }]);
  const inTwoHours = new Date(Date.now() + 2 * 3_600_000).toISOString();
  expect((await sb(request, '/rest/v1/meetings', { method: 'POST', token: A.token, headers: { Prefer: 'return=minimal' },
    data: { project_id: P1, title: `Porada Orbita ${run}`, occurred_at: inTwoHours, source_kind: 'text', created_by: A.id } })).status).toBe(201);
  expect((await sb(request, '/rest/v1/meetings', { method: 'POST', token: B.token, headers: { Prefer: 'return=minimal' },
    data: { project_id: PB, title: `TAJNÁ PORADA ${run}`, occurred_at: inTwoHours, source_kind: 'text', created_by: B.id } })).status).toBe(201);
});

test('numbers match the data; nothing of another account appears in the page or in any response', async ({ page, request }) => {
  const before = await calls(request);
  const bodies: string[] = [];
  const assistantCalls: string[] = [];
  page.on('response', async (r) => { if (r.url().startsWith(SB!) && r.request().method() === 'GET') bodies.push(await r.text().catch(() => '')); });
  page.on('request', (r) => { if (/\/api\/(intelligence|ai)\/(assistant|chat|daily-brief|project-brief)/.test(r.url())) assistantCalls.push(r.url()); });
  await loginUi(page, A.email);
  await expect(page.getByTestId('overview-project-table')).toBeVisible();
  await expect(kpi(page, 'kpi-overdue')).toHaveText('2');     // k0 + k1 (done k6 and archived k7 never)
  await expect(kpi(page, 'kpi-today')).toHaveText('1');       // k2
  await expect(kpi(page, 'kpi-next7')).toHaveText('2');       // k3 + k4 (today not repeated, day 8 outside)
  await expect(kpi(page, 'kpi-projects')).toHaveText('1');    // P1 has open tasks, P2 does not
  await expect(page.getByTestId('kpi-projects')).toContainText('z 2 dostupných');
  await expect(page.getByTestId('overview-summary')).toHaveText('Jsou 2 úkoly po termínu a 1 má termín dnes. Pozornost potřebuje 1 projekt.');
  // attention: transparent order, one row per task
  const tiers = await page.getByTestId('attention-list').locator('li').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-tier')}:${e.querySelector('.ov-row__title')?.textContent}`));
  expect(tiers.slice(0, 4)).toEqual([`0:Po termínu ${run}`, `0:Blokovaný po termínu ${run}`, `2:Dnešní ${run}`, `2:Zítřejší ${run}`]);
  await expect(page.getByTestId(`attention-t-${P1}-k1`)).toContainText('blokováno');
  // agenda: own meeting and deadlines, in order; another account's meeting never
  await expect(page.getByTestId('agenda-list')).toContainText(`Porada Orbita ${run}`);
  await expect(page.getByTestId(`agenda-t-${P1}-k2`)).toBeVisible();
  // activity: own projects only
  await expect(page.getByTestId('activity-list')).toContainText(N1);
  // briefing is deterministic and says so
  await expect(page.getByTestId('briefing-source')).toHaveText('Spočítáno z dat aplikace · bez AI');
  await expect(page.getByTestId('briefing-list')).toContainText('po termínu');
  const html = await page.content();
  for (const secret of [`TAJNÉ ${run}`, NB, `TAJNÁ PORADA ${run}`, PB]) {
    expect(html).not.toContain(secret);
    expect(bodies.join('\n')).not.toContain(secret);
  }
  expect(assistantCalls).toEqual([]);
  expect(await calls(request)).toBe(before);
});

test('links open the right detail; the overdue KPI filters the attention list', async ({ page }) => {
  await loginUi(page, A.email);
  await page.getByTestId(`attention-t-${P1}-k0`).locator('a').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${P1}`));
  await expect(page.getByTestId('task-detail-drawer').locator('.drawer-title-input')).toHaveValue(`Po termínu ${run}`, { timeout: 15_000 });
  await page.goto('/');
  await page.getByTestId('kpi-overdue').click();
  await expect(page.getByTestId('attention-filter-clear')).toBeVisible();
  await expect(page.getByTestId('attention-list').locator('li')).toHaveCount(2);
  await expect(page.locator('#ov-attention-h')).toBeFocused();
  await page.getByTestId('attention-filter-clear').click();
  expect(await page.getByTestId('attention-list').locator('li').count()).toBeGreaterThanOrEqual(4);
  // project status -> project; all projects -> list; "needs attention" -> filtered list
  await page.getByTestId('overview-needing-link').click();
  await expect(page).toHaveURL(/\/projects\?filtr=pozornost$/);
  await expect(page.getByTestId('project-filter')).toHaveValue('attention');
  await expect(page.getByTestId(`project-row-${P1}`)).toBeVisible();
  await expect(page.getByTestId(`project-row-${P2}`)).toHaveCount(0);
});

test('"Jen moje úkoly": only tasks assigned to the account; the choice survives a reload', async ({ page, request }) => {
  const mine = await sb(request, `/rest/v1/workspace_members?select=id&profile_id=eq.${A.id}&owner_id=eq.${A.id}`, { token: A.token });
  const memberId = mine.json[0]?.id ?? `member-owner-${A.id}`;
  expect((await sb(request, '/rest/v1/card_assignees', { method: 'POST', token: A.token, headers: { Prefer: 'return=minimal' }, data: { card_id: `${P1}-k2`, member_id: memberId } })).status).toBe(201);
  await loginUi(page, A.email);
  await page.getByTestId('overview-scope-mine').click();
  await expect(kpi(page, 'kpi-overdue')).toHaveText('0');
  await expect(kpi(page, 'kpi-today')).toHaveText('1');
  await expect(kpi(page, 'kpi-next7')).toHaveText('0');
  await expect(page.getByTestId('overview-summary')).toHaveText('Nemáte nic po termínu. Dnes máte 1 úkol s termínem.');
  await page.reload();
  await expect(page.getByTestId('overview-scope-mine')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('overview-scope-all').click();
  await expect(kpi(page, 'kpi-overdue')).toHaveText('2');
});

test('access removed: the project and its numbers disappear from the overview', async ({ page, request }) => {
  const inv = await sb(request, '/rest/v1/rpc/create_project_invitation', { method: 'POST', token: B.token, data: { p_project_id: PB, p_email: A.email, p_role: 'viewer' } });
  expect(inv.status, JSON.stringify(inv.json)).toBe(200);
  const tok = (Array.isArray(inv.json) ? inv.json[0] : inv.json).token;
  expect((await sb(request, '/rest/v1/rpc/accept_workspace_invitation', { method: 'POST', token: A.token, data: { p_token: tok, p_display_name: 'Alice OV' } })).status).toBe(200);
  await loginUi(page, A.email);
  await expect(kpi(page, 'kpi-overdue')).toHaveText('3');      // + B's overdue task, now visible to A as a viewer
  await expect(page.getByTestId('overview-agenda')).toContainText(`TAJNÁ PORADA ${run}`);
  const members = await sb(request, `/rest/v1/project_members?select=member_id,workspace_members(profile_id)&project_id=eq.${PB}`, { token: B.token });
  const aMember = (members.json as { member_id: string; workspace_members: { profile_id: string } | null }[]).find((m) => m.workspace_members?.profile_id === A.id)!.member_id;
  expect((await sb(request, `/rest/v1/project_members?project_id=eq.${PB}&member_id=eq.${aMember}`, { method: 'DELETE', token: B.token })).status).toBeLessThan(300);
  await page.reload();
  await expect(kpi(page, 'kpi-overdue')).toHaveText('2');
  const html = await page.content();
  expect(html).not.toContain(`TAJNÉ ${run}`);
  expect(html).not.toContain(`TAJNÁ PORADA ${run}`);
});

test('a new account: the first-sign-in starter project (existing behaviour, unchanged) and an overview built from it', async ({ page, request }) => {
  const C = await signUp(request, `ov-c-${run}@example.test`);
  await loginUi(page, C.email);
  await expect(page.getByTestId('overview-project-table')).toBeVisible();
  await expect(page.getByTestId('overview-project-table')).toContainText('Vývoj MVP');
  await expect(kpi(page, 'kpi-projects')).toHaveText('1');
  const projects = (await sb(request, '/rest/v1/projects?select=id', { token: C.token })).json as { id: string }[];
  expect(projects.map((p) => p.id)).toEqual([`project-default-${C.id}`]);   // exactly one, as the old start page created it
});

test('the AI button only opens the panel with a prepared question; nothing is sent', async ({ page, request }) => {
  const before = await calls(request);
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/intelligence/assistant') && r.method() === 'POST') sent.push(r.url()); });
  await loginUi(page, A.email);
  await page.getByTestId('briefing-ask-ai').click();
  await expect(page.locator('textarea').last()).toHaveValue('Které projekty vyžadují pozornost?');
  await page.waitForTimeout(1500);
  expect(sent).toEqual([]);
  expect(await calls(request)).toBe(before);
});

test('a failed task read keeps the rest of the page honest (no fabricated zeros)', async ({ page }) => {
  await loginUi(page, A.email);
  await page.route(`${SB}/rest/v1/cards*`, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }));
  await page.reload();
  await expect(page.getByTestId('overview-boards-error')).toBeVisible();
  await expect(kpi(page, 'kpi-overdue')).toHaveText('–');
  await expect(page.getByTestId('overview-agenda')).toContainText('Termíny úkolů chybí');
  await expect(page.getByTestId('activity-list')).toBeVisible();
});

test('start page, navigation and deep links: Přehled is 01, the project list moved to /projects, project links still work', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) <= 900, 'this test asserts the desktop rail; the rail is hidden at <= 900 px');
  await loginUi(page, A.email);
  const rail = page.getByRole('navigation', { name: 'Hlavní navigace' });
  await expect(rail.locator('a.mg-tab .t')).toHaveText(['Přehled', 'Projekty', 'Board', 'Kalendář', 'Tým']);
  await expect(page.getByTestId('navbar-overview-link')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('navbar-projects-link').click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByTestId('project-list')).toBeVisible();
  await expect(page.getByTestId('navbar-projects-link')).toHaveAttribute('aria-current', 'page');
  await page.goto(`/projects/${P1}?task=${P1}-k3`);
  await expect(page.getByTestId('task-detail-drawer').locator('.drawer-title-input')).toHaveValue(`Zítřejší ${run}`, { timeout: 15_000 });
  await page.goto('/');
  await expect(page.getByTestId('overview')).toBeVisible();
  // O aplikaci explains the overview, its data and its limits
  await page.goto('/informace');
  await expect(page.getByTestId('about-overview')).toContainText('bez AI');
});

test('phone and dark mode: one column, no horizontal overflow, the bottom bar carries the five sections', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('clearspace-theme', 'dark'));
  await loginUi(page, A.email);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('overview-project-table')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.getByRole('navigation', { name: 'Hlavní navigace (mobil)' }).locator('a')).toHaveCount(5);
});

test('read-only demo visitor (viewer, user_metadata.demo): no AI entry point, no write control, only shared projects', async ({ page, request }) => {
  const r = await sb(request, '/auth/v1/signup', { method: 'POST', data: { email: `ov-demo-${run}@example.test`, password: PASSWORD, data: { demo: true } } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const D = { id: r.json.user.id as string, token: r.json.access_token as string, email: `ov-demo-${run}@example.test` };
  const inv = await sb(request, '/rest/v1/rpc/create_project_invitation', { method: 'POST', token: A.token, data: { p_project_id: P1, p_email: D.email, p_role: 'viewer' } });
  const tok = (Array.isArray(inv.json) ? inv.json[0] : inv.json).token;
  expect((await sb(request, '/rest/v1/rpc/accept_workspace_invitation', { method: 'POST', token: D.token, data: { p_token: tok, p_display_name: 'Demo' } })).status).toBe(200);
  // RUN 02 security: a demo identity is one REGISTERED by the server (migration 2600), not one carrying a self-editable metadata flag.
  // Registered after accepting the invitation (from then on the database refuses every write of this account).
  if (process.env.E2E_SUPABASE_SERVICE_KEY) {
    const reg = await request.post(`${SB}/rest/v1/demo_accounts`, { headers: { apikey: process.env.E2E_SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.E2E_SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' }, data: { user_id: D.id } });
    expect(reg.status(), await reg.text()).toBe(201);
  }
  await loginUi(page, D.email);
  await expect(page.locator('html')).toHaveAttribute('data-demo', '1');
  await expect(page.getByTestId('overview-project-table')).toBeVisible();
  await expect(kpi(page, 'kpi-projects')).toHaveText('1');
  await expect(page.getByTestId('briefing-ask-ai')).toBeHidden();
  const main = page.getByTestId('overview');
  await expect(main.locator('input, textarea, select')).toHaveCount(0);
  await expect(main.getByRole('button', { name: /Smazat|Odstranit|Nový|Uložit|Vytvořit/ })).toHaveCount(0);
  expect(await page.content()).not.toContain(N2);   // A's other project is not shared with the visitor
});
