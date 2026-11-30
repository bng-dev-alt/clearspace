#!/usr/bin/env bash
# FINAL POLISH: apply 20261206002200_fp01_template_column_roles + 20261207002300_final_polish_user_state (ONE transaction) to the HOSTED
# ClearSpace V1 Supabase (twjlnsxjtuntujarwner). Same procedure as apply-run12-final-hosted.sh. Additive for the running app: 2200 gives the
# untouched template columns their role (the previous build reads roles too), 2300 adds two tables, one RPC and one trigger nobody uses yet.
# Apply BEFORE promoting the Final Polish build (the new build reads/writes the new tables).
#
#   CONFIRM_FINAL_POLISH=twjlnsxjtuntujarwner frontend/scripts/apply-final-polish-hosted.sh                  # rehearsal on a replica, then production
#   REHEARSAL_ONLY=1 CONFIRM_FINAL_POLISH=twjlnsxjtuntujarwner frontend/scripts/apply-final-polish-hosted.sh # backup + replica rehearsal only
#
# Order (each step stops the script on failure, nothing is written to production before step 4):
#   0. read-only preflight: clean tree, newest marker is 2100, template-column candidate count.
#   1. ENCRYPTED backup (pg_dump -Fc of `public` + `storage`, AES-256, random key in the login Keychain), SHA256SUMS.
#   2. verified restore into a throwaway container = a REPLICA of production at 2100 (row counts + catalog compared).
#   3. rehearsal on the replica as role postgres: apply 2200+2300 in one transaction (only the expected column roles change), both rollbacks
#      newest first (catalog AND column roles back to the 2100 state), re-apply (identical).
#   4. production: apply 2200+2300 in ONE transaction.
#   5. read-only verification (catalog = rehearsed replica, column roles = rehearsed replica, RLS/grants of the new tables).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."          # repository root
REF=twjlnsxjtuntujarwner
IMG=public.ecr.aws/supabase/postgres:17.6.1.147
STAMP=$(date +%Y%m%d-%H%M%S)
[ "${CONFIRM_FINAL_POLISH:-}" = "$REF" ] || { echo "refusing: set CONFIRM_FINAL_POLISH=$REF"; exit 2; }
[ -z "$(git status --short)" ] || { echo "refusing: working tree is not clean"; exit 2; }
DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require"
PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
[ -n "$PGPASSWORD" ] || { echo "refusing: database password not found in the Keychain"; exit 2; }
RC=cs-fpolish-replica-$$
trap 'unset PGPASSWORD; docker rm -f $RC >/dev/null 2>&1' EXIT
pg() { docker run --rm -i -e PGPASSWORD "$IMG" psql "$DB" -X "$@"; }
ro() { { echo "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"; cat; } | pg -At -q -v ON_ERROR_STOP=1 -f - | grep -v '^SET'; }
rp() { docker exec -i -e PGPASSWORD=restore $RC psql -h localhost -U "${1:-postgres}" -d postgres -X -At -q -v ON_ERROR_STOP=1 "${@:2}"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
S=frontend/supabase
M1=$S/migrations/20261206002200_fp01_template_column_roles.sql; M2=$S/migrations/20261207002300_final_polish_user_state.sql
D1=$S/rollback/20261206002200_fp01_template_column_roles.down.sql; D2=$S/rollback/20261207002300_final_polish_user_state.down.sql
for f in $M1 $M2 $D1 $D2; do echo "sha256 $(sha $f)  $f"; done
both() { echo "SET client_min_messages = warning;"; cat "$M1" "$M2"; }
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
# the only data 2200 changes: roles of columns. Fingerprint of every column's (id, role, role_source).
ROLES="select count(*) || ':' || md5(string_agg(id || '|' || coalesce(role, '-') || '|' || coalesce(role_source, '-'), ',' order by id)) from public.columns;"
CAND="with t(n, tname) as (values (1, 'Nápady'), (2, 'Naplánováno'), (3, 'V průběhu'), (4, 'K revizi'), (5, 'Hotovo'))
  select count(*) from public.columns c join t on c.id = c.project_id || '-column-' || t.n and c.name = t.tname where c.role is null and c.role_source is distinct from 'user';"
COUNTS="select 'projects='||(select count(*) from public.projects)||' columns='||(select count(*) from public.columns)||' cards='||(select count(*) from public.cards)
  ||' meetings='||(select count(*) from public.meetings)||' ai_ledger='||(select count(*) from public.ai_requests)||' runs='||(select count(*) from public.intelligence_runs)
  ||' members='||(select count(*) from public.project_members)||' objects='||(select count(*) from storage.objects)||' users='||(select count(*) from auth.users);"

echo "== 0. production state before (read-only)"
markers=$(echo "select string_agg(version, ',' order by version) from public.clearspace_migrations;" | ro)
case ",$markers," in *,20261205002100_run12_storage_quota,) ;; *) echo "refusing: 2100 must be the newest marker: $markers"; exit 2;; esac
CAT0=$(echo "$CAT" | ro); C0=$(echo "$COUNTS" | ro); R0=$(echo "$ROLES" | ro); N0=$(echo "$CAND" | ro)
echo "ok - markers end at 2100"; echo "catalog $CAT0"; echo "counts  $C0"; echo "roles   $R0"; echo "template-column candidates $N0"

echo "== 1. encrypted backup (public + storage metadata)"
BK="/Volumes/WORKSPACE/_G2_BACKUP/${STAMP%%-*}-v1-final-polish-pre-2200-encrypted"
umask 077; mkdir -p "$BK" || { echo "refusing: cannot create $BK"; exit 2; }
KEYNAME="g2-backup-${STAMP%%-*}-v1-final-polish-pre-2200"
KEY=$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null || true)
if [ -z "$KEY" ]; then KEY=$(openssl rand -hex 32); printf 'add-generic-password -U -s "%s" -a backup -w "%s"\n' "$KEYNAME" "$KEY" | security -i >/dev/null 2>&1; fi
[ "$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null)" = "$KEY" ] || { echo "refusing: backup key not stored in the Keychain"; exit 2; }
docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --schema=public --schema=storage -Fc 2> "$BK/pg_dump.stderr" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass fd:3 3<<<"$KEY" > "$BK/public-storage.dump.enc"
[ -s "$BK/public-storage.dump.enc" ] || { echo "refusing: backup failed (see $BK/pg_dump.stderr)"; exit 2; }
(cd "$BK" && shasum -a 256 public-storage.dump.enc > SHA256SUMS && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "refusing: backup checksum failed"; exit 2; }
echo "$CAT0" > "$BK/catalog-before.txt"; echo "$C0" > "$BK/counts-before.txt"; echo "$markers" > "$BK/markers-before.txt"; echo "$R0" > "$BK/roles-before.txt"
echo "ok - $(du -h "$BK/public-storage.dump.enc" | cut -f1) encrypted, key in Keychain: $KEYNAME"

echo "== 2. verified restore = replica of production at 2100"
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
[ "$(rp postgres -c "$ROLES")" = "$R0" ] || { echo "refusing: replica column roles differ from production"; exit 2; }
echo "ok - restore verified ($RC0), replica catalog and column roles identical to production"

echo "== 3. rehearsal on the replica (role postgres)"
both | rp postgres --single-transaction -f - > "$BK/replica-apply.log" 2>&1 || { echo "refusing: 2200+2300 failed on the replica (see replica-apply.log)"; exit 2; }
RCAT1=$(rp postgres -c "$CAT"); RC1=$(rp postgres -c "$COUNTS"); RR1=$(rp postgres -c "$ROLES")
[ "$RC1" = "$RC0" ] || { echo "refusing: row counts changed on the replica: $RC1"; exit 2; }
NB=$(rp postgres -c "select count(*) from public.fp01_column_role_backfill;")
[ "$NB" = "$N0" ] || { echo "refusing: backfill changed $NB columns, preflight expected $N0"; exit 2; }
[ "$(rp postgres -c "$CAND")" = 0 ] || { echo "refusing: candidates left after the backfill"; exit 2; }
rp postgres -f - < "$D2" >/dev/null && rp postgres -f - < "$D1" >/dev/null || { echo "refusing: rollback failed on the replica"; exit 2; }
[ "$(rp postgres -c "$CAT")" = "$RCAT0" ] || { rp postgres -c "$CATL;" > "$BK/replica-after-rollback.txt"; echo "refusing: rollbacks do not restore the 2100 catalog on the replica"; exit 2; }
[ "$(rp postgres -c "$ROLES")" = "$R0" ] || { echo "refusing: rollback does not restore the column roles exactly"; exit 2; }
both | rp postgres --single-transaction -f - >/dev/null && [ "$(rp postgres -c "$CAT")" = "$RCAT1" ] && [ "$(rp postgres -c "$ROLES")" = "$RR1" ] \
  || { echo "refusing: re-apply differs on the replica"; exit 2; }
echo "ok - applied ($NB template columns got their role, counts unchanged), both rollbacks restore catalog + roles exactly, re-apply identical"
echo "$RCAT1" > "$BK/replica-catalog-after.txt"; echo "$RR1" > "$BK/replica-roles-after.txt"
[ "${REHEARSAL_ONLY:-0}" = 1 ] && { echo "REHEARSAL ONLY: production untouched (backup $BK)"; exit 0; }

echo "== 4. production: apply 2200 + 2300 (ONE transaction)"
[ "$(echo "$CAT" | ro)" = "$CAT0" ] && [ "$(echo "$ROLES" | ro)" = "$R0" ] || { echo "refusing: production changed since step 0"; exit 2; }
if both | pg -q -v ON_ERROR_STOP=1 --single-transaction -f - > "$BK/production-apply.log" 2>&1; then echo "applied 2200 + 2300"
else echo "FAILED: nothing was changed (single transaction). STOP and report; do not retry blindly. (log: $BK/production-apply.log)"; exit 1; fi

echo "== 5. verify (read-only)"
fail=0
C1=$(echo "$COUNTS" | ro); [ "$C1" = "$C0" ] && echo "ok - row counts unchanged" || { echo "counts changed: $C1"; fail=1; }
CAT1=$(echo "$CAT" | ro); [ "$CAT1" = "$RCAT1" ] && echo "ok - catalog identical to the rehearsed replica" || { echo "catalog differs from the rehearsal: $CAT1"; fail=1; }
R1=$(echo "$ROLES" | ro); [ "$R1" = "$RR1" ] && echo "ok - column roles identical to the rehearsed replica" || { echo "column roles differ from the rehearsal"; fail=1; }
v=$(cat <<'SQL' | ro
select 'markers=' || (select count(*) from public.clearspace_migrations where version in ('20261206002200_fp01_template_column_roles', '20261207002300_final_polish_user_state'))
  || ' backfilled=' || (select count(*) from public.fp01_column_role_backfill)
  || ' rls=' || (select count(*) from pg_class where oid in ('public.ai_outputs'::regclass, 'public.dashboard_layouts'::regclass, 'public.fp01_column_role_backfill'::regclass) and relrowsecurity)
  || ' anon=' || (select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon')
  || ' client_write_outputs=' || (has_table_privilege('authenticated', 'public.ai_outputs', 'INSERT') or has_table_privilege('authenticated', 'public.ai_outputs', 'UPDATE'))::text
  || ' client_backfill=' || has_function_privilege('authenticated', 'public.fp01_backfill_template_roles()', 'EXECUTE')::text
  || ' definer_no_path=' || (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'));
SQL
)
echo "$v"
echo "$v" | grep -qE "^markers=2 backfilled=$N0 rls=3 anon=0 client_write_outputs=false client_backfill=false definer_no_path=0$" && echo "ok - state as rehearsed" || fail=1
echo "$CAT1" > "$BK/catalog-after.txt"; echo "$C1" > "$BK/counts-after.txt"; echo "$R1" > "$BK/roles-after.txt"
if [ $fail = 1 ]; then echo "UNEXPECTED state -- STOP and report. Rollback (newest first, each one transaction): $D2 then $D1 ; backup: $BK"; exit 1; fi
echo "DONE: 2200 + 2300 applied and verified (backup $BK). Promote the Final Polish build next."
