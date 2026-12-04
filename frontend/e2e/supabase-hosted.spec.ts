/* eslint-disable @typescript-eslint/no-explicit-any -- REST/GoTrue JSON of arbitrary shape in a verification spec */
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';

/**
 * Real-application verification against the HOSTED "ClearSpace V1" Supabase project, with "Confirm email" ON.
 * Skipped unless E2E_HOSTED=1. It is started by frontend/scripts/hosted-verify.sh, which creates the DISPOSABLE
 * accounts (already confirmed, plus one unconfirmed), passes their credentials in, and deletes them afterwards;
 * the privileged key never reaches this process. The app under test must run on loopback WITHOUT a Gemini key.
 *
 * Sign-up with e-mail delivery cannot be exercised on the hosted project (the built-in mailer only reaches
 * team members and the address domain is validated), so registration + e-mail link are covered on the local
 * stack (supabase-confirm-email.spec.ts); here we prove the hosted project REFUSES unconfirmed sign-ins.
 */
const URL_ = process.env.E2E_HOSTED_URL ?? '';
const ANON = process.env.E2E_HOSTED_ANON ?? '';
const PW = process.env.E2E_PASSWORD ?? '';
const A_EMAIL = process.env.E2E_A_EMAIL ?? '';
const B_EMAIL = process.env.E2E_B_EMAIL ?? '';
const D_EMAIL = process.env.E2E_D_EMAIL ?? '';
const EXPECTED_REF = 'twjlnsxjtuntujarwner';
test.skip(process.env.E2E_HOSTED !== '1' || !URL_ || !ANON || !PW || !A_EMAIL || !B_EMAIL, 'needs the hosted verification harness (scripts/hosted-verify.sh)');
test.describe.configure({ mode: 'serial' });

const supabaseHosts = new Set<string>();
// Staged deployments sit behind Vercel Deployment Protection. The bypass secret is attached ONLY to requests to the
// app's own origin (never to Supabase or any other host) and never logged.
const BYPASS = process.env.E2E_BYPASS_SECRET ?? '';
const bypassHeaders: Record<string, string> = BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {};
const run = Date.now().toString(36);

async function api(request: APIRequestContext, path: string, opts: { method?: string; token?: string; data?: unknown; headers?: Record<string, string> } = {}) {
  const res = await request.fetch(`${URL_}${path}`, {
    method: opts.method ?? 'GET',
    headers: { apikey: ANON, Authorization: `Bearer ${opts.token ?? ANON}`, 'Content-Type': 'application/json', ...opts.headers },
    data: opts.data === undefined ? undefined : JSON.stringify(opts.data),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status(), json: json as any, headers: res.headers() };
}
async function tokenFor(request: APIRequestContext, email: string): Promise<string> {
  const r = await api(request, '/auth/v1/token?grant_type=password', { method: 'POST', data: { email, password: PW } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.access_token as string;
}
async function uiLogin(page: Page, email: string, password = PW) {
  await page.goto('/login');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
}
async function loginAs(page: Page, email: string) {
  await uiLogin(page, email);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('navbar-avatar-btn')).toBeVisible();
}
async function openBoard(page: Page) {
  await page.goto('/projects/project-default?view=board');
  await expect(page.locator('.app-container')).toHaveAttribute('data-hydrated', 'true');
  // wait for the DATABASE board (project-scoped ids), not the first paint
  await expect(page.locator('[data-testid^="column-project-default-"]').first()).toBeVisible();
}
function watch(page: Page) {
  if (BYPASS) {
    const origin = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL ?? '').origin;
    void page.route((u) => u.origin === origin, (route) => route.continue({ headers: { ...route.request().headers(), ...bypassHeaders } }));
  }
  page.on('request', (r) => { try { const h = new URL(r.url()).hostname; if (h.endsWith('supabase.co')) supabaseHosts.add(h); } catch { /* ignore */ } });
  page.on('pageerror', (e) => console.log('BROWSER ERROR:', e.message));
  // Surface refused Supabase calls (a failed persistence call otherwise only shows up as a vanished card).
  page.on('response', async (r) => {
    if (r.status() >= 400 && r.url().includes('.supabase.co/rest/')) {
      const body = (await r.text().catch(() => '')).slice(0, 220);
      console.log(`REST ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}${new URL(r.url()).search.slice(0, 60)} -> ${body} | req=${(r.request().postData() ?? '').slice(0, 260)}`);
    }
  });
}

let tokenA = '';
let projectId = '';
let cols: { id: string; name: string; position: number }[] = [];
let cardId = '';

test('anonymous visitors are redirected away from protected routes', async ({ page }) => {
  watch(page);
  for (const p of ['/team', '/ai-history', '/ai-control-center']) {
    await page.goto(p);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test('Confirm email is ON: an unconfirmed account cannot sign in (API and UI)', async ({ page, request }) => {
  test.skip(!D_EMAIL, 'no unconfirmed account supplied');
  watch(page);
  const r = await api(request, '/auth/v1/token?grant_type=password', { method: 'POST', data: { email: D_EMAIL, password: PW } });
  expect(r.status).toBe(400);
  expect(r.json.error_code).toBe('email_not_confirmed');
  await uiLogin(page, D_EMAIL);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByTestId('navbar-avatar-btn')).toHaveCount(0);
});

test('login -> session survives reload -> logout -> protected route blocked -> wrong password refused', async ({ page, request }) => {
  watch(page);
  await uiLogin(page, A_EMAIL);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('navbar-avatar-btn')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('navbar-avatar-btn')).toBeVisible(); // persisted session
  await page.getByTestId('navbar-avatar-btn').click();
  await page.getByTestId('logout-btn').click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/team');
  await expect(page).toHaveURL(/\/login$/);
  await uiLogin(page, A_EMAIL, 'definitely-wrong-password');
  await expect(page).toHaveURL(/\/login$/);
  tokenA = await tokenFor(request, A_EMAIL);
});

test('workspace + default project are created for a new account (signup trigger, RLS-visible)', async ({ page, request }) => {
  watch(page);
  const ws = await api(request, '/rest/v1/workspace_members?select=workspace_role,email', { token: tokenA });
  expect(ws.status).toBe(200);
  expect(ws.json.length).toBe(1);
  expect(ws.json[0].workspace_role).toBe('owner');
  await loginAs(page, A_EMAIL);
  await page.goto('/projects/project-default?view=board');
  await expect(page.locator('.app-container')).toHaveAttribute('data-hydrated', 'true');
  await expect.poll(async () => {
    const pr = await api(request, '/rest/v1/projects?select=id,name', { token: tokenA });
    if (pr.json?.length) projectId = pr.json[0].id;
    if (!projectId) return 0;
    const c = await api(request, `/rest/v1/columns?select=id,name,position&project_id=eq.${projectId}&order=position`, { token: tokenA });
    cols = c.json ?? [];
    return cols.length;
  }, { timeout: 15_000 }).toBe(5); // the default board is seeded in the DATABASE on first open
});

test('create task (UI) -> persisted in the database', async ({ page, request }) => {
  watch(page);
  await loginAs(page, A_EMAIL);
  await openBoard(page);
  await page.locator('[data-testid^="add-card-btn-"]').first().click();
  const modal = page.getByRole('dialog');
  await modal.locator('#card-title').fill(`Hosted smoke ${run}`);
  await modal.locator('#card-details').fill('created by the hosted verification run');
  await modal.locator('button[type="submit"]').click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByText(`Hosted smoke ${run}`).first()).toBeVisible();
  await expect.poll(async () => {
    const r = await api(request, `/rest/v1/cards?select=id,column_id,title&title=eq.${encodeURIComponent(`Hosted smoke ${run}`)}`, { token: tokenA });
    if (r.json?.length) cardId = r.json[0].id;
    return r.json?.length ?? 0;
  }, { timeout: 10_000 }).toBe(1);
});

test('edit task in the drawer: checklist, comment, assignee, status (move) -> all persisted', async ({ page, request }) => {
  watch(page);
  await loginAs(page, A_EMAIL);
  await openBoard(page);
  await page.getByTestId(`card-${cardId}`).click();
  await expect(page.getByTestId('drawer-title-input')).toBeVisible();

  await page.getByTestId('checklist-add-input').fill('first step');
  await page.getByTestId('checklist-add-submit').click();
  await expect(page.getByTestId('checklist-items').locator('input[type="text"]').first()).toHaveValue('first step'); // items are editable inputs

  await page.getByTestId('comment-add-input').fill('looks good');
  await page.getByTestId('comment-add-submit').click();
  await expect(page.getByTestId('comments-list')).toContainText('looks good');

  await page.getByTestId('multi-assignee-trigger').click();
  await page.getByTestId('multi-assignee-dropdown').locator('button').first().click();

  const target = cols[cols.length - 1];
  await page.getByTestId('drawer-status-select').selectOption(target.id);

  await expect.poll(async () => (await api(request, `/rest/v1/task_checklists?select=text&card_id=eq.${cardId}`, { token: tokenA })).json.length, { timeout: 10_000 }).toBe(1);
  await expect.poll(async () => (await api(request, `/rest/v1/task_comments?select=content&card_id=eq.${cardId}`, { token: tokenA })).json.length, { timeout: 10_000 }).toBe(1);
  await expect.poll(async () => (await api(request, `/rest/v1/card_assignees?select=card_id&card_id=eq.${cardId}`, { token: tokenA })).json.length, { timeout: 10_000 }).toBe(1);
  await expect.poll(async () => (await api(request, `/rest/v1/cards?select=column_id&id=eq.${cardId}`, { token: tokenA })).json[0]?.column_id, { timeout: 10_000 }).toBe(target.id);
});

test('drag a card between columns -> persisted', async ({ page, request }) => {
  watch(page);
  await loginAs(page, A_EMAIL);
  await openBoard(page);
  const card = page.getByTestId(`card-${cardId}`);
  const target = page.getByTestId(`column-${cols[1].id}`);
  await expect(card).toBeVisible();
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await card.dispatchEvent('dragstart', { dataTransfer: dt });
  await target.dispatchEvent('dragenter', { dataTransfer: dt });
  await target.dispatchEvent('dragover', { dataTransfer: dt });
  await target.dispatchEvent('drop', { dataTransfer: dt });
  await card.dispatchEvent('dragend', { dataTransfer: dt });
  await expect.poll(async () => (await api(request, `/rest/v1/cards?select=column_id&id=eq.${cardId}`, { token: tokenA })).json[0]?.column_id, { timeout: 10_000 }).toBe(cols[1].id);
});

test('calendar, dashboard and Project Intelligence render from the real database', async ({ page }) => {
  watch(page);
  await loginAs(page, A_EMAIL);
  await openBoard(page);
  await page.getByTestId('view-switch-calendar').click();
  await expect(page.getByTestId('calendar-grid')).toBeVisible();
  await page.getByTestId('view-switch-dashboard').click();
  await expect(page.getByTestId('project-dashboard-view')).toBeVisible();
  await page.getByTestId('view-switch-board').click();
  await page.getByTestId('project-intelligence-btn').click();
  await expect(page.getByTestId('project-intelligence-drawer')).toBeVisible();
  await expect(page.getByTestId('pi-health-score')).toBeVisible();
});

test('create a project from the dashboard -> persisted with its owner as member', async ({ page, request }) => {
  watch(page);
  await loginAs(page, A_EMAIL);
  await page.goto('/projects');
  await page.getByTestId('classic-new-project-cta').click();
  await page.getByTestId('project-name-input').fill(`Hosted project ${run}`);
  await page.getByTestId('project-submit-btn').click();
  await expect.poll(async () => (await api(request, `/rest/v1/projects?select=id&name=eq.${encodeURIComponent(`Hosted project ${run}`)}`, { token: tokenA })).json.length, { timeout: 10_000 }).toBe(1);
});

test('team page lists the workspace and sends an invitation (UI) -> pending row, no plaintext token', async ({ page, request }) => {
  watch(page);
  await loginAs(page, A_EMAIL);
  await page.goto('/team');
  await expect(page.getByTestId('members-table')).toBeVisible();
  const invitee = `invitee-${run}@example.test`;
  await page.getByTestId('workspace-invite-email-input').fill(invitee);
  await page.getByTestId('workspace-invite-send-btn').click();
  await expect(page.getByTestId('workspace-pending-invitations-list')).toContainText(invitee);
  const rows = await api(request, '/rest/v1/invitations?select=email,status', { token: tokenA });
  expect(rows.json.some((r: any) => r.email === invitee && r.status === 'pending')).toBe(true);
  expect((await api(request, '/rest/v1/invitations?select=token_hash', { token: tokenA })).status).toBe(403);
  expect((await api(request, '/rest/v1/invitations?select=token', { token: tokenA })).status).toBe(403);
});

test('Storage (needs migration 20261117000400 on the project): private bucket, member-only, size/MIME limits', async ({ request }) => {
  const tokenB = await tokenFor(request, B_EMAIL);
  // 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const put = (token: string, path: string, type: string, body: Buffer) =>
    request.post(`${URL_}/storage/v1/object/task-resources/${path}`, { headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': type }, data: body });
  const base = `tasks/${cardId}`;
  const first = await put(tokenA, `${base}/hosted-${run}.png`, 'image/png', png);
  // Ordinary users cannot read bucket metadata, so existence is detected by the upload itself.
  test.skip(first.status() === 404 && /bucket not found/i.test(await first.text()), 'bucket task-resources does not exist: migration 20261117000400 is not applied to this project');
  expect(first.status()).toBe(200); // bucket private/10 MiB/MIME list are verified in SQL (storage.buckets) by the release runbook
  expect((await put(tokenB, `${base}/evil-${run}.png`, 'image/png', png)).status(), 'non-member upload').toBeGreaterThanOrEqual(400);
  expect((await put(tokenA, `${base}/x-${run}.html`, 'text/html', Buffer.from('<script>1</script>'))).status(), 'html refused').toBeGreaterThanOrEqual(400);
  expect((await put(tokenA, `${base}/big-${run}.png`, 'image/png', Buffer.concat([png, Buffer.alloc(11 * 1024 * 1024)]))).status(), '>10 MiB refused').toBeGreaterThanOrEqual(400);
  const pub = await request.get(`${URL_}/storage/v1/object/public/task-resources/${base}/hosted-${run}.png`);
  expect(pub.status(), 'private bucket is not publicly readable').toBeGreaterThanOrEqual(400);
  const own = await request.get(`${URL_}/storage/v1/object/authenticated/task-resources/${base}/hosted-${run}.png`, { headers: { apikey: ANON, Authorization: `Bearer ${tokenA}` } });
  expect(own.status()).toBe(200);
  const foreign = await request.get(`${URL_}/storage/v1/object/authenticated/task-resources/${base}/hosted-${run}.png`, { headers: { apikey: ANON, Authorization: `Bearer ${tokenB}` } });
  expect(foreign.status(), 'stranger cannot read').toBeGreaterThanOrEqual(400);
  // clean up the object this test created (Storage API; the project itself is deleted by the harness)
  await request.delete(`${URL_}/storage/v1/object/task-resources/${base}/hosted-${run}.png`, { headers: { apikey: ANON, Authorization: `Bearer ${tokenA}` } });
});

test('cross-user isolation: B sees and changes NOTHING of A', async ({ request }) => {
  const tokenB = await tokenFor(request, B_EMAIL);
  for (const t of ['projects', 'columns', 'cards', 'task_checklists', 'task_comments', 'card_assignees', 'task_activities', 'activity_logs', 'project_members', 'task_resources']) {
    const r = await api(request, `/rest/v1/${t}?select=*&limit=5`, { token: tokenB });
    expect(r.status, t).toBe(200);
    expect(r.json.length, `B must see no ${t} of A`).toBe(0);
  }
  const wm = await api(request, '/rest/v1/workspace_members?select=email', { token: tokenB });
  expect(wm.json.every((m: any) => m.email === B_EMAIL), 'B sees only its own workspace roster').toBe(true);

  const upd = await api(request, `/rest/v1/cards?id=eq.${cardId}`, { method: 'PATCH', token: tokenB, headers: { Prefer: 'return=representation' }, data: { title: 'hijacked' } });
  expect(upd.json?.length ?? 0).toBe(0);
  const del = await api(request, `/rest/v1/cards?id=eq.${cardId}`, { method: 'DELETE', token: tokenB, headers: { Prefer: 'return=representation' } });
  expect(del.json?.length ?? 0).toBe(0);
  const ins = await api(request, '/rest/v1/cards', { method: 'POST', token: tokenB, data: { id: `${projectId}-evil-${run}`, column_id: cols[0].id, title: 'evil' } });
  expect([401, 403]).toContain(ins.status);
  const rest = await api(request, '/rest/v1/rpc/restore_project_board', { method: 'POST', token: tokenB, data: { p_project_id: projectId, p_board: { columns: [] } } });
  expect(rest.status).not.toBe(200);

  const still = await api(request, `/rest/v1/cards?select=title&id=eq.${cardId}`, { token: tokenA });
  expect(still.json[0].title).toBe(`Hosted smoke ${run}`);
});

test('invitation by RPC: preview valid -> invitee accepts -> joins the workspace roster only (not A\'s projects)', async ({ request }) => {
  const tokenB = await tokenFor(request, B_EMAIL);
  const inv = await api(request, '/rest/v1/rpc/create_workspace_invitation', { method: 'POST', token: tokenA, data: { p_email: B_EMAIL } });
  expect(inv.status, JSON.stringify(inv.json)).toBe(200);
  const token = inv.json[0].token as string;
  const preview = await api(request, '/rest/v1/rpc/invitation_preview', { method: 'POST', data: { p_token: token } });
  expect(preview.json[0].state).toBe('valid');
  expect(preview.json[0].masked_email).not.toContain(B_EMAIL.split('@')[0]);
  const wrong = await api(request, '/rest/v1/rpc/accept_workspace_invitation', { method: 'POST', token: await tokenFor(request, A_EMAIL), data: { p_token: token, p_display_name: 'x' } });
  expect(wrong.status, 'a different e-mail cannot accept').not.toBe(200);
  const acc = await api(request, '/rest/v1/rpc/accept_workspace_invitation', { method: 'POST', token: tokenB, data: { p_token: token, p_display_name: 'Invitee B' } });
  expect(acc.status, JSON.stringify(acc.json)).toBe(200);
  const again = await api(request, '/rest/v1/rpc/invitation_preview', { method: 'POST', data: { p_token: token } });
  expect(again.json[0].state).toBe('used');
  const projects = await api(request, '/rest/v1/projects?select=id', { token: tokenB });
  expect(projects.json.length, 'accepting a workspace invitation grants no project access').toBe(0);
});

test('AI History restore: owner restores a snapshot atomically; a non-member cannot', async ({ request }) => {
  const tokenB = await tokenFor(request, B_EMAIL);
  const snapshot = { columns: [{ id: `${projectId}-snap-c1`, name: 'Restored column', cards: [{ id: `${projectId}-snap-k1`, title: 'Restored card', checklist: [{ id: `${projectId}-snap-cl`, text: 'step', completed: true }] }] }] };
  const denied = await api(request, '/rest/v1/rpc/restore_project_board', { method: 'POST', token: tokenB, data: { p_project_id: projectId, p_board: snapshot } });
  expect(denied.status).not.toBe(200);
  const before = await api(request, `/rest/v1/columns?select=id&project_id=eq.${projectId}`, { token: tokenA });
  expect(before.json.length).toBe(5);
  const ok = await api(request, '/rest/v1/rpc/restore_project_board', { method: 'POST', token: tokenA, data: { p_project_id: projectId, p_board: snapshot } });
  expect(ok.status, JSON.stringify(ok.json)).toBe(200);
  const after = await api(request, `/rest/v1/columns?select=id,name&project_id=eq.${projectId}`, { token: tokenA });
  expect(after.json.map((c: any) => c.name)).toEqual(['Restored column']);
  const cardsAfter = await api(request, `/rest/v1/cards?select=id,title&column_id=eq.${projectId}-snap-c1`, { token: tokenA });
  expect(cardsAfter.json[0].title).toBe('Restored card');
  // a malformed snapshot must change nothing
  const bad = await api(request, '/rest/v1/rpc/restore_project_board', { method: 'POST', token: tokenA, data: { p_project_id: projectId, p_board: { columns: [{ id: 'dup', name: 'x', cards: [{ id: 'k', title: 'a' }, { id: 'k', title: 'b' }] }] } } });
  expect(bad.status).not.toBe(200);
  const intact = await api(request, `/rest/v1/columns?select=name&project_id=eq.${projectId}`, { token: tokenA });
  expect(intact.json.map((c: any) => c.name)).toEqual(['Restored column']);
});

const AI_MODE = process.env.E2E_AI_MODE ?? 'local';
test('AI routes on the hosted DB: local = fail closed without a key (401/503 + ledger); production = blocked by the firewall (403), never called', async ({ request }) => {
  // Node fetch, NOT Playwright's request context: Playwright prints every request header (the bypass secret included) in its "Call log" on any network error.
  const post = async (headers: Record<string, string>) => {
    const res = await fetch(new URL('/api/ai/improve', process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://127.0.0.1:3410'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...bypassHeaders, ...headers }, body: JSON.stringify({ projectId, card: { id: 'x', title: 'Improve me', details: '' } }), signal: AbortSignal.timeout(60_000) });
    return { status: () => res.status, text: () => res.text(), json: () => res.json() };
  };
  if (AI_MODE === 'firewall') {
    // Vercel firewall deny on /api/ai answers before the app runs: no gateway, no ledger row, no provider call.
    expect((await post({})).status()).toBe(403);
    const r = await post({ Authorization: `Bearer ${tokenA}` });
    expect(r.status()).toBe(403);
    expect(await r.text()).not.toMatch(/GEMINI|API_KEY|AIza/);
    const ledger = await api(request, '/rest/v1/ai_requests?select=id', { token: tokenA });
    expect(ledger.json.length, 'no AI request may have reached the gateway').toBe(0);
    return;
  }
  expect((await post({})).status()).toBe(401);
  const r = await post({ Authorization: `Bearer ${tokenA}` });
  expect(r.status()).toBe(503);
  const body = await r.json();
  expect(body.code).toBe('ai_unavailable');
  expect(JSON.stringify(body)).not.toMatch(/GEMINI|API_KEY|AIza/);
  const ledger = await api(request, '/rest/v1/ai_requests?select=feature,status,error_code&order=created_at.desc&limit=1', { token: tokenA });
  expect(ledger.json[0]).toMatchObject({ feature: 'improve', status: 'failed', error_code: 'ai_unavailable' });
});

// RUN 03C: a build that contains the Gmail code but runs with GMAIL_INTEGRATION_ENABLED off (public production). Proves, as a real
// signed-in (disposable) user and without the UI, that nothing Gmail-capable can be started or reached. Node fetch (no header logging).
test('Gmail containment (E2E_EXPECT_GMAIL=off): no Gmail consent, no Gmail scope, every Gmail route closed, no browser token', async () => {
  test.skip(process.env.E2E_EXPECT_GMAIL !== 'off', 'only for a build with the Gmail code and the switch off');
  const base = process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://127.0.0.1:3410';
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(new URL(path, base), { method, redirect: 'manual', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', ...bypassHeaders, ...(auth ? { Authorization: `Bearer ${tokenA}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, text };
  };
  const gmailStart = await call('POST', '/api/google/oauth/start', { returnTo: '/settings', service: 'gmail' });
  expect([gmailStart.status, gmailStart.json?.error]).toEqual([503, 'gmail_disabled']);
  expect(gmailStart.text).not.toContain('accounts.google.com');
  const driveStart = await call('POST', '/api/google/oauth/start', { returnTo: '/settings' });
  expect(driveStart.status).toBe(200);
  const scope = new URL(driveStart.json.url).searchParams.get('scope') ?? '';
  expect(scope.split(' ').sort()).toEqual(['email', 'https://www.googleapis.com/auth/drive.file', 'openid']);
  expect(scope).not.toMatch(/gmail|mail\.google/);
  const id = '11111111-1111-4111-8111-111111111111';
  for (const [m, p, b] of [['GET', '/api/gmail/search?kind=thread&text=x'], ['POST', '/api/gmail/links', { projectId: 'x', items: [] }],
    ['GET', `/api/gmail/links/${id}/preview`], ['POST', `/api/gmail/links/${id}/refresh`]] as [string, string, unknown?][]) {
    const r = await call(m, p, b);
    expect([r.status, r.json?.error], `${m} ${p}`).toEqual([503, 'gmail_disabled']);
    expect((await call(m, p, b, false)).status, `anonymous ${m} ${p}`).toBe(503);
  }
  const picker = await call('POST', '/api/google/picker-token');
  expect(picker.status).toBe(409);                       // no Google connection -> never a token
  expect(picker.text).not.toMatch(/ya29\.|accessToken/);
  const status = await call('GET', '/api/google/connection');
  expect(status.json?.gmailAvailable).toBe(false);
  const privacy = await call('GET', '/privacy', undefined, false);
  expect(privacy.text).toContain('privacy-gmail-off');
  expect(privacy.text).not.toContain('data-testid="privacy-gmail"');
});

// RUN 04: a build that contains the Calendar code but runs with CALENDAR_INTEGRATION_ENABLED off (public production). Same proof for
// Google Calendar: no Calendar consent can start, no Calendar scope in any consent, every Calendar route closed, nothing Calendar-capable.
test('Calendar containment (E2E_EXPECT_CALENDAR=off): no Calendar consent, no Calendar scope, every Calendar route closed', async () => {
  test.skip(process.env.E2E_EXPECT_CALENDAR !== 'off', 'only for a build with the Calendar code and the switch off');
  const base = process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://127.0.0.1:3410';
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(new URL(path, base), { method, redirect: 'manual', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', ...bypassHeaders, ...(auth ? { Authorization: `Bearer ${tokenA}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, text };
  };
  const calStart = await call('POST', '/api/google/oauth/start', { returnTo: '/settings', service: 'calendar' });
  expect([calStart.status, calStart.json?.error]).toEqual([503, 'calendar_disabled']);
  expect(calStart.text).not.toContain('accounts.google.com');
  const driveStart = await call('POST', '/api/google/oauth/start', { returnTo: '/settings' });
  expect(driveStart.status).toBe(200);
  expect(new URL(driveStart.json.url).searchParams.get('scope') ?? '').not.toMatch(/calendar/);
  const id = '11111111-1111-4111-8111-111111111111';
  for (const [m, p, b] of [['GET', '/api/calendar/events?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z'], ['POST', '/api/calendar/links', { projectId: 'x', eventIds: [] }],
    ['POST', `/api/calendar/links/${id}/refresh`], ['GET', `/api/calendar/links/${id}/open`]] as [string, string, unknown?][]) {
    const r = await call(m, p, b);
    expect([r.status, r.json?.error], `${m} ${p}`).toEqual([503, 'calendar_disabled']);
    expect((await call(m, p, b, false)).status, `anonymous ${m} ${p}`).toBe(503);
  }
  const status = await call('GET', '/api/google/connection');
  expect(status.json?.calendarAvailable).toBe(false);
  const privacy = await call('GET', '/privacy', undefined, false);
  expect(privacy.text).toContain('privacy-calendar-off');
  expect(privacy.text).not.toContain('data-testid="privacy-calendar"');
});

// RUN 06: GMAIL/CALENDAR_INTEGRATION_ENABLED=pilot in production. The disposable test user is NOT in the pilot: for them everything must
// look exactly like OFF (no consent, no scope, every route 503 *_disabled, nothing available) -- only the named pilot user/account can use it.
test('Pilot containment (E2E_EXPECT_GMAIL=pilot / E2E_EXPECT_CALENDAR=pilot): a non-pilot user gets the OFF answer everywhere', async () => {
  const gmail = process.env.E2E_EXPECT_GMAIL === 'pilot', calendar = process.env.E2E_EXPECT_CALENDAR === 'pilot';
  test.skip(!gmail && !calendar, 'only for a build with a Google service in pilot mode');
  const base = process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://127.0.0.1:3410';
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(new URL(path, base), { method, redirect: 'manual', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', ...bypassHeaders, ...(auth ? { Authorization: `Bearer ${tokenA}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, text };
  };
  const id = '11111111-1111-4111-8111-111111111111';
  const services: [string, [string, string, unknown?][]][] = [];
  if (gmail) services.push(['gmail', [['GET', '/api/gmail/search?kind=thread&text=x'], ['POST', '/api/gmail/links', { projectId: 'x', items: [] }], ['GET', `/api/gmail/links/${id}/preview`], ['POST', `/api/gmail/links/${id}/refresh`]]]);
  if (calendar) services.push(['calendar', [['GET', '/api/calendar/events?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z'], ['POST', '/api/calendar/links', { projectId: 'x', eventIds: [] }], ['POST', `/api/calendar/links/${id}/refresh`], ['GET', `/api/calendar/links/${id}/open`]]]);
  for (const [svc, routes] of services) {
    const start = await call('POST', '/api/google/oauth/start', { returnTo: '/settings', service: svc });
    expect([start.status, start.json?.error], `${svc} consent`).toEqual([503, `${svc}_disabled`]);
    expect(start.text).not.toContain('accounts.google.com');
    for (const [m, p, b] of routes) {
      expect([(await call(m, p, b)).json?.error], `${m} ${p}`).toEqual([`${svc}_disabled`]);
      expect((await call(m, p, b, false)).status, `anonymous ${m} ${p}`).toBe(401);
    }
  }
  const driveStart = await call('POST', '/api/google/oauth/start', { returnTo: '/settings' });
  expect(driveStart.status).toBe(200);
  expect(new URL(driveStart.json.url).searchParams.get('scope') ?? '').not.toMatch(/gmail|calendar/);
  const status = await call('GET', '/api/google/connection');
  expect([status.json?.gmailAvailable, status.json?.calendarAvailable]).toEqual([false, false]);
  const privacy = await call('GET', '/privacy', undefined, false);
  if (gmail) expect(privacy.text).toContain('privacy-gmail-pilot');
  if (calendar) expect(privacy.text).toContain('privacy-calendar-pilot');
});

// RUN 05: a build that contains the notify code but runs with SLACK_INTEGRATION_ENABLED and TELEGRAM_INTEGRATION_ENABLED off (public
// production). Signed in or not: every /api/notify route is closed first, nothing can be connected or sent, the settings page has no
// notify card and the privacy policy says it is off.
test('Notify containment (E2E_EXPECT_NOTIFY=off): every Slack / Telegram route closed, no card, privacy says off', async () => {
  test.skip(process.env.E2E_EXPECT_NOTIFY !== 'off', 'only for a build with the notify code and both switches off');
  const base = process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://127.0.0.1:3410';
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(new URL(path, base), { method, redirect: 'manual', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', ...bypassHeaders, ...(auth ? { Authorization: `Bearer ${tokenA}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, text };
  };
  for (const [m, p, b] of [['GET', '/api/notify/status'], ['PUT', '/api/notify/preferences', { eventTypes: [], projectIds: null, hideTitles: false }],
    ['POST', '/api/notify/channel', { provider: 'telegram', enabled: true }], ['POST', '/api/notify/test', { provider: 'slack' }],
    ['POST', '/api/notify/slack/start', {}], ['POST', '/api/notify/slack/complete', {}], ['POST', '/api/notify/telegram/link', {}],
    ['POST', '/api/notify/telegram/check', {}], ['POST', '/api/notify/telegram/confirm', { accept: true }], ['POST', '/api/notify/dispatch', { items: [] }]] as [string, string, unknown?][]) {
    const r = await call(m, p, b);
    expect(r.status, `${m} ${p}`).toBe(503);
    expect(String(r.json?.error), `${m} ${p}`).toMatch(/^(notify|slack|telegram)_disabled$/);
    expect(r.text).not.toMatch(/slack\.com|t\.me\/|xoxb-/);
    expect((await call(m, p, b, false)).status, `anonymous ${m} ${p}`).toBe(503);
  }
  const privacy = await call('GET', '/privacy', undefined, false);
  expect(privacy.text).toContain('privacy-notify-off');
  expect(privacy.text).not.toContain('data-testid="privacy-notify"');
  const about = await call('GET', '/about', undefined, false);
  expect(about.text).not.toContain('about-notify');
});

test('every browser request to Supabase went to the NEW project only', async () => {
  expect([...supabaseHosts]).toEqual([`${EXPECTED_REF}.supabase.co`]);
});
