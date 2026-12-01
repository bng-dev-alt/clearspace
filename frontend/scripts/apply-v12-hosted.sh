#!/usr/bin/env bash
# V1.2 WORKSPACE INTELLIGENCE: apply 20261208002400_workspace_assistant (ONE transaction) to the HOSTED ClearSpace V1 Supabase
# (twjlnsxjtuntujarwner). Same procedure as apply-final-polish-hosted.sh. Additive for the running app: one new table, three functions
# nobody uses yet (the previous build never reads them). Apply BEFORE promoting the V1.2 build (its assistant stores conversations there).
#
#   CONFIRM_V12=twjlnsxjtuntujarwner frontend/scripts/apply-v12-hosted.sh                  # rehearsal on a replica, then production
#   REHEARSAL_ONLY=1 CONFIRM_V12=twjlnsxjtuntujarwner frontend/scripts/apply-v12-hosted.sh # backup + replica rehearsal only
#
# Order (each step stops the script on failure, nothing is written to production before step 4):
#   0. read-only preflight: clean tree, newest marker is 2300.
#   1. ENCRYPTED backup (pg_dump -Fc of `public` + `storage`, AES-256, random key in the login Keychain), SHA256SUMS.
#   2. verified restore into a throwaway container = a REPLICA of production at 2300 (row counts + catalog compared).
#   3. rehearsal on the replica as role postgres: apply 2400, verify, rollback (catalog back to 2300), re-apply (identical).
#   4. production: apply 2400 in ONE transaction.
#   5. read-only verification (catalog = rehearsed replica, RLS/grants of the new table, no client write path).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."          # repository root
REF=twjlnsxjtuntujarwner
IMG=public.ecr.aws/supabase/postgres:17.6.1.147
STAMP=$(date +%Y%m%d-%H%M%S)
[ "${CONFIRM_V12:-}" = "$REF" ] || { echo "refusing: set CONFIRM_V12=$REF"; exit 2; }
[ -z "$(git status --short)" ] || { echo "refusing: working tree is not clean"; exit 2; }
DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require"
PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
[ -n "$PGPASSWORD" ] || { echo "refusing: database password not found in the Keychain"; exit 2; }
RC=cs-v12-replica-$$
trap 'unset PGPASSWORD; docker rm -f $RC >/dev/null 2>&1' EXIT
pg() { docker run --rm -i -e PGPASSWORD "$IMG" psql "$DB" -X "$@"; }
ro() { { echo "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"; cat; } | pg -At -q -v ON_ERROR_STOP=1 -f - | grep -v '^SET'; }
rp() { docker exec -i -e PGPASSWORD=restore $RC psql -h localhost -U "${1:-postgres}" -d postgres -X -At -q -v ON_ERROR_STOP=1 "${@:2}"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
S=frontend/supabase
M1=$S/migrations/20261208002400_workspace_assistant.sql
D1=$S/rollback/20261208002400_workspace_assistant.down.sql
for f in $M1 $D1; do echo "sha256 $(sha $f)  $f"; done
both() { echo "SET client_min_messages = warning;"; cat "$M1"; }
CATL="select x from (
  select 'f:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') x
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  union all select 'c:' || table_name || '.' || column_name || ':' || data_type from information_schema.columns where table_schema = 'public'
  union all select 'g:' || table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')
  union all select 't:' || t.tgrelid::regclass::text || '.' || t.tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t
    join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace)
  union all select 'p:' || schemaname || '.' || tablename || '.' || policyname || ':' || md5(coalesce(qual, '') || coalesce(with_check, '')) from pg_policies
    where schemaname in ('public', 'storage')
  union all select 'm:' || version from public.clearspace_migrations) s order by x"
CAT="select md5(string_agg(x, '|' order by x)) from ($CATL) l;"
COUNTS="select 'projects='||(select count(*) from public.projects)||' columns='||(select count(*) from public.columns)||' cards='||(select count(*) from public.cards)
  ||' meetings='||(select count(*) from public.meetings)||' ai_ledger='||(select count(*) from public.ai_requests)||' runs='||(select count(*) from public.intelligence_runs)
  ||' members='||(select count(*) from public.project_members)||' objects='||(select count(*) from storage.objects)||' users='||(select count(*) from auth.users);"

echo "== 0. production state before (read-only)"
markers=$(echo "select string_agg(version, ',' order by version) from public.clearspace_migrations;" | ro)
case ",$markers," in *,20261207002300_final_polish_user_state,) ;; *) echo "refusing: 2300 must be the newest marker: $markers"; exit 2;; esac
CAT0=$(echo "$CAT" | ro); C0=$(echo "$COUNTS" | ro)
echo "ok - markers end at 2300"; echo "catalog $CAT0"; echo "counts  $C0"

echo "== 1. encrypted backup (public + storage metadata)"
BK="/Volumes/WORKSPACE/_G2_BACKUP/${STAMP%%-*}-v1-v12-pre-2400-encrypted"
umask 077; mkdir -p "$BK" || { echo "refusing: cannot create $BK"; exit 2; }
KEYNAME="g2-backup-${STAMP%%-*}-v1-v12-pre-2400"
KEY=$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null || true)
if [ -z "$KEY" ]; then KEY=$(openssl rand -hex 32); printf 'add-generic-password -U -s "%s" -a backup -w "%s"\n' "$KEYNAME" "$KEY" | security -i >/dev/null 2>&1; fi
[ "$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null)" = "$KEY" ] || { echo "refusing: backup key not stored in the Keychain"; exit 2; }
docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --schema=public --schema=storage -Fc 2> "$BK/pg_dump.stderr" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass fd:3 3<<<"$KEY" > "$BK/public-storage.dump.enc"
[ -s "$BK/public-storage.dump.enc" ] || { echo "refusing: backup failed (see $BK/pg_dump.stderr)"; exit 2; }
(cd "$BK" && shasum -a 256 public-storage.dump.enc > SHA256SUMS && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "refusing: backup checksum failed"; exit 2; }
echo "$CAT0" > "$BK/catalog-before.txt"; echo "$C0" > "$BK/counts-before.txt"; echo "$markers" > "$BK/markers-before.txt"
echo "ok - $(du -h "$BK/public-storage.dump.enc" | cut -f1) encrypted, key in Keychain: $KEYNAME"

echo "== 2. verified restore = replica of production at 2300"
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
# table grants for anon/authenticated exactly as in production (the image grants everything to them by default; a restore does not revoke)
echo "select format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated;', c.relname)
  || coalesce((select string_agg(format('GRANT %s ON TABLE public.%I TO %I;', g.privilege_type, c.relname, g.grantee), ' ')
     from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = c.relname and g.grantee in ('anon', 'authenticated')), '')
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p');" | ro > "$BK/replica-table-acl.sql"
{ cat "$BK/replica-acl.sql" "$BK/replica-table-acl.sql"
  echo "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;"
  echo "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO authenticated, service_role;"; } | rp supabase_admin -f - >/dev/null \
  || { echo "refusing: replica ACL alignment failed"; exit 2; }
RC0=$(rp postgres -c "$COUNTS" 2>/dev/null)
strip() { sed 's/ users=[0-9]*//'; }
[ "$(echo "$RC0" | strip)" = "$(echo "$C0" | strip)" ] || { echo "refusing: replica differs from production: $RC0"; exit 2; }
RCAT0=$(rp postgres -c "$CAT"); rp postgres -c "$CATL;" > "$BK/replica-before.txt"
[ "$RCAT0" = "$CAT0" ] || { echo "$CATL;" | ro > "$BK/production-before.txt"; echo "refusing: the replica catalog differs from production (lists: $BK/replica-before.txt, production-before.txt)"; exit 2; }
echo "ok - restore verified ($RC0), replica catalog identical to production"

echo "== 3. rehearsal on the replica (role postgres)"
both | rp postgres --single-transaction -f - > "$BK/replica-apply.log" 2>&1 || { echo "refusing: 2400 failed on the replica (see replica-apply.log)"; exit 2; }
RCAT1=$(rp postgres -c "$CAT"); RC1=$(rp postgres -c "$COUNTS")
[ "$RC1" = "$RC0" ] || { echo "refusing: row counts changed on the replica: $RC1"; exit 2; }
rp postgres -f - < "$D1" >/dev/null || { echo "refusing: rollback failed on the replica"; exit 2; }
[ "$(rp postgres -c "$CAT")" = "$RCAT0" ] || { rp postgres -c "$CATL;" > "$BK/replica-after-rollback.txt"; echo "refusing: the rollback does not restore the 2300 catalog on the replica"; exit 2; }
both | rp postgres --single-transaction -f - >/dev/null && [ "$(rp postgres -c "$CAT")" = "$RCAT1" ] || { echo "refusing: re-apply differs on the replica"; exit 2; }
echo "ok - applied (counts unchanged), rollback restores the 2300 catalog exactly, re-apply identical"
echo "$RCAT1" > "$BK/replica-catalog-after.txt"
[ "${REHEARSAL_ONLY:-0}" = 1 ] && { echo "REHEARSAL ONLY: production untouched (backup $BK)"; exit 0; }

echo "== 4. production: apply 2400 (ONE transaction)"
[ "$(echo "$CAT" | ro)" = "$CAT0" ] || { echo "refusing: production changed since step 0"; exit 2; }
if both | pg -q -v ON_ERROR_STOP=1 --single-transaction -f - > "$BK/production-apply.log" 2>&1; then echo "applied 2400"
else echo "FAILED: nothing was changed (single transaction). STOP and report; do not retry blindly. (log: $BK/production-apply.log)"; exit 1; fi

echo "== 5. verify (read-only)"
fail=0
C1=$(echo "$COUNTS" | ro); [ "$C1" = "$C0" ] && echo "ok - row counts unchanged" || { echo "counts changed: $C1"; fail=1; }
CAT1=$(echo "$CAT" | ro); [ "$CAT1" = "$RCAT1" ] && echo "ok - catalog identical to the rehearsed replica" || { echo "catalog differs from the rehearsal: $CAT1"; fail=1; }
v=$(cat <<'SQL' | ro
select 'marker=' || (select count(*) from public.clearspace_migrations where version = '20261208002400_workspace_assistant')
  || ' rls=' || (select relrowsecurity from pg_class where oid = 'public.assistant_messages'::regclass)::text
  || ' anon=' || (select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon')
  || ' client_write=' || (has_table_privilege('authenticated', 'public.assistant_messages', 'INSERT') or has_table_privilege('authenticated', 'public.assistant_messages', 'UPDATE') or has_table_privilege('authenticated', 'public.assistant_messages', 'DELETE'))::text
  || ' anon_rpc=' || (has_function_privilege('anon', 'public.persist_assistant_turn(text,uuid,text,text,text,jsonb,text[],uuid)', 'EXECUTE') or has_function_privilege('anon', 'public.clear_assistant_history(uuid)', 'EXECUTE'))::text
  || ' rows=' || (select count(*) from public.assistant_messages)
  || ' definer_no_path=' || (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'));
SQL
)
echo "$v"
echo "$v" | grep -qE "^marker=1 rls=true anon=0 client_write=false anon_rpc=false rows=0 definer_no_path=0$" && echo "ok - state as rehearsed" || fail=1
echo "$CAT1" > "$BK/catalog-after.txt"; echo "$C1" > "$BK/counts-after.txt"
if [ $fail = 1 ]; then echo "UNEXPECTED state -- STOP and report. Rollback (one transaction): $D1 ; backup: $BK"; exit 1; fi
echo "DONE: 2400 applied and verified (backup $BK). Promote the V1.2 build next."
