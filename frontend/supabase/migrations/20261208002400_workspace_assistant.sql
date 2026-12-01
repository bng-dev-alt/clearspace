-- ============================================================
-- V1.2 WORKSPACE INTELLIGENCE (on top of 20261207002300_final_polish_user_state). Forward-only, idempotent, additive: one new table and
-- three functions. No existing table, policy or data changes.
--   assistant_messages (FP-11): the PRIVATE conversation of one person with the global read-only assistant. Why a new table: ai_outputs
--   holds one latest result per (person, project, feature, subject) and needs a project; a conversation spans several projects and has
--   many turns.
--   * Read: own rows only, and an answer only while the person is still a member of EVERY project it used (project_ids). An answer about
--     a project whose access was revoked disappears from the conversation (it is not exposed again).
--   * Write: only the server (AI server secret, like persist_ai_output) through persist_assistant_turn, tied to a succeeded ledger
--     request of the same person for feature 'workspace_assistant'; every project the answer used must be a current membership.
--   * Delete: clear_assistant_history (own rows, one conversation or all, including answers hidden by a revoked membership).
--   * Retention: rows older than 90 days and anything beyond the newest 400 rows of a person are removed on every write.
-- Rollback: supabase/rollback/20261208002400_workspace_assistant.down.sql (drops the table; saved conversations are lost, the previous
--   build never reads them).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261207002300_final_polish_user_state') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261207002300_final_polish_user_state first. Nothing was changed.';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.assistant_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    kind TEXT NOT NULL CHECK (kind IN ('question', 'deterministic', 'ai', 'clarify', 'limitation')),
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 8000),
    sources JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array' AND octet_length(sources::text) <= 65536),
    project_ids TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(project_ids) <= 200),
    ai_request_id UUID REFERENCES public.ai_requests(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_user ON public.assistant_messages (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_conversation ON public.assistant_messages (user_id, conversation_id, created_at);

-- true when the caller is a member of every listed project (an empty list = no project data was used)
CREATE OR REPLACE FUNCTION public.assistant_projects_readable(p_ids TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT coalesce(bool_and(public.is_project_member(p)), TRUE) FROM unnest(p_ids) AS p;
$$;
REVOKE ALL ON FUNCTION public.assistant_projects_readable(TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_projects_readable(TEXT[]) TO authenticated;

ALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.assistant_messages TO authenticated;
GRANT ALL ON public.assistant_messages TO service_role;
DROP POLICY IF EXISTS "Own assistant messages while projects are accessible" ON public.assistant_messages;
CREATE POLICY "Own assistant messages while projects are accessible" ON public.assistant_messages FOR SELECT TO authenticated
    USING (user_id = auth.uid() AND public.assistant_projects_readable(project_ids));

CREATE OR REPLACE FUNCTION public.persist_assistant_turn(
    p_server_secret TEXT, p_conversation_id UUID, p_question TEXT, p_answer TEXT, p_kind TEXT, p_sources JSONB,
    p_project_ids TEXT[], p_request_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_id UUID;
    v_pid TEXT;
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    IF v_uid IS NULL OR p_conversation_id IS NULL THEN
        RAISE EXCEPTION 'Konverzaci může uložit jen přihlášený uživatel.' USING ERRCODE = '42501';
    END IF;
    IF p_kind NOT IN ('deterministic', 'ai', 'clarify', 'limitation') THEN
        RAISE EXCEPTION 'Neplatný druh odpovědi.' USING ERRCODE = '22023';
    END IF;
    FOREACH v_pid IN ARRAY coalesce(p_project_ids, '{}') LOOP
        IF NOT public.is_project_member(v_pid) THEN
            RAISE EXCEPTION 'Odpověď smí vycházet jen z projektů, kde je uživatel členem.' USING ERRCODE = '42501';
        END IF;
    END LOOP;
    -- provenance: a succeeded ledger request of THIS person for the assistant, from the last 15 minutes
    IF NOT EXISTS (SELECT 1 FROM public.ai_requests r WHERE r.id = p_request_id AND r.user_id = v_uid AND r.feature = 'workspace_assistant'
                   AND r.status = 'succeeded' AND r.created_at > now() - interval '15 minutes') THEN
        RAISE EXCEPTION 'Odpověď nemá platný záznam v evidenci požadavků.' USING ERRCODE = '42501';
    END IF;
    -- one question + one answer per ledger request (a retried call cannot duplicate the turn)
    IF EXISTS (SELECT 1 FROM public.assistant_messages m WHERE m.ai_request_id = p_request_id) THEN
        RAISE EXCEPTION 'Tato odpověď už je uložená.' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.assistant_messages (user_id, conversation_id, role, kind, content, sources, project_ids, ai_request_id)
    VALUES (v_uid, p_conversation_id, 'user', 'question', p_question, '[]'::jsonb, '{}', NULL);
    INSERT INTO public.assistant_messages (user_id, conversation_id, role, kind, content, sources, project_ids, ai_request_id)
    VALUES (v_uid, p_conversation_id, 'assistant', p_kind, p_answer, coalesce(p_sources, '[]'::jsonb), coalesce(p_project_ids, '{}'), p_request_id)
    RETURNING id INTO v_id;
    -- bounded retention of this person's history
    DELETE FROM public.assistant_messages WHERE user_id = v_uid AND created_at < now() - interval '90 days';
    DELETE FROM public.assistant_messages WHERE id IN (
        SELECT id FROM public.assistant_messages WHERE user_id = v_uid ORDER BY created_at DESC OFFSET 400);
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.persist_assistant_turn(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, TEXT[], UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.persist_assistant_turn(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, TEXT[], UUID) TO authenticated;

-- the person's own history: one conversation, or everything (NULL); also removes answers hidden by a revoked membership
CREATE OR REPLACE FUNCTION public.clear_assistant_history(p_conversation_id UUID DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_n INTEGER;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Historii může smazat jen přihlášený uživatel.' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.assistant_messages
     WHERE user_id = auth.uid() AND (p_conversation_id IS NULL OR conversation_id = p_conversation_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.clear_assistant_history(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_assistant_history(UUID) TO authenticated;

INSERT INTO public.clearspace_migrations (version) VALUES ('20261208002400_workspace_assistant') ON CONFLICT (version) DO NOTHING;
