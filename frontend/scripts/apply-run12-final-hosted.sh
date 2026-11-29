#!/usr/bin/env bash
# RUN 12 FINAL: apply 20261204002000_run12c_live_ledger + 20261205002100_run12_storage_quota (ONE transaction) to the HOSTED ClearSpace V1
# Supabase (twjlnsxjtuntujarwner). Database only; the deployed app (RUN 12B build) needs no change: 2000 replaces two functions with the
# same signatures and adds a nullable column, 2100 adds a trigger on storage.objects.
#
#   CONFIRM_RUN12_FINAL=twjlnsxjtuntujarwner frontend/scripts/apply-run12-final-hosted.sh            # rehearsal on a replica, then production
#   REHEARSAL_ONLY=1 CONFIRM_RUN12_FINAL=twjlnsxjtuntujarwner frontend/scripts/apply-run12-final-hosted.sh   # backup + replica rehearsal only
#
# Order (each step stops the script on failure, nothing is written to production before step 4):
#   0. read-only preflight: clean tree, markers end at 1900 (2000/2100 absent), no column/card mismatch, storage versioning off.
#   1. ENCRYPTED backup (pg_dump -Fc of `public` + `storage`, AES-256, random key in the login Keychain), SHA256SUMS.
#   2. verified restore into a throwaway container = a REPLICA of production at 1900 (row counts compared).
#   3. rehearsal on that replica, as the non-superuser role postgres: apply 2000+2100 in one transaction, quota probe (rolled back),
#      both rollbacks newest first (catalog fingerprint back to the 1900 state), re-apply (same fingerprint as the first apply).
#   4. production: apply 2000+2100 in ONE transaction.
#   5. read-only verification + a ROLLED-BACK quota probe (a synthetic row set that never commits).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."          # repository root
REF=twjlnsxjtuntujarwner
IMG=public.ecr.aws/supabase/postgres:17.6.1.147
STAMP=$(date +%Y%m%d-%H%M%S)
[ "${CONFIRM_RUN12_FINAL:-}" = "$REF" ] || { echo "refusing: set CONFIRM_RUN12_FINAL=$REF"; exit 2; }
[ -z "$(git status --short)" ] || { echo "refusing: working tree is not clean"; exit 2; }
DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require"
PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
[ -n "$PGPASSWORD" ] || { echo "refusing: database password not found in the Keychain"; exit 2; }
RC=cs-run12f-replica-$$
trap 'unset PGPASSWORD; docker rm -f $RC >/dev/null 2>&1' EXIT
pg() { docker run --rm -i -e PGPASSWORD "$IMG" psql "$DB" -X "$@"; }
ro() { { echo "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"; cat; } | pg -At -q -v ON_ERROR_STOP=1 -f - | grep -v '^SET'; }
rp() { docker exec -i -e PGPASSWORD=restore $RC psql -h localhost -U "${1:-postgres}" -d postgres -X -At -q -v ON_ERROR_STOP=1 "${@:2}"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
S=frontend/supabase
M1=$S/migrations/20261204002000_run12c_live_ledger.sql; M2=$S/migrations/20261205002100_run12_storage_quota.sql
D1=$S/rollback/20261204002000_run12c_live_ledger.down.sql; D2=$S/rollback/20261205002100_run12_storage_quota.down.sql
for f in $M1 $M2 $D1 $D2; do echo "sha256 $(sha $f)  $f"; done
both() { echo "SET client_min_messages = warning;"; cat "$M1" "$M2"; }
CATL="select x from (
  select 'f:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') x
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  union all select 'c:' || table_name || '.' || column_name || ':' || data_type from information_schema.columns where table_schema = 'public'
  union all select 't:' || t.tgrelid::regclass::text || '.' || t.tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t
    join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace)
  union all select 'p:' || schemaname || '.' || tablename || '.' || policyname || ':' || md5(coalesce(qual, '') || coalesce(with_check, '')) from pg_policies
    where schemaname in ('public', 'storage')
  union all select 'm:' || version from public.clearspace_migrations) s order by x"
CAT="select md5(string_agg(x, '|' order by x)) from ($CATL) l;"
COUNTS="select 'projects='||(select count(*) from public.projects)||' cards='||(select count(*) from public.cards)||' meetings='||(select count(*) from public.meetings)
  ||' transcripts='||(select count(*) from public.meeting_transcripts)||' ai_ledger='||(select count(*) from public.ai_requests)||' live_segments='||(select count(*) from public.meeting_live_segments)
  ||' runs='||(select count(*) from public.intelligence_runs)||' links='||(select count(*) from public.external_resource_links)||' hub_destinations='||(select count(*) from public.hub_destinations)
  ||' objects='||(select count(*) from storage.objects)||' object_bytes='||(select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects)||' users='||(select count(*) from auth.users);"
# quota probe (always ROLLED BACK): a 5th object in one meeting folder and an object past 1 GiB are refused, an object that fits passes
PROBE="BEGIN;
DO \$\$ DECLARE u uuid := gen_random_uuid(); f text := 'probe-run12f/' || gen_random_uuid(); n int := 0; BEGIN
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) SELECT 'meeting-audio', f || '/a' || g, u, u::text, '{\"size\": 10}' FROM generate_series(1, 4) g;
  BEGIN INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) VALUES ('meeting-audio', f || '/a5', u, u::text, '{\"size\": 10}');
  EXCEPTION WHEN insufficient_privilege THEN n := n + 1; END;
  BEGIN INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) VALUES ('task-resources', 'tasks/probe-run12f/big', u, u::text, '{\"size\": 1073741824}');
  EXCEPTION WHEN insufficient_privilege THEN n := n + 1; END;
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) VALUES ('task-resources', 'tasks/probe-run12f/small', u, u::text, '{\"size\": 10}');
  RAISE NOTICE 'probe refused=% of 2, accepted 5 of 5', n;
END \$\$;
ROLLBACK;"

echo "== 0. production state before (read-only)"
markers=$(echo "select string_agg(version, ',' order by version) from public.clearspace_migrations;" | ro)
case ",$markers," in *,20261203001900_run12b_security,) ;; *) echo "refusing: 1900 must be the newest marker: $markers"; exit 2;; esac
pre=$(echo "select (select count(*) from public.cards k join public.columns c on c.id = k.column_id where k.project_id is distinct from c.project_id)
  || ',' || (select count(*) from storage.buckets b where b.id in ('task-resources','meeting-audio') and coalesce(to_jsonb(b) ->> 'versioning_status', 'DISABLED') = 'DISABLED')
  || ',' || has_table_privilege('storage.objects', 'TRIGGER')::text;" | ro)
[ "$pre" = "0,2,true" ] || { echo "refusing: card/column mismatches, bucket versioning or trigger privilege: $pre"; exit 2; }
CAT0=$(echo "$CAT" | ro); C0=$(echo "$COUNTS" | ro)
echo "ok - markers end at 1900, 0 mismatches, versioning off, trigger privilege"; echo "catalog $CAT0"; echo "counts  $C0"

echo "== 1. encrypted backup (public + storage metadata)"
BK="/Volumes/WORKSPACE/_G2_BACKUP/${STAMP%%-*}-v1-run12-final-pre-2000-encrypted"
umask 077; mkdir -p "$BK" || { echo "refusing: cannot create $BK"; exit 2; }
KEYNAME="g2-backup-${STAMP%%-*}-v1-run12-final-pre-2000"
KEY=$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null || true)
if [ -z "$KEY" ]; then KEY=$(openssl rand -hex 32); printf 'add-generic-password -U -s "%s" -a backup -w "%s"\n' "$KEYNAME" "$KEY" | security -i >/dev/null 2>&1; fi
[ "$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null)" = "$KEY" ] || { echo "refusing: backup key not stored in the Keychain"; exit 2; }
docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --schema=public --schema=storage -Fc 2> "$BK/pg_dump.stderr" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass fd:3 3<<<"$KEY" > "$BK/public-storage.dump.enc"
[ -s "$BK/public-storage.dump.enc" ] || { echo "refusing: backup failed (see $BK/pg_dump.stderr)"; exit 2; }
(cd "$BK" && shasum -a 256 public-storage.dump.enc > SHA256SUMS && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "refusing: backup checksum failed"; exit 2; }
echo "$CAT0" > "$BK/catalog-before.txt"; echo "$C0" > "$BK/counts-before.txt"; echo "$markers" > "$BK/markers-before.txt"
echo "ok - $(du -h "$BK/public-storage.dump.enc" | cut -f1) encrypted, key in Keychain: $KEYNAME"

echo "== 2. verified restore = replica of production at 1900"
docker run -d --name $RC -e POSTGRES_PASSWORD=restore "$IMG" >/dev/null
for _ in $(seq 1 40); do docker exec $RC pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 2; done; sleep 3
# auth.users rows are not in the dump: the replica gets the same user ids (FK targets) and nothing else
echo "select 'insert into auth.users (id) values ' || string_agg(quote_literal(id::text) || '::uuid', '),(' order by id) from auth.users;" | ro \
  | sed 's/values /values (/; s/$/) on conflict do nothing;/' | rp supabase_admin >/dev/null 2>"$BK/replica-users.stderr"
openssl enc -d -aes-256-cbc -pbkdf2 -pass fd:3 -in "$BK/public-storage.dump.enc" 3<<<"$KEY" | docker exec -i $RC pg_restore -f - 2>/dev/null \
  | grep -v 'SET (pg_attver=' | rp supabase_admin -v ON_ERROR_STOP=0 > /dev/null 2> "$BK/restore.stderr"
# a plain restore gives every function the image's default grants (anon included): give the replica production's function ACLs and
# production's default privileges of role postgres in public (the role the migrations run as), then require the SAME catalog
echo "select format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role;', p.oid::regprocedure)
  || coalesce((select string_agg(format('GRANT EXECUTE ON FUNCTION %s TO %s;', p.oid::regprocedure, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END), ' ')
     from aclexplode(p.proacl) a left join pg_roles r on r.oid = a.grantee where a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role')), '')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f';" | ro > "$BK/replica-acl.sql"
{ cat "$BK/replica-acl.sql"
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
both | rp postgres --single-transaction -f - >/dev/null || { echo "refusing: 2000+2100 failed on the replica"; exit 2; }
RCAT1=$(rp postgres -c "$CAT"); RC1=$(rp postgres -c "$COUNTS")
[ "$RC1" = "$RC0" ] || { echo "refusing: data changed on the replica: $RC1"; exit 2; }
P=$(echo "$PROBE" | rp postgres -f - 2>&1 | grep -o 'probe refused=[0-9] of 2, accepted 5 of 5')
[ "$P" = "probe refused=2 of 2, accepted 5 of 5" ] || { echo "refusing: quota probe on the replica: ${P:-no result}"; exit 2; }
rp postgres -f - < "$D2" >/dev/null && rp postgres -f - < "$D1" >/dev/null || { echo "refusing: rollback failed on the replica"; exit 2; }
[ "$(rp postgres -c "$CAT")" = "$RCAT0" ] || { rp postgres -c "$CATL;" > "$BK/replica-after-rollback.txt"; echo "refusing: rollbacks do not restore the 1900 catalog on the replica (lists: $BK/replica-*.txt)"; exit 2; }
both | rp postgres --single-transaction -f - >/dev/null && [ "$(rp postgres -c "$CAT")" = "$RCAT1" ] || { echo "refusing: re-apply differs on the replica"; exit 2; }
echo "ok - applied, data unchanged, probe ($P), both rollbacks restore 1900 exactly, re-apply identical"
echo "$RCAT1" > "$BK/replica-catalog-after.txt"
[ "${REHEARSAL_ONLY:-0}" = 1 ] && { echo "REHEARSAL ONLY: production untouched (backup $BK)"; exit 0; }

echo "== 4. production: apply 2000 + 2100 (ONE transaction)"
[ "$(echo "$CAT" | ro)" = "$CAT0" ] || { echo "refusing: production catalog changed since step 0"; exit 2; }
if both | pg -q -v ON_ERROR_STOP=1 --single-transaction -f - >/dev/null; then echo "applied 2000 + 2100"
else echo "FAILED: nothing was changed (single transaction). STOP and report; do not retry blindly."; exit 1; fi

echo "== 5. verify (read-only + rolled-back probe)"
fail=0
C1=$(echo "$COUNTS" | ro); [ "$C1" = "$C0" ] && echo "ok - row counts and stored bytes unchanged" || { echo "data changed: $C1"; fail=1; }
CAT1=$(echo "$CAT" | ro); [ "$CAT1" = "$RCAT1" ] && echo "ok - catalog identical to the rehearsed replica" || { echo "catalog differs from the rehearsal: $CAT1"; fail=1; }
v=$(cat <<'SQL' | ro
select 'markers=' || (select count(*) from public.clearspace_migrations where version in ('20261204002000_run12c_live_ledger', '20261205002100_run12_storage_quota'))
  || ' column=' || (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'ai_requests' and column_name = 'live_reserved_ms')
  || ' trigger=' || (select count(*) from pg_trigger where tgname = 'clearspace_storage_quota' and tgrelid = 'storage.objects'::regclass and tgenabled = 'O')
  || ' guard_client=' || (has_function_privilege('authenticated', 'public.storage_quota_guard()', 'EXECUTE') or has_function_privilege('anon', 'public.storage_quota_guard()', 'EXECUTE'))::text
  || ' held_client=' || has_function_privilege('authenticated', 'public.meeting_live_held_ms(uuid)', 'EXECUTE')::text
  || ' definer_no_path=' || (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'));
SQL
)
echo "$v"
[ "$v" = "markers=2 column=1 trigger=1 guard_client=false held_client=false definer_no_path=0" ] && echo "ok - state as rehearsed" || fail=1
P=$(echo "$PROBE" | pg -At -q -f - 2>&1 | grep -o 'probe refused=[0-9] of 2, accepted 5 of 5')
[ "$P" = "probe refused=2 of 2, accepted 5 of 5" ] && echo "ok - production quota probe (rolled back): $P" || { echo "quota probe: ${P:-no result}"; fail=1; }
[ "$(echo "$COUNTS" | ro)" = "$C0" ] || { echo "probe left data behind"; fail=1; }
echo "$CAT1" > "$BK/catalog-after.txt"; echo "$C1" > "$BK/counts-after.txt"
if [ $fail = 1 ]; then echo "UNEXPECTED state -- STOP and report. Rollback (newest first, each one transaction): $D2 then $D1 ; backup: $BK"; exit 1; fi
echo "DONE: 2000 + 2100 applied and verified (backup $BK). The app needs no redeploy."
