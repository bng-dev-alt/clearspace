-- ============================================================
-- Rollback of 20261204002000_run12c_live_ledger -> the 20261203001900 catalog. Restores the 1900 definitions verbatim and drops the
-- column ai_requests.live_reserved_ms (it only carries holds of at most reservation + 2 min; no other data is touched).
-- Returns to the weaker accounting (holds and the start bound are lost with a deleted meeting). Prefer a ROLL-FORWARD fix over this file.
--   psql -v ON_ERROR_STOP=1 -f 20261204002000_run12c_live_ledger.down.sql
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261204002000_run12c_live_ledger') THEN
        RAISE EXCEPTION 'Rollback refused: 20261204002000_run12c_live_ledger is not applied. Nothing was changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version > '20261204002000_run12c_live_ledger') THEN
        RAISE EXCEPTION 'Rollback refused: newer migrations are applied; roll them back first. Nothing was changed.';
    END IF;
END $$;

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
REVOKE ALL ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) TO authenticated;

ALTER TABLE public.ai_requests DROP CONSTRAINT IF EXISTS ai_requests_live_reserved_ms_check;
ALTER TABLE public.ai_requests DROP COLUMN IF EXISTS live_reserved_ms;

DELETE FROM public.clearspace_migrations WHERE version = '20261204002000_run12c_live_ledger';
COMMIT;
