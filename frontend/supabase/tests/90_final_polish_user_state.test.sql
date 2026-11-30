-- FINAL POLISH (migration 2300): personal saved AI outputs and per-user dashboard layouts.
DO $$
DECLARE
  a uuid := test.mkuser('fp-a@example.test');   -- project owner
  b uuid := test.mkuser('fp-b@example.test');   -- member of the same project
  c uuid := test.mkuser('fp-c@example.test');   -- stranger
  fp text := repeat('ab', 32);
  r1 uuid; r2 uuid; rb uuid; rx uuid;
  t1 timestamptz; t2 timestamptz;
  n int;
BEGIN
  PERFORM test.act_as(a, 'fp-a@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pF', 'Polish'), ('pF2', 'Other');
  INSERT INTO public.columns (id, project_id, name, position) VALUES ('pF-c1', 'pF', 'Todo', 0);
  INSERT INTO public.cards (id, column_id, title) VALUES ('pF-k1', 'pF-c1', 'Karta 1'), ('pF-k2', 'pF-c1', 'Karta 2');
  PERFORM test.reset();
  INSERT INTO public.project_members (project_id, member_id) SELECT 'pF', id FROM public.workspace_members WHERE profile_id = b;

  -- two requests of A, completed in the opposite order (r1 older than r2)
  PERFORM test.act_as(a, 'fp-a@example.test');
  SELECT request_id INTO r1 FROM test.ai_reserve('daily_brief', 'pF', 10, 100, 1000, 100000);
  PERFORM test.reset();
  UPDATE public.ai_requests SET created_at = now() - interval '1 minute' WHERE id = r1;
  PERFORM test.act_as(a, 'fp-a@example.test');
  SELECT request_id INTO r2 FROM test.ai_reserve('daily_brief', 'pF', 10, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), r1, 'succeeded', 'm', 1, 1, NULL, 1);
  PERFORM public.ai_complete(test.ai_secret(), r2, 'succeeded', 'm', 1, 1, NULL, 1);
  PERFORM test.throws(format($q$select public.persist_ai_output('wrong-secret-wrong-secret-wrong-secret!!', 'pF', 'daily_brief', '', '{"x":1}', %L, 1, 'm', %L)$q$, fp, r2),
    '42501', '2300: persisting needs the server secret');
  t2 := public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '{"v":"new"}', fp, 1, 'm', r2);
  PERFORM test.ok(t2 IS NOT NULL, '2300: the newer request is saved');
  t1 := public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '{"v":"old"}', fp, 1, 'm', r1);
  PERFORM test.ok(t1 IS NULL, '2300: an older request completing later does not replace the newer result');
  PERFORM test.ok((SELECT output->>'v' FROM public.ai_outputs WHERE project_id = 'pF' AND feature = 'daily_brief') = 'new', '2300: the latest result stays');
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs WHERE project_id = 'pF' AND feature = 'daily_brief') = 1, '2300: one row per user/project/feature (latest only, no history)');
  PERFORM test.throws(format($q$select public.persist_ai_output(test.ai_secret(), 'pF', 'risk_analysis', '', '{"x":1}', %L, 1, 'm', %L)$q$, fp, r2),
    '42501', '2300: the ledger request must match the feature');
  SELECT request_id INTO rx FROM test.ai_reserve('daily_brief', 'pF', 10, 100, 1000, 100000);
  PERFORM test.throws(format($q$select public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '{"x":1}', %L, 1, 'm', %L)$q$, fp, rx),
    '42501', '2300: a request that did not succeed cannot be persisted');
  PERFORM test.throws(format($q$select public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '[1]', %L, 1, 'm', %L)$q$, fp, r2),
    '23514', '2300: the output must be a JSON object');
  PERFORM test.throws($q$insert into public.ai_outputs (user_id, project_id, feature, output, input_fingerprint, request_started_at) values (auth.uid(), 'pF', 'daily_brief', '{}', repeat('a', 64), now())$q$,
    '42501', '2300: clients cannot write saved outputs directly');
  -- task-level output
  SELECT request_id INTO r1 FROM test.ai_reserve('improve', 'pF', 10, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), r1, 'succeeded', 'm', 1, 1, NULL, 1);
  PERFORM public.persist_ai_output(test.ai_secret(), 'pF', 'improve', 'pF-k1', '{"d":"k1"}', fp, 1, 'm', r1);

  -- B: same project, own outputs only (personal scope)
  PERFORM test.act_as(b, 'fp-b@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs) = 0, '2300: another member of the project does not see A''s saved results');
  SELECT request_id INTO rb FROM test.ai_reserve('daily_brief', 'pF', 10, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), rb, 'succeeded', 'm', 1, 1, NULL, 1);
  PERFORM public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '{"v":"b"}', fp, 1, 'm', rb);
  PERFORM test.ok((SELECT output->>'v' FROM public.ai_outputs) = 'b', '2300: B has an own result for the same project');
  PERFORM test.throws(format($q$select public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '{"x":1}', %L, 1, 'm', %L)$q$, fp, r2),
    '42501', '2300: B cannot persist with A''s ledger request');
  DELETE FROM public.ai_outputs WHERE user_id = a;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM test.ok(n = 0, '2300: B cannot delete A''s results');

  -- C: not a member
  PERFORM test.act_as(c, 'fp-c@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs) = 0, '2300: a stranger sees nothing');
  PERFORM test.throws(format($q$select public.persist_ai_output(test.ai_secret(), 'pF', 'daily_brief', '', '{"x":1}', %L, 1, 'm', %L)$q$, fp, r2),
    '42501', '2300: a non-member cannot persist into the project');
  PERFORM test.act_as_anon();
  PERFORM test.throws('select * from public.ai_outputs', '42501', '2300: anon has no access');

  -- A again: deleting the task removes its task-level output; the project result stays
  PERFORM test.act_as(a, 'fp-a@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs) = 2, '2300: A sees exactly own results (project + task)');
  DELETE FROM public.cards WHERE id = 'pF-k1';
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs WHERE subject = 'pF-k1') = 0, '2300: a deleted task takes its saved AI output with it');
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs WHERE feature = 'daily_brief') = 1, '2300: other results are untouched by a task deletion');

  -- removing B from the project hides B's saved result (membership is checked on read)
  PERFORM test.reset();
  DELETE FROM public.project_members WHERE project_id = 'pF' AND member_id IN (SELECT id FROM public.workspace_members WHERE profile_id = b);
  PERFORM test.act_as(b, 'fp-b@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.ai_outputs) = 0, '2300: a removed member no longer sees their saved result of that project');

  -- ================= dashboard layouts =================
  PERFORM test.act_as(a, 'fp-a@example.test');
  INSERT INTO public.dashboard_layouts (project_id, registry_version, layout) VALUES ('pF', 1, '[{"key":"velocity","w":6,"h":2,"on":true}]');
  INSERT INTO public.dashboard_layouts (project_id, registry_version, layout) VALUES (NULL, 1, '[]');
  PERFORM test.throws($q$insert into public.dashboard_layouts (project_id, registry_version, layout) values (NULL, 1, '[]')$q$, '23505', '2300: one personal default per user');
  INSERT INTO public.dashboard_layouts (project_id, registry_version, layout) VALUES ('pF', 1, '[]')
    ON CONFLICT (user_id, project_id) DO UPDATE SET layout = EXCLUDED.layout;
  PERFORM test.ok((SELECT jsonb_array_length(layout) FROM public.dashboard_layouts WHERE project_id = 'pF') = 0, '2300: upsert replaces the own layout');
  PERFORM test.throws($q$insert into public.dashboard_layouts (project_id, registry_version, layout) values ('pF2', 1, '{"a":1}')$q$, '23514', '2300: a layout must be an array');
  PERFORM test.throws(format($q$insert into public.dashboard_layouts (user_id, project_id, registry_version, layout) values (%L, 'pF2', 1, '[]')$q$, b),
    '42501', '2300: nobody can write a layout for someone else');
  PERFORM test.act_as(c, 'fp-c@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.dashboard_layouts) = 0, '2300: layouts of other users are invisible');
  PERFORM test.throws($q$insert into public.dashboard_layouts (project_id, registry_version, layout) values ('pF', 1, '[]')$q$, '42501', '2300: no layout for a project one is not a member of');
  UPDATE public.dashboard_layouts SET layout = '[]' WHERE user_id = a;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM test.ok(n = 0, '2300: another user cannot change my layout');
  PERFORM test.reset();
END $$;
