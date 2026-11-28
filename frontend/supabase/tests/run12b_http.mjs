// RUN 12B security regression over the PUBLIC interface (PostgREST + Storage), against a THROWAWAY LOCAL stack only.
// Every check asserts the FIXED behaviour; on a database without migration 20261203001900 the "fixed" checks fail
// (that run is the reproduction). Positive controls prove that the legitimate paths still work.
//
//   eval "$(MEETINGS_STACK_NAME=cs-run12-sb scripts/meetings-stack.sh sb status -o env | grep -E '^(ANON_KEY|SERVICE_ROLE_KEY|API_URL)=')"
//   API_URL=$API_URL ANON_KEY=$ANON_KEY SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY STT_SERVER_SECRET=<stack secret> node supabase/tests/run12b_http.mjs
//
// Creates its own users/projects with a run id and removes them at the end. Exit 1 on any failed check.
const { API_URL: S, ANON_KEY: A, SERVICE_ROLE_KEY: K, STT_SERVER_SECRET: SECRET } = process.env;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(S ?? '')) { console.log('refusing: API_URL must be a local stack (http://127.0.0.1:<port>)'); process.exit(2); }
if (!A || !K || !SECRET || SECRET.length < 32) { console.log('refusing: ANON_KEY, SERVICE_ROLE_KEY and STT_SERVER_SECRET (>= 32 chars) are required'); process.exit(2); }

const run = Date.now().toString(36);
let failed = 0;
let passed = 0;
const check = (cond, msg, detail = '') => {
  if (cond) { passed += 1; console.log(`ok   - ${msg}`); } else { failed += 1; console.log(`FAIL - ${msg}${detail ? `  (${detail})` : ''}`); }
};
const call = async (path, { method = 'POST', token, key = A, body, headers = {} } = {}) => {
  const r = await fetch(S + path, { method, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { s: r.status, j };
};
const svc = (path, opts = {}) => call(path, { ...opts, key: K });
const brief = (s) => String(JSON.stringify(s)).slice(0, 160);
const users = [];
const mk = async (name) => {
  const email = `r12b-${name}-${run}@example.test`;
  const password = `R12b-${run}-${name}-pw`;
  const c = await svc('/auth/v1/admin/users', { body: { email, password, email_confirm: true } });
  const l = await call('/auth/v1/token?grant_type=password', { body: { email, password } });
  const u = { id: c.j.id, token: l.j.access_token, email };
  users.push(u);
  return u;
};
const rpc = (fn, token, body) => call(`/rest/v1/rpc/${fn}`, { token, body });
const ownMember = async (owner, profile) => (await svc(`/rest/v1/workspace_members?select=id&owner_id=eq.${owner.id}&profile_id=eq.${profile.id}`, { method: 'GET' })).j?.[0]?.id;

const X = await mk('owner-a');     // owns PA and PA2
const Y = await mk('owner-b');     // owns PB
const E = await mk('editor');      // member of PA and PB (admin of PA for the invitation checks)
const V = await mk('viewer-a');    // viewer of PA
const W = await mk('viewer-b');    // viewer of PB
const Z = await mk('stranger');    // plain registered account, no project, no AI access
const PA = `r12b-a-${run}`, PA2 = `r12b-a2-${run}`, PB = `r12b-b-${run}`;
const created = [];
for (const [o, p] of [[X, PA], [X, PA2], [Y, PB]]) {
  const r = await call('/rest/v1/projects', { token: o.token, headers: { Prefer: 'return=minimal' }, body: { id: p, name: p } });
  const c = await call('/rest/v1/columns', { token: o.token, headers: { Prefer: 'return=minimal' }, body: { id: `${p}-c1`, project_id: p, name: 'Sloupec', position: 0 } });
  if (r.s !== 201 || c.s !== 201) { console.log('setup failed', p, r.s, c.s, brief(r.j), brief(c.j)); process.exit(2); }
  created.push([o, p]);
}
await call('/rest/v1/cards', { token: X.token, headers: { Prefer: 'return=minimal' }, body: { id: `${PA}-k1`, column_id: `${PA}-c1`, title: 'Karta A', position: 0 } });
await call('/rest/v1/cards', { token: X.token, headers: { Prefer: 'return=minimal' }, body: { id: `${PA}-k2`, column_id: `${PA}-c1`, title: 'Karta A2', position: 1 } });
const invite = async (owner, project, who, role) => {
  const i = await rpc('create_project_invitation', owner.token, { p_project_id: project, p_email: who.email, p_role: role });
  const a = await rpc('accept_invitation_by_id', who.token, { p_invitation_id: i.j?.[0]?.id });
  if (i.s !== 200 || a.s !== 200) { console.log('setup invite failed', project, role, i.s, a.s, brief(i.j), brief(a.j)); process.exit(2); }
};
await invite(X, PA, E, 'member'); await invite(Y, PB, E, 'member'); await invite(X, PA, V, 'viewer'); await invite(Y, PB, W, 'viewer');

// ---------------------------------------------------------------- S-01 cross-project column move
console.log('== S-01 project membership of columns and cards');
const mv = await call(`/rest/v1/columns?id=eq.${PA}-c1`, { method: 'PATCH', token: E.token, headers: { Prefer: 'return=representation' }, body: { project_id: PB } });
const colNow = (await svc(`/rest/v1/columns?select=project_id&id=eq.${PA}-c1`, { method: 'GET' })).j?.[0]?.project_id;
check(mv.s >= 400 && colNow === PA, 'S-01: an editor of two projects cannot re-parent a column into the other project', `status ${mv.s}, column now in ${colNow}`);
const ownerCol = await call(`/rest/v1/columns?id=eq.${PA}-c1`, { method: 'PATCH', token: X.token, headers: { Prefer: 'return=representation' }, body: { project_id: PA2 } });
check(ownerCol.s >= 400, 'S-01: not even the owner of both projects can re-parent a column (no client path)', `status ${ownerCol.s}`);
const rename = await call(`/rest/v1/columns?id=eq.${PA}-c1`, { method: 'PATCH', token: E.token, headers: { Prefer: 'return=representation' }, body: { name: 'Přejmenováno' } });
check(rename.s === 200 && rename.j?.[0]?.name === 'Přejmenováno', 'S-01 control: an editor still renames a column of the project', `status ${rename.s}`);
const moveCard = await call(`/rest/v1/cards?id=eq.${PA}-k2`, { method: 'PATCH', token: E.token, headers: { Prefer: 'return=representation' }, body: { column_id: `${PB}-c1` } });
const cardNow = (await svc(`/rest/v1/cards?select=project_id,column_id&id=eq.${PA}-k2`, { method: 'GET' })).j?.[0];
check(moveCard.s === 200 && cardNow?.project_id === PB && cardNow?.column_id === `${PB}-c1`, 'S-01 control: moving a CARD between two projects of the editor keeps project_id consistent', `status ${moveCard.s}, ${brief(cardNow)}`);
const wEdit = await call(`/rest/v1/cards?id=eq.${PA}-k1`, { method: 'PATCH', token: W.token, headers: { Prefer: 'return=representation' }, body: { title: 'by viewer of B' } });
check(!(wEdit.s === 200 && wEdit.j?.length), 'S-01: a viewer of another project cannot edit the card', `status ${wEdit.s}`);
const mism = (await svc(`/rest/v1/cards?select=id,project_id,columns!inner(project_id)&id=like.r12b-*${run}*`, { method: 'GET' })).j ?? [];
check(Array.isArray(mism) && mism.every((c) => c.project_id === c.columns.project_id), 'S-01: every test card has the project of its column', brief(mism));

// ---------------------------------------------------------------- S-02 AI ledger
console.log('== S-02 AI reservation ledger');
const big = { p_feature: 'chat', p_project_id: null, p_reserved_tokens: 0, p_limit_per_minute: 1000000, p_global_limit_per_minute: 1000000, p_daily_token_budget: 2147483647 };
const direct = [];
for (let i = 0; i < 3; i += 1) direct.push((await rpc('ai_reserve', Z.token, big)).s);
const zRows = (await svc(`/rest/v1/ai_requests?select=id&user_id=eq.${Z.id}`, { method: 'GET' })).j ?? [];
check(direct.every((s) => s >= 400) && zRows.length === 0, 'S-02: a plain account cannot call ai_reserve with its own limits (no ledger row)', `statuses ${direct}, rows ${zRows.length}`);
const bogus = await rpc('ai_reserve', Z.token, { p_server_secret: 'x'.repeat(40), ...big });
check(bogus.s >= 400, 'S-02: the server-only signature refuses a wrong secret', `status ${bogus.s}`);
const legit = await rpc('ai_reserve', X.token, { p_server_secret: SECRET, p_feature: 'chat', p_project_id: PA, p_reserved_tokens: 100, p_limit_per_minute: 10, p_global_limit_per_minute: 60, p_daily_token_budget: 100000 });
const reqId = legit.j?.[0]?.request_id;
check(legit.s === 200 && legit.j?.[0]?.allowed === true && reqId, 'S-02 control: the server (with its secret) still reserves for a project member', `status ${legit.s} ${brief(legit.j)}`);
const zDone = await rpc('ai_complete', X.token, { p_request_id: reqId, p_status: 'succeeded', p_model: 'forged', p_prompt_tokens: 0, p_completion_tokens: 0, p_error_code: null, p_duration_ms: 1 });
check(zDone.s >= 400, 'S-02: the old ai_complete (no secret) cannot settle a reservation', `status ${zDone.s}`);
const ok = await rpc('ai_complete', X.token, { p_server_secret: SECRET, p_request_id: reqId, p_status: 'succeeded', p_model: 'fake-gemini', p_prompt_tokens: 10, p_completion_tokens: 5, p_error_code: null, p_duration_ms: 5 });
const settled = (await svc(`/rest/v1/ai_requests?select=status,model,total_tokens&id=eq.${reqId}`, { method: 'GET' })).j?.[0];
check(ok.s < 300 && settled?.status === 'succeeded' && settled?.model === 'fake-gemini', 'S-02 control: the server settles its own reservation', `status ${ok.s} ${brief(settled)}`);

// ---------------------------------------------------------------- S-03 forged project brief
console.log('== S-03 project brief persistence');
const run0 = { status: 'succeeded', input_fingerprint: 'x', contract_version: 'x', prompt_version: 'x', validator_version: 'x', model: 'gemini-forged', output: { brief: { summary: 'FORGED' } } };
const oldV = await rpc('persist_project_brief', V.token, { p_project_id: PA, p_run: run0 });
const oldE = await rpc('persist_project_brief', E.token, { p_project_id: PA, p_run: run0 });
check(oldV.s >= 400 && oldE.s >= 400, 'S-03: neither a viewer nor an editor can persist a brief without the server secret', `viewer ${oldV.s}, editor ${oldE.s}`);
const newV = await rpc('persist_project_brief', V.token, { p_server_secret: SECRET, p_project_id: PA, p_run: run0 });
check(newV.s >= 400, 'S-03: even through the server path a VIEWER cannot replace the shared brief', `status ${newV.s}`);
const huge = await rpc('persist_project_brief', E.token, { p_server_secret: SECRET, p_project_id: PA, p_run: { ...run0, output: { blob: 'x'.repeat(300000) } } });
check(huge.s >= 400, 'S-03: an oversized output is refused', `status ${huge.s}`);
const goodBrief = await rpc('persist_project_brief', E.token, { p_server_secret: SECRET, p_project_id: PA, p_run: { ...run0, model: 'fake-gemini', output: { brief: { summary: 'legit' } } } });
const stored = (await svc(`/rest/v1/intelligence_runs?select=model,created_by&project_id=eq.${PA}&kind=eq.project_brief`, { method: 'GET' })).j ?? [];
check(goodBrief.s === 200 && stored.length === 1 && stored[0].model === 'fake-gemini', 'S-03 control: the server path still stores the brief of an editor (only that one)', `status ${goodBrief.s}, rows ${brief(stored)}`);
const oldRun = await rpc('persist_meeting_run', E.token, { p_meeting_id: '00000000-0000-4000-8000-000000000000', p_run: { status: 'failed' }, p_items: [], p_force: false });
check(oldRun.s >= 400 && !(oldRun.j?.code === 'PGRST202'), 'S-03: persist_meeting_run without the server secret is refused', `status ${oldRun.s} ${brief(oldRun.j)}`);

// ---------------------------------------------------------------- S-04 live transcription accounting
console.log('== S-04 live transcription accounting');
const mtg = await call('/rest/v1/meetings', { token: X.token, headers: { Prefer: 'return=representation' }, body: { project_id: PA, title: 'Živá', source_kind: 'audio', occurred_at: new Date().toISOString() } });
const mid = mtg.j?.[0]?.id;
const consent = await rpc('record_audio_consent', X.token, { p_meeting: mid });
const RES = 600000;
const r1 = await rpc('stt_live_reserve', X.token, { p_server_secret: SECRET, p_meeting: mid, p_reserve_ms: RES, p_user_daily_ms: RES, p_global_daily_ms: 100 * RES });
const seg1 = r1.j?.[0];
check(mtg.s === 201 && consent.s < 300 && seg1?.outcome === 'started', 'S-04 control: the organizer starts a live segment', `meeting ${mtg.s}, consent ${consent.s}, ${brief(r1.j)}`);
const closed = await rpc('stt_live_close', X.token, { p_server_secret: SECRET, p_meeting: mid, p_segment: seg1?.segment, p_audio_ms: 0, p_reason: 'paused' });
const charged = (await svc(`/rest/v1/meeting_live_segments?select=audio_ms,state&meeting_id=eq.${mid}&segment=eq.${seg1?.segment}`, { method: 'GET' })).j?.[0];
check(closed.s === 200 && charged?.state === 'closed' && charged.audio_ms >= 0 && charged.audio_ms < RES, 'S-04: the segment is charged the server-elapsed time (the ledger stays exact)', `close ${closed.s} ${brief(charged)}`);
const r2 = await rpc('stt_live_reserve', X.token, { p_server_secret: SECRET, p_meeting: mid, p_reserve_ms: RES, p_user_daily_ms: RES, p_global_daily_ms: 100 * RES });
check(r2.j?.[0]?.outcome === 'budget_exceeded', 'S-04: an immediate restart cannot open a second stream beyond the daily budget', brief(r2.j));
const r3 = await rpc('stt_live_reserve', X.token, { p_server_secret: SECRET, p_meeting: mid, p_reserve_ms: RES, p_user_daily_ms: 10 * RES, p_global_daily_ms: 100 * RES });
check(r3.j?.[0]?.outcome === 'started', 'S-04 control: with budget left the organizer resumes (pause/resume workflow kept)', brief(r3.j));
if (r3.j?.[0]?.outcome === 'started') await rpc('stt_live_close', X.token, { p_server_secret: SECRET, p_meeting: mid, p_segment: r3.j[0].segment, p_audio_ms: 1000, p_reason: 'stopped' });
// RUN 12C (migration 20261204002000): holds and the start count come from the ledger, so deleting the meeting resets neither
await call(`/rest/v1/meetings?id=eq.${mid}`, { method: 'DELETE', token: X.token });
const mtg2 = await call('/rest/v1/meetings', { token: X.token, headers: { Prefer: 'return=representation' }, body: { project_id: PA, title: 'Živá 2', source_kind: 'audio', occurred_at: new Date().toISOString() } });
const mid2 = mtg2.j?.[0]?.id;
await rpc('record_audio_consent', X.token, { p_meeting: mid2 });
const r4 = await rpc('stt_live_reserve', X.token, { p_server_secret: SECRET, p_meeting: mid2, p_reserve_ms: RES, p_user_daily_ms: RES, p_global_daily_ms: 100 * RES });
check(r4.j?.[0]?.outcome === 'budget_exceeded', 'S-04 (12C): deleting the meeting does not release the held reservation (no fresh stream on a new meeting)', brief(r4.j));
const liveRows = (await svc(`/rest/v1/ai_requests?select=id&user_id=eq.${X.id}&feature=eq.meeting-transcribe&live_reserved_ms=not.is.null`, { method: 'GET' })).j;
check(Array.isArray(liveRows) && liveRows.length === 2, 'S-04 (12C): both segment starts stay in the ledger after their meeting is gone (the 24 h start bound counts them)', brief(liveRows));

// ---------------------------------------------------------------- N-04 client activity events
console.log('== N-04 client-written activity');
const ev = (id) => call('/rest/v1/activity_logs', { token: E.token, headers: { Prefer: 'return=minimal' }, body: { id, project_id: PA, card_id: `${PA}-k1`, actor_name: 'x', action_type: 'card_created', entity_type: 'task', details: { title: 'spam' } } });
const e1 = await ev(`r12b-ev1-${run}`); const e2 = await ev(`r12b-ev2-${run}`);
const clientRows = (await svc(`/rest/v1/activity_logs?select=id&project_id=eq.${PA}&source=eq.client`, { method: 'GET' })).j ?? [];
check(e1.s < 300 && e2.s < 300 && clientRows.length === 0, 'N-04: a duplicate self-attested card_created is dropped (the server already logged the creation)', `statuses ${e1.s}/${e2.s}, client rows ${clientRows.length}`);

// ---------------------------------------------------------------- N-05 assignees from another workspace
console.log('== N-05 assignees');
const foreign = await ownMember(Y, Y);
const inA = await ownMember(X, E);
const fa = await call('/rest/v1/card_assignees', { token: E.token, headers: { Prefer: 'return=minimal' }, body: { card_id: `${PA}-k1`, member_id: foreign, position: 0 } });
check(fa.s >= 400, 'N-05: a member of another workspace cannot be assigned (no name disclosure via the event)', `status ${fa.s}`);
const la = await call('/rest/v1/card_assignees', { token: E.token, headers: { Prefer: 'return=minimal' }, body: { card_id: `${PA}-k1`, member_id: inA, position: 0 } });
check(la.s === 201, 'N-05 control: a project member is still assignable', `status ${la.s} ${brief(la.j)}`);

// ---------------------------------------------------------------- N-06 invitations of the workspace
console.log('== N-06 invitations');
const mkAdmin = await rpc('set_project_member', X.token, { p_project_id: PA, p_member_id: inA, p_role: 'admin' });
const q = `r12b-q-${run}@example.test`, r = `r12b-r-${run}@example.test`;
const ownerInv = await rpc('create_project_invitation', X.token, { p_project_id: PA2, p_email: q, p_role: 'member' });
const adminRepl = await rpc('create_project_invitation', E.token, { p_project_id: PA, p_email: q, p_role: 'viewer' });
const st = (await svc(`/rest/v1/invitations?select=status&id=eq.${ownerInv.j?.[0]?.id}`, { method: 'GET' })).j?.[0]?.status;
check(mkAdmin.s < 300 && ownerInv.s === 200 && adminRepl.s >= 400 && st === 'pending', 'N-06: an admin of project A cannot replace the owner\'s pending invitation to project A2', `admin ${mkAdmin.s}, owner ${ownerInv.s}, replace ${adminRepl.s}, owner invitation ${st}`);
const ownerAdminInv = await rpc('create_project_invitation', X.token, { p_project_id: PA, p_email: r, p_role: 'admin' });
const adminRevoke = await rpc('revoke_invitation', E.token, { p_invitation_id: ownerAdminInv.j?.[0]?.id });
const st2 = (await svc(`/rest/v1/invitations?select=status&id=eq.${ownerAdminInv.j?.[0]?.id}`, { method: 'GET' })).j?.[0]?.status;
check(adminRevoke.s >= 400 && st2 === 'pending', 'N-06: an admin cannot revoke the owner\'s admin invitation', `revoke ${adminRevoke.s}, status ${st2}`);
const own = await rpc('create_project_invitation', E.token, { p_project_id: PA, p_email: `r12b-s-${run}@example.test`, p_role: 'member' });
const ownRevoke = await rpc('revoke_invitation', E.token, { p_invitation_id: own.j?.[0]?.id });
check(own.s === 200 && ownRevoke.s < 300, 'N-06 control: an admin still invites to and revokes in the project they manage', `invite ${own.s}, revoke ${ownRevoke.s}`);
const ownerRepl = await rpc('create_project_invitation', X.token, { p_project_id: PA, p_email: q, p_role: 'member' });
check(ownerRepl.s === 200, 'N-06 control: the owner may still replace a pending invitation of the workspace', `status ${ownerRepl.s}`);

// ---------------------------------------------------------------- cleanup
for (const [o, p] of created) await call(`/rest/v1/projects?id=eq.${p}`, { method: 'DELETE', token: o.token });
await svc(`/rest/v1/ai_requests?user_id=in.(${users.map((u) => u.id).join(',')})`, { method: 'DELETE' });
for (const u of users) await svc(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' });
console.log(`== ${passed} passed, ${failed} failed (test data removed)`);
process.exit(failed ? 1 : 0);
