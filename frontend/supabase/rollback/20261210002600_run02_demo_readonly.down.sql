-- ============================================================
-- Rollback of 20261210002600_run02_demo_readonly: removes the demo read-only guard (all zz_demo_readonly triggers, storage policies,
-- auth triggers), the registry and its functions, and restores refresh_demo_dates as defined by 2500. The demo account is WRITABLE again
-- afterwards (the pre-RUN 02 state) -- only roll back together with switching the public demo off.
--   psql -v ON_ERROR_STOP=1 -f 20261210002600_run02_demo_readonly.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE t TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261210002600_run02_demo_readonly') THEN
        RAISE EXCEPTION 'Rollback refused: 20261210002600_run02_demo_readonly is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261210002600_run02_demo_readonly') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
    FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace
              WHERE s.nspname = 'public' AND g.tgname = 'zz_demo_readonly' LOOP
        EXECUTE format('DROP TRIGGER zz_demo_readonly ON public.%I', t);
    END LOOP;
    IF to_regclass('storage.objects') IS NOT NULL THEN
        DROP POLICY IF EXISTS "Demo account cannot upload" ON storage.objects;
        DROP POLICY IF EXISTS "Demo account cannot change files" ON storage.objects;
        DROP POLICY IF EXISTS "Demo account cannot delete files" ON storage.objects;
    END IF;
    BEGIN
        DROP TRIGGER IF EXISTS zz_demo_auth_guard ON auth.users;
        IF to_regclass('auth.mfa_factors') IS NOT NULL THEN DROP TRIGGER IF EXISTS zz_demo_auth_guard ON auth.mfa_factors; END IF;
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'auth triggers were not installed or cannot be dropped: %', SQLERRM;
    END;
END $$;
DROP FUNCTION IF EXISTS public.demo_auth_guard();
DROP FUNCTION IF EXISTS public.register_demo_account(TEXT);
DROP FUNCTION IF EXISTS public.demo_guard_all_tables();
DROP FUNCTION IF EXISTS public.demo_readonly_guard();
DROP FUNCTION IF EXISTS public.is_demo_account();
DROP TABLE IF EXISTS public.demo_accounts;
-- refresh_demo_dates as defined by 20261209002500_run02_demo_dates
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
GRANT EXECUTE ON FUNCTION public.refresh_demo_dates(TEXT) TO authenticated;
DELETE FROM public.clearspace_migrations WHERE version = '20261210002600_run02_demo_readonly';
COMMIT;
