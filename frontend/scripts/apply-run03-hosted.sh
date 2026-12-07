#!/usr/bin/env bash
# RUN 03: apply 20261209002500_run02_demo_dates + 20261210002600_run02_demo_readonly to the HOSTED ClearSpace V1 Supabase
# (twjlnsxjtuntujarwner), then designate the synthetic demo projects and register the public demo identity -- ALL IN ONE TRANSACTION.
# Same procedure as apply-v12-hosted.sh, extended for the demo security work.
#
#   REHEARSAL_ONLY=1 CONFIRM_RUN03=twjlnsxjtuntujarwner frontend/scripts/apply-run03-hosted.sh   # backup + replica rehearsal only
#   CONFIRM_RUN03=twjlnsxjtuntujarwner frontend/scripts/apply-run03-hosted.sh                    # rehearsal, then production
#
#   0. read-only preflight: clean tree, newest marker 2400, demo identity exists and is BANNED, dataset projects as expected.
#   1. ENCRYPTED backup: pg_dump -Fc of public + storage, data of auth.users/identities, and the storage OBJECTS (bytes) of every bucket.
#   2. verified restore into a throwaway container = replica of production at 2400 (row counts + catalog compared).
#   3. rehearsal on the replica as role postgres: apply, operator setup, REAL date shift as the demo identity, write attacks, normal
#      writes, rollback (catalog back to 2400), re-apply (identical).
#   4. production: apply 2500 + 2600 + designation + registration in ONE transaction.
#   5. read-only verification.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."          # repository root
REF=twjlnsxjtuntujarwner
IMG=public.ecr.aws/supabase/postgres:17.6.1.147
STAMP=$(date +%Y%m%d-%H%M%S)
# account identifiers come from the environment: this repository is public
DEMO_UID=${DEMO_UID:?set DEMO_UID (auth user id of the public demo visitor)}
DEMO_EMAIL=${DEMO_EMAIL:?set DEMO_EMAIL}
PRESENTER_UID=${PRESENTER_UID:?set PRESENTER_UID (owner of the demo dataset)}
SEED_DAY=2026-12-01                                # DEMO-CONSULTANCY 1.0.0 manifest "anchor" (DEMO_REFRESH/seed)
DMO="'dmo-p01','dmo-p02','dmo-p03','dmo-p04','dmo-p05','dmo-p06','dmo-p07','dmo-p08','dmo-p09','dmo-p10','dmo-p11','dmo-p12','dmo-p13','dmo-p14'"
[ "${CONFIRM_RUN03:-}" = "$REF" ] || { echo "refusing: set CONFIRM_RUN03=$REF"; exit 2; }
[ -z "$(git status --short)" ] || { echo "refusing: working tree is not clean"; exit 2; }
DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require"
PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
[ -n "$PGPASSWORD" ] || { echo "refusing: database password not found in the Keychain"; exit 2; }
RC=cs-run03-replica-$$
trap 'unset PGPASSWORD SRK; docker rm -f $RC >/dev/null 2>&1' EXIT
pg() { docker run --rm -i -e PGPASSWORD "$IMG" psql "$DB" -X "$@"; }
ro() { { echo "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"; cat; } | pg -At -q -v ON_ERROR_STOP=1 -f - | grep -v '^SET'; }
rp() { docker exec -i -e PGPASSWORD=restore $RC psql -h localhost -U "${1:-postgres}" -d postgres -X -At -q -v ON_ERROR_STOP=1 "${@:2}"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
S=frontend/supabase
M1=$S/migrations/20261209002500_run02_demo_dates.sql
M2=$S/migrations/20261210002600_run02_demo_readonly.sql
D1=$S/rollback/20261209002500_run02_demo_dates.down.sql
D2=$S/rollback/20261210002600_run02_demo_readonly.down.sql
for f in $M1 $M2 $D1 $D2; do echo "sha256 $(sha $f)  $f"; done
both() { echo "SET client_min_messages = notice;"; cat "$M1" "$M2"; }
# operator setup (same SQL on the replica and in production): designate the 14 synthetic projects + register the demo identity
OPS="INSERT INTO public.demo_date_anchors (project_id, anchored_on)
  SELECT p.id, DATE '$SEED_DAY' FROM public.projects p WHERE p.id IN ($DMO) AND p.user_id = '$PRESENTER_UID'
  ON CONFLICT (project_id) DO NOTHING;
INSERT INTO public.demo_accounts (user_id) VALUES ('$DEMO_UID') ON CONFLICT (user_id) DO NOTHING;"
CATL="select x from (
  select 'f:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') x
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  union all select 'c:' || table_name || '.' || column_name || ':' || data_type from information_schema.columns where table_schema = 'public'
  union all select 'g:' || table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')
  union all select 't:' || t.tgrelid::regclass::text || '.' || t.tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t
    join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace, 'auth'::regnamespace)
  union all select 'p:' || schemaname || '.' || tablename || '.' || policyname || ':' || md5(coalesce(qual, '') || coalesce(with_check, '')) from pg_policies
    where schemaname in ('public', 'storage')
  union all select 'm:' || version from public.clearspace_migrations) s order by x"
CAT="select md5(string_agg(x, '|' order by x)) from ($CATL) l;"
COUNTS="select 'projects='||(select count(*) from public.projects)||' columns='||(select count(*) from public.columns)||' cards='||(select count(*) from public.cards)
  ||' comments='||(select count(*) from public.task_comments)||' activity='||(select count(*) from public.activity_logs)||' meetings='||(select count(*) from public.meetings)
  ||' items='||(select count(*) from public.intelligence_items)||' ai_ledger='||(select count(*) from public.ai_requests)||' runs='||(select count(*) from public.intelligence_runs)
  ||' members='||(select count(*) from public.project_members)||' objects='||(select count(*) from storage.objects)||' users='||(select count(*) from auth.users);"
# fingerprint of every date-bearing row OUTSIDE the designated projects (must never change), and of "Vývoj MVP" alone
FP="select md5(coalesce(string_agg(r, '|' order by r), '')) from (
  select 'k'||c.id||c.project_id||coalesce(c.due_date,'')||c.updated_at::text r from public.cards c where c.project_id not in ($DMO)
  union all select 'm'||m.id||m.occurred_at::text from public.meetings m where m.project_id not in ($DMO)
  union all select 'i'||i.id||coalesce(i.due_date::text,'') from public.intelligence_items i where i.project_id not in ($DMO)
  union all select 'a'||l.id||l.created_at::text from public.activity_logs l where l.project_id is null or l.project_id not in ($DMO)
  union all select 'c'||t.id||t.created_at::text from public.task_comments t join public.cards c on c.id = t.card_id where c.project_id not in ($DMO)) s;"
MVP="select md5(coalesce(string_agg(c.id||coalesce(c.due_date,'')||c.title||c.updated_at::text, '|' order by c.id), '')) from public.cards c
  join public.projects p on p.id = c.project_id where p.name = 'Vývoj MVP';"
DMOD="select (select min(due_date)||'..'||max(due_date) from public.cards where project_id in ($DMO) and due_date ~ '^\d{4}-\d{2}-\d{2}$')
  ||' meetings '||(select min(occurred_at)::date||'..'||max(occurred_at)::date from public.meetings where project_id in ($DMO));"

echo "== 0. production state before (read-only)"
markers=$(echo "select string_agg(version, ',' order by version) from public.clearspace_migrations;" | ro)
case ",$markers," in *,20261208002400_workspace_assistant,) ;; *) echo "refusing: 2400 must be the newest marker: $markers"; exit 2;; esac
pre=$(echo "select (select count(*) from auth.users where id = '$DEMO_UID' and email = '$DEMO_EMAIL' and banned_until > now())
  ||' '||(select count(*) from public.projects where id in ($DMO) and user_id = '$PRESENTER_UID')
  ||' '||(select count(*) from public.project_members pm join public.workspace_members wm on wm.id = pm.member_id
            where wm.profile_id = '$DEMO_UID' and pm.project_role = 'viewer' and pm.project_id in ($DMO))
  ||' '||(select count(*) from public.project_members pm join public.workspace_members wm on wm.id = pm.member_id
            where wm.profile_id = '$DEMO_UID' and pm.project_id not in ($DMO));" | ro)
[ "$pre" = "1 14 14 0" ] || { echo "refusing: expected 'demo banned=1, 14 dataset projects, 14 viewer rows, 0 other memberships', got '$pre'"; exit 2; }
CAT0=$(echo "$CAT" | ro); C0=$(echo "$COUNTS" | ro); FP0=$(echo "$FP" | ro); MVP0=$(echo "$MVP" | ro); DM0=$(echo "$DMOD" | ro)
echo "ok - markers end at 2400; demo identity banned; dataset 14/14 viewer-only"; echo "catalog $CAT0"; echo "counts  $C0"; echo "dataset $DM0"

echo "== 1. encrypted backup (public + storage schema, auth users/identities data, storage objects)"
BK="/Volumes/WORKSPACE/_G2_BACKUP/${STAMP%%-*}-v1-run03-pre-2500"
umask 077; mkdir -p "$BK/objects" || { echo "refusing: cannot create $BK"; exit 2; }
KEYNAME="g2-backup-${STAMP%%-*}-v1-run03-pre-2500"
KEY=$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null || true)
if [ -z "$KEY" ]; then KEY=$(openssl rand -hex 32); printf 'add-generic-password -U -s "%s" -a backup -w "%s"\n' "$KEYNAME" "$KEY" | security -i >/dev/null 2>&1; fi
[ "$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null)" = "$KEY" ] || { echo "refusing: backup key not stored in the Keychain"; exit 2; }
enc() { openssl enc -aes-256-cbc -pbkdf2 -salt -pass fd:3 3<<<"$KEY"; }
docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --schema=public --schema=storage -Fc 2> "$BK/pg_dump.stderr" | enc > "$BK/public-storage.dump.enc"
docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --data-only --table=auth.users --table=auth.identities -Fc 2> "$BK/pg_dump-auth.stderr" | enc > "$BK/auth-users.dump.enc"
[ -s "$BK/public-storage.dump.enc" ] && [ -s "$BK/auth-users.dump.enc" ] || { echo "refusing: backup failed (see $BK/pg_dump*.stderr)"; exit 2; }
# storage objects (bytes): service-role key from the Supabase CLI, only in this process
T=$(security find-generic-password -s 'Supabase CLI' -a supabase -w 2>/dev/null); case "$T" in go-keyring-base64:*) T=$(printf '%s' "${T#go-keyring-base64:}" | base64 -d);; esac
SRK=$(curl -s -H "Authorization: Bearer $T" "https://api.supabase.com/v1/projects/$REF/api-keys?reveal=true" | python3 -c "import json,sys; print(next(k['api_key'] for k in json.load(sys.stdin) if k['name']=='service_role'))" 2>/dev/null); unset T
[ -n "$SRK" ] || { echo "refusing: no service-role key for the storage backup"; exit 2; }
echo "select bucket_id||'|'||name||'|'||coalesce(metadata->>'size','') from storage.objects order by 1;" | ro > "$BK/objects-manifest.txt"
n=0; while IFS='|' read -r b name size; do
  [ -n "$b" ] || continue; n=$((n+1))
  enc_name=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1], safe="/"))' "$name")
  curl -sf -H "apikey: $SRK" -H "Authorization: Bearer $SRK" "https://$REF.supabase.co/storage/v1/object/$b/$enc_name" -o "$BK/objects/tmp" || { echo "refusing: object $n not downloadable"; exit 2; }
  [ "$(stat -f %z "$BK/objects/tmp")" = "$size" ] || { echo "refusing: object $n size differs"; exit 2; }
  enc < "$BK/objects/tmp" > "$BK/objects/$n.enc"; printf '%s  %s/%s\n' "$(sha "$BK/objects/tmp")" "$b" "$name" >> "$BK/objects/PLAIN-SHA256"; rm -f "$BK/objects/tmp"
done < "$BK/objects-manifest.txt"; unset SRK
(cd "$BK" && shasum -a 256 public-storage.dump.enc auth-users.dump.enc objects/*.enc objects-manifest.txt > SHA256SUMS && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "refusing: backup checksum failed"; exit 2; }
echo "$CAT0" > "$BK/catalog-before.txt"; echo "$C0" > "$BK/counts-before.txt"; echo "$markers" > "$BK/markers-before.txt"; echo "$DM0" > "$BK/dataset-dates-before.txt"
for i in $(seq 1 $n); do openssl enc -d -aes-256-cbc -pbkdf2 -pass fd:3 -in "$BK/objects/$i.enc" 3<<<"$KEY" > /dev/null || { echo "refusing: object $i does not decrypt"; exit 2; }; done
echo "ok - $(du -sh "$BK" | cut -f1) encrypted ($n storage objects, decrypt verified), key in Keychain: $KEYNAME"

echo "== 2. verified restore = replica of production at 2400"
docker run -d --name $RC -e POSTGRES_PASSWORD=restore "$IMG" >/dev/null
for _ in $(seq 1 40); do docker exec $RC pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 2; done; sleep 3
echo "select 'insert into auth.users (id) values ' || string_agg(quote_literal(id::text) || '::uuid', '),(' order by id) from auth.users;" | ro \
  | sed 's/values /values (/; s/$/) on conflict do nothing;/' | rp supabase_admin >/dev/null 2>"$BK/replica-users.stderr"
openssl enc -d -aes-256-cbc -pbkdf2 -pass fd:3 -in "$BK/public-storage.dump.enc" 3<<<"$KEY" | docker exec -i $RC pg_restore -f - 2>/dev/null \
  | grep -v 'SET (pg_attver=' | rp supabase_admin -v ON_ERROR_STOP=0 > /dev/null 2> "$BK/restore.stderr"
echo "select format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role;', p.oid::regprocedure)
  || coalesce((select string_agg(format('GRANT EXECUTE ON FUNCTION %s TO %s;', p.oid::regprocedure, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END), ' ')
     from aclexplode(p.proacl) a left join pg_roles r on r.oid = a.grantee where a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role')), '')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f';" | ro > "$BK/replica-acl.sql"
echo "select format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated;', c.relname)
  || coalesce((select string_agg(format('GRANT %s ON TABLE public.%I TO %I;', g.privilege_type, c.relname, g.grantee), ' ')
     from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = c.relname and g.grantee in ('anon', 'authenticated')), '')
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p');" | ro > "$BK/replica-table-acl.sql"
{ cat "$BK/replica-acl.sql" "$BK/replica-table-acl.sql"
  echo "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;"
  echo "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO authenticated, service_role;"; } | rp supabase_admin -f - >/dev/null \
  || { echo "refusing: replica ACL alignment failed"; exit 2; }
# the auth schema of the image: hosted grants postgres TRIGGER on auth.users / auth.mfa_factors (verified read-only on production)
echo "GRANT TRIGGER ON auth.users, auth.mfa_factors TO postgres;" | rp supabase_admin >/dev/null 2>&1
# auth triggers of production (on_auth_user_created) are not part of a public/storage dump: copy their definitions
echo "select pg_get_triggerdef(t.oid) || ';' from pg_trigger t where t.tgrelid in ('auth.users'::regclass, 'auth.mfa_factors'::regclass) and not t.tgisinternal;" | ro \
  | rp supabase_admin >/dev/null || { echo "refusing: cannot copy the auth triggers to the replica"; exit 2; }
RC0=$(rp postgres -c "$COUNTS" 2>/dev/null)
strip() { sed 's/ users=[0-9]*//'; }
[ "$(echo "$RC0" | strip)" = "$(echo "$C0" | strip)" ] || { echo "refusing: replica differs from production: $RC0"; exit 2; }
RCAT0=$(rp postgres -c "$CAT"); rp postgres -c "$CATL;" > "$BK/replica-before.txt"
[ "$RCAT0" = "$CAT0" ] || { echo "$CATL;" | ro > "$BK/production-before.txt"; echo "refusing: the replica catalog differs from production (lists: $BK/replica-before.txt, production-before.txt)"; exit 2; }
[ "$(rp postgres -c "$FP")" = "$FP0" ] && [ "$(rp postgres -c "$MVP")" = "$MVP0" ] || { echo "refusing: replica data fingerprint differs"; exit 2; }
echo "ok - restore verified ($RC0), replica catalog + data fingerprints identical to production"

echo "== 3. rehearsal on the replica (role postgres)"
both | rp postgres --single-transaction -f - > "$BK/replica-apply.log" 2>&1 || { echo "refusing: 2500+2600 failed on the replica (see replica-apply.log)"; exit 2; }
grep -q "NOT installed" "$BK/replica-apply.log" && { echo "refusing: the auth guard was NOT installed on the replica (see replica-apply.log)"; exit 2; }
RCAT1=$(rp postgres -c "$CAT"); RC1=$(rp postgres -c "$COUNTS")
[ "$RC1" = "$RC0" ] || { echo "refusing: row counts changed on the replica: $RC1"; exit 2; }
echo "$OPS" | rp postgres --single-transaction -f - >/dev/null || { echo "refusing: operator setup failed on the replica"; exit 2; }
RS=$(openssl rand -hex 24)   # replica-only server secret (the production secret is never read)
echo "update public.server_trust set secret_sha256 = encode(sha256(convert_to('$RS', 'UTF8')), 'hex') where purpose = 'stt';" | rp postgres >/dev/null
as_demo() { printf "\\set VERBOSITY verbose\nBEGIN; SET LOCAL ROLE authenticated;\n\\o /dev/null\nSELECT set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '%s', true);\n\\o\n%s\nCOMMIT;\n" "$1" "$1" "$2"; }
fail=0; chk() { if [ "$2" = "$3" ]; then echo "ok - $1"; else echo "FAIL - $1 (got '$2', want '$3')"; fail=1; fi; }
ACT0=$(rp postgres -c "select count(*) from public.activity_logs")
DELTA=$(rp postgres -c "select (now() at time zone 'Europe/Prague')::date - date '$SEED_DAY'")
n1=$(as_demo $DEMO_UID "SELECT public.refresh_demo_dates('$RS');" | rp postgres -f - | tail -1)
n2=$(as_demo $DEMO_UID "SELECT public.refresh_demo_dates('$RS');" | rp postgres -f - | tail -1)
chk "real demo identity shifts by the days since the seed day" "$n1" "$DELTA"
chk "second entry the same day shifts nothing" "$n2" "0"
chk "data outside the 14 designated projects unchanged" "$(rp postgres -c "$FP")" "$FP0"
chk "\"Vývoj MVP\" unchanged" "$(rp postgres -c "$MVP")" "$MVP0"
chk "no activity events written" "$(rp postgres -c "select count(*) from public.activity_logs")" "$ACT0"
chk "row counts unchanged" "$(rp postgres -c "$COUNTS")" "$RC0"
DM1=$(rp postgres -c "$DMOD"); echo "dataset dates $DM0 -> $DM1 (+$DELTA days)"
exp=$(rp postgres -c "select string_agg(to_char(d::date + $DELTA, 'YYYY-MM-DD'), '..') from unnest(string_to_array(split_part('$DM0', ' ', 1), '..')) d")
chk "designated task due dates moved by +$DELTA" "$(echo "$DM1" | cut -d' ' -f1)" "$exp"
refuse() { r=$(as_demo "$1" "$2" | rp postgres -f - 2>&1 >/dev/null); case "$r" in *"jen ke čtení"*|*"nelze měnit"*|*42501*|*"row-level security"*|*"vyhrazen"*) echo "ok - refused: $3";; *) echo "FAIL - not refused: $3 ($r)"; fail=1;; esac; }
refuse $DEMO_UID "INSERT INTO public.projects (id, name) VALUES ('x-run03', 'x');" "demo creates a project"
refuse $DEMO_UID "UPDATE public.cards SET title = 'x' WHERE project_id = 'dmo-p01';" "demo edits a shared task"
refuse $DEMO_UID "UPDATE public.profiles SET display_name = 'x' WHERE id = auth.uid();" "demo edits its profile"
refuse $DEMO_UID "UPDATE public.workspace_members SET full_name = 'x' WHERE profile_id = auth.uid();" "demo edits its workspace member"
refuse $DEMO_UID "SELECT public.create_project_invitation('dmo-p01', 'victim@example.test', 'member');" "demo invites someone"
refuse $DEMO_UID "INSERT INTO storage.objects (bucket_id, name) VALUES ('task-resources', 'dmo-p01/x/x.txt');" "demo uploads a file"
refuse $DEMO_UID "SELECT * FROM public.ai_reserve('$RS', 'workspace_assistant', null, 0, 100, 1000, 100000);" "demo opens a paid AI ledger reservation"
refuse $DEMO_UID "SELECT public.clear_assistant_history(null);" "demo touches assistant history"
r=$(printf "BEGIN; UPDATE auth.users SET encrypted_password = 'x' WHERE id = '%s'; ROLLBACK;" $DEMO_UID | rp postgres -f - 2>&1); case "$r" in *"nelze měnit"*) echo "ok - refused: demo password change (auth guard)";; *) echo "FAIL - demo password change not refused ($r)"; fail=1;; esac
r=$(printf "BEGIN; UPDATE auth.users SET raw_user_meta_data = '{}' WHERE id = '%s'; ROLLBACK;" $DEMO_UID | rp postgres -f - 2>&1); case "$r" in *"nelze měnit"*) echo "ok - refused: demo metadata change (auth guard)";; *) echo "FAIL - demo metadata change not refused ($r)"; fail=1;; esac
# (the image's auth.users has no banned_until; any column outside the frozen list stands for it -- in production the ban is verified in step 5)
r=$(printf "BEGIN; UPDATE auth.users SET updated_at = now(), last_sign_in_at = now() WHERE id = '%s'; ROLLBACK;" $DEMO_UID | rp postgres -f - 2>&1); case "$r" in *ERROR*) echo "FAIL - sign-in / ban bookkeeping refused ($r)"; fail=1;; *) echo "ok - sign-in and ban bookkeeping on the demo identity still works";; esac
r=$(printf "BEGIN; SET LOCAL ROLE authenticated;\n\\o /dev/null\nSELECT set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '%s', true);\n\\o\nWITH u AS (UPDATE public.cards SET title = title WHERE id = (SELECT id FROM public.cards WHERE project_id = 'dmo-p01' ORDER BY id LIMIT 1) RETURNING 1) SELECT count(*) FROM u; ROLLBACK;" $PRESENTER_UID $PRESENTER_UID | rp postgres -f - 2>&1)
chk "the dataset owner still writes (1 row, rolled back)" "$r" "1"
[ $fail = 0 ] || { echo "refusing: rehearsal checks failed"; exit 2; }
rp postgres -f - < "$D2" >/dev/null && rp postgres -f - < "$D1" >/dev/null || { echo "refusing: rollback failed on the replica"; exit 2; }
[ "$(rp postgres -c "$CAT")" = "$RCAT0" ] || { rp postgres -c "$CATL;" > "$BK/replica-after-rollback.txt"; echo "refusing: the rollback does not restore the 2400 catalog on the replica"; exit 2; }
both | rp postgres --single-transaction -f - >/dev/null 2>&1 && [ "$(rp postgres -c "$CAT")" = "$RCAT1" ] || { echo "refusing: re-apply differs on the replica"; exit 2; }
echo "ok - rollback (2600, 2500) restores the 2400 catalog exactly, re-apply identical"
echo "$RCAT1" > "$BK/replica-catalog-after.txt"
[ "${REHEARSAL_ONLY:-0}" = 1 ] && { echo "REHEARSAL ONLY: production untouched (backup $BK)"; exit 0; }

echo "== 4. production: 2500 + 2600 + designation + registration (ONE transaction)"
[ "$(echo "$CAT" | ro)" = "$CAT0" ] || { echo "refusing: production changed since step 0"; exit 2; }
if { both; echo "$OPS"; } | pg -v ON_ERROR_STOP=1 --single-transaction -f - > "$BK/production-apply.log" 2>&1; then echo "applied 2500 + 2600 + operator setup"
else echo "FAILED: nothing was changed (single transaction). STOP and report; do not retry blindly. (log: $BK/production-apply.log)"; exit 1; fi
grep -q "NOT installed" "$BK/production-apply.log" && echo "WARNING: auth guard NOT installed in production -- keep the demo disabled (see log)"

echo "== 5. verify (read-only)"
fail=0
C1=$(echo "$COUNTS" | ro); chk "row counts unchanged" "$C1" "$C0"
CAT1=$(echo "$CAT" | ro); chk "catalog identical to the rehearsed replica" "$CAT1" "$RCAT1"
chk "data outside the designated projects unchanged" "$(echo "$FP" | ro)" "$FP0"
chk "dataset dates not shifted yet (only a demo entry shifts)" "$(echo "$DMOD" | ro)" "$DM0"
v=$(echo "select (select count(*) from public.demo_accounts where user_id = '$DEMO_UID')||' '||(select count(*) from public.demo_accounts)
  ||' '||(select count(*) from public.demo_date_anchors where anchored_on = date '$SEED_DAY' and project_id in ($DMO))||' '||(select count(*) from public.demo_date_anchors)
  ||' '||(select count(*) from pg_trigger where tgname = 'zz_demo_auth_guard')
  ||' '||(select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and c.relname not in ('demo_accounts','demo_date_anchors')
          and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'zz_demo_readonly'))
  ||' '||(select count(*) from pg_policies where schemaname = 'storage' and policyname like 'Demo account%')
  ||' '||(select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon')
  ||' '||(select count(*) from auth.users where id = '$DEMO_UID' and banned_until > now());" | ro)
chk "registered 1/1, anchors 14/14, auth guards 2, unguarded tables 0, storage policies 3, anon grants 0, demo still banned" "$v" "1 1 14 14 2 0 3 0 1"
echo "$CAT1" > "$BK/catalog-after.txt"; echo "$C1" > "$BK/counts-after.txt"
if [ $fail = 1 ]; then echo "UNEXPECTED state -- STOP and report. Rollback (each one transaction): $D2 then $D1 ; backup: $BK"; exit 1; fi
echo "DONE: 2500 + 2600 applied, demo identity registered and protected, 14 projects designated (backup $BK)."
