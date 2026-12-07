-- ============================================================
-- Rollback of 20261209002500_run02_demo_dates. Drops refresh_demo_dates() and demo_date_anchors. Dates already shifted stay shifted (the
-- intended state of a demo); the previous app build only stops refreshing them (its /api/demo/enter ignores a missing function).
--   psql -v ON_ERROR_STOP=1 -f 20261209002500_run02_demo_dates.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261209002500_run02_demo_dates') THEN
        RAISE EXCEPTION 'Rollback refused: 20261209002500_run02_demo_dates is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261209002500_run02_demo_dates') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;
DROP FUNCTION IF EXISTS public.refresh_demo_dates(TEXT);
DROP TABLE IF EXISTS public.demo_date_anchors;
DELETE FROM public.clearspace_migrations WHERE version = '20261209002500_run02_demo_dates';
COMMIT;
