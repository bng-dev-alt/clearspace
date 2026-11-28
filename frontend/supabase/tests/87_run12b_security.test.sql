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
  INSERT INTO public.meeting_live_segments (meeting_id, project_id, segment, user_id, reserved_ms, offset_ms, state, audio_ms, started_at, ended_at)
    SELECT m, 'pR', g, a, 60000, 0, 'closed', 60000, now() - interval '3 hours', now() - interval '3 hours' FROM generate_series(1, 20) g;
  UPDATE public.meetings SET live_segments = 20, live_ms = 1200000, live_state = 'paused' WHERE id = m;
  PERFORM test.act_as(a, 'r12-a@example.test');
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 3600000, 36000000);
  PERFORM test.ok(r.outcome = 'rate_limited', 'S-04: the 21st segment start within 24 h is refused before any provider key');
  PERFORM test.reset();
  UPDATE public.meeting_live_segments SET started_at = now() - interval '25 hours' WHERE meeting_id = m;
  PERFORM test.act_as(a, 'r12-a@example.test');
  SELECT * INTO r FROM public.stt_live_reserve(sec, m, 600000, 3600000, 36000000);
  PERFORM test.ok(r.outcome = 'started', 'S-04 control: older starts do not count');
  n := public.stt_live_close(sec, m, r.segment, 0, 'paused');
  PERFORM test.ok(n >= 0 AND n <= 15000, 'S-04: a reported 0 ms is charged at least the server-elapsed time (' || n || ' ms)');
  PERFORM test.reset();
  PERFORM test.ok(public.meeting_live_held_ms(a) = 600000 - n, 'S-04: the uncharged rest of the reservation is held while the provider window is open');
  UPDATE public.meeting_live_segments SET started_at = now() - interval '13 minutes' WHERE meeting_id = m AND state = 'closed' AND started_at > now() - interval '1 hour';
  PERFORM test.ok(public.meeting_live_held_ms(a) = 0, 'S-04: after reservation + 2 min nothing is held any more');

  -- meeting audio: at most 20 objects per account and 24 h (counted from storage.objects)
  INSERT INTO storage.objects (bucket_id, name, owner) SELECT 'meeting-audio', 'pR/' || m || '/f' || g || '.mp3', a FROM generate_series(1, 20) g;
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
