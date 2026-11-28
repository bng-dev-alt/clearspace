-- ============================================================
-- Rollback of 20261203001900_run12b_security -> the 20261202001800 catalog (the RUN 11 app's contract). Data is never touched.
-- ONLY together with the RUN 11 application build: the RUN 12B app calls the server-only signatures this file removes.
-- Restores the previous (weaker) definitions verbatim from 1000 / 0800 / 1700 / 1800. Prefer a ROLL-FORWARD fix over this file.
--   psql -v ON_ERROR_STOP=1 -f 20261203001900_run12b_security.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261203001900_run12b_security') THEN
        RAISE EXCEPTION 'Rollback refused: 20261203001900_run12b_security is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261203001900_run12b_security') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;

-- 1. columns
DROP TRIGGER IF EXISTS a_columns_project_immutable ON public.columns;
DROP FUNCTION IF EXISTS public.columns_project_immutable();

-- 2. AI ledger / persistence: back to the client-callable signatures
DROP FUNCTION IF EXISTS public.ai_reserve(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.ai_complete(TEXT, UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT, INTEGER);
DROP FUNCTION IF EXISTS public.persist_project_brief(TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.persist_meeting_run(TEXT, UUID, JSONB, JSONB, BOOLEAN);
DROP FUNCTION IF EXISTS public.require_ai_server_secret(TEXT);
GRANT EXECUTE ON FUNCTION public.ai_reserve(TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_complete(UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.persist_project_brief(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.persist_meeting_run(UUID, JSONB, JSONB, BOOLEAN) TO authenticated;

-- 3. live transcription (1800 bodies)

CREATE OR REPLACE FUNCTION public.meeting_live_settle(p_meeting UUID, p_segment INTEGER, p_audio_ms INTEGER, p_reason TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    s public.meeting_live_segments%ROWTYPE;
    v_ms INTEGER;
    v_cost NUMERIC(10, 4);
BEGIN
    SELECT * INTO s FROM public.meeting_live_segments WHERE meeting_id = p_meeting AND segment = p_segment FOR UPDATE;
    IF NOT FOUND OR s.state <> 'open' THEN RETURN coalesce(s.audio_ms, 0); END IF;
    v_ms := CASE WHEN p_audio_ms IS NULL THEN s.reserved_ms
                 ELSE least(s.reserved_ms, greatest(0, p_audio_ms),
                            (extract(epoch FROM (now() - s.started_at)) * 1000)::integer + 15000) END;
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
    SELECT coalesce(sum(r.audio_ms), 0) INTO v_used_user FROM public.ai_requests r
     WHERE r.user_id = v_uid AND r.feature = 'meeting-transcribe' AND r.billing_state <> 'not_billed' AND r.created_at > now() - interval '24 hours';
    v_ms := least(v_ms, p_user_daily_ms - v_used_user);
    IF v_ms < 60000 THEN
        RETURN QUERY SELECT 'budget_exceeded'::TEXT, NULL::INTEGER, NULL::BIGINT, NULL::INTEGER, NULL::UUID, v_m.project_id; RETURN;
    END IF;
    SELECT coalesce(sum(r.audio_ms), 0) INTO v_used_global FROM public.ai_requests r
     WHERE r.feature = 'meeting-transcribe' AND r.billing_state <> 'not_billed' AND r.created_at > now() - interval '24 hours';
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
    SELECT * INTO s FROM public.meeting_live_segments WHERE meeting_id = p_meeting AND segment = p_segment AND state = 'open' FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    UPDATE public.ai_requests SET status = 'failed', error_code = 'not_created', completed_at = now(), audio_ms = 0, cost_usd = 0,
           billing_state = 'not_billed' WHERE id = s.request_id AND status = 'reserved';
    DELETE FROM public.meeting_live_segments WHERE meeting_id = p_meeting AND segment = p_segment;
    UPDATE public.meetings SET live_segments = live_segments - 1,
           live_state = CASE WHEN live_ms > 0 THEN 'paused' ELSE 'idle' END
     WHERE id = p_meeting AND live_segments = p_segment;
END $$;

DROP FUNCTION IF EXISTS public.meeting_live_held_ms(UUID);

-- 4. abuse bounds (1000 body of the event rules, 0800 storage policy)

CREATE OR REPLACE FUNCTION public.collab_client_event_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    -- collab_emit (flag set for its own INSERT only) and callers without a user (service role,
    -- admin tooling) pass through. Clients cannot set this flag: set_config is not an exposed RPC.
    IF current_setting('clearspace.trusted_emit', true) = 'on' OR auth.uid() IS NULL THEN RETURN NEW; END IF;
    IF auth.uid() IS NULL OR NEW.action_type NOT IN ('card_created', 'card_archived') OR NEW.card_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.cards c WHERE c.id = NEW.card_id AND c.project_id = NEW.project_id)
       OR coalesce(public.project_role_of(NEW.project_id, auth.uid()), 'viewer') = 'viewer' THEN
        RAISE EXCEPTION 'Události projektu zapisuje server.' USING ERRCODE = '42501';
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
DROP TRIGGER IF EXISTS a_card_assignee_member_guard ON public.card_assignees;
DROP FUNCTION IF EXISTS public.card_assignee_member_guard();
DROP POLICY IF EXISTS "meeting_audio_insert" ON storage.objects;
CREATE POLICY "meeting_audio_insert" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'meeting-audio' AND public.can_access_meeting_audio(name, TRUE)
                AND public.meeting_audio_object_count(name) < (public.intelligence_limits() ->> 'stt_max_objects_per_meeting')::integer);
DROP FUNCTION IF EXISTS public.meeting_audio_uploads_24h();

-- 5. invitations
DROP TRIGGER IF EXISTS a_collab_invitation_authority ON public.invitations;
DROP FUNCTION IF EXISTS public.collab_invitation_authority();
DROP TRIGGER IF EXISTS a_collab_invitation_pending_cap ON public.invitations;
DROP FUNCTION IF EXISTS public.collab_invitation_pending_cap();

-- 6. hub (1700 bodies and signatures)
DROP FUNCTION IF EXISTS public.hub_svc_link_destination(text, uuid, text, text, text, text, text, text, uuid, text, text);

CREATE OR REPLACE FUNCTION public.hub_svc_link_destination(p_server_secret TEXT, p_id UUID, p_code_hash TEXT, p_provider TEXT, p_ext_key TEXT, p_ext_ref_enc TEXT,
                                                           p_label TEXT, p_kind TEXT, p_installation UUID, p_linked_by TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    c public.hub_link_codes%ROWTYPE;
    v_existing public.hub_destinations%ROWTYPE;
    v_id UUID;
BEGIN
    PERFORM public.hub_require_service(p_server_secret);
    PERFORM pg_advisory_xact_lock(hashtextextended('hub_link:' || p_provider || ':' || p_ext_key, 0));
    UPDATE public.hub_link_codes x SET consumed_at = now()
     WHERE x.code_hash = p_code_hash AND x.purpose = 'destination' AND x.provider = p_provider AND x.consumed_at IS NULL AND x.expires_at > now()
    RETURNING * INTO c;
    IF NOT FOUND THEN
        -- replay of the SAME link (provider retry after a crash): the code was consumed for this very chat -> same answer, nothing new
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
    INSERT INTO public.hub_identities (provider, ext_user_hmac, user_id, label) VALUES (p_provider, p_ext_user, c.created_by, left(nullif(trim(p_label), ''), 200))
    ON CONFLICT (provider, ext_user_hmac) DO UPDATE SET user_id = EXCLUDED.user_id, label = EXCLUDED.label, created_at = now();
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
                                      'extRefEnc', d.ext_ref_enc, 'installationId', d.installation_id)
              FROM public.hub_destinations d JOIN public.projects p ON p.id = d.project_id
             WHERE d.provider = p_provider AND d.ext_key_hmac = p_ext_key);
END $$;

DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['hub_svc_link_destination(text,uuid,text,text,text,text,text,text,uuid,text)',
        'hub_svc_identity_complete(text,text,text,text,text)', 'hub_svc_resolve(text,text,text)']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.stt_live_release(TEXT, UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.stt_live_release(TEXT, UUID, INTEGER) TO authenticated;

DELETE FROM public.clearspace_migrations WHERE version = '20261203001900_run12b_security';
COMMIT;
