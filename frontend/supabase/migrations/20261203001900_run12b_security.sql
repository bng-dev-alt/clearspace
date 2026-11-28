-- ============================================================
-- RUN 12B: security remediation (on top of 20261202001800_meeting_intelligence_live). Forward-only, idempotent (CREATE OR REPLACE,
-- DROP ... IF EXISTS), no data is changed or deleted, no extension, nothing scheduled.
--   1. Columns keep their project (no client re-parenting; cards.project_id stays consistent with its column).
--   2. AI ledger (ai_reserve / ai_complete) and AI output persistence (persist_project_brief / persist_meeting_run) are server-only:
--      new signatures take the server secret first (server_trust 'ai', or the existing 'stt' secret of the same server); the old
--      client-callable signatures are no longer executable by `authenticated`. Briefs/runs need an EDITOR (viewers stay read-only).
--   3. Live transcription: a reported duration below the server's elapsed time is not believed; the part of a reservation that the
--      provider could still stream after an early close stays counted against the daily budgets until its window ends; at most
--      a bounded number of segment starts per 24 h.
--   4. Abuse bounds: a self-attested card event is recorded at most once per card and type; assignees must belong to the card's
--      project (owner's workspace or project roster); meeting-audio uploads at most 20 objects per account per 24 h.
--   5. Invitations: only the workspace owner or a manager of THAT project may cancel/replace a pending invitation, an admin
--      invitation only the owner; at most 20 pending invitations per non-owner inviter.
--   6. Communication Hub: linking a Slack channel needs the verified Slack identity of the ClearSpace manager who issued the code;
--      an already linked chat account is never silently re-bound to another ClearSpace account; the resolver returns the creator
--      of a destination (the app applies the pilot list to inbound traffic).
-- Rollback: supabase/rollback/20261203001900_run12b_security.down.sql (restores the 1800 behaviour; only together with the RUN 11 app).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261202001800_meeting_intelligence_live') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261202001800_meeting_intelligence_live first. Nothing was changed.';
    END IF;
END $$;

-- ------------------------------------------------------------
-- 1. S-01: a column never changes its project (any caller; there is no legitimate path that needs it)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.columns_project_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
        RAISE EXCEPTION 'Sloupec nelze přesunout do jiného projektu.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.columns_project_immutable() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a_columns_project_immutable ON public.columns;
CREATE TRIGGER a_columns_project_immutable BEFORE UPDATE OF project_id ON public.columns
    FOR EACH ROW EXECUTE FUNCTION public.columns_project_immutable();

-- ------------------------------------------------------------
-- 2. S-02 / S-03: server-only AI ledger and AI output persistence
-- ------------------------------------------------------------
-- The AI routes run on the same server as transcription: they prove it with AI_SERVER_SECRET (server_trust 'ai') or, if that
-- is not configured, with the STT server secret (server_trust 'stt'). Only hashes live in the database.
CREATE OR REPLACE FUNCTION public.require_ai_server_secret(p_secret TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF p_secret IS NULL OR char_length(p_secret) < 32 OR NOT EXISTS (
        SELECT 1 FROM public.server_trust t
         WHERE t.purpose IN ('ai', 'stt') AND t.secret_sha256 = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')) THEN
        RAISE EXCEPTION 'Tato operace je vyhrazena serveru.' USING ERRCODE = '42501';
    END IF;
END $$;
REVOKE ALL ON FUNCTION public.require_ai_server_secret(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ai_reserve(
    p_server_secret TEXT,
    p_feature TEXT,
    p_project_id TEXT,
    p_reserved_tokens INTEGER,
    p_limit_per_minute INTEGER,
    p_global_limit_per_minute INTEGER,
    p_daily_token_budget INTEGER
)
RETURNS TABLE (allowed BOOLEAN, request_id UUID, reason TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    RETURN QUERY SELECT r.allowed, r.request_id, r.reason
      FROM public.ai_reserve(p_feature, p_project_id, p_reserved_tokens, p_limit_per_minute, p_global_limit_per_minute, p_daily_token_budget) r;
END $$;

CREATE OR REPLACE FUNCTION public.ai_complete(
    p_server_secret TEXT,
    p_request_id UUID,
    p_status TEXT,
    p_model TEXT,
    p_prompt_tokens INTEGER,
    p_completion_tokens INTEGER,
    p_error_code TEXT,
    p_duration_ms INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    PERFORM public.ai_complete(p_request_id, p_status, p_model, p_prompt_tokens, p_completion_tokens, p_error_code, p_duration_ms);
END $$;

CREATE OR REPLACE FUNCTION public.persist_project_brief(p_server_secret TEXT, p_project_id TEXT, p_run JSONB)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    IF p_project_id IS NULL OR NOT public.can_edit_project(p_project_id) THEN
        RAISE EXCEPTION 'Brief projektu může vytvořit jen člen projektu s právem úprav.' USING ERRCODE = '42501';
    END IF;
    IF p_run IS NOT NULL AND octet_length(p_run::text) > 262144 THEN
        RAISE EXCEPTION 'Výstup AI je příliš velký.' USING ERRCODE = '22023';
    END IF;
    RETURN public.persist_project_brief(p_project_id, p_run);
END $$;

CREATE OR REPLACE FUNCTION public.persist_meeting_run(p_server_secret TEXT, p_meeting_id UUID, p_run JSONB, p_items JSONB, p_force BOOLEAN DEFAULT FALSE)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_project TEXT;
BEGIN
    PERFORM public.require_ai_server_secret(p_server_secret);
    SELECT m.project_id INTO v_project FROM public.meetings m WHERE m.id = p_meeting_id;
    IF v_project IS NULL OR NOT public.can_edit_project(v_project) THEN
        RAISE EXCEPTION 'Analýzu porady může uložit jen člen projektu s právem úprav.' USING ERRCODE = '42501';
    END IF;
    IF octet_length(coalesce(p_run::text, '')) + octet_length(coalesce(p_items::text, '')) > 1048576 THEN
        RAISE EXCEPTION 'Výstup AI je příliš velký.' USING ERRCODE = '22023';
    END IF;
    RETURN public.persist_meeting_run(p_meeting_id, p_run, p_items, p_force);
END $$;

-- the old client-callable signatures stay as the internal implementation, callable only through the wrappers above
REVOKE ALL ON FUNCTION public.ai_reserve(TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_complete(UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.persist_project_brief(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.persist_meeting_run(UUID, JSONB, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_reserve(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ai_complete(TEXT, UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.persist_project_brief(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.persist_meeting_run(TEXT, UUID, JSONB, JSONB, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_reserve(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_complete(TEXT, UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.persist_project_brief(TEXT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.persist_meeting_run(TEXT, UUID, JSONB, JSONB, BOOLEAN) TO authenticated;

-- ------------------------------------------------------------
-- 3. S-04: live transcription accounting
-- ------------------------------------------------------------
-- Charged duration = min(reservation, max(server elapsed time, reported time clipped to elapsed + 15 s)); no report = reservation.
-- The browser holds the provider stream: what it may still stream after an early close (reservation - charged, until
-- started_at + reservation + 2 min) is HELD against the daily budgets in stt_live_reserve below.
CREATE OR REPLACE FUNCTION public.meeting_live_settle(p_meeting UUID, p_segment INTEGER, p_audio_ms INTEGER, p_reason TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    s public.meeting_live_segments%ROWTYPE;
    v_wall BIGINT;
    v_ms INTEGER;
    v_cost NUMERIC(10, 4);
BEGIN
    SELECT * INTO s FROM public.meeting_live_segments WHERE meeting_id = p_meeting AND segment = p_segment FOR UPDATE;
    IF NOT FOUND OR s.state <> 'open' THEN RETURN coalesce(s.audio_ms, 0); END IF;
    v_wall := greatest(0, (extract(epoch FROM (now() - s.started_at)) * 1000)::bigint);
    v_ms := CASE WHEN p_audio_ms IS NULL THEN s.reserved_ms
                 ELSE least(s.reserved_ms::bigint, greatest(v_wall, least(greatest(0, p_audio_ms)::bigint, v_wall + 15000)))::integer END;
    v_cost := round(v_ms::numeric / 3600000.0 * 0.12, 4); -- real-time list price US$0.12 per audio hour (verified 2026-11-28)
    UPDATE public.meeting_live_segments
       SET state = CASE WHEN p_reason = 'abandoned' THEN 'abandoned' ELSE 'closed' END, close_reason = p_reason,
           audio_ms = v_ms, ended_at = now()
     WHERE meeting_id = p_meeting AND segment = p_segment;
    UPDATE public.ai_requests
       SET status = 'succeeded', audio_ms = v_ms, cost_usd = v_cost, completed_at = now(),
           billing_state = 'estimated', model = coalesce(model, 'stt-rt')
     WHERE id = s.request_id AND status = 'reserved';
    UPDATE public.meetings SET live_ms = live_ms + v_ms,
           live_state = CASE WHEN live_state = 'live' THEN (CASE WHEN p_reason = 'paused' THEN 'paused' ELSE 'stopped' END) ELSE live_state END
     WHERE id = p_meeting;
    RETURN v_ms;
END $$;
REVOKE ALL ON FUNCTION public.meeting_live_settle(UUID, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;

-- Still-open provider windows of CLOSED segments: the part that was not charged but could still be streamed.
CREATE OR REPLACE FUNCTION public.meeting_live_held_ms(p_user UUID)
RETURNS BIGINT
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT coalesce(sum(greatest(0, s.reserved_ms - coalesce(s.audio_ms, 0))), 0)::bigint
      FROM public.meeting_live_segments s
     WHERE s.state = 'closed' AND (p_user IS NULL OR s.user_id = p_user)
       AND s.started_at + make_interval(secs => s.reserved_ms / 1000.0 + 120) > now();
$$;
REVOKE ALL ON FUNCTION public.meeting_live_held_ms(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.stt_live_reserve(
    p_server_secret TEXT, p_meeting UUID, p_reserve_ms INTEGER, p_user_daily_ms BIGINT, p_global_daily_ms BIGINT)
RETURNS TABLE (outcome TEXT, segment INTEGER, offset_ms BIGINT, reserved_ms INTEGER, request_id UUID, project_id TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_m public.meetings%ROWTYPE;
    v_lim JSONB := public.intelligence_limits();
    v_max BIGINT := (v_lim ->> 'max_audio_ms')::bigint;
    v_used_user BIGINT;
    v_used_global BIGINT;
    v_ms INTEGER;
    v_id UUID;
    v_seg INTEGER;
    v_starts INTEGER;
BEGIN
    PERFORM public.require_server_secret('stt', p_server_secret);
    v_m := public.lock_meeting_for_member(p_meeting);
    IF p_reserve_ms IS NULL OR p_reserve_ms NOT BETWEEN 60000 AND 7200000
       OR p_user_daily_ms IS NULL OR p_user_daily_ms < 1 OR p_global_daily_ms IS NULL OR p_global_daily_ms < 1 THEN
        RAISE EXCEPTION 'Neplatné parametry rezervace přepisu.' USING ERRCODE = '22023';
    END IF;
    IF v_m.source_kind <> 'audio' THEN
        RAISE EXCEPTION 'Živý přepis lze spustit jen u porady se zvukem.' USING ERRCODE = '22023';
    END IF;
    PERFORM public.meeting_live_reap(p_meeting);
    SELECT * INTO v_m FROM public.meetings WHERE id = p_meeting;
    IF NOT public.meeting_is_organizer(v_m) THEN
        RETURN QUERY SELECT 'not_organizer'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    IF v_m.consent_at IS NULL THEN
        RETURN QUERY SELECT 'no_consent'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    IF v_m.live_state = 'finalized' OR v_m.stt_state IN ('completed', 'submitting', 'transcribing', 'unknown') OR v_m.current_revision IS NOT NULL THEN
        RETURN QUERY SELECT 'finalized'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM public.meeting_live_segments s WHERE s.meeting_id = p_meeting AND s.state = 'open') THEN
        RETURN QUERY SELECT 'already_live'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    v_ms := least(p_reserve_ms, v_max - v_m.live_ms)::integer;
    IF v_m.live_segments >= 40 OR v_ms < 60000 THEN
        RETURN QUERY SELECT 'limit'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;

    -- same locks and the same 24 h window as stt_reserve: async and live share ONE audio budget
    PERFORM pg_advisory_xact_lock(hashtextextended('stt_reserve:user:' || v_uid::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('stt_reserve:global', 0));
    -- RUN 12B: bounded number of segment starts per account and 24 h (each start may open one provider stream)
    SELECT count(*) INTO v_starts FROM public.meeting_live_segments s WHERE s.user_id = v_uid AND s.started_at > now() - interval '24 hours';
    IF v_starts >= least(500, greatest(20, ceil(p_user_daily_ms::numeric / p_reserve_ms) * 3)) THEN
        RETURN QUERY SELECT 'rate_limited'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    SELECT coalesce(sum(r.audio_ms), 0) INTO v_used_user FROM public.ai_requests r
     WHERE r.user_id = v_uid AND r.feature = 'meeting-transcribe' AND r.billing_state <> 'not_billed' AND r.created_at > now() - interval '24 hours';
    v_used_user := v_used_user + public.meeting_live_held_ms(v_uid);
    v_ms := least(v_ms, p_user_daily_ms - v_used_user);
    IF v_ms < 60000 THEN
        RETURN QUERY SELECT 'budget_exceeded'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    SELECT coalesce(sum(r.audio_ms), 0) INTO v_used_global FROM public.ai_requests r
     WHERE r.feature = 'meeting-transcribe' AND r.billing_state <> 'not_billed' AND r.created_at > now() - interval '24 hours';
    v_used_global := v_used_global + public.meeting_live_held_ms(NULL);
    v_ms := least(v_ms, p_global_daily_ms - v_used_global);
    IF v_ms < 60000 THEN
        RETURN QUERY SELECT 'global_budget_exceeded'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;

    INSERT INTO public.ai_requests (user_id, project_id, feature, status, reserved_tokens, provider, audio_ms, billing_state)
    VALUES (v_uid, v_m.project_id, 'meeting-transcribe', 'reserved', 0, 'soniox', v_ms, 'reserved')
    RETURNING public.ai_requests.id INTO v_id;
    v_seg := v_m.live_segments + 1;
    INSERT INTO public.meeting_live_segments (meeting_id, project_id, segment, user_id, request_id, reserved_ms, offset_ms)
    VALUES (p_meeting, v_m.project_id, v_seg, v_uid, v_id, v_ms, v_m.live_ms);
    UPDATE public.meetings SET live_segments = v_seg, live_state = 'live' WHERE id = p_meeting;
    RETURN QUERY SELECT 'started'::TEXT, v_seg, v_m.live_ms, v_ms, v_id, v_m.project_id;
END $$;

-- The key could not be minted: release the booking -- only the account that booked the segment (RUN 12B: owner check added).
CREATE OR REPLACE FUNCTION public.stt_live_release(p_server_secret TEXT, p_meeting UUID, p_segment INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE s public.meeting_live_segments%ROWTYPE;
BEGIN
    PERFORM public.require_server_secret('stt', p_server_secret);
    PERFORM public.lock_meeting_for_member(p_meeting);
    SELECT * INTO s FROM public.meeting_live_segments
     WHERE meeting_id = p_meeting AND segment = p_segment AND state = 'open' AND user_id = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    UPDATE public.ai_requests SET status = 'failed', error_code = 'not_created', completed_at = now(), audio_ms = 0, cost_usd = 0,
           billing_state = 'not_billed' WHERE id = s.request_id AND status = 'reserved';
    DELETE FROM public.meeting_live_segments WHERE meeting_id = p_meeting AND segment = p_segment;
    UPDATE public.meetings SET live_segments = live_segments - 1,
           live_state = CASE WHEN live_ms > 0 THEN 'paused' ELSE 'idle' END
     WHERE id = p_meeting AND live_segments = p_segment;
END $$;
REVOKE ALL ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.stt_live_release(TEXT, UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.stt_live_release(TEXT, UUID, INTEGER) TO authenticated;

-- ------------------------------------------------------------
-- 4. Abuse bounds
-- ------------------------------------------------------------
-- N-04: the narrow self-attested path (definer RPCs of Intelligence, legacy clients) records a card event at most once per card and type;
-- a repeat is dropped silently (no error: an RPC inserting it in the same transaction must not fail).
CREATE OR REPLACE FUNCTION public.collab_client_event_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF current_setting('clearspace.trusted_emit', true) = 'on' OR auth.uid() IS NULL THEN RETURN NEW; END IF;
    IF auth.uid() IS NULL OR NEW.action_type NOT IN ('card_created', 'card_archived') OR NEW.card_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.cards c WHERE c.id = NEW.card_id AND c.project_id = NEW.project_id)
       OR coalesce(public.project_role_of(NEW.project_id, auth.uid()), 'viewer') = 'viewer' THEN
        RAISE EXCEPTION 'Události projektu zapisuje server.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.activity_logs a WHERE a.card_id = NEW.card_id AND a.action_type = NEW.action_type) THEN
        RETURN NULL;
    END IF;
    NEW.actor_id := auth.uid();
    NEW.actor_name := left(public.collab_actor_name(NEW.project_id, auth.uid()), 200);
    NEW.workspace_id := (SELECT p.user_id FROM public.projects p WHERE p.id = NEW.project_id);
    NEW.entity_type := 'task';
    NEW.entity_id := NEW.card_id;
    NEW.source := 'client';
    NEW.schema_version := 1;
    NEW.correlation_id := NULL;
    NEW.idempotency_key := NULL;
    NEW.created_at := now();
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collab_client_event_rules() FROM PUBLIC, anon, authenticated;

-- N-05: an assignee is a member of the project owner's workspace or of the project roster (no foreign workspace members).
CREATE OR REPLACE FUNCTION public.card_assignee_member_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.cards k
          JOIN public.projects p ON p.id = k.project_id
          JOIN public.workspace_members wm ON wm.id = NEW.member_id
         WHERE k.id = NEW.card_id
           AND (wm.owner_id = p.user_id
                OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = k.project_id AND pm.member_id = NEW.member_id))) THEN
        RAISE EXCEPTION 'Řešitel nepatří do tohoto projektu.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.card_assignee_member_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a_card_assignee_member_guard ON public.card_assignees;
CREATE TRIGGER a_card_assignee_member_guard BEFORE INSERT OR UPDATE OF member_id, card_id ON public.card_assignees
    FOR EACH ROW EXECUTE FUNCTION public.card_assignee_member_guard();

-- Meeting audio: at most 20 objects per account and 24 h (4 per meeting stays). Counted under the caller's RLS.
CREATE OR REPLACE FUNCTION public.meeting_audio_uploads_24h()
RETURNS INTEGER
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
    SELECT count(*)::integer FROM storage.objects o
     WHERE o.bucket_id = 'meeting-audio' AND o.owner = auth.uid() AND o.created_at > now() - interval '24 hours';
$$;
REVOKE ALL ON FUNCTION public.meeting_audio_uploads_24h() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.meeting_audio_uploads_24h() TO authenticated;
DROP POLICY IF EXISTS "meeting_audio_insert" ON storage.objects;
CREATE POLICY "meeting_audio_insert" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'meeting-audio' AND public.can_access_meeting_audio(name, TRUE)
                AND public.meeting_audio_object_count(name) < (public.intelligence_limits() ->> 'stt_max_objects_per_meeting')::integer
                AND public.meeting_audio_uploads_24h() < 20);

-- ------------------------------------------------------------
-- 5. N-06: authority over pending invitations of the workspace
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.collab_invitation_authority()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_uid UUID := auth.uid();
BEGIN
    IF v_uid IS NULL OR v_uid = OLD.workspace_id THEN RETURN NEW; END IF;   -- server tooling and the workspace owner
    IF OLD.status = 'pending' AND NEW.status = 'rejected' THEN
        IF OLD.project_id IS NULL OR NOT public.can_manage_project(OLD.project_id)
           OR (OLD.project_role = 'admin' AND coalesce(public.project_role(OLD.project_id), '') <> 'owner') THEN
            RAISE EXCEPTION 'Na tuto adresu už čeká pozvánka, kterou může zrušit nebo nahradit jen vlastník.' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collab_invitation_authority() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a_collab_invitation_authority ON public.invitations;
CREATE TRIGGER a_collab_invitation_authority BEFORE UPDATE OF status ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.collab_invitation_authority();

CREATE OR REPLACE FUNCTION public.collab_invitation_pending_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.status = 'pending' AND NEW.invited_by IS NOT NULL AND NEW.invited_by IS DISTINCT FROM NEW.workspace_id
       AND (SELECT count(*) FROM public.invitations i
             WHERE i.workspace_id = NEW.workspace_id AND i.invited_by = NEW.invited_by AND i.status = 'pending') >= 20 THEN
        RAISE EXCEPTION 'Máte příliš mnoho nevyřízených pozvánek. Zrušte některé, nebo počkejte na přijetí.' USING ERRCODE = 'PT429';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collab_invitation_pending_cap() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a_collab_invitation_pending_cap ON public.invitations;
CREATE TRIGGER a_collab_invitation_pending_cap BEFORE INSERT ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.collab_invitation_pending_cap();

-- ------------------------------------------------------------
-- 6. Communication Hub (D3, N-02, pilot on inbound traffic)
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.hub_svc_link_destination(text, uuid, text, text, text, text, text, text, uuid, text);
CREATE OR REPLACE FUNCTION public.hub_svc_link_destination(p_server_secret TEXT, p_id UUID, p_code_hash TEXT, p_provider TEXT, p_ext_key TEXT, p_ext_ref_enc TEXT,
                                                           p_label TEXT, p_kind TEXT, p_installation UUID, p_linked_by TEXT DEFAULT NULL, p_ext_user TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    c public.hub_link_codes%ROWTYPE;
    v_existing public.hub_destinations%ROWTYPE;
    v_id UUID;
    v_ident UUID;
BEGIN
    PERFORM public.hub_require_service(p_server_secret);
    PERFORM pg_advisory_xact_lock(hashtextextended('hub_link:' || p_provider || ':' || p_ext_key, 0));
    -- RUN 12B (D3): a Slack channel is linked only by the VERIFIED Slack identity of the ClearSpace manager who issued the code
    IF p_provider = 'slack' THEN
        SELECT * INTO c FROM public.hub_link_codes x WHERE x.code_hash = p_code_hash AND x.purpose = 'destination' AND x.provider = p_provider
           AND x.consumed_at IS NULL AND x.expires_at > now() FOR UPDATE;
        IF FOUND THEN
            IF p_ext_user IS NULL OR p_ext_user !~ '^[0-9a-f]{64}$' THEN
                RETURN jsonb_build_object('ok', false, 'reason', 'identity_required');
            END IF;
            SELECT i.user_id INTO v_ident FROM public.hub_identities i WHERE i.provider = 'slack' AND i.ext_user_hmac = p_ext_user;
            IF v_ident IS NULL THEN
                RETURN jsonb_build_object('ok', false, 'reason', 'identity_required');      -- the code stays valid for its issuer
            END IF;
            IF v_ident <> c.created_by THEN
                -- somebody else typed the code: burn it, nobody in this channel can reuse it
                UPDATE public.hub_link_codes SET consumed_at = now(), expires_at = least(expires_at, now())
                 WHERE code_hash = c.code_hash AND purpose = 'destination' AND provider = p_provider AND consumed_at IS NULL;
                RETURN jsonb_build_object('ok', false, 'reason', 'not_code_owner');
            END IF;
        END IF;
    END IF;
    UPDATE public.hub_link_codes x SET consumed_at = now()
     WHERE x.code_hash = p_code_hash AND x.purpose = 'destination' AND x.provider = p_provider AND x.consumed_at IS NULL AND x.expires_at > now()
    RETURNING * INTO c;
    IF NOT FOUND THEN
        SELECT * INTO c FROM public.hub_link_codes x WHERE x.code_hash = p_code_hash AND x.purpose = 'destination' AND x.provider = p_provider
           AND x.consumed_at > now() - interval '15 minutes';
        IF FOUND THEN
            SELECT * INTO v_existing FROM public.hub_destinations d WHERE d.provider = p_provider AND d.ext_key_hmac = p_ext_key AND d.project_id = c.project_id
               AND d.created_at >= c.consumed_at - interval '5 seconds';
            IF FOUND THEN
                RETURN jsonb_build_object('ok', true, 'replay', true, 'destinationId', v_existing.id, 'projectName', (SELECT p.name FROM public.projects p WHERE p.id = c.project_id));
            END IF;
        END IF;
        RETURN jsonb_build_object('ok', false, 'reason', 'code_invalid');
    END IF;
    IF coalesce(public.project_role_of(c.project_id, c.created_by), '') NOT IN ('owner', 'admin') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'issuer_not_manager');
    END IF;
    SELECT * INTO v_existing FROM public.hub_destinations d WHERE d.provider = p_provider AND d.ext_key_hmac = p_ext_key;
    IF FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', CASE WHEN v_existing.project_id = c.project_id THEN 'already_linked_here' ELSE 'linked_elsewhere' END);
    END IF;
    INSERT INTO public.hub_destinations (project_id, provider, installation_id, ext_key_hmac, ext_ref_enc, label, kind, created_by, id, linked_by_label)
    VALUES (c.project_id, p_provider, p_installation, p_ext_key, p_ext_ref_enc, p_label, p_kind, c.created_by, p_id, left(nullif(trim(p_linked_by), ''), 200))
    RETURNING id INTO v_id;
    PERFORM public.hub_audit_add(c.project_id, v_id, NULL, 'service', 'destination_linked', 'provider=' || p_provider);
    RETURN jsonb_build_object('ok', true, 'destinationId', v_id, 'projectName', (SELECT p.name FROM public.projects p WHERE p.id = c.project_id));
END $$;

-- N-02: a chat account already linked to ANOTHER ClearSpace account is never silently re-bound (unlink there first).
CREATE OR REPLACE FUNCTION public.hub_svc_identity_complete(p_server_secret TEXT, p_code_hash TEXT, p_provider TEXT, p_ext_user TEXT, p_label TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE c public.hub_link_codes%ROWTYPE;
BEGIN
    PERFORM public.hub_require_service(p_server_secret);
    IF p_ext_user !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Neplatný požadavek.' USING ERRCODE = '22023'; END IF;
    UPDATE public.hub_link_codes x SET consumed_at = now(), ext_user_hmac = p_ext_user
     WHERE x.code_hash = p_code_hash AND x.purpose = 'identity' AND x.provider = p_provider AND x.consumed_at IS NULL AND x.expires_at > now()
    RETURNING * INTO c;
    IF NOT FOUND THEN
        SELECT * INTO c FROM public.hub_link_codes x WHERE x.code_hash = p_code_hash AND x.purpose = 'identity' AND x.provider = p_provider
           AND x.ext_user_hmac = p_ext_user AND x.consumed_at > now() - interval '15 minutes';
        IF FOUND AND EXISTS (SELECT 1 FROM public.hub_identities i WHERE i.provider = p_provider AND i.ext_user_hmac = p_ext_user AND i.user_id = c.created_by) THEN
            RETURN jsonb_build_object('ok', true, 'replay', true, 'name', (SELECT p.display_name FROM public.profiles p WHERE p.id = c.created_by));
        END IF;
        RETURN jsonb_build_object('ok', false, 'reason', 'code_invalid');
    END IF;
    IF EXISTS (SELECT 1 FROM public.hub_service_principal s WHERE s.user_id = c.created_by) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'code_invalid');
    END IF;
    IF EXISTS (SELECT 1 FROM public.hub_identities i WHERE i.provider = p_provider AND i.ext_user_hmac = p_ext_user AND i.user_id <> c.created_by) THEN
        PERFORM public.hub_audit_add(NULL, NULL, c.created_by, 'service', 'identity_refused', 'provider=' || p_provider || ',reason=linked_elsewhere');
        RETURN jsonb_build_object('ok', false, 'reason', 'identity_linked_elsewhere');
    END IF;
    INSERT INTO public.hub_identities (provider, ext_user_hmac, user_id, label) VALUES (p_provider, p_ext_user, c.created_by, left(nullif(trim(p_label), ''), 200))
    ON CONFLICT (provider, ext_user_hmac) DO UPDATE SET label = EXCLUDED.label, created_at = now()
     WHERE public.hub_identities.user_id = EXCLUDED.user_id;
    PERFORM public.hub_audit_add(NULL, NULL, c.created_by, 'service', 'identity_linked', 'provider=' || p_provider);
    RETURN jsonb_build_object('ok', true, 'name', (SELECT p.display_name FROM public.profiles p WHERE p.id = c.created_by));
END $$;

CREATE OR REPLACE FUNCTION public.hub_svc_resolve(p_server_secret TEXT, p_provider TEXT, p_ext_key TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public.hub_require_service(p_server_secret);
    RETURN (SELECT jsonb_build_object('id', d.id, 'projectId', d.project_id, 'projectName', p.name, 'status', d.status, 'label', d.label,
                                      'notify', d.notify, 'interactive', d.interactive, 'intelligence', d.intelligence, 'fullIngest', d.full_ingest,
                                      'extRefEnc', d.ext_ref_enc, 'installationId', d.installation_id, 'createdBy', d.created_by)
              FROM public.hub_destinations d JOIN public.projects p ON p.id = d.project_id
             WHERE d.provider = p_provider AND d.ext_key_hmac = p_ext_key);
END $$;

DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['hub_svc_link_destination(text,uuid,text,text,text,text,text,text,uuid,text,text)',
        'hub_svc_identity_complete(text,text,text,text,text)', 'hub_svc_resolve(text,text,text)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
    END LOOP;
END $$;

INSERT INTO public.clearspace_migrations (version) VALUES ('20261203001900_run12b_security') ON CONFLICT (version) DO NOTHING;
