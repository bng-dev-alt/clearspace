-- ============================================================
-- Rollback of 20261208002400_workspace_assistant. Drops assistant_messages (saved assistant conversations) and its three functions.
-- The previous app build never reads them. Saved conversations are LOST: take a dump first.
--   psql -v ON_ERROR_STOP=1 -f 20261208002400_workspace_assistant.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261208002400_workspace_assistant') THEN
        RAISE EXCEPTION 'Rollback refused: 20261208002400_workspace_assistant is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261208002400_workspace_assistant') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;
DROP FUNCTION IF EXISTS public.clear_assistant_history(UUID);
DROP FUNCTION IF EXISTS public.persist_assistant_turn(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, TEXT[], UUID);
DROP TABLE IF EXISTS public.assistant_messages;
DROP FUNCTION IF EXISTS public.assistant_projects_readable(TEXT[]);
DELETE FROM public.clearspace_migrations WHERE version = '20261208002400_workspace_assistant';
COMMIT;
