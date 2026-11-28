-- RUN 12B: stop at the first error and run as ONE transaction (also correct under psql --single-transaction).
-- A refusal below therefore changes NOTHING, whichever way the file is run with psql.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF to_regclass('public.clearspace_migrations') IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261118000800_stt_stabilization_repair') THEN
        RAISE EXCEPTION 'Rollback refused: 20261118000800_stt_stabilization_repair is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261118000800_stt_stabilization_repair') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied (%); roll them back first, newest first. Nothing was changed.',
            (SELECT string_agg(version, ', ' ORDER BY version DESC) FROM public.clearspace_migrations WHERE version > '20261118000800_stt_stabilization_repair');
    END IF;
END $$;
-- ROLLBACK of 20261118000800_stt_stabilization_repair (NOT a migration: lives outside supabase/migrations on purpose).
-- The repair re-asserts the definitions of 0500/0600/0700 (it does not add objects of its own), so there is no catalog change to
-- undo: this script only removes its marker so the file can be applied again. The data repairs (attempt rows for legacy meetings,
-- deletion deadlines, ledger certainty) are corrections and are deliberately NOT reverted. To go back further, run the down scripts
-- of 0700, 0600 and 0500 (in that order) afterwards.
DELETE FROM public.clearspace_migrations WHERE version = '20261118000800_stt_stabilization_repair';
COMMIT;
