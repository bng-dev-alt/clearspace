-- Test helpers (schema `test`): impersonation, assertions, user factory.
-- Applied to BOTH the plain-Postgres harness and the real local Supabase stack.
CREATE SCHEMA IF NOT EXISTS test;
GRANT USAGE ON SCHEMA test TO anon, authenticated;

-- Impersonation helpers (SET LOCAL => scoped to the transaction).
CREATE OR REPLACE FUNCTION test.act_as(p_uid uuid, p_email text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', p_uid, 'email', p_email, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  EXECUTE 'set local role authenticated';
END $$;
CREATE OR REPLACE FUNCTION test.act_as_anon() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'set local role anon';
END $$;
CREATE OR REPLACE FUNCTION test.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'reset role';
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;

CREATE OR REPLACE FUNCTION test.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'ASSERTION FAILED: %', p_msg; END IF;
  RAISE NOTICE 'ok - %', p_msg;
END $$;

-- Statement must fail. p_state = expected SQLSTATE (or NULL = any); p_like = optional message substring.
-- Runs in a sub-transaction so a failure does not poison the caller's transaction.
CREATE OR REPLACE FUNCTION test.throws(p_sql text, p_state text, p_msg text, p_like text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_state text; v_err text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    RAISE EXCEPTION 'ASSERTION FAILED: expected error but succeeded: %', p_msg;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_err = MESSAGE_TEXT;
    IF v_err LIKE 'ASSERTION FAILED:%' THEN RAISE; END IF;
    IF p_state IS NOT NULL AND v_state <> p_state THEN
      RAISE EXCEPTION 'ASSERTION FAILED: % -- expected SQLSTATE %, got % (%)', p_msg, p_state, v_state, v_err;
    END IF;
    IF p_like IS NOT NULL AND v_err NOT LIKE '%' || p_like || '%' THEN
      RAISE EXCEPTION 'ASSERTION FAILED: % -- message "%" lacks "%"', p_msg, v_err, p_like;
    END IF;
  END;
  RAISE NOTICE 'ok - %', p_msg;
END $$;

-- Scalar query helper (run as the CURRENT role, so RLS applies).
CREATE OR REPLACE FUNCTION test.scalar(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;

-- Create a confirmed user (as superuser; the signup trigger makes profile + owner member).
CREATE OR REPLACE FUNCTION test.mkuser(p_email text, p_confirmed boolean DEFAULT true) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  VALUES (v_id, p_email, CASE WHEN p_confirmed THEN now() END, jsonb_build_object('display_name', split_part(p_email,'@',1)));
  RETURN v_id;
END $$;
-- RUN 12B: the AI ledger / AI output RPCs are server-only (server_trust 'ai' or 'stt'). Tests act as that server with this secret,
-- which the helper registers on first use (the trust table exists only after the migrations).
CREATE OR REPLACE FUNCTION test.ai_secret() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF to_regclass('public.server_trust') IS NOT NULL THEN
    INSERT INTO public.server_trust (purpose, secret_sha256) VALUES ('ai', encode(sha256(convert_to(repeat('a', 40), 'UTF8')), 'hex'))
    ON CONFLICT (purpose) DO UPDATE SET secret_sha256 = EXCLUDED.secret_sha256;
  END IF;
  RETURN repeat('a', 40);
END $$;
-- Version-agnostic calls for suites that also run on databases WITHOUT 1900 (rollback / upgrade / hotfix scenarios): the server-only
-- signature when it exists, otherwise the original one. Executed as the CURRENT role (invoker), so RLS and grants apply as before.
CREATE OR REPLACE FUNCTION test.persist_meeting_run(p_meeting UUID, p_run JSONB, p_items JSONB, p_force BOOLEAN DEFAULT FALSE) RETURNS UUID
LANGUAGE plpgsql AS $$
BEGIN
  IF to_regprocedure('public.persist_meeting_run(text,uuid,jsonb,jsonb,boolean)') IS NOT NULL THEN
    RETURN public.persist_meeting_run(test.ai_secret(), p_meeting, p_run, p_items, p_force);
  END IF;
  RETURN public.persist_meeting_run(p_meeting, p_run, p_items, p_force);
END $$;
CREATE OR REPLACE FUNCTION test.persist_project_brief(p_project TEXT, p_run JSONB) RETURNS UUID
LANGUAGE plpgsql AS $$
BEGIN
  IF to_regprocedure('public.persist_project_brief(text,text,jsonb)') IS NOT NULL THEN
    RETURN public.persist_project_brief(test.ai_secret(), p_project, p_run);
  END IF;
  RETURN public.persist_project_brief(p_project, p_run);
END $$;
CREATE OR REPLACE FUNCTION test.ai_reserve(p_feature TEXT, p_project TEXT, p_tokens INTEGER, p_per_min INTEGER, p_global INTEGER, p_budget INTEGER)
RETURNS TABLE (allowed BOOLEAN, request_id UUID, reason TEXT) LANGUAGE plpgsql AS $$
BEGIN
  IF to_regprocedure('public.ai_reserve(text,text,text,integer,integer,integer,integer)') IS NOT NULL THEN
    RETURN QUERY SELECT * FROM public.ai_reserve(test.ai_secret(), p_feature, p_project, p_tokens, p_per_min, p_global, p_budget);
  ELSE
    RETURN QUERY SELECT * FROM public.ai_reserve(p_feature, p_project, p_tokens, p_per_min, p_global, p_budget);
  END IF;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA test TO anon, authenticated;
