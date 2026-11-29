-- ============================================================
-- RUN 12 FINAL: atomic per-account storage quota (on top of 20261204002000_run12c_live_ledger). Forward-only, idempotent, additive:
-- two new functions and one trigger on storage.objects. No table, no column, no data change, nothing scheduled.
--   Why a trigger and not RLS: the Storage API checks the INSERT policies only with a rolled-back trial insert BEFORE the upload and
--   writes the real row afterwards as superuser (uploader.completeUpload); an upload through a signed upload URL never meets RLS at
--   all. Parallel uploads therefore all passed the counted policies of 0700/1900, and signed URLs skipped them. A BEFORE trigger runs
--   for every role (also on the trial insert, which keeps the early refusal), serialises per account (and per meeting folder) with a
--   transaction-scoped advisory lock and recounts the COMMITTED rows, so concurrent uploads cannot pass a bound together.
--   Bounds (objects with an owner in task-resources and meeting-audio; server-side writes without an owner are not counted):
--     * stored bytes per account over both buckets <= 1 GiB (size = metadata.size, else the declared contentLength of the trial
--       insert, else the bucket's file size limit);
--     * meeting-audio: objects per meeting folder < stt_max_objects_per_meeting (4), objects per account created in 24 h < 20;
--     * task-resources: objects per account created in 24 h < 100.
--   Deleting a file frees its share (the bounds count stored objects). A refused upload leaves no row; the Storage API removes the
--   bytes it had already written (ObjectAdminDelete), so a refusal costs at most one file size limit, briefly.
-- Rollback: supabase/rollback/20261205002100_run12_storage_quota.down.sql (drops the trigger and both functions).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261204002000_run12c_live_ledger') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261204002000_run12c_live_ledger first. Nothing was changed.';
    END IF;
    IF to_regclass('storage.objects') IS NULL OR to_regprocedure('storage.foldername(text)') IS NULL THEN
        RAISE EXCEPTION 'Preflight failed -- the Storage schema is not initialised. Nothing was changed.';
    END IF;
END $$;

-- ponytail: constants in one function; a per-plan quota table when there is more than one plan.
CREATE OR REPLACE FUNCTION public.storage_quota_limits()
RETURNS JSONB
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object('account_bytes', 1073741824, 'meeting_audio_per_24h', 20, 'task_files_per_24h', 100);
$$;
REVOKE ALL ON FUNCTION public.storage_quota_limits() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_quota_limits() TO authenticated;

CREATE OR REPLACE FUNCTION public.storage_quota_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_owner TEXT := coalesce(NEW.owner_id, NEW.owner::text);
    v_lim JSONB := public.storage_quota_limits();
    v_moved BOOLEAN;
    v_folder TEXT;
    v_size BIGINT;
    v_used BIGINT;
    v_n INTEGER;
BEGIN
    IF NEW.bucket_id NOT IN ('task-resources', 'meeting-audio') OR v_owner IS NULL THEN
        RETURN NEW;
    END IF;
    v_moved := TG_OP = 'INSERT' OR NEW.bucket_id IS DISTINCT FROM OLD.bucket_id OR NEW.name IS DISTINCT FROM OLD.name
               OR v_owner IS DISTINCT FROM coalesce(OLD.owner_id, OLD.owner::text);
    IF NOT v_moved AND NEW.metadata->>'size' IS NOT DISTINCT FROM OLD.metadata->>'size' THEN
        RETURN NEW;
    END IF;

    -- one writer per account at a time; the lock is released at commit/rollback, after which the next writer sees this row
    PERFORM pg_advisory_xact_lock(hashtextextended('clearspace.storage_quota:' || v_owner, 0));

    SELECT CASE WHEN NEW.metadata->>'size' ~ '^\d{1,15}$' THEN (NEW.metadata->>'size')::bigint
                WHEN NEW.metadata->>'contentLength' ~ '^\d{1,15}$' THEN (NEW.metadata->>'contentLength')::bigint
                ELSE coalesce(b.file_size_limit, 52428800) END
      INTO v_size FROM storage.buckets b WHERE b.id = NEW.bucket_id;
    SELECT coalesce(sum(CASE WHEN o.metadata->>'size' ~ '^\d{1,15}$' THEN (o.metadata->>'size')::bigint ELSE 0 END), 0)
      INTO v_used
      FROM storage.objects o
     WHERE o.bucket_id IN ('task-resources', 'meeting-audio') AND coalesce(o.owner_id, o.owner::text) = v_owner AND o.id <> NEW.id;
    IF v_used + coalesce(v_size, 0) > (v_lim->>'account_bytes')::bigint THEN
        RAISE EXCEPTION 'Úložiště účtu je plné (limit % MB). Smažte nepotřebné soubory.', (v_lim->>'account_bytes')::bigint / 1048576
            USING ERRCODE = '42501';
    END IF;
    IF NOT v_moved THEN
        RETURN NEW;
    END IF;

    SELECT count(*) INTO v_n
      FROM storage.objects o
     WHERE o.bucket_id = NEW.bucket_id AND coalesce(o.owner_id, o.owner::text) = v_owner AND o.id <> NEW.id
       AND o.created_at > now() - interval '24 hours';
    IF v_n >= (v_lim->>(CASE NEW.bucket_id WHEN 'meeting-audio' THEN 'meeting_audio_per_24h' ELSE 'task_files_per_24h' END))::integer THEN
        RAISE EXCEPTION 'Denní limit nahraných souborů je vyčerpán. Zkuste to prosím zítra.' USING ERRCODE = '42501';
    END IF;

    IF NEW.bucket_id = 'meeting-audio' THEN
        v_folder := array_to_string(storage.foldername(NEW.name), '/');
        -- members of one project share a meeting folder: serialise per folder too (always after the account lock: no lock cycle)
        PERFORM pg_advisory_xact_lock(hashtextextended('clearspace.storage_quota.folder:' || v_folder, 0));
        SELECT count(*) INTO v_n
          FROM storage.objects o
         WHERE o.bucket_id = 'meeting-audio' AND o.id <> NEW.id AND starts_with(o.name, v_folder || '/');
        IF v_n >= (public.intelligence_limits() ->> 'stt_max_objects_per_meeting')::integer THEN
            RAISE EXCEPTION 'K této poradě už je nahráno nejvíc souborů.' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.storage_quota_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clearspace_storage_quota ON storage.objects;
CREATE TRIGGER clearspace_storage_quota BEFORE INSERT OR UPDATE ON storage.objects
    FOR EACH ROW EXECUTE FUNCTION public.storage_quota_guard();

INSERT INTO public.clearspace_migrations (version) VALUES ('20261205002100_run12_storage_quota') ON CONFLICT (version) DO NOTHING;
