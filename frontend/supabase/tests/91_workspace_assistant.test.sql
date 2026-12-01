-- V1.2 (migration 2400): private assistant conversations -- owner-only, hidden after a lost membership, server-only writes tied to the ledger.
DO $$
DECLARE
  a uuid := test.mkuser('as-a@example.test');   -- owner of pA and pB
  b uuid := test.mkuser('as-b@example.test');   -- member of pA only
  c uuid := test.mkuser('as-c@example.test');   -- stranger
  conv uuid := gen_random_uuid();
  conv2 uuid := gen_random_uuid();
  r1 uuid; r2 uuid; rb uuid; rf uuid; rx uuid;
  n int;
BEGIN
  PERFORM test.act_as(a, 'as-a@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pA', 'Alpha'), ('pB', 'Beta');
  PERFORM test.reset();
  INSERT INTO public.project_members (project_id, member_id) SELECT 'pA', id FROM public.workspace_members WHERE profile_id = b;

  -- A: a deterministic turn using pA + pB, and an AI turn using pA only
  PERFORM test.act_as(a, 'as-a@example.test');
  SELECT request_id INTO r1 FROM test.ai_reserve('workspace_assistant', NULL, 0, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), r1, 'succeeded', 'deterministic', 0, 0, NULL, 1);
  PERFORM test.throws(format($q$select public.persist_assistant_turn('wrong-secret-wrong-secret-wrong-secret!!', %L, 'q', 'a', 'deterministic', '[]', '{pA}', %L)$q$, conv, r1),
    '42501', '2400: persisting needs the server secret');
  PERFORM public.persist_assistant_turn(test.ai_secret(), conv, 'Hoří termíny?', 'Po termínu je 1 úkol.', 'deterministic', '[{"n":1,"type":"task","id":"k","projectId":"pB","label":"x"}]', '{pA,pB}', r1);
  PERFORM test.throws(format($q$select public.persist_assistant_turn(test.ai_secret(), %L, 'q', 'a', 'deterministic', '[]', '{pA}', %L)$q$, conv, r1),
    '23505', '2400: one ledger request = one stored turn (no duplicates on retry)');
  SELECT request_id INTO r2 FROM test.ai_reserve('workspace_assistant', 'pA', 10, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), r2, 'succeeded', 'm', 5, 5, NULL, 1);
  PERFORM public.persist_assistant_turn(test.ai_secret(), conv, 'Souhrn Alpha', 'Alpha je v pořádku.', 'ai', '[]', '{pA}', r2);
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages) = 4, '2400: the owner reads the whole conversation (2 questions + 2 answers)');

  -- provenance and scope checks
  SELECT request_id INTO rx FROM test.ai_reserve('workspace_assistant', NULL, 0, 100, 1000, 100000);
  PERFORM test.throws(format($q$select public.persist_assistant_turn(test.ai_secret(), %L, 'q', 'a', 'ai', '[]', '{pA}', %L)$q$, conv, rx),
    '42501', '2400: a request that did not succeed cannot be stored');
  SELECT request_id INTO rf FROM test.ai_reserve('daily_brief', 'pA', 0, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), rf, 'succeeded', 'm', 0, 0, NULL, 1);
  PERFORM test.throws(format($q$select public.persist_assistant_turn(test.ai_secret(), %L, 'q', 'a', 'ai', '[]', '{pA}', %L)$q$, conv, rf),
    '42501', '2400: the ledger request must belong to the assistant feature');
  PERFORM public.ai_complete(test.ai_secret(), rx, 'succeeded', 'deterministic', 0, 0, NULL, 1);
  PERFORM test.throws(format($q$select public.persist_assistant_turn(test.ai_secret(), %L, 'q', 'a', 'question', '[]', '{}', %L)$q$, conv, rx),
    '22023', '2400: only answer kinds are accepted for the answer row');
  PERFORM test.throws($q$insert into public.assistant_messages (user_id, conversation_id, role, kind, content) values (auth.uid(), gen_random_uuid(), 'assistant', 'ai', 'forged')$q$,
    '42501', '2400: clients cannot write conversation rows directly');
  PERFORM test.throws($q$update public.assistant_messages set content = 'x'$q$, '42501', '2400: clients cannot edit conversation rows');

  -- B: member of pA, but cannot use A's request, cannot claim pB, sees nothing of A
  PERFORM test.act_as(b, 'as-b@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages) = 0, '2400: another user never sees A''s conversation');
  PERFORM test.throws(format($q$select public.persist_assistant_turn(test.ai_secret(), %L, 'q', 'a', 'ai', '[]', '{pA}', %L)$q$, conv, r2),
    '42501', '2400: B cannot store a turn with A''s ledger request');
  SELECT request_id INTO rb FROM test.ai_reserve('workspace_assistant', NULL, 0, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), rb, 'succeeded', 'deterministic', 0, 0, NULL, 1);
  PERFORM test.throws(format($q$select public.persist_assistant_turn(test.ai_secret(), %L, 'q', 'a', 'deterministic', '[]', '{pB}', %L)$q$, conv2, rb),
    '42501', '2400: an answer may not be stored for a project the caller is not a member of');
  PERFORM public.persist_assistant_turn(test.ai_secret(), conv2, 'Alpha?', 'Alpha je v pořádku.', 'deterministic', '[]', '{pA}', rb);
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages) = 2, '2400: B sees B''s own turn');
  n := public.clear_assistant_history(conv);   -- A's conversation id: nothing of A is touched
  PERFORM test.ok(n = 0, '2400: clearing never touches another user''s rows');

  -- C: stranger, anon
  PERFORM test.act_as(c, 'as-c@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages) = 0, '2400: a stranger sees nothing');
  PERFORM test.act_as_anon();
  PERFORM test.throws('select * from public.assistant_messages', '42501', '2400: anon has no access');
  PERFORM test.throws($q$select public.clear_assistant_history(NULL)$q$, '42501', '2400: anon cannot clear anything');

  -- revoked access: B loses pA -> B's answer about pA disappears (the question, B's own words, stays)
  PERFORM test.reset();
  DELETE FROM public.project_members WHERE project_id = 'pA' AND member_id IN (SELECT id FROM public.workspace_members WHERE profile_id = b);
  PERFORM test.act_as(b, 'as-b@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages WHERE role = 'assistant') = 0, '2400: an answer about a project whose access was revoked is hidden');
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages WHERE role = 'user') = 1, '2400: the person''s own question stays visible');
  n := public.clear_assistant_history(NULL);
  PERFORM test.ok(n = 2, '2400: clearing history also deletes answers hidden by the revoked membership');

  -- A: deleting project pB hides only the answer that used pB; deleting one conversation
  PERFORM test.act_as(a, 'as-a@example.test');
  DELETE FROM public.projects WHERE id = 'pB';
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages WHERE role = 'assistant') = 1, '2400: an answer that used a deleted project is no longer shown');
  n := public.clear_assistant_history(conv);
  PERFORM test.ok(n = 4, '2400: deleting a conversation removes all its rows');
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages) = 0, '2400: nothing of the deleted conversation remains');

  -- retention: rows older than 90 days are removed on the next write
  PERFORM test.reset();
  INSERT INTO public.assistant_messages (user_id, conversation_id, role, kind, content, created_at)
    VALUES (a, gen_random_uuid(), 'user', 'question', 'stará otázka', now() - interval '100 days');
  PERFORM test.act_as(a, 'as-a@example.test');
  SELECT request_id INTO r1 FROM test.ai_reserve('workspace_assistant', NULL, 0, 100, 1000, 100000);
  PERFORM public.ai_complete(test.ai_secret(), r1, 'succeeded', 'deterministic', 0, 0, NULL, 1);
  PERFORM public.persist_assistant_turn(test.ai_secret(), conv, 'nová', 'odpověď', 'limitation', '[]', '{}', r1);
  PERFORM test.ok((SELECT count(*) FROM public.assistant_messages WHERE content = 'stará otázka') = 0, '2400: rows older than 90 days are removed on write');
  PERFORM test.reset();
END $$;
