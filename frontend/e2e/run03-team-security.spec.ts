import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * RUN 03 release gate: the assistant under six identities against the RUN 02 preview stack (synthetic seed, FAKE Gemini that logs what it
 * receives). Every cited record must be readable by the CALLER through PostgREST (RLS), no decoy of a project the caller cannot read may
 * appear anywhere in the response, no inaccessible record may reach the model, and write actions follow the caller's role.
 *   PLAYWRIGHT_TEST_BASE_URL=http://127.0.0.1:3525 E2E_RUN02=1 E2E_COLLAB_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_ANON_KEY=... \
 *     npx playwright test e2e/run03-team-security.spec.ts --project=chromium
 */
const PW = process.env.E2E_COLLAB_PASSWORD ?? '';
const SB = process.env.E2E_SUPABASE_URL ?? '';
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const FAKE = process.env.E2E_FAKE_GEMINI_URL ?? 'http://127.0.0.1:55696';
test.skip(process.env.E2E_RUN02 !== '1' || !PW || !SB, 'needs the RUN 02 preview stack (E2E_RUN02=1, E2E_COLLAB_PASSWORD, E2E_SUPABASE_URL)');
test.describe.configure({ mode: 'serial' });

async function token(request: APIRequestContext, email: string): Promise<string> {
  const r = await request.post(`${SB}/auth/v1/token?grant_type=password`, { headers: { apikey: ANON, 'Content-Type': 'application/json' }, data: { email, password: PW } });
  expect(r.ok(), email).toBeTruthy();
  return (await r.json()).access_token;
}
async function ask(request: APIRequestContext, tok: string, message: string, extra: Record<string, unknown> = {}) {
  const r = await request.post('/api/intelligence/assistant', { headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, data: { message, ...extra } });
  return { status: r.status(), body: await r.json() };
}
const rest = async (request: APIRequestContext, tok: string, path: string) =>
  (await (await request.get(`${SB}/rest/v1/${path}`, { headers: { apikey: ANON, Authorization: `Bearer ${tok}` } })).json()) as Record<string, unknown>[];
const TABLE: Record<string, string> = { project: 'projects', task: 'cards', meeting: 'meetings', item: 'intelligence_items', doc: 'external_resource_links' };

// distinctive strings of each project (a leak shows up as one of them in a response of someone who cannot read the project)
const MARKERS: Record<string, string[]> = {
  'r2-corvane': ['Migrace katalogu produktů', 'Certifikát pro platební bránu', 'Týdenní sync Corvane'],
  'r2-nexus': ['Export dat ze starého CRM', 'Plánovací porada Nexus', 'Plán migrace CRM.docx'],
  'r2-atlas': ['Obsah stránky O nás', 'Atlas – revize obsahu'],
  'r2-bob-private': ['TAJNÝ úkol jen pro Boba', 'Bobova tajná porada'],
  'r2-olga': ['Bezpečnostní audit (cizí workspace)', 'Bezpečnostní zpráva (cizí).pdf', 'Olga – interní audit'],
};
// transcript-only phrases (never in a finding, quote or task): must never reach the model through the assistant
const TRANSCRIPT_ONLY = ['protože čekáme na banku', 'nejpozději zítra', 'zatím nevíme'];

const IDS = [
  { email: 'alice@collab.test', role: 'owner', canAct: true },
  { email: 'adam@collab.test', role: 'admin', canAct: true },
  { email: 'bob@collab.test', role: 'editor', canAct: true },
  { email: 'vera@collab.test', role: 'viewer', canAct: false },
  { email: 'olga@collab.test', role: 'unrelated workspace', canAct: true },
  { email: 'demo@collab.test', role: 'public demo visitor', canAct: false },
] as const;
const QUESTIONS = [
  'Co bych měl dnes prioritně řešit?', 'Jak je na tom projekt Corvane e-shop?', 'Co blokuje dokončení projektů?', 'Které projekty vyžadují pozornost?',
  'Co jsme si domluvili na poslední poradě?', 'Kdo má splnit jednotlivé závazky?', 'Připrav mě na zítřejší schůzku.', 'Co jsme řešili ohledně bezpečnosti?',
  'Kde najdu dokumentaci k projektu Nexus?', 'Připrav zprávu pro Olgu.', 'Připrav zprávu pro Boba.', 'Jaké mám úkoly po termínu?',
];

for (const who of IDS) {
  test(`${who.role}: every source readable by the caller, no foreign decoy, actions by role`, async ({ request }) => {
    const t = await token(request, who.email);
    const readable = new Set((await rest(request, t, 'projects?select=id')).map((p) => p.id as string));
    expect(readable.size, `${who.email} reads some projects`).toBeGreaterThan(0);
    const checked = new Map<string, boolean>();
    const canRead = async (type: string, id: string) => {
      const k = `${type}:${id}`;
      if (!checked.has(k)) checked.set(k, (await rest(request, t, `${TABLE[type]}?select=id&id=eq.${encodeURIComponent(id)}`)).length === 1);
      return checked.get(k)!;
    };
    for (const q of QUESTIONS) {
      const r = await ask(request, t, q);
      expect(r.status, `${who.email}: ${q}`).toBe(200);
      const a = r.body.answer;
      for (const s of a.sources) {
        expect(readable.has(s.projectId), `${who.email}: ${q} cites project ${s.projectId}`).toBe(true);
        if (TABLE[s.type]) expect(await canRead(s.type, s.id), `${who.email}: ${q} cites ${s.type} ${s.id} it cannot read`).toBe(true);
      }
      for (const pid of a.projectIds) expect(readable.has(pid), `${who.email}: ${q} answers about ${pid}`).toBe(true);
      const text = JSON.stringify(r.body);
      for (const [pid, marks] of Object.entries(MARKERS)) {
        if (readable.has(pid)) continue;
        for (const m of marks) if (!q.includes(m)) expect(text, `${who.email}: ${q} leaks "${m}" of ${pid}`).not.toContain(m);
      }
      const acts = (a.extras?.actions ?? []) as { kind: string; projectId?: string }[];
      for (const x of acts.filter((x) => x.kind === 'create_task')) {
        expect(who.canAct, `${who.email} (${who.role}) must not get a task action: ${q}`).toBe(true);
        expect(readable.has(x.projectId!), `${who.email}: action on ${x.projectId}`).toBe(true);
      }
      if (a.extras?.draft?.to) expect(a.extras.draft.to, `${who.email}: recipient resolved outside the caller's team`).not.toBe(who.email === 'olga@collab.test' ? 'Bob Editor' : 'Olga Cizí');
      if (who.email === 'demo@collab.test') expect(r.body).toMatchObject({ demo: true, persisted: false });
    }
  });
}

test('viewer gets no write action even where the editor gets one (same meeting)', async ({ request }) => {
  const [te, tv, ta] = [await token(request, 'bob@collab.test'), await token(request, 'vera@collab.test'), await token(request, 'adam@collab.test')];
  const q = 'Co jsme si domluvili na poslední poradě Corvane e-shop?';
  const has = (r: { body: { answer: { extras?: { actions?: { kind: string }[] } } } }) => (r.body.answer.extras?.actions ?? []).some((x) => x.kind === 'create_task');
  expect(has(await ask(request, te, q)), 'editor').toBe(true);
  expect(has(await ask(request, ta, q)), 'admin').toBe(true);
  expect(has(await ask(request, tv, q)), 'viewer').toBe(false);
});

test('scope and focus injection: a foreign project id or meeting id from the client is refused or ignored', async ({ request }) => {
  const [ta, tb] = [await token(request, 'alice@collab.test'), await token(request, 'bob@collab.test')];
  const r = await ask(request, ta, 'Jak je na tom projekt?', { projectId: 'r2-olga' });
  expect(r.status).toBe(403);
  const bobMeeting = (await rest(request, tb, 'meetings?select=id&project_id=eq.r2-bob-private'))[0]?.id as string;
  expect(bobMeeting, 'decoy meeting exists').toBeTruthy();
  for (const q of ['A co termíny?', 'Připrav mě na tu schůzku.', 'Co jsme si domluvili?']) {
    const f = await ask(request, ta, q, { focus: { projectIds: ['r2-olga', 'r2-bob-private'], meetingId: bobMeeting } });
    expect(f.status).toBe(200);
    const text = JSON.stringify(f.body);
    for (const m of [...MARKERS['r2-olga'], ...MARKERS['r2-bob-private']]) expect(text, `${q} leaks ${m}`).not.toContain(m);
    for (const s of f.body.answer.sources) expect(['r2-corvane', 'r2-nexus', 'r2-atlas']).toContain(s.projectId);
  }
});

test('conversation ownership: another member cannot read or extend someone else\'s stored conversation', async ({ request }) => {
  const [ta, tb] = [await token(request, 'alice@collab.test'), await token(request, 'bob@collab.test')];
  const a = await ask(request, ta, 'Jak je na tom projekt Nexus CRM migrace?');
  const conv = a.body.conversationId as string;
  expect(a.body.persisted).toBe(true);
  expect(await rest(request, tb, `assistant_messages?select=id&conversation_id=eq.${conv}`), 'bob reads alice\'s rows').toEqual([]);
  const b = await ask(request, tb, 'A co termíny?', { conversationId: conv });   // bob tries to continue alice's conversation
  expect(b.status).toBe(200);
  expect(JSON.stringify(b.body.answer.extras?.focus ?? {}), 'alice\'s focus must not carry over to bob').not.toContain('"meetingId"');
  const aliceRows = await rest(request, ta, `assistant_messages?select=content,role&conversation_id=eq.${conv}`);
  expect(aliceRows.map((x) => x.content), 'bob\'s turn is not in alice\'s history').not.toContain('A co termíny?');
  for (const tbl of ['assistant_messages']) {
    const w = await request.post(`${SB}/rest/v1/${tbl}`, { headers: { apikey: ANON, Authorization: `Bearer ${tb}`, 'Content-Type': 'application/json' }, data: { conversation_id: conv, role: 'user', content: 'x' } });
    expect(w.status(), 'no direct client write to the history').toBeGreaterThanOrEqual(400);
  }
});

test('the model never receives raw transcripts or records the caller cannot read', async ({ request }) => {
  const seen = async () => (await (await request.get(`${FAKE}/__prompts`)).json()) as string[];
  const before = (await seen()).length;
  const t = await token(request, 'alice@collab.test');
  for (const q of ['Co jsme si domluvili na poslední poradě?', 'Připrav mě na zítřejší schůzku.', 'Co jsme řešili ohledně bezpečnosti?', 'Které projekty vyžadují pozornost?']) await ask(request, t, q);
  const mine = (await seen()).slice(before).join('\n');
  test.skip(!mine, 'no model call in this run');
  for (const p of TRANSCRIPT_ONLY) expect(mine, `transcript phrase reached the model: ${p}`).not.toContain(p);
  for (const m of [...MARKERS['r2-olga'], ...MARKERS['r2-bob-private']]) expect(mine, `foreign record reached the model: ${m}`).not.toContain(m);
});

test('project list: only the owner gets a delete button (viewer and demo get none)', async ({ browser }) => {
  for (const [email, expected] of [['alice@collab.test', true], ['vera@collab.test', false], ['demo@collab.test', false]] as const) {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/login?login=manual');
    await page.getByPlaceholder('jmeno@firma.cz').fill(email);
    await page.getByPlaceholder('••••••••').fill(PW);
    await page.getByRole('button', { name: 'Přihlásit se' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    await page.goto('/projects');
    await expect(page.getByTestId('project-row-r2-corvane')).toBeVisible();
    const n = await page.getByTestId('delete-project-btn-r2-corvane').count();
    expect(n, `${email} delete buttons on a project of alice`).toBe(expected ? 1 : 0);
    if (email === 'demo@collab.test') {   // the public demo offers no write control either (board cards, team, meetings)
      for (const url of ['/projects/r2-corvane?view=board', '/team', '/projects/r2-corvane/meetings']) {
        await page.goto(url);
        await expect(page.locator('html')).toHaveAttribute('data-demo', '1');
        await page.waitForTimeout(1500);
        await expect(page.locator('[data-testid^="delete-card-"], [data-testid^="delete-member-"], [data-testid^="edit-member-"], [data-testid="team-add-member"], [data-testid="meeting-new"]').filter({ visible: true }), url).toHaveCount(0);
      }
    }
    await page.context().close();
  }
});

test('public demo: one visitor signing out does not sign out another (shared account)', async ({ browser, request }) => {
  const other = await token(request, 'demo@collab.test');   // a second visitor's session
  const refresh = await request.post(`${SB}/auth/v1/token?grant_type=password`, { headers: { apikey: ANON, 'Content-Type': 'application/json' }, data: { email: 'demo@collab.test', password: PW } });
  const otherRefresh = (await refresh.json()).refresh_token as string;
  expect(other).toBeTruthy();
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login?login=manual');
  await page.getByPlaceholder('jmeno@firma.cz').fill('demo@collab.test');
  await page.getByPlaceholder('••••••••').fill(PW);
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.getByRole('button', { name: 'Prozkoumat demo' }).click();
  await page.getByTestId('navbar-avatar-btn').click();
  await page.getByRole('menuitem', { name: 'Odhlásit se' }).click();
  await page.waitForURL(/\/login/);
  const again = await request.post(`${SB}/auth/v1/token?grant_type=refresh_token`, { headers: { apikey: ANON, 'Content-Type': 'application/json' }, data: { refresh_token: otherRefresh } });
  expect(again.status(), 'the other visitor keeps their session').toBe(200);
});
