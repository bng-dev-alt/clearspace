-- RUN 12B (migration 1900): database-level regressions that the HTTP suite (run12b_http.mjs) does not reach.
-- S-01 column project immutable for EVERY caller, S-03 viewer cannot persist through the server path, S-04 bounded segment starts,
-- meeting-audio upload bound, N-06 invitation authority, grants of the new functions.
DO $$
DECLARE
  a uuid := test.mkuser('r12-a@example.test');   -- owner of pR and pR2
  v uuid := test.mkuser('r12-v@example.test');   -- viewer of pR
  sec text := repeat('l', 40);
  m uuid; r record; n int;
BEGIN
  INSERT INTO public.server_trust (purpose, secret_sha256) VALUES ('stt', encode(sha256(convert_to(sec, 'UTF8')), 'hex'))
    ON CONFLICT (purpose) DO UPDATE SET secret_sha256 = EXCLUDED.secret_sha256;
  PERFORM test.act_as(a, 'r12-a@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pR', 'R12'), ('pR2', 'R12 other');
  INSERT INTO public.columns (id, project_id, name, position) VALUES ('pR-c1', 'pR', 'K řešení', 0);
  PERFORM test.reset();
  INSERT INTO public.project_members (project_id, member_id, project_role)
    SELECT 'pR', id, 'viewer' FROM public.workspace_members WHERE profile_id = v;

  -- S-01: no caller (not even the owner of both projects, not even the superuser) re-parents a column
  PERFORM test.act_as(a, 'r12-a@example.test');
  PERFORM test.throws($q$update public.columns set project_id = 'pR2' where id = 'pR-c1'$q$, '42501', 'S-01: the owner of both projects cannot move a column between them');
  PERFORM test.reset();
  PERFORM test.throws($q$update public.columns set project_id = 'pR2' where id = 'pR-c1'$q$, '42501', 'S-01: nor can server tooling (no path needs it)');
  UPDATE public.columns SET name = 'Přejmenováno' WHERE id = 'pR-c1';
  PERFORM test.ok((SELECT name FROM public.columns WHERE id = 'pR-c1') = 'Přejmenováno', 'S-01 control: other column updates are unaffected');

  -- S-03: a viewer cannot persist a brief even with the server secret; the editor (owner) can
  PERFORM test.act_as(v, 'r12-v@example.test');
  PERFORM test.throws($q$select public.persist_project_brief(test.ai_secret(), 'pR', '{"status":"succeeded","output":{}}'::jsonb)$q$, '42501', 'S-03: a viewer cannot replace the shared brief through the server path');
  PERFORM test.throws($q$select public.persist_project_brief('pR', '{"status":"succeeded","output":{}}'::jsonb)$q$, '42501', 'S-03: the old signature is not executable by a signed-in user');
  PERFORM test.act_as(a, 'r12-a@example.test');
  PERFORM test.ok(public.persist_project_brief(test.ai_secret(), 'pR', '{"status":"succeeded","model":"m","input_fingerprint":"f","contract_version":"c","prompt_version":"p","validator_version":"v","output":{"brief":{}}}'::jsonb) IS NOT NULL, 'S-03 control: the owner persists through the server path');

  -- S-04: bounded number of segment starts per account and 24 h (each start may open one provider stream)
  INSERT INTO public.meetings (project_id, title, source_kind, occurred_at) VALUES ('pR', 'Živá', 'audio', now()) RETURNING id INTO m;
  PERFORM public.record_audio_consent(m);
  PERFORM test.reset();
  -- RUN 12C: starts are counted from the LEDGER (the account cannot delete those rows), not from meeting_live_segments
  INSERT INTO public.ai_requests (user_id, project_id, feature, status, reserved_tokens, provider, audio_ms, billing_state, model, live_reserved_ms, created_at, completed_at)
    SELECT a, 'pR', 'meeting-transcribe', 'succeeded', 0, 'soniox', 60000, 'estimated', 'stt-rt', 60000, now() - interval '3 hours', now() - interval '3 hours' FROM generate_series(1, 20) g;
  PERFORM test.act_as(a, 'r12-a@example.test');
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 3600000, 36000000);
  PERFORM test.ok(r.outcome = 'rate_limited', 'S-04: the 21st segment start within 24 h is refused before any provider key');
  PERFORM test.reset();
  UPDATE public.ai_requests SET created_at = now() - interval '25 hours' WHERE user_id = a AND feature = 'meeting-transcribe';
  PERFORM test.act_as(a, 'r12-a@example.test');
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 3600000, 36000000);
  PERFORM test.ok(r.outcome = 'started', 'S-04 control: older starts do not count');
  n := public.stt_live_close(sec, m, r.segment, 0, 'paused');
  PERFORM test.ok(n >= 0 AND n <= 15000, 'S-04: a reported 0 ms is charged at least the server-elapsed time (' || n || ' ms)');
  PERFORM test.reset();
  PERFORM test.ok(public.meeting_live_held_ms(a) = 600000 - n, 'S-04: the uncharged rest of the reservation is held while the provider window is open');
  -- RUN 12C: neither the hold nor the start count is lost with the meeting (segments are deleted by the cascade, the ledger stays)
  DELETE FROM public.meetings WHERE id = m;
  PERFORM test.ok((SELECT count(*) FROM public.meeting_live_segments WHERE user_id = a) = 0 AND public.meeting_live_held_ms(a) = 600000 - n,
    'S-04 (12C): deleting the meeting does not release the hold on its still-open provider window');
  PERFORM test.act_as(a, 'r12-a@example.test');
  INSERT INTO public.meetings (project_id, title, source_kind, occurred_at) VALUES ('pR', 'Druhá', 'audio', now()) RETURNING id INTO m;
  PERFORM public.record_audio_consent(m);
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 600000 + n + 59000, 36000000);
  PERFORM test.ok(r.outcome = 'budget_exceeded', 'S-04 (12C): the held time still blocks a start on a NEW meeting (' || r.outcome || ')');
  PERFORM test.reset();
  INSERT INTO public.ai_requests (user_id, project_id, feature, status, reserved_tokens, provider, audio_ms, billing_state, model, live_reserved_ms, created_at)
    SELECT a, NULL, 'meeting-transcribe', 'succeeded', 0, 'soniox', 1000, 'estimated', 'stt-rt', 60000, now() - interval '2 hours' FROM generate_series(1, 19) g;
  PERFORM test.act_as(a, 'r12-a@example.test');
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 3600000, 36000000);
  PERFORM test.ok(r.outcome = 'rate_limited', 'S-04 (12C): starts of deleted meetings/projects still count toward the 24 h bound (' || r.outcome || ')');
  PERFORM test.reset();
  UPDATE public.ai_requests SET billing_state = 'not_billed', audio_ms = 0 WHERE user_id = a AND live_reserved_ms = 60000 AND created_at > now() - interval '24 hours';
  UPDATE public.ai_requests SET created_at = now() - interval '13 minutes' WHERE user_id = a AND live_reserved_ms = 600000;
  PERFORM test.ok(public.meeting_live_held_ms(a) = 0, 'S-04: after reservation + 2 min nothing is held any more');
  PERFORM test.act_as(a, 'r12-a@example.test');
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 3600000, 36000000);
  PERFORM test.ok(r.outcome = 'started', 'S-04 (12C) control: a released (not billed) start does not count; the organizer starts again (' || r.outcome || ')');
  PERFORM test.reset();

  -- meeting audio: at most 20 objects per account and 24 h (counted from storage.objects)
  -- RUN 12 FINAL: one object per folder (2100 bounds a meeting folder to 4 objects for every writer, the superuser included)
  INSERT INTO storage.objects (bucket_id, name, owner) SELECT 'meeting-audio', 'pR/' || gen_random_uuid() || '/f' || g || '.mp3', a FROM generate_series(1, 20) g;
  PERFORM test.act_as(a, 'r12-a@example.test');
  PERFORM test.ok(public.meeting_audio_uploads_24h() = 20, 'audio: the account''s uploads of the last 24 h are counted');
  PERFORM test.reset();
  PERFORM test.ok((SELECT with_check LIKE '%meeting_audio_uploads_24h() < 20%' FROM pg_policies WHERE schemaname = 'storage' AND policyname = 'meeting_audio_insert'),
    'audio: the insert policy enforces the 24 h bound');
  -- (the suite runs inside a rolled-back transaction: the synthetic objects never persist)

  -- grants: the new server-only functions are not for anon; internal helpers are for nobody
  PERFORM test.ok(NOT has_function_privilege('anon', 'public.ai_reserve(text,text,text,integer,integer,integer,integer)', 'EXECUTE'), 'grants: anon cannot call the server ai_reserve');
  PERFORM test.ok(NOT has_function_privilege('authenticated', 'public.ai_reserve(text,text,integer,integer,integer,integer)', 'EXECUTE'), 'grants: the old ai_reserve is closed for authenticated');
  PERFORM test.ok(NOT has_function_privilege('authenticated', 'public.require_ai_server_secret(text)', 'EXECUTE'), 'grants: the secret check itself is internal');
  PERFORM test.ok(NOT has_function_privilege('authenticated', 'public.meeting_live_held_ms(uuid)', 'EXECUTE'), 'grants: the hold helper is internal');
  PERFORM test.ok((SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
                   AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')) = 0, 'every SECURITY DEFINER function pins search_path');
END $$;
