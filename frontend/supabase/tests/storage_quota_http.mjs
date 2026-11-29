// RUN 12 FINAL: per-account storage quota under CONCURRENCY, over the real Storage API of a THROWAWAY LOCAL stack only.
// The Storage API checks RLS with a rolled-back trial insert before the upload and writes the real row as superuser (and a signed
// upload URL skips RLS entirely), so the bounds must hold in the database itself (migration 20261205002100). Without that migration
// the bound checks fail: that run is the reproduction. Positive controls prove that legitimate uploads and deletes still work.
//
//   eval "$(MEETINGS_STACK_NAME=cs-run12-sb scripts/meetings-stack.sh sb status -o env | grep -E '^(ANON_KEY|SERVICE_ROLE_KEY|API_URL)=')"
//   API_URL=$API_URL ANON_KEY=$ANON_KEY SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY DB_CONTAINER=supabase_db_cs-run12-sb node supabase/tests/storage_quota_http.mjs
//
// Creates its own users/projects with a run id and removes them (and their objects) at the end. Exit 1 on any failed check.
import { execFileSync } from 'node:child_process';

const { API_URL: S, ANON_KEY: A, SERVICE_ROLE_KEY: K, DB_CONTAINER: DB } = process.env;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(S ?? '')) { console.log('refusing: API_URL must be a local stack (http://127.0.0.1:<port>)'); process.exit(2); }
if (!A || !K || !/^supabase_db_[\w-]+$/.test(DB ?? '')) { console.log('refusing: ANON_KEY, SERVICE_ROLE_KEY and DB_CONTAINER=supabase_db_<local stack> are required'); process.exit(2); }

const run = Date.now().toString(36);
let failed = 0;
let passed = 0;
const check = (cond, msg, detail = '') => {
  if (cond) { passed += 1; console.log(`ok   - ${msg}${detail ? `  (${detail})` : ''}`); } else { failed += 1; console.log(`FAIL - ${msg}${detail ? `  (${detail})` : ''}`); }
};
const call = async (path, { method = 'POST', token, key = A, body, headers = {} } = {}) => {
  const r = await fetch(S + path, { method, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { s: r.status, j };
};
const psql = (sql) => execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-q'], { input: sql }).toString().trim();
const stored = (owner, bucket) => Number(psql(`select count(*) from storage.objects where bucket_id = '${bucket}' and owner_id = '${owner.id}';`));

const users = [];
const mk = async (name) => {
  const email = `r12f-${name}-${run}@example.test`;
  const password = `R12f-${run}-${name}-pw`;
  const c = await call('/auth/v1/admin/users', { key: K, body: { email, password, email_confirm: true } });
  const l = await call('/auth/v1/token?grant_type=password', { body: { email, password } });
  const u = { id: c.j.id, token: l.j.access_token, email };
  users.push(u);
  return u;
};
const project = async (u, tag) => {
  const p = `r12f-${tag}-${run}`;
  await call('/rest/v1/projects', { token: u.token, headers: { Prefer: 'return=minimal' }, body: { id: p, name: p } });
  return p;
};
const meetings = async (u, p, n) => {
  const ids = [];
  for (let i = 0; i < n; i += 1) {
    const m = await call('/rest/v1/meetings', { token: u.token, headers: { Prefer: 'return=representation' }, body: { project_id: p, title: `M${i}`, source_kind: 'audio', occurred_at: new Date().toISOString() } });
    await call('/rest/v1/rpc/record_audio_consent', { token: u.token, body: { p_meeting: m.j?.[0]?.id } });
    ids.push(m.j?.[0]?.id);
  }
  if (ids.some((x) => !x)) { console.log('setup failed: meetings'); process.exit(2); }
  return ids;
};
const card = async (u, p) => {
  await call('/rest/v1/columns', { token: u.token, headers: { Prefer: 'return=minimal' }, body: { id: `${p}-c1`, project_id: p, name: 'Sloupec', position: 0 } });
  const k = await call('/rest/v1/cards', { token: u.token, headers: { Prefer: 'return=minimal' }, body: { id: `${p}-k1`, column_id: `${p}-c1`, title: 'Karta', position: 0 } });
  if (k.s >= 300) { console.log('setup failed: card', k.s); process.exit(2); }
  return `${p}-k1`;
};
const AUDIO = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2048, 1)]);
const TEXT = Buffer.from('ClearSpace quota test\n');
const put = async (u, bucket, path, body = AUDIO, type = 'audio/mpeg') =>
  (await fetch(`${S}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { apikey: A, Authorization: `Bearer ${u.token}`, 'Content-Type': type }, body })).status;
const del = async (u, bucket, path) =>
  (await fetch(`${S}/storage/v1/object/${bucket}/${path}`, { method: 'DELETE', headers: { apikey: A, Authorization: `Bearer ${u.token}` } })).status;
const signUpload = async (u, bucket, path) => (await call(`/storage/v1/object/upload/sign/${bucket}/${path}`, { token: u.token, body: {} }));
const putSigned = async (bucket, path, token, body = AUDIO, type = 'audio/mpeg') =>
  (await fetch(`${S}/storage/v1/object/upload/sign/${bucket}/${path}?token=${encodeURIComponent(token)}`, { method: 'PUT', headers: { apikey: A, 'Content-Type': type }, body })).status;
const ok = (st) => st.filter((s) => s === 200).length;

try {
  // ------------------------------------------------------------ meeting audio
  console.log('== meeting audio: 4 objects per meeting, 20 per account and 24 h');
  {
    const u = await mk('m-race1'); const p = await project(u, 'm1'); const [m] = await meetings(u, p, 1);
    const st = await Promise.all(Array.from({ length: 12 }, (_, i) => put(u, 'meeting-audio', `${p}/${m}/c${i}.mp3`)));
    const n = stored(u, 'meeting-audio');
    check(ok(st) <= 4 && n <= 4, '12 parallel uploads into ONE meeting store at most 4 objects', `HTTP 200 x${ok(st)}, stored ${n}`);
    check(n >= 1, 'control: at least one of the parallel uploads succeeded', `stored ${n}`);
    check(st.every((s) => s === 200 || (s >= 400 && s < 500)), 'refused uploads answer 4xx, not 5xx', `statuses ${[...new Set(st)].join(',')}`);
    await new Promise((r) => setTimeout(r, 3000)); // the Storage API removes the bytes of a refused upload asynchronously
    const files = execFileSync('docker', ['exec', DB.replace('supabase_db_', 'supabase_storage_'), 'sh', '-c', `ls /mnt/stub/stub/meeting-audio/${p}/${m} 2>/dev/null | wc -l`]).toString().trim();
    check(Number(files) === n, 'refused uploads leave no file behind in the storage backend', `backend files ${files}, rows ${n}`);
  }
  {
    const u = await mk('m-race2'); const p = await project(u, 'm2'); const ms = await meetings(u, p, 10);
    const st = await Promise.all(ms.flatMap((m) => Array.from({ length: 4 }, (_, i) => put(u, 'meeting-audio', `${p}/${m}/c${i}.mp3`))));
    const n = stored(u, 'meeting-audio');
    check(n <= 20, '40 parallel uploads over 10 meetings store at most 20 objects per account and 24 h', `HTTP 200 x${ok(st)}, stored ${n}`);
  }
  {
    const u = await mk('m-signed'); const p = await project(u, 'm3'); const ms = await meetings(u, p, 6);
    const tokens = [];
    for (let i = 0; i < 6; i += 1) { const s = await signUpload(u, 'meeting-audio', `${p}/${ms[0]}/s${i}.mp3`); if (s.j?.token) tokens.push([`${p}/${ms[0]}/s${i}.mp3`, s.j.token]); }
    const st = await Promise.all(tokens.map(([path, t]) => putSigned('meeting-audio', path, t)));
    const n = stored(u, 'meeting-audio');
    check(tokens.length === 6, 'control: signed upload URLs are still issued to a member with consent', `issued ${tokens.length}`);
    check(n <= 4, 'six signed upload URLs issued while the meeting was empty store at most 4 objects in that meeting', `HTTP 200 x${ok(st)}, stored ${n}`);
    // 24 h bound through signed URLs, sequentially (no race needed: the signed upload never meets RLS)
    const more = [];
    for (const m of ms.slice(1)) for (let i = 0; i < 4; i += 1) { const s = await signUpload(u, 'meeting-audio', `${p}/${m}/t${i}.mp3`); if (s.j?.token) more.push([`${p}/${m}/t${i}.mp3`, s.j.token]); }
    for (const [path, t] of more) await putSigned('meeting-audio', path, t);
    const n2 = stored(u, 'meeting-audio');
    check(n2 <= 20, 'signed upload URLs cannot exceed 20 meeting-audio objects per account and 24 h', `stored ${n2}`);
  }
  {
    // two members of one project upload into the same meeting at once: the per-meeting bound is not per account
    const u = await mk('m-owner'); const e = await mk('m-member'); const p = await project(u, 'm5'); const [m] = await meetings(u, p, 1);
    const i = await call('/rest/v1/rpc/create_project_invitation', { token: u.token, body: { p_project_id: p, p_email: e.email, p_role: 'member' } });
    const a = await call('/rest/v1/rpc/accept_invitation_by_id', { token: e.token, body: { p_invitation_id: i.j?.[0]?.id } });
    if (i.s !== 200 || a.s !== 200) { console.log('setup failed: invitation', i.s, a.s); process.exit(2); }
    const st = await Promise.all(Array.from({ length: 10 }, (_, n) => put(n % 2 ? e : u, 'meeting-audio', `${p}/${m}/x${n}.mp3`)));
    const n = Number(psql(`select count(*) from storage.objects where bucket_id = 'meeting-audio' and name like '${p}/${m}/%';`));
    check(n <= 4 && st.some((s, k) => s === 200 && k % 2), 'two members uploading into one meeting at once store at most 4 objects in it', `HTTP 200 x${ok(st)}, stored ${n}`);
    const body = await (await fetch(`${S}/storage/v1/object/meeting-audio/${p}/${m}/late.mp3`, { method: 'POST', headers: { apikey: A, Authorization: `Bearer ${e.token}`, 'Content-Type': 'audio/mpeg' }, body: AUDIO })).text();
    check(/row-level security|nejvíc souborů/.test(body), 'a refusal names the reason (policy or quota), no internal detail', body.slice(0, 120));
  }
  {
    const u = await mk('m-legit'); const p = await project(u, 'm4'); const [m] = await meetings(u, p, 1);
    const seq = [];
    for (let i = 0; i < 5; i += 1) seq.push(await put(u, 'meeting-audio', `${p}/${m}/f${i}.mp3`));
    check(seq.slice(0, 4).every((s) => s === 200) && seq[4] >= 400 && seq[4] < 500, 'control: sequential uploads 1-4 succeed, the 5th in the same meeting is refused', seq.join(','));
    const d = await del(u, 'meeting-audio', `${p}/${m}/f0.mp3`);
    const again = await put(u, 'meeting-audio', `${p}/${m}/again.mp3`);
    check(d === 200 && again === 200, 'control: deleting a file frees its slot (the bound counts stored objects)', `delete ${d}, upload ${again}`);
    const badMime = await put(u, 'meeting-audio', `${p}/${m}/x.txt`, TEXT, 'text/plain');
    check(badMime >= 400 && stored(u, 'meeting-audio') === 4, 'a refused upload (wrong type) leaves no object behind', `HTTP ${badMime}, stored ${stored(u, 'meeting-audio')}`);
  }

  // ------------------------------------------------------------ task files
  console.log('== task files: 100 per account and 24 h');
  {
    const u = await mk('t-race'); const p = await project(u, 't1'); const k = await card(u, p);
    const st = await Promise.all(Array.from({ length: 120 }, (_, i) => put(u, 'task-resources', `tasks/${k}/f${i}.txt`, TEXT, 'text/plain')));
    const n = stored(u, 'task-resources');
    check(n <= 100, '120 parallel task-file uploads store at most 100 objects per account and 24 h', `HTTP 200 x${ok(st)}, stored ${n}`);
    check(n >= 1, 'control: task-file uploads still succeed', `stored ${n}`);
  }

  // ------------------------------------------------------------ bytes per account (both buckets)
  console.log('== bytes per account: 1 GiB over task files and meeting audio');
  {
    const u = await mk('bytes'); const p = await project(u, 'b1'); const k = await card(u, p); const [m] = await meetings(u, p, 1);
    // ballast: one object row of (1 GiB - 1 KiB) owned by the account, written directly (no file behind it, removed below)
    psql(`insert into storage.objects (bucket_id, name, owner, owner_id, metadata, created_at)
          values ('task-resources', 'tasks/${k}/ballast-${run}', '${u.id}', '${u.id}', '{"size": ${1073741824 - 1024}}', now() - interval '2 days');`);
    const over = await put(u, 'task-resources', `tasks/${k}/over.txt`, Buffer.alloc(4096, 65), 'text/plain');
    const overAudio = await put(u, 'meeting-audio', `${p}/${m}/over.mp3`);
    check(over >= 400 && over < 500 && overAudio >= 400 && overAudio < 500, 'an upload that would take the account past 1 GiB is refused in both buckets', `task ${over}, audio ${overAudio}`);
    const fits = await put(u, 'task-resources', `tasks/${k}/fits.txt`, Buffer.alloc(512, 65), 'text/plain');
    check(fits === 200, 'control: an upload that still fits under 1 GiB succeeds', `HTTP ${fits}`);
    psql(`set storage.allow_delete_query = 'true'; delete from storage.objects where bucket_id = 'task-resources' and name = 'tasks/${k}/ballast-${run}';`);
    const after = await put(u, 'task-resources', `tasks/${k}/after.txt`, Buffer.alloc(4096, 65), 'text/plain');
    check(after === 200, 'control: freeing space lets the account upload again', `HTTP ${after}`);
  }
} finally {
  // cleanup: rows of the test accounts (files behind them are throwaway local Storage), then the users (projects cascade)
  const ids = users.map((u) => `'${u.id}'`).join(',');
  if (ids) {
    const paths = psql(`select bucket_id || '|' || name from storage.objects where owner_id in (${ids});`).split('\n').filter(Boolean);
    for (const bucket of ['meeting-audio', 'task-resources']) {
      const prefixes = paths.filter((x) => x.startsWith(`${bucket}|`)).map((x) => x.slice(bucket.length + 1));
      for (let i = 0; i < prefixes.length; i += 100) {
        await fetch(`${S}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: { apikey: K, Authorization: `Bearer ${K}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: prefixes.slice(i, i + 100) }) });
      }
    }
  }
  for (const u of users) await call(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE', key: K });
  console.log('test data removed');
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
