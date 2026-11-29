-- ============================================================
-- Rollback of 20261205002100_run12_storage_quota -> the 20261204002000 catalog. Drops the trigger clearspace_storage_quota on
-- storage.objects and its two functions. No data is touched. Returns to the RLS-only bounds that parallel uploads and signed upload
-- URLs bypass: keep public sign-up OFF after this rollback. Prefer a ROLL-FORWARD fix over this file.
--   psql -v ON_ERROR_STOP=1 -f 20261205002100_run12_storage_quota.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261205002100_run12_storage_quota') THEN
        RAISE EXCEPTION 'Rollback refused: 20261205002100_run12_storage_quota is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261205002100_run12_storage_quota') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;

DROP TRIGGER IF EXISTS clearspace_storage_quota ON storage.objects;
DROP FUNCTION IF EXISTS public.storage_quota_guard();
DROP FUNCTION IF EXISTS public.storage_quota_limits();

DELETE FROM public.clearspace_migrations WHERE version = '20261205002100_run12_storage_quota';
COMMIT;
