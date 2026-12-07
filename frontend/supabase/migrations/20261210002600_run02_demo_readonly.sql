-- ============================================================
-- RUN 02 security fix (RELEASE BLOCKER): the shared PUBLIC DEMO account becomes read-only in the DATABASE, on top of
-- 20261209002500_run02_demo_dates. Forward-only, idempotent, additive. No existing policy, grant, function or row is changed except
-- refresh_demo_dates (same signature; now keyed on the registry below instead of the user-editable metadata flag).
--
-- Why: the demo visitor holds a real Supabase session of ONE account shared by every visitor. RLS gives every signed-in user the right to
-- create projects of their own, edit their own profile and workspace, invite people to their own projects (-> invitation e-mails from
-- ClearSpace's domain), store dashboard layouts, etc. For the shared demo account each of these is a write other visitors see or an abuse
-- channel. MicroCRM v1.2.0 solves it with a banned identity and an HMAC cookie; ClearSpace keeps its session-based team model, so the
-- refusal lives where every write path meets: the tables.
--
--   demo_accounts                 registry of demo identities (no client access). Filled ONLY by register_demo_account(server secret),
--                                 which /api/demo/enter calls right after signing the visitor in (fail closed: no registration, no session).
--   is_demo_account()             true for the caller when it is a registered demo identity (auth.uid()).
--   zz_demo_readonly              BEFORE INSERT/UPDATE/DELETE statement trigger on EVERY public table (except the two server-only demo
--                                 tables): a write by a demo identity is refused with 42501 -- direct PostgREST writes, RPCs (also
--                                 SECURITY DEFINER ones: auth.uid() is still the caller), server routes using the caller's JWT, ledger
--                                 reservations for paid AI / transcription. System work runs without a demo uid and is unaffected:
--                                 refresh_demo_dates() clears the JWT claims for its shift (auth.uid() = NULL), service jobs have none.
--   storage.objects               restrictive policies: no upload / change / delete by a demo identity.
--   auth.users / auth.mfa_factors best effort (hosted Supabase may refuse triggers in the auth schema; the migration then only NOTICEs):
--                                 a demo identity cannot change its e-mail, phone, password or user metadata, nor enrol an MFA factor.
--                                 An operator changes them with SET LOCAL clearspace.demo_admin = 'on' in the same transaction.
--   New tables: the SQL suite 93 fails when a public table lacks zz_demo_readonly (a later migration must call demo_guard_all_tables()).
-- Rollback: supabase/rollback/20261210002600_run02_demo_readonly.down.sql
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261209002500_run02_demo_dates') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261209002500_run02_demo_dates first. Nothing was changed.';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.demo_accounts (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.demo_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_accounts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.demo_accounts TO service_role;

CREATE OR REPLACE FUNCTION public.is_demo_account()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_demo_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_demo_account() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.demo_readonly_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF public.is_demo_account() THEN
        RAISE EXCEPTION 'Ukázkový účet je jen ke čtení.' USING ERRCODE = '42501', HINT = 'demo_readonly';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.demo_readonly_guard() FROM PUBLIC, anon, authenticated;

-- (re)attaches the guard to every public table that lacks it; later migrations call it after creating tables
CREATE OR REPLACE FUNCTION public.demo_guard_all_tables()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    t TEXT;
    n INTEGER := 0;
BEGIN
    FOR t IN
        SELECT c.relname FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
         WHERE s.nspname = 'public' AND c.relkind IN ('r', 'p')
           AND c.relname NOT IN ('demo_accounts', 'demo_date_anchors')
           AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'zz_demo_readonly')
    LOOP
        EXECUTE format('CREATE TRIGGER zz_demo_readonly BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.demo_readonly_guard()', t);
        n := n + 1;
    END LOOP;
    RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.demo_guard_all_tables() FROM PUBLIC, anon, authenticated;
SELECT public.demo_guard_all_tables();

-- server-only registration (AI server secret), called by /api/demo/enter right after the visitor's sign-in
CREATE OR REPLACE FUNCTION public.register_demo_account(p_server_secret TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Registrovat lze jen přihlášený účet.' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.demo_accounts (user_id) VALUES (auth.uid()) ON CONFLICT (user_id) DO NOTHING;
    RETURN TRUE;
END $$;
REVOKE ALL ON FUNCTION public.register_demo_account(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_demo_account(TEXT) TO authenticated;

-- storage: restrictive policies (combine with AND with every existing permissive policy)
DO $$
BEGIN
    IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
    DROP POLICY IF EXISTS "Demo account cannot upload" ON storage.objects;
    CREATE POLICY "Demo account cannot upload" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.is_demo_account());
    DROP POLICY IF EXISTS "Demo account cannot change files" ON storage.objects;
    CREATE POLICY "Demo account cannot change files" ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT public.is_demo_account()) WITH CHECK (NOT public.is_demo_account());
    DROP POLICY IF EXISTS "Demo account cannot delete files" ON storage.objects;
    CREATE POLICY "Demo account cannot delete files" ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT public.is_demo_account());
END $$;

-- auth: credentials, e-mail, metadata and MFA of a registered demo identity are frozen (best effort, see header)
CREATE OR REPLACE FUNCTION public.demo_auth_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF current_setting('clearspace.demo_admin', true) = 'on' THEN
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'users' THEN
        -- compared through jsonb so the guard does not depend on the Auth schema version (a missing column = NULL on both sides)
        IF EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = OLD.id)
           AND EXISTS (SELECT 1 FROM unnest(ARRAY['email', 'phone', 'encrypted_password', 'raw_user_meta_data', 'email_change', 'phone_change']) AS k
                        WHERE to_jsonb(NEW) -> k IS DISTINCT FROM to_jsonb(OLD) -> k) THEN
            RAISE EXCEPTION 'Údaje ukázkového účtu nelze měnit.' USING ERRCODE = '42501';
        END IF;
    ELSIF EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = NEW.user_id) THEN
        RAISE EXCEPTION 'Ukázkový účet nemůže zapnout dvoufázové ověření.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.demo_auth_guard() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    BEGIN
        DROP TRIGGER IF EXISTS zz_demo_auth_guard ON auth.users;
        CREATE TRIGGER zz_demo_auth_guard BEFORE UPDATE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.demo_auth_guard();
    EXCEPTION WHEN insufficient_privilege OR undefined_column THEN
        RAISE NOTICE 'demo auth guard on auth.users NOT installed (%). Enable "Secure password change" and keep "Secure email change" in Supabase Auth instead.', SQLERRM;
    END;
    IF to_regclass('auth.mfa_factors') IS NOT NULL THEN
        BEGIN
            DROP TRIGGER IF EXISTS zz_demo_auth_guard ON auth.mfa_factors;
            CREATE TRIGGER zz_demo_auth_guard BEFORE INSERT ON auth.mfa_factors FOR EACH ROW EXECUTE FUNCTION public.demo_auth_guard();
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'demo MFA guard on auth.mfa_factors NOT installed (%).', SQLERRM;
        END;
    END IF;
END $$;

-- refresh_demo_dates: same behaviour (designated projects only, see 2500), but only for a REGISTERED demo identity (not the metadata flag)
CREATE OR REPLACE FUNCTION public.refresh_demo_dates(p_server_secret TEXT)
RETURNS INTEGER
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
    IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = v_uid) THEN
        RAISE EXCEPTION 'Posun dat je vyhrazen ukázkovému účtu.' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(array_agg(DISTINCT p.id ORDER BY p.id), '{}') INTO v_ids
      FROM public.projects p
      JOIN public.project_members pm ON pm.project_id = p.id AND pm.project_role = 'viewer'
      JOIN public.workspace_members wm ON wm.id = pm.member_id AND wm.profile_id = v_uid
     WHERE p.user_id IS DISTINCT FROM v_uid
       AND EXISTS (SELECT 1 FROM public.demo_date_anchors a WHERE a.project_id = p.id)   -- EXPLICITLY designated by an operator, never automatic
       AND NOT EXISTS (SELECT 1 FROM public.project_members x JOIN public.workspace_members y ON y.id = x.member_id
                        WHERE x.project_id = p.id AND y.profile_id = v_uid AND x.project_role <> 'viewer');
    IF cardinality(v_ids) = 0 THEN RETURN 0; END IF;
    PERFORM 1 FROM public.demo_date_anchors a WHERE a.project_id = ANY (v_ids) ORDER BY a.project_id FOR UPDATE;
    SELECT min(a.anchored_on) INTO v_anchor FROM public.demo_date_anchors a WHERE a.project_id = ANY (v_ids);
    v_delta := v_today - v_anchor;
    IF v_delta <= 0 THEN RETURN 0; END IF;
    -- system change window: no demo uid inside (event triggers AND the demo read-only guard see a system write)
    v_claims := current_setting('request.jwt.claims', true);
    v_sub := current_setting('request.jwt.claim.sub', true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET CONSTRAINTS ALL IMMEDIATE;
    UPDATE public.cards c SET due_date = to_char(c.due_date::date + (v_today - a.anchored_on), 'YYYY-MM-DD'),
           updated_at = c.updated_at + make_interval(days => v_today - a.anchored_on)
      FROM public.demo_date_anchors a
     WHERE a.project_id = c.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today
       AND c.due_date ~ '^\d{4}-\d{2}-\d{2}$';
    UPDATE public.meetings m SET occurred_at = m.occurred_at + make_interval(days => v_today - a.anchored_on),
           ends_at = m.ends_at + make_interval(days => v_today - a.anchored_on)   -- meetings_ends_at_check: the end moves with the start
      FROM public.demo_date_anchors a WHERE a.project_id = m.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    UPDATE public.intelligence_items i SET due_date = i.due_date + (v_today - a.anchored_on)
      FROM public.demo_date_anchors a WHERE a.project_id = i.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today AND i.due_date IS NOT NULL
       AND i.review_state IN ('proposed', 'accepted');
    UPDATE public.activity_logs l SET created_at = l.created_at + make_interval(days => v_today - a.anchored_on)
      FROM public.demo_date_anchors a WHERE a.project_id = l.project_id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    UPDATE public.task_comments t SET created_at = t.created_at + make_interval(days => v_today - a.anchored_on)
      FROM public.cards c JOIN public.demo_date_anchors a ON a.project_id = c.project_id
     WHERE t.card_id = c.id AND a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    UPDATE public.demo_date_anchors a SET shifted_days = a.shifted_days + (v_today - a.anchored_on), anchored_on = v_today, updated_at = now()
     WHERE a.project_id = ANY (v_ids) AND a.anchored_on < v_today;
    PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
    RETURN v_delta;
END $$;
REVOKE ALL ON FUNCTION public.refresh_demo_dates(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_demo_dates(TEXT) TO authenticated;

INSERT INTO public.clearspace_migrations (version) VALUES ('20261210002600_run02_demo_readonly') ON CONFLICT (version) DO NOTHING;
