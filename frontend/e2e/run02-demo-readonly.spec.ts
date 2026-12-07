import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * RUN 02 security fix (migration 2600 + server guards): the shared public demo account cannot write anything -- probed with DIRECT requests
 * (PostgREST, RPC, Storage, GoTrue, the app's own server routes), i.e. without the UI. Normal roles keep their rights. Against the RUN 02
 * preview (scripts/run02-preview.sh): E2E_RUN02=1, E2E_COLLAB_PASSWORD, E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY, base URL :3525.
 * Uses ONE real demo entry (/api/demo/enter: 8 per 10 minutes).
 */
const PW = process.env.E2E_COLLAB_PASSWORD ?? '';
const SB = process.env.E2E_SUPABASE_URL ?? '';
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
test.skip(process.env.E2E_RUN02 !== '1' || !PW || !SB, 'needs the RUN 02 preview stack');
test.describe.configure({ mode: 'serial' });

let demo = '';
const run = Date.now().toString(36);
const h = (tok: string, extra: Record<string, string> = {}) => ({ apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...extra });
async function password(request: APIRequestContext, email: string) {
  const r = await request.post(`${SB}/auth/v1/token?grant_type=password`, { headers: { apikey: ANON, 'Content-Type': 'application/json' }, data: { email, password: PW } });
  expect(r.ok(), email).toBeTruthy();
  return (await r.json()) as { access_token: string; user: { id: string } };
}
const rest = (request: APIRequestContext, tok: string, method: string, path: string, data?: unknown, prefer = 'return=minimal') =>
  request.fetch(`${SB}/rest/v1/${path}`, { method, headers: h(tok, { Prefer: prefer }), data: data === undefined ? undefined : JSON.stringify(data) });
const refused = async (r: Awaited<ReturnType<typeof rest>>, what: string) => {
  const body = await r.text();
  expect([401, 403], `${what}: HTTP ${r.status()} ${body.slice(0, 160)}`).toContain(r.status());
};

test('the demo entry registers the identity before handing out the session', async ({ request }) => {
  const r = await request.post('/api/demo/enter');
  expect(r.status()).toBe(200);
  demo = (await r.json()).access_token;
  const flag = await request.post(`${SB}/rest/v1/rpc/is_demo_account`, { headers: h(demo), data: '{}' });
  expect(await flag.json()).toBe(true);
});

test('PostgREST: no table write of any kind (own project, shared project, profile, workspace, team, files, notes)', async ({ request }) => {
  const id = (await (await request.get(`${SB}/auth/v1/user`, { headers: h(demo) })).json()).id as string;
  await refused(await rest(request, demo, 'POST', 'projects', { id: `zz-demo-${run}`, name: 'spam', user_id: id }), 'create project');
  await refused(await rest(request, demo, 'PATCH', 'projects?id=eq.r2-corvane', { name: 'hacked' }), 'rename shared project');
  await refused(await rest(request, demo, 'DELETE', 'projects?id=eq.r2-corvane'), 'delete shared project');
  await refused(await rest(request, demo, 'POST', 'columns', { id: `zz-col-${run}`, project_id: 'r2-corvane', name: 'x', position: 9 }), 'add column');
  await refused(await rest(request, demo, 'PATCH', 'cards?id=eq.r2-corvane-k0', { title: 'hacked' }), 'edit task');
  await refused(await rest(request, demo, 'POST', 'task_comments', { id: `zz-cm-${run}`, card_id: 'r2-corvane-k0', author_name: 'x', content: 'spam' }), 'comment');
  await refused(await rest(request, demo, 'PATCH', `profiles?id=eq.${id}`, { display_name: 'Hacked' }), 'shared profile');
  await refused(await rest(request, demo, 'PATCH', `workspace_members?profile_id=eq.${id}`, { full_name: 'Hacked' }), 'own workspace member');
  await refused(await rest(request, demo, 'POST', 'workspace_members', { id: `zz-wm-${run}`, owner_id: id, full_name: 'X', initials: 'X' }), 'add team member');
  await refused(await rest(request, demo, 'POST', 'project_members', { project_id: 'r2-corvane', member_id: `zz-wm-${run}`, project_role: 'owner' }), 'grant membership');
  await refused(await rest(request, demo, 'POST', 'dashboard_layouts', { registry_version: 1, layout: [] }), 'dashboard layout');
  await refused(await rest(request, demo, 'PATCH', 'notifications?read_at=is.null', { read_at: new Date().toISOString() }), 'notification state');
  await refused(await rest(request, demo, 'POST', 'task_checklists', { card_id: 'r2-corvane-k0', text: 'x' }), 'checklist');
  await refused(await rest(request, demo, 'DELETE', 'meetings?project_id=eq.r2-corvane'), 'delete meetings');
});

test('RPC: invitations, membership, meeting findings, board restore, assistant history, ledger -- all refused', async ({ request }) => {
  const call = (fn: string, data: unknown) => request.post(`${SB}/rest/v1/rpc/${fn}`, { headers: h(demo), data: JSON.stringify(data) });
  for (const [fn, args] of [
    ['create_project_invitation', { p_project_id: 'r2-corvane', p_email: 'victim@example.test', p_role: 'member' }],
    ['create_workspace_invitation', { p_email: 'victim@example.test' }],
    ['set_project_member', { p_project_id: 'r2-corvane', p_member_id: 'x', p_role: 'owner' }],
    ['remove_project_member', { p_project_id: 'r2-corvane', p_member_id: 'x' }],
    ['clear_assistant_history', { p_conversation_id: null }],
    ['restore_project_board_v2', { p_project_id: 'r2-corvane', p_snapshot: {} }],
    ['reorder_columns', { p_project_id: 'r2-corvane', p_ids: [] }],
  ] as const) {
    const r = await call(fn, args);
    expect(r.status(), `${fn}: ${(await r.text()).slice(0, 160)}`).toBeGreaterThanOrEqual(400);
    expect(r.status(), fn).not.toBe(500);
  }
});

test('Storage: no upload', async ({ request }) => {
  const r = await request.post(`${SB}/storage/v1/object/task-resources/r2-corvane/r2-corvane-k0/zz-${run}.txt`, { headers: { apikey: ANON, Authorization: `Bearer ${demo}`, 'Content-Type': 'text/plain' }, data: 'x' });
  expect(r.status(), await r.text()).toBeGreaterThanOrEqual(400);
});

test('Auth: the shared password, e-mail and metadata cannot be changed; the demo still opens afterwards', async ({ request }) => {
  for (const data of [{ password: 'Taken-Over-123!' }, { data: { demo: false, display_name: 'Hacked' } }, { email: 'attacker@example.test' }]) {
    const r = await request.put(`${SB}/auth/v1/user`, { headers: h(demo), data });
    expect(r.ok(), `PUT /user ${JSON.stringify(data)} -> ${r.status()}`).toBeFalsy();
  }
  const me = await (await request.get(`${SB}/auth/v1/user`, { headers: h(demo) })).json();
  expect(me.user_metadata.display_name).toBe('Návštěvník dema');
  expect(me.email).toBe('demo@collab.test');
});

test('server routes: invitations, integrations, notifications, AI and transcription refuse the demo; the demo assistant still answers', async ({ request }) => {
  const post = (path: string, data: unknown = {}) => request.post(path, { headers: { Authorization: `Bearer ${demo}`, 'Content-Type': 'application/json' }, data });
  for (const path of ['/api/collab/invitations', '/api/google/oauth/start', '/api/drive/links', '/api/notify/channel', '/api/notify/test', '/api/hub/identity',
    '/api/intelligence/meetings/live', '/api/ai/chat', '/api/ai/improve']) {
    const r = await post(path, { projectId: 'r2-corvane', meetingId: '00000000-0000-4000-8000-000000000000', action: 'start', email: 'victim@example.test', messages: [{ role: 'user', content: 'x' }] });
    const body = await r.text();
    // a feature switched off on this server refuses first (503 not_configured / *_disabled); the demo guard itself is unit-tested
    if (r.status() === 503 && /"(error|code)":"(not_configured|[a-z]+_disabled)"/.test(body)) continue;
    expect([403, 404, 405], `${path}: ${r.status()} ${body.slice(0, 120)}`).toContain(r.status());
  }
  const a = await post('/api/intelligence/assistant', { message: 'Co bych měl dnes prioritně řešit?' });
  expect(a.status()).toBe(200);
  expect(await a.json()).toMatchObject({ demo: true, persisted: false });
});

test('normal roles keep their rights (owner creates, member edits, viewer stays read-only)', async ({ request }) => {
  const alice = (await password(request, 'alice@collab.test')).access_token;
  const pid = `zz-alice-${run}`;
  expect((await rest(request, alice, 'POST', 'projects', { id: pid, name: 'Owner can create' })).status()).toBe(201);
  expect((await rest(request, alice, 'DELETE', `projects?id=eq.${pid}`)).status()).toBe(204);
  const bob = (await password(request, 'bob@collab.test')).access_token;
  const before = await (await rest(request, bob, 'GET', 'cards?id=eq.r2-corvane-k2&select=title', undefined, '')).json();
  expect((await rest(request, bob, 'PATCH', 'cards?id=eq.r2-corvane-k2', { title: `${before[0].title}` }, 'return=representation')).status()).toBe(200);
  const vera = (await password(request, 'vera@collab.test')).access_token;
  const v = await rest(request, vera, 'PATCH', 'cards?id=eq.r2-corvane-k2', { title: 'viewer edit' }, 'return=representation');
  // unchanged behaviour: the viewer is refused by the EXISTING role rule (not by the demo guard), and the task is untouched
  expect(v.status()).toBe(403);
  expect((await v.json()).message).toBe('Role Čtenář nemůže projekt upravovat.');
  expect((await (await rest(request, vera, 'GET', 'cards?id=eq.r2-corvane-k2&select=title', undefined, '')).json())[0].title).toBe(before[0].title);
  const accept = await request.post('/api/intelligence/access', { headers: { Authorization: `Bearer ${alice}`, 'Content-Type': 'application/json' }, data: {} });
  expect(await accept.json()).toMatchObject({ aiOwner: true, assistantDemo: false });
});
