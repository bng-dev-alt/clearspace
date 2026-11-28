-- ============================================================
-- RUN 12C: live transcription accounting survives a deleted meeting (on top of 20261203001900_run12b_security). Forward-only,
-- idempotent, additive: one nullable column, two replaced functions, a backfill of the NEW column only. No extension, nothing scheduled.
--   The daily audio budget already comes from the ledger (ai_requests), which an account cannot change. Two RUN 12B bounds did not:
--   the HOLD on the uncharged rest of a reservation and the number of segment STARTS per 24 h were read from meeting_live_segments,
--   and those rows are deleted together with their meeting (ON DELETE CASCADE). Both are now derived from the ledger:
--     ai_requests.live_reserved_ms = the reservation of a live segment (set once, at the start; NULL for every other row).
-- Rollback: supabase/rollback/20261204002000_run12c_live_ledger.down.sql (restores the 1900 definitions, drops the column).
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clearspace_migrations WHERE version = '20261203001900_run12b_security') THEN
        RAISE EXCEPTION 'Preflight failed -- apply 20261203001900_run12b_security first. Nothing was changed.';
    END IF;
END $$;

ALTER TABLE public.ai_requests ADD COLUMN IF NOT EXISTS live_reserved_ms INTEGER;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_requests_live_reserved_ms_check') THEN
        ALTER TABLE public.ai_requests ADD CONSTRAINT ai_requests_live_reserved_ms_check
            CHECK (live_reserved_ms IS NULL OR live_reserved_ms BETWEEN 1 AND 18000000);
    END IF;
END $$;
-- segments that still exist keep their hold and count as starts (fills the new column only)
UPDATE public.ai_requests r SET live_reserved_ms = s.reserved_ms
  FROM public.meeting_live_segments s
 WHERE s.request_id = r.id AND r.live_reserved_ms IS NULL;

-- Still-open provider windows: the part of a reservation that was not charged but could still be streamed (start + reservation + 2 min).
CREATE OR REPLACE FUNCTION public.meeting_live_held_ms(p_user UUID)
RETURNS BIGINT
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT coalesce(sum(greatest(0, r.live_reserved_ms - coalesce(r.audio_ms, 0))), 0)::bigint
      FROM public.ai_requests r
     WHERE r.feature = 'meeting-transcribe' AND r.live_reserved_ms IS NOT NULL AND r.billing_state <> 'not_billed'
       AND (p_user IS NULL OR r.user_id = p_user)
       AND r.created_at + make_interval(secs => r.live_reserved_ms / 1000.0 + 120) > now();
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
    -- Bounded number of segment starts per account and 24 h (each start may open one provider stream). RUN 12C: counted from the
    -- LEDGER (rows the account cannot delete), not from meeting_live_segments, which vanish with a deleted meeting.
    SELECT count(*) INTO v_starts FROM public.ai_requests r
     WHERE r.user_id = v_uid AND r.feature = 'meeting-transcribe' AND (r.live_reserved_ms IS NOT NULL OR r.model = 'stt-rt')
       AND r.billing_state <> 'not_billed' AND r.created_at > now() - interval '24 hours';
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

    INSERT INTO public.ai_requests (user_id, project_id, feature, status, reserved_tokens, provider, audio_ms, billing_state, live_reserved_ms)
    VALUES (v_uid, v_m.project_id, 'meeting-transcribe', 'reserved', 0, 'soniox', v_ms, 'reserved', v_ms)
    RETURNING public.ai_requests.id INTO v_id;
    v_seg := v_m.live_segments + 1;
    INSERT INTO public.meeting_live_segments (meeting_id, project_id, segment, user_id, request_id, reserved_ms, offset_ms)
    VALUES (p_meeting, v_m.project_id, v_seg, v_uid, v_id, v_ms, v_m.live_ms);
    UPDATE public.meetings SET live_segments = v_seg, live_state = 'live' WHERE id = p_meeting;
    RETURN QUERY SELECT 'started'::TEXT, v_seg, v_m.live_ms, v_ms, v_id, v_m.project_id;
END $$;
REVOKE ALL ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stt_live_reserve(TEXT, UUID, INTEGER, BIGINT, BIGINT) TO authenticated;

INSERT INTO public.clearspace_migrations (version) VALUES ('20261204002000_run12c_live_ledger') ON CONFLICT (version) DO NOTHING;
