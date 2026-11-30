-- ============================================================
-- FINAL POLISH FP-01: explicit semantic roles for the untouched template columns of existing boards. Forward-only, idempotent,
-- data-only (one helper function, no table/column/policy change).
--   Why: the five default columns of a new board were inserted WITHOUT a role (fixed in the app in the same release), and the
--   name heuristic of 0600 does not recognise "Nápady" or "V průběhu". The board summary used to rescue this by column NAME, which
--   broke on renamed and custom columns. The summary now uses roles only, so template columns need their role in the data.
--   Rule (no guessing from user-chosen names): a column gets the template role ONLY when ALL hold
--     * id = <project_id> || '-column-<n>' (the deterministic seed id of template position n, see seedBoard.ts),
--     * name is still exactly the template name of position n,
--     * role IS NULL and role_source is not 'user' (a person's choice, also an explicit clear, is never overwritten).
--   Renamed template columns and custom columns are left alone and reported (NOTICE). Cards, positions, membership: untouched.
--   Read-only production inspection before this release (2026-11-30): 17 candidates in 4 projects, 0 conflicting, 0 renamed.
-- Rollback: supabase/rollback/20261206002200_fp01_template_column_roles.down.sql (clears exactly the rows this migration set,
--   identified by public.fp01_column_role_backfill).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261205002100_run12_storage_quota') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261205002100_run12_storage_quota first. Nothing was changed.';
    END IF;
END $$;

-- Audit of exactly which rows this backfill changed (for the rollback and the release report). No client access.
CREATE TABLE IF NOT EXISTS public.fp01_column_role_backfill (
    column_id   TEXT PRIMARY KEY,
    old_role_source TEXT,
    new_role    TEXT NOT NULL,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.fp01_column_role_backfill ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fp01_column_role_backfill FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fp01_backfill_template_roles() RETURNS INTEGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    v_n INTEGER;
    v_skipped INTEGER;
BEGIN
    WITH t(n, tname, trole) AS (VALUES (1, 'Nápady', 'todo'), (2, 'Naplánováno', 'todo'), (3, 'V průběhu', 'doing'),
                                       (4, 'K revizi', 'review'), (5, 'Hotovo', 'done')),
    target AS (
        SELECT c.id, c.role_source, t.trole
          FROM public.columns c JOIN t ON c.id = c.project_id || '-column-' || t.n AND c.name = t.tname
         WHERE c.role IS NULL AND c.role_source IS DISTINCT FROM 'user'
           FOR UPDATE OF c
    ),
    logged AS (
        INSERT INTO public.fp01_column_role_backfill (column_id, old_role_source, new_role)
        SELECT id, role_source, trole FROM target ON CONFLICT (column_id) DO NOTHING RETURNING column_id
    )
    UPDATE public.columns c SET role = target.trole, role_source = 'backfill'
      FROM target WHERE c.id = target.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    SELECT count(*) INTO v_skipped
      FROM public.columns c
     WHERE c.role IS NULL AND c.id ~ ('^' || regexp_replace(c.project_id, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '-column-[1-5]$');
    RAISE NOTICE 'FP-01 backfill: % template columns got their role; % template-id columns left without a role (renamed or cleared by a person)', v_n, v_skipped;
    RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.fp01_backfill_template_roles() FROM PUBLIC, anon, authenticated;

SELECT public.fp01_backfill_template_roles();

INSERT INTO public.clearspace_migrations (version) VALUES ('20261206002200_fp01_template_column_roles') ON CONFLICT (version) DO NOTHING;
