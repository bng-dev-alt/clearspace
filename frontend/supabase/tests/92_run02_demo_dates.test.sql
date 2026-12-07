-- RUN 02 (migrations 2500 + 2600): demo date refresh -- server secret + registered demo identity + VIEWER projects only; idempotent; no events.
DO $$
DECLARE
  sec text;
  o uuid := test.mkuser('dd-owner@example.test');    -- owns every project
  d uuid := test.mkuser('dd-demo@example.test');     -- flagged demo visitor: viewer of pD, member (not viewer) of pM
  m uuid := test.mkuser('dd-member@example.test');   -- flagged too, but only a member of pD -> nothing to shift
  s uuid := test.mkuser('dd-stranger@example.test'); -- not flagged
  acts int; n int;
BEGIN
  sec := test.ai_secret();   -- registered once as admin (the helper writes server_trust; the real server never does)
  -- 2600: a demo identity is one REGISTERED by the server (demo_accounts), not one carrying a self-editable metadata flag
  INSERT INTO public.demo_accounts (user_id) VALUES (d), (m);
  PERFORM test.act_as(o, 'dd-owner@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pD', 'Demo'), ('pX', 'Private'), ('pM', 'Shared'), ('pV', 'Real, visible to demo');
  INSERT INTO public.columns (id, project_id, name, position) VALUES ('pD-c', 'pD', 'Todo', 0), ('pX-c', 'pX', 'Todo', 0), ('pM-c', 'pM', 'Todo', 0), ('pV-c', 'pV', 'Todo', 0);
  INSERT INTO public.cards (id, column_id, title, due_date) VALUES ('pD-k', 'pD-c', 'Demo úkol', '2026-11-20'), ('pD-n', 'pD-c', 'Bez termínu', NULL),
    ('pX-k', 'pX-c', 'Soukromý úkol', '2026-11-20'), ('pM-k', 'pM-c', 'Sdílený úkol', '2026-11-20'), ('pV-k', 'pV-c', 'Skutečný úkol', '2026-11-20');
  INSERT INTO public.meetings (project_id, title, occurred_at, ends_at, source_kind) VALUES ('pD', 'Demo porada', now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'text'), ('pX', 'Soukromá porada', now() - interval '2 days', NULL, 'text');
  PERFORM test.reset();
  INSERT INTO public.task_comments (id, card_id, author_name, content, created_at) VALUES ('cm1', 'pD-k', 'Eva', 'komentář', now() - interval '1 day');
  UPDATE public.projects SET created_at = now() - interval '100 days';         -- seeds backdate created_at: never the anchor
  -- RUN 03: only EXPLICITLY designated projects shift, from the operator's anchor (the seed day, 6 days ago); pV is a viewer project NOT designated
  INSERT INTO public.demo_date_anchors (project_id, anchored_on) VALUES ('pD', (now() AT TIME ZONE 'Europe/Prague')::date - 6);
  INSERT INTO public.project_members (project_id, member_id, project_role) SELECT 'pD', id, 'viewer' FROM public.workspace_members WHERE profile_id = d;
  INSERT INTO public.project_members (project_id, member_id, project_role) SELECT 'pM', id, 'member' FROM public.workspace_members WHERE profile_id = d;
  INSERT INTO public.project_members (project_id, member_id, project_role) SELECT 'pV', id, 'viewer' FROM public.workspace_members WHERE profile_id = d;
  INSERT INTO public.project_members (project_id, member_id, project_role) SELECT 'pD', id, 'member' FROM public.workspace_members WHERE profile_id = m;
  SELECT count(*) INTO acts FROM public.activity_logs;

  -- refused paths
  PERFORM test.act_as(d, 'dd-demo@example.test');
  PERFORM test.throws($q$select public.refresh_demo_dates('wrong-secret-wrong-secret-wrong-secret!!')$q$, '42501', '2500: needs the server secret');
  PERFORM test.throws($q$select count(*) from public.demo_date_anchors$q$, '42501', '2500: clients cannot read the anchors table');
  PERFORM test.act_as(s, 'dd-stranger@example.test');
  PERFORM test.throws(format($q$select public.refresh_demo_dates(%1$L)$q$, sec), '42501', '2500: an unregistered account cannot shift anything');
  PERFORM test.act_as_anon();
  PERFORM test.throws(format($q$select public.refresh_demo_dates(%1$L)$q$, sec), '42501', '2500: anonymous callers are refused');
  PERFORM test.act_as(m, 'dd-member@example.test');
  PERFORM test.ok(public.refresh_demo_dates(sec) = 0, '2500: a registered demo identity that is a MEMBER (not viewer) shifts nothing');

  -- the demo visitor: viewer projects only, by the days since the seed, once
  PERFORM test.act_as(d, 'dd-demo@example.test');
  n := public.refresh_demo_dates(sec);
  PERFORM test.ok(auth.uid() = d, '2500: the caller identity is restored after the shift');
  PERFORM test.ok(n = 6, format('2500: shifted by the 6 days since the seed (got %s)', n));
  PERFORM test.ok(public.refresh_demo_dates(sec) = 0, '2500: idempotent -- a second entry the same day shifts nothing');
  PERFORM test.reset();
  PERFORM test.ok((SELECT due_date FROM public.cards WHERE id = 'pD-k') = '2026-11-26', '2500: demo task due date moved +6 days');
  PERFORM test.ok((SELECT due_date FROM public.cards WHERE id = 'pD-n') IS NULL, '2500: a task without a due date stays without one');
  PERFORM test.ok((SELECT due_date FROM public.cards WHERE id = 'pX-k') = '2026-11-20', '2500: a project the visitor cannot see is untouched');
  PERFORM test.ok((SELECT due_date FROM public.cards WHERE id = 'pM-k') = '2026-11-20', '2500: a project where the visitor is not a viewer is untouched');
  PERFORM test.ok((SELECT due_date FROM public.cards WHERE id = 'pV-k') = '2026-11-20', '2500: a viewer project that is NOT designated is untouched');
  PERFORM test.ok((SELECT occurred_at > now() + interval '3 days' FROM public.meetings WHERE project_id = 'pD'), '2500: demo meeting moved forward');
  PERFORM test.ok((SELECT ends_at - occurred_at = interval '1 hour' FROM public.meetings WHERE project_id = 'pD'), '2500: the meeting end moved with its start (ends_at check)');
  PERFORM test.ok((SELECT occurred_at < now() FROM public.meetings WHERE project_id = 'pX'), '2500: private meeting untouched');
  PERFORM test.ok((SELECT created_at > now() FROM public.task_comments WHERE id = 'cm1'), '2500: demo comment time moved with the data');
  PERFORM test.ok((SELECT count(*) FROM public.activity_logs WHERE created_at <= now() + interval '7 days') = acts, '2500: the shift emits no activity events');
  PERFORM test.ok((SELECT shifted_days FROM public.demo_date_anchors WHERE project_id = 'pD') = 6, '2500: the anchor records the shift');
  PERFORM test.ok(NOT EXISTS (SELECT 1 FROM public.demo_date_anchors WHERE project_id IN ('pX', 'pM', 'pV')), '2500: no anchor is ever created automatically');
  PERFORM test.ok((SELECT version > 1 FROM public.cards WHERE id = 'pD-k'), '2500: the normal card triggers ran (version bump), no bypass');
  PERFORM test.ok((SELECT updated_at > now() + interval '5 days' FROM public.cards WHERE id = 'pD-k'), '2500: updated_at moved with the data');
END $$;
