import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * V1.2 Workspace Intelligence end to end against a THROWAWAY local Supabase stack with the LOCAL FAKE Gemini (no real AI, no credits).
 * Skipped unless E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL are set (scripts/run11-e2e.sh meetings, SPECS=e2e/v12-workspace.spec.ts).
 * Checked: assistant authorisation (anon, foreign project), cross-user isolation, deterministic answers without model calls, validated AI
 * answers, hallucination rejection, ambiguous names, no model call on opening / restoring, persistence across reload, revoked membership
 * hides stored answers, description cleanup (preview data only, invented facts rejected), global calendar isolation.
 */
const SB = process.env.E2E_SUPABASE_URL;
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const FAKE = process.env.E2E_FAKE_GEMINI_URL ?? '';
test.skip(!SB || !FAKE, 'needs E2E_SUPABASE_URL and E2E_FAKE_GEMINI_URL (isolated local stack + fake Gemini)');
test.describe.configure({ mode: 'serial' });

const run = Date.now().toString(36);
const PASSWORD = 'Test-Password-123';
const P1 = `v12a-${run}`, P2 = `v12b-${run}`, P3 = `v12c-${run}`, PB = `v12p-${run}`;
const N1 = `Corvane ${run}`, N2 = `Nexus ${run}`, N3 = `Nexus Mobile ${run}`, NB = `Tajný ${run}`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ago = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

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
async function project(request: APIRequestContext, token: string, id: string, name: string, cards: { title: string; due?: string; tag?: string }[]) {
  expect((await sb(request, '/rest/v1/projects', { method: 'POST', token, headers: { Prefer: 'return=minimal' }, data: { id, name } })).status).toBe(201);
  expect((await sb(request, '/rest/v1/columns', { method: 'POST', token, data: [
    { id: `${id}-c1`, project_id: id, name: 'K řešení', role: 'todo', position: 0 }, { id: `${id}-c2`, project_id: id, name: 'Hotovo', role: 'done', position: 1 }] })).status).toBe(201);
  if (cards.length) expect((await sb(request, '/rest/v1/cards', { method: 'POST', token, data: cards.map((c, i) => ({ id: `${id}-k${i}`, column_id: `${id}-c1`, title: c.title, due_date: c.due ?? null, tag: c.tag ?? null, position: i })) })).status).toBe(201);
}
const ask = (request: APIRequestContext, token: string | null, body: Record<string, unknown>) =>
  request.post('/api/intelligence/assistant', { headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, data: JSON.stringify(body) });
const describeReq = (request: APIRequestContext, token: string | null, body: Record<string, unknown>) =>
  request.post('/api/intelligence/describe', { headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, data: JSON.stringify(body) });
const calls = async (request: APIRequestContext) => (await request.get(`${FAKE}/__stats`).then((r) => r.json())).calls as number;
const mode = (request: APIRequestContext, m: 'ok' | 'invalid') => request.post(`${FAKE}/__mode/${m}`);
async function loginUi(page: Page, email: string) {
  await page.goto('/login');
  await page.getByPlaceholder('jmeno@firma.cz').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await expect(page).toHaveURL(/\/$/);
}

let A: { id: string; token: string; email: string };
let B: { id: string; token: string; email: string };

test.beforeAll(async ({ request }) => {
  await mode(request, 'ok');
  A = await signUp(request, `v12-a-${run}@example.test`);
  B = await signUp(request, `v12-b-${run}@example.test`);
  await project(request, A.token, P1, N1, [{ title: `Migrace ${run}`, due: ago(3) }, { title: `Dnešní termín ${run}`, due: today(), tag: 'Blokováno' }]);
  await project(request, A.token, P2, N2, [{ title: `API ${run}` }]);
  await project(request, A.token, P3, N3, []);
  await project(request, B.token, PB, NB, [{ title: `TAJNÉ ${run}`, due: today() }]);
});

// the rail button on desktop, the bottom-bar button at <= 900 px (tablet / phone layout)
const assistantButton = (page: Page) => page.locator('[data-testid="util-assistant"], [data-testid="bottom-assistant"]').filter({ visible: true }).first();

test('assistant: anonymous 401, a foreign project 403, nothing of another user ever appears', async ({ request }) => {
  expect((await ask(request, null, { message: 'Hoří termíny?' })).status()).toBe(401);
  expect((await describeReq(request, null, { text: 'x' })).status()).toBe(401);
  expect((await ask(request, A.token, { message: 'Stav projektu', projectId: PB })).status()).toBe(403);
  const before = await calls(request);
  const r = await ask(request, A.token, { message: "Hoří nám někde termíny? A co Tajný?" });   // a name only Bob has: no match for Alice
  expect(r.status()).toBe(200);
  const j = await r.json();
  expect(j.answer.kind).toBe('deterministic');
  expect(j.answer.content).toContain(`Migrace ${run}`);
  expect(JSON.stringify(j)).not.toContain(`TAJNÉ ${run}`);
  expect(JSON.stringify(j)).not.toContain(NB);
  expect(j.answer.projectIds).not.toContain(PB);
  expect(await calls(request)).toBe(before);                 // deterministic: no model call
  // B sees only B's world
  const rb = await (await ask(request, B.token, { message: 'Hoří nám někde termíny?' })).json();
  expect(rb.answer.content).toContain(`TAJNÉ ${run}`);
  expect(rb.answer.content).not.toContain(`Migrace ${run}`);
});

test('assistant: AI summary has only validated sources; an invented number falls back to the computed answer; ambiguous name asks', async ({ request }) => {
  const before = await calls(request);
  const s = await (await ask(request, A.token, { message: 'Připrav mi souhrn aktivních projektů.' })).json();
  expect(await calls(request)).toBe(before + 1);
  expect(s.answer.kind).toBe('ai');
  expect(s.answer.content).not.toContain('neexistuje');
  for (const src of s.answer.sources) expect([P1, P2, P3]).toContain(src.projectId);
  await mode(request, 'invalid');
  const bad = await (await ask(request, A.token, { message: 'Připrav mi souhrn aktivních projektů.' })).json();
  await mode(request, 'ok');
  expect(bad.answer.kind).toBe('deterministic');
  expect(bad.answer.content).not.toContain('97 %');
  expect(bad.answer.content).toContain('neprošla kontrolou faktů');
  const amb = await (await ask(request, A.token, { message: 'Jaký je stav projektu Nexus?' })).json();
  expect(amb.answer.kind).toBe('clarify');
  expect(amb.answer.sources.map((x: { id: string }) => x.id).sort()).toEqual([P2, P3].sort());
});

test('assistant panel: opening and restoring the conversation never calls the model; history survives a reload; delete works', async ({ page, request }) => {
  await loginUi(page, A.email);
  const before = await calls(request);
  await assistantButton(page).click();
  await expect(page.getByTestId('assistant-panel')).toBeVisible();
  await expect(page.getByTestId('assistant-answer').first()).toBeVisible();     // the stored conversation
  await page.getByTestId('assistant-scope').selectOption(P1);
  await page.goto('/calendar');
  await expect(page.getByTestId('assistant-panel')).toBeVisible();              // stays open across pages
  await page.reload();
  await expect(page.getByTestId('assistant-answer').first()).toBeVisible();
  expect(await calls(request)).toBe(before);
  // a question via the UI (deterministic: no call)
  await page.getByTestId('assistant-input').fill('Kdo má nejvíce otevřených úkolů?');
  await page.getByTestId('assistant-send').click();
  await expect(page.getByTestId('assistant-answer').last()).toContainText('Spočítáno z dat aplikace');
  expect(await calls(request)).toBe(before);
  // the global calendar of A: own deadline today, never B's
  await expect(page.getByTestId('global-calendar')).toBeVisible();
  await expect(page.locator(`[data-testid="gc-event-t-${P1}-k1"]`)).toBeVisible();
  await expect(page.getByText(`TAJNÉ ${run}`)).toHaveCount(0);
  // delete the conversation
  await page.getByTestId('assistant-delete').click();
  await page.getByRole('button', { name: 'Smazat konverzaci' }).last().click();
  await expect(page.getByTestId('assistant-answer')).toHaveCount(0);
});

test('assistant: an answer about a project whose access was revoked is no longer shown', async ({ request }) => {
  // A invites B into P1; B asks about it; A removes B; B's stored answer disappears
  const inv = await sb(request, '/rest/v1/rpc/create_project_invitation', { method: 'POST', token: A.token, data: { p_project_id: P1, p_email: B.email, p_role: 'member' } });
  expect(inv.status, JSON.stringify(inv.json)).toBe(200);
  const tok = (Array.isArray(inv.json) ? inv.json[0] : inv.json).token;
  expect((await sb(request, '/rest/v1/rpc/accept_workspace_invitation', { method: 'POST', token: B.token, data: { p_token: tok, p_display_name: 'Bob V12' } })).status).toBe(200);
  const r = await (await ask(request, B.token, { message: `V jakém stavu je projekt ${N1}?` })).json();
  expect(r.answer.projectIds).toEqual([P1]);
  expect((await sb(request, `/rest/v1/assistant_messages?select=id&role=eq.assistant&conversation_id=eq.${r.conversationId}`, { token: B.token })).json).toHaveLength(1);
  const members = await sb(request, `/rest/v1/project_members?select=member_id,workspace_members(profile_id)&project_id=eq.${P1}`, { token: A.token });
  const bobMember = (members.json as { member_id: string; workspace_members: { profile_id: string } | null }[]).find((m) => m.workspace_members?.profile_id === B.id)!.member_id;
  expect((await sb(request, `/rest/v1/project_members?project_id=eq.${P1}&member_id=eq.${bobMember}`, { method: 'DELETE', token: A.token })).status).toBeLessThan(300);
  expect((await sb(request, `/rest/v1/assistant_messages?select=id&role=eq.assistant&conversation_id=eq.${r.conversationId}`, { token: B.token })).json).toHaveLength(0);
  expect((await ask(request, B.token, { message: 'Stav', projectId: P1 })).status()).toBe(403);
});

test('description cleanup: only the draft is used, invented facts are rejected, empty drafts refused, nothing is saved', async ({ request }) => {
  const draft = 'musime asi do patku 5.12 pripravit release notes. pokud klient potvrdi tak i preklad';
  const ok = await (await describeReq(request, A.token, { text: draft, title: 'Release' })).json();
  expect(ok.parsed.text).toContain('5.12');
  expect(ok.parsed.missing).toEqual([]);
  await mode(request, 'invalid');
  const bad = await (await describeReq(request, A.token, { text: draft })).json();
  await mode(request, 'ok');
  expect(bad.parsed).toMatchObject({ text: null, reason: 'added_facts' });
  expect(bad.content).not.toContain('31. 12. 2026');
  expect((await describeReq(request, A.token, { text: '   ' })).status()).toBe(400);
  const cards = await sb(request, `/rest/v1/cards?select=id,details&project_id=eq.${P1}`, { token: A.token });
  expect((cards.json as { details: string }[]).every((c) => c.details === '')).toBe(true);
});
