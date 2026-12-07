-- ============================================================
-- RUN 02 (Login & Assistant Unification) on top of 20261208002400_workspace_assistant. Forward-only, idempotent, ADDITIVE: one table, one
-- function. No existing table, policy, grant or row changes on apply.
--
-- Why: the public demo dataset is anchored once at seed time, so every day more of it turns "overdue" and the assistant / Přehled answer
-- from stale dates. refresh_demo_dates() moves the demo's own dates forward by the days elapsed since its last anchor (MicroCRM 0020
-- pattern, ClearSpace tables and team model).
--
-- DESIGNATION (RUN 03): a project is shifted ONLY when an operator designated it explicitly with a row in demo_date_anchors whose
-- anchored_on is the day the synthetic dataset's dates were current (the seed day -- NOT projects.created_at, which demo seeds backdate):
--   INSERT INTO public.demo_date_anchors (project_id, anchored_on) VALUES ('dmo-p01', '2026-12-01'), ...;
-- Being readable by the demo account is never enough: a real project that the demo visitor can see is untouched without that row.
-- What it touches -- ONLY designated projects in which the CALLER is a 'viewer' member and not the owner, and only when the caller is the flagged demo
-- visitor (auth.users.raw_user_meta_data.demo = true, set at seed time) AND the call carries the AI server secret (only the server's
-- /api/demo/enter can call it, right after signing the visitor in). A real member can never shift their own projects: they are not
-- viewers + flagged + server-called. Columns shifted by the same whole number of days: cards.due_date (YYYY-MM-DD text), meetings.occurred_at,
-- intelligence_items.due_date, activity_logs.created_at, task_comments.created_at. Nothing else (no titles, no assignments, no states).
-- A date shift is not a user edit and must not emit activity events or notifications. It runs as a SYSTEM change: the caller's JWT claims
-- are cleared for the duration of the shift (auth.uid() = NULL -- the existing event triggers then record nothing, exactly as for other
-- server-side writes) and deferred event triggers fire immediately inside that window; the claims are restored before returning.
-- (session_replication_role is NOT used: hosted Supabase does not let the migration owner set it -- caught by the SQL harness.)
-- cards.updated_at is shifted with the data, so the board does not show every demo task as "just changed".
--
-- Search for the assistant needs NO database function: it runs as PostgREST reads with the caller's JWT (RLS), see lib/assistant/data.ts.
-- Rollback: supabase/rollback/20261209002500_run02_demo_dates.down.sql (drops the function + table; shifted dates stay shifted, which is
-- the intended state of a demo; re-seeding restores the original anchor).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261208002400_workspace_assistant') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261208002400_workspace_assistant first. Nothing was changed.';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.demo_date_anchors (
    project_id TEXT PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
    anchored_on DATE NOT NULL,
    shifted_days INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.demo_date_anchors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_date_anchors FROM PUBLIC, anon, authenticated;   -- no client access at all (no policy either)
GRANT ALL ON public.demo_date_anchors TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_demo_dates(p_server_secret TEXT)
RETURNS INTEGER   -- days shifted (0 = already current)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_today DATE := (now() AT TIME ZONE 'Europe/Prague')::date;
    v_ids TEXT[];
    v_anchor DATE;
    v_delta INTEGER;
    v_claims TEXT;
    v_sub TEXT;
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_uid AND u.raw_user_meta_data->>'demo' = 'true') THEN
        RAISE EXCEPTION 'Posun dat je vyhrazen ukázkovému účtu.' USING ERRCODE = '42501';
    END IF;

    -- the demo visitor's VIEWER projects (never its own, never one where it has any other role)
    SELECT coalesce(array_agg(DISTINCT p.id ORDER BY p.id), '{}') INTO v_ids
      FROM public.projects p
      JOIN public.project_members pm ON pm.project_id = p.id AND pm.project_role = 'viewer'
      JOIN public.workspace_members wm ON wm.id = pm.member_id AND wm.profile_id = v_uid
     WHERE p.user_id IS DISTINCT FROM v_uid
       AND EXISTS (SELECT 1 FROM public.demo_date_anchors a WHERE a.project_id = p.id)   -- EXPLICITLY designated by an operator, never automatic
       AND NOT EXISTS (SELECT 1 FROM public.project_members x JOIN public.workspace_members y ON y.id = x.member_id
                        WHERE x.project_id = p.id AND y.profile_id = v_uid AND x.project_role <> 'viewer');
    IF cardinality(v_ids) = 0 THEN RETURN 0; END IF;

    -- designated anchors locked so parallel entries shift once
    PERFORM 1 FROM public.demo_date_anchors a WHERE a.project_id = ANY (v_ids) ORDER BY a.project_id FOR UPDATE;
    SELECT min(a.anchored_on) INTO v_anchor FROM public.demo_date_anchors a WHERE a.project_id = ANY (v_ids);
    v_delta := v_today - v_anchor;
    IF v_delta <= 0 THEN RETURN 0; END IF;
    -- system change window (see header); projects anchored later than the oldest one shift by their own delta
    v_claims := current_setting('request.jwt.claims', true);
    v_sub := current_setting('request.jwt.claim.sub', true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET CONSTRAINTS ALL IMMEDIATE;
    UPDATE public.cards c SET due_date = to_char(c.due_date::date + (v_today - a.anchored_on), 'YYYY-MM-DD'),
           updated_at = c.updated_at + make_interval(days => v_today - a.anchored_on)
      FROM public.demo_date_anchors a
     WHERE a.project_id = c.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today
       AND c.due_date ~ '^\d{4}-\d{2}-\d{2}$';   -- plain dates only (a value with a time part is left as it is)
    UPDATE public.meetings m SET occurred_at = m.occurred_at + make_interval(days => v_today - a.anchored_on),
           ends_at = m.ends_at + make_interval(days => v_today - a.anchored_on)   -- meetings_ends_at_check: the end moves with the start
      FROM public.demo_date_anchors a WHERE a.project_id = m.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    UPDATE public.intelligence_items i SET due_date = i.due_date + (v_today - a.anchored_on)
      FROM public.demo_date_anchors a WHERE a.project_id = i.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today AND i.due_date IS NOT NULL
       AND i.review_state IN ('proposed', 'accepted');   -- decided items are frozen by their guard trigger; their task carries the date
    UPDATE public.activity_logs l SET created_at = l.created_at + make_interval(days => v_today - a.anchored_on)
      FROM public.demo_date_anchors a WHERE a.project_id = l.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    UPDATE public.task_comments t SET created_at = t.created_at + make_interval(days => v_today - a.anchored_on)
      FROM public.cards c JOIN public.demo_date_anchors a ON a.project_id = c.project_id
     WHERE t.card_id = c.id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
    UPDATE public.demo_date_anchors a SET shifted_days = a.shifted_days + (v_today - a.anchored_on), anchored_on = v_today, updated_at = now()
     WHERE a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    RETURN v_delta;
END $$;
REVOKE ALL ON FUNCTION public.refresh_demo_dates(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_demo_dates(TEXT) TO authenticated;   -- still needs the server secret + the demo flag

INSERT INTO public.clearspace_migrations (version) VALUES ('20261209002500_run02_demo_dates') ON CONFLICT (version) DO NOTHING;
