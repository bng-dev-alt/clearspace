-- ============================================================
-- FINAL POLISH (on top of 20261206002200_fp01_template_column_roles). Forward-only, idempotent, additive: two new tables, one RPC,
-- one trigger. No existing table, policy or data changes.
--   1. ai_outputs (FP-06.07): the LATEST successful, validated result of a durable AI analysis, PERSONAL to the person who generated it
--      (these results were only ever shown to that person; nothing becomes visible to the rest of the project). One row per
--      (user, project, feature, subject). Read: own rows, and only while still a member of the project. Write: only the AI gateway
--      through persist_ai_output (server secret, like persist_project_brief), tied to a succeeded ledger row of the same person, and
--      a result never replaces one from a LATER request (out-of-order completion). Project Brief and meeting analyses stay in
--      intelligence_runs (unchanged, not duplicated here).
--   2. dashboard_layouts (FP-06.04): per-user dashboard layout per project, plus one personal default (project_id NULL). Own rows only.
-- Rollback: supabase/rollback/20261207002300_final_polish_user_state.down.sql (drops both tables; saved results/layouts are lost,
--   the app falls back to "nothing saved" / the default layout).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261206002200_fp01_template_column_roles') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261206002200_fp01_template_column_roles first. Nothing was changed.';
    END IF;
END $$;

-- ---------- 1. ai_outputs ----------
CREATE TABLE IF NOT EXISTS public.ai_outputs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    feature TEXT NOT NULL CHECK (feature IN ('daily_brief', 'project_manager', 'capacity_planning', 'risk_analysis', 'improve')),
    subject TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),        -- '' = whole project; card id for task-level output
    output JSONB NOT NULL CHECK (jsonb_typeof(output) = 'object'),
    input_fingerprint TEXT NOT NULL CHECK (input_fingerprint ~ '^[0-9a-f]{64}$'),
    schema_version INTEGER NOT NULL DEFAULT 1,
    model TEXT CHECK (char_length(model) <= 100),
    ai_request_id UUID REFERENCES public.ai_requests(id) ON DELETE SET NULL,
    request_started_at TIMESTAMPTZ NOT NULL,
    generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ai_outputs_one_latest UNIQUE (user_id, project_id, feature, subject)
);
CREATE INDEX IF NOT EXISTS idx_ai_outputs_project ON public.ai_outputs (project_id);
ALTER TABLE public.ai_outputs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_outputs FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.ai_outputs TO authenticated;

DROP POLICY IF EXISTS "Own AI outputs while a member" ON public.ai_outputs;
CREATE POLICY "Own AI outputs while a member" ON public.ai_outputs FOR SELECT TO authenticated
    USING (user_id = auth.uid() AND public.is_project_member(project_id));
DROP POLICY IF EXISTS "Delete own AI outputs" ON public.ai_outputs;
CREATE POLICY "Delete own AI outputs" ON public.ai_outputs FOR DELETE TO authenticated
    USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.persist_ai_output(
    p_server_secret TEXT, p_project_id TEXT, p_feature TEXT, p_subject TEXT, p_output JSONB,
    p_input_fingerprint TEXT, p_schema_version INTEGER, p_model TEXT, p_request_id UUID
) RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_started TIMESTAMPTZ;
    v_at TIMESTAMPTZ;
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    IF v_uid IS NULL OR p_project_id IS NULL OR NOT public.is_project_member(p_project_id) THEN
        RAISE EXCEPTION 'Výstup AI může uložit jen člen projektu.' USING ERRCODE = '42501';
    END IF;
    IF p_output IS NULL OR octet_length(p_output::text) > 262144 THEN
        RAISE EXCEPTION 'Výstup AI je příliš velký.' USING ERRCODE = '22023';
    END IF;
    -- provenance: a succeeded ledger request of THIS person for THIS project and feature
    SELECT r.created_at INTO v_started FROM public.ai_requests r
     WHERE r.id = p_request_id AND r.user_id = v_uid AND r.project_id = p_project_id AND r.feature = p_feature AND r.status = 'succeeded';
    IF v_started IS NULL THEN
        RAISE EXCEPTION 'Výstup AI nemá platný záznam v evidenci požadavků.' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.ai_outputs AS o (user_id, project_id, feature, subject, output, input_fingerprint, schema_version, model, ai_request_id, request_started_at)
    VALUES (v_uid, p_project_id, p_feature, coalesce(p_subject, ''), p_output, p_input_fingerprint, coalesce(p_schema_version, 1), p_model, p_request_id, v_started)
    ON CONFLICT (user_id, project_id, feature, subject) DO UPDATE
       SET output = EXCLUDED.output, input_fingerprint = EXCLUDED.input_fingerprint, schema_version = EXCLUDED.schema_version,
           model = EXCLUDED.model, ai_request_id = EXCLUDED.ai_request_id, request_started_at = EXCLUDED.request_started_at, generated_at = now()
     WHERE o.request_started_at <= EXCLUDED.request_started_at      -- an older request finishing later never replaces a newer result
    RETURNING o.generated_at INTO v_at;
    RETURN v_at;   -- NULL = a newer result was already saved
END $$;
REVOKE ALL ON FUNCTION public.persist_ai_output(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, INTEGER, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.persist_ai_output(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, INTEGER, TEXT, UUID) TO authenticated;

-- a deleted task takes its saved task-level AI output with it
CREATE OR REPLACE FUNCTION public.ai_outputs_card_deleted() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    DELETE FROM public.ai_outputs WHERE feature = 'improve' AND subject = OLD.id;
    RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.ai_outputs_card_deleted() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS clearspace_ai_outputs_card_deleted ON public.cards;
CREATE TRIGGER clearspace_ai_outputs_card_deleted AFTER DELETE ON public.cards
    FOR EACH ROW EXECUTE FUNCTION public.ai_outputs_card_deleted();

-- ---------- 2. dashboard_layouts ----------
CREATE TABLE IF NOT EXISTS public.dashboard_layouts (
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES public.projects(id) ON DELETE CASCADE,       -- NULL = the person's default for all projects
    registry_version INTEGER NOT NULL CHECK (registry_version BETWEEN 1 AND 1000),
    layout JSONB NOT NULL CHECK (jsonb_typeof(layout) = 'array' AND jsonb_array_length(layout) <= 60 AND octet_length(layout::text) <= 16384),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT dashboard_layouts_one UNIQUE NULLS NOT DISTINCT (user_id, project_id)
);
ALTER TABLE public.dashboard_layouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dashboard_layouts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dashboard_layouts TO authenticated;
DROP POLICY IF EXISTS "Own dashboard layouts" ON public.dashboard_layouts;
CREATE POLICY "Own dashboard layouts" ON public.dashboard_layouts FOR ALL TO authenticated
    USING (user_id = auth.uid() AND (project_id IS NULL OR public.is_project_member(project_id)))
    WITH CHECK (user_id = auth.uid() AND (project_id IS NULL OR public.is_project_member(project_id)));

INSERT INTO public.clearspace_migrations (version) VALUES ('20261207002300_final_polish_user_state') ON CONFLICT (version) DO NOTHING;
