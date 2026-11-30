-- ============================================================
-- Rollback of 20261207002300_final_polish_user_state. Drops ai_outputs (saved AI results), dashboard_layouts (personal dashboards),
-- persist_ai_output and the card trigger. The previous app build never reads them. Saved results and layouts are LOST: take a dump first.
--   psql -v ON_ERROR_STOP=1 -f 20261207002300_final_polish_user_state.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261207002300_final_polish_user_state') THEN
        RAISE EXCEPTION 'Rollback refused: 20261207002300_final_polish_user_state is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261207002300_final_polish_user_state') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;
DROP TRIGGER IF EXISTS clearspace_ai_outputs_card_deleted ON public.cards;
DROP FUNCTION IF EXISTS public.ai_outputs_card_deleted();
DROP FUNCTION IF EXISTS public.persist_ai_output(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, INTEGER, TEXT, UUID);
DROP TABLE IF EXISTS public.ai_outputs;
DROP TABLE IF EXISTS public.dashboard_layouts;
DELETE FROM public.clearspace_migrations WHERE version = '20261207002300_final_polish_user_state';
COMMIT;
