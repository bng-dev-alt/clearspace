-- ============================================================
-- Rollback of 20261206002200_fp01_template_column_roles. Restores role = NULL and the previous role_source on exactly the rows the
-- backfill changed (audit table), and only where nobody has changed the role since (role_source still 'backfill', role unchanged).
-- Drops the helper function and the audit table. The app keeps working without the rows (summary shows those columns as unassigned).
--   psql -v ON_ERROR_STOP=1 -f 20261206002200_fp01_template_column_roles.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261206002200_fp01_template_column_roles') THEN
        RAISE EXCEPTION 'Rollback refused: 20261206002200_fp01_template_column_roles is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261206002200_fp01_template_column_roles') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;
UPDATE public.columns c SET role = NULL, role_source = b.old_role_source
  FROM public.fp01_column_role_backfill b
 WHERE c.id = b.column_id AND c.role_source = 'backfill' AND c.role = b.new_role;
DROP FUNCTION IF EXISTS public.fp01_backfill_template_roles();
DROP TABLE IF EXISTS public.fp01_column_role_backfill;
DELETE FROM public.clearspace_migrations WHERE version = '20261206002200_fp01_template_column_roles';
COMMIT;
