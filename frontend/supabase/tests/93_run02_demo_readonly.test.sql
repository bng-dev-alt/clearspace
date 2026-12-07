-- RUN 02 security fix (migration 2600): the registered public demo identity cannot write anything; system work and every other role keep
-- their rights. The demo user here starts like the production weakness: it already OWNS a project of its own (created before the fix).
DO $$
DECLARE
  sec text;
  o uuid := test.mkuser('ro-owner@example.test');   -- owner of pT, invites demo as viewer and m as member
  m uuid := test.mkuser('ro-member@example.test');  -- member (editor) of pT
  d uuid := test.mkuser('ro-demo@example.test');    -- the shared demo identity: viewer of pT, owner of pX (pre-fix abuse)
  n uuid := test.mkuser('ro-normal@example.test');  -- unrelated normal user (flags its own metadata as demo: changes nothing)
  r uuid; missing text; k int;
BEGIN
  sec := test.ai_secret();   -- registered once as admin (the helper writes server_trust; the real server never does)
  PERFORM test.act_as(o, 'ro-owner@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pT', 'Team');
  INSERT INTO public.columns (id, project_id, name, position) VALUES ('pT-c', 'pT', 'Todo', 0);
  INSERT INTO public.cards (id, column_id, title, due_date) VALUES ('pT-k', 'pT-c', 'Úkol', '2026-11-20');
  PERFORM test.act_as(d, 'ro-demo@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pX', 'Demo own');
  INSERT INTO public.columns (id, project_id, name, position) VALUES ('pX-c', 'pX', 'Todo', 0);
  PERFORM test.reset();
  INSERT INTO public.project_members (project_id, member_id, project_role) SELECT 'pT', id, 'viewer' FROM public.workspace_members WHERE profile_id = d;
  INSERT INTO public.project_members (project_id, member_id, project_role) SELECT 'pT', id, 'member' FROM public.workspace_members WHERE profile_id = m;
  UPDATE public.projects SET created_at = now() - interval '3 days' WHERE id = 'pT';
  INSERT INTO public.demo_date_anchors (project_id, anchored_on) VALUES ('pT', (now() AT TIME ZONE 'Europe/Prague')::date - 3);   -- designated (RUN 03)

  -- registration: server secret only, idempotent
  PERFORM test.act_as(d, 'ro-demo@example.test');
  PERFORM test.throws($q$select public.register_demo_account('wrong-secret-wrong-secret-wrong-secret!!')$q$, '42501', '2600: registration needs the server secret');
  PERFORM test.ok(NOT public.is_demo_account(), '2600: not a demo account before registration');
  PERFORM public.register_demo_account(sec);
  PERFORM public.register_demo_account(sec);
  PERFORM test.ok(public.is_demo_account(), '2600: registered (twice = idempotent)');
  PERFORM test.throws($q$select count(*) from public.demo_accounts$q$, '42501', '2600: clients cannot read the registry');
  PERFORM test.act_as_anon();
  PERFORM test.throws(format($q$select public.register_demo_account(%1$L)$q$, sec), '42501', '2600: anonymous callers cannot register');

  -- the demo identity still READS what it may read
  PERFORM test.act_as(d, 'ro-demo@example.test');
  PERFORM test.ok((SELECT count(*) FROM public.cards WHERE project_id = 'pT') = 1, '2600: demo still reads the shared project');

  -- every write path is refused: own project, own workspace and profile, shared project, invitations, membership, files, ledger, history
  PERFORM test.throws($q$insert into public.projects (id, name) values ('pY', 'new')$q$, '42501', '2600: demo cannot create a project', 'jen ke čtení');
  PERFORM test.throws($q$update public.projects set name = 'renamed' where id = 'pX'$q$, '42501', '2600: demo cannot rename its own project');
  PERFORM test.throws($q$delete from public.projects where id = 'pX'$q$, '42501', '2600: demo cannot delete its own project');
  PERFORM test.throws($q$insert into public.cards (id, column_id, title) values ('pX-k', 'pX-c', 'x')$q$, '42501', '2600: demo cannot add a task (own project)');
  PERFORM test.throws($q$update public.cards set title = 'x' where id = 'pT-k'$q$, '42501', '2600: demo cannot edit a task');
  PERFORM test.throws($q$insert into public.task_comments (id, card_id, author_name, content) values ('c1', 'pT-k', 'x', 'spam')$q$, '42501', '2600: demo cannot comment');
  PERFORM test.throws($q$update public.profiles set display_name = 'Hacked' where id = auth.uid()$q$, '42501', '2600: demo cannot change the shared profile');
  PERFORM test.throws($q$update public.workspace_members set full_name = 'Hacked' where profile_id = auth.uid()$q$, '42501', '2600: demo cannot change its workspace member');
  PERFORM test.throws($q$insert into public.workspace_members (id, owner_id, full_name, initials) values ('wm-x', auth.uid(), 'X', 'X')$q$, '42501', '2600: demo cannot add a workspace member');
  PERFORM test.throws($q$select public.create_project_invitation('pX', 'victim@example.test', 'member')$q$, '42501', '2600: demo cannot invite (no invitation e-mail can be triggered)');
  PERFORM test.throws($q$insert into public.dashboard_layouts (project_id, registry_version, layout) values (null, 1, '[]')$q$, '42501', '2600: demo cannot store a dashboard layout');
  PERFORM test.throws($q$update public.notifications set read_at = now()$q$, '42501', '2600: demo cannot change shared notification state');
  PERFORM test.throws($q$select public.clear_assistant_history(null)$q$, '42501', '2600: demo cannot touch assistant history');
  PERFORM test.throws(format($q$select * from public.ai_reserve(%1$L, 'workspace_assistant', null, 0, 100, 1000, 100000)$q$, sec), '42501', '2600: demo cannot open a ledger reservation (no paid AI / transcription)');
  PERFORM test.throws($q$insert into storage.objects (bucket_id, name) values ('task-resources', 'pX/pX-k/x.txt')$q$, '42501', '2600: demo cannot upload a file');

  -- the system date shift still works for the registered demo identity (no demo uid inside the shift)
  k := public.refresh_demo_dates(sec);
  PERFORM test.ok(k = 3, format('2600: refresh_demo_dates still shifts the demo data (%s days)', k));
  PERFORM test.ok(auth.uid() = d AND public.is_demo_account(), '2600: the caller is the demo identity again after the shift');
  PERFORM test.throws($q$insert into public.projects (id, name) values ('pZ', 'after')$q$, '42501', '2600: the guard is back on after the shift');

  -- every other role keeps its rights
  PERFORM test.act_as(o, 'ro-owner@example.test');
  INSERT INTO public.cards (id, column_id, title) VALUES ('pT-k2', 'pT-c', 'Owner task');
  UPDATE public.projects SET name = 'Team 2' WHERE id = 'pT';
  PERFORM test.ok((SELECT name FROM public.projects WHERE id = 'pT') = 'Team 2', '2600: owner still edits');
  PERFORM test.act_as(m, 'ro-member@example.test');
  UPDATE public.cards SET title = 'Member edit' WHERE id = 'pT-k2';
  PERFORM test.ok((SELECT title FROM public.cards WHERE id = 'pT-k2') = 'Member edit', '2600: member still edits tasks');
  INSERT INTO public.projects (id, name) VALUES ('pM', 'Member own');
  PERFORM test.ok(EXISTS (SELECT 1 FROM public.projects WHERE id = 'pM'), '2600: a normal user still creates projects');
  PERFORM test.act_as(n, 'ro-normal@example.test');
  PERFORM test.reset();
  UPDATE auth.users SET raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || '{"demo": true}' WHERE id = n;
  PERFORM test.act_as(n, 'ro-normal@example.test');
  INSERT INTO public.projects (id, name) VALUES ('pN', 'Normal own');
  PERFORM test.ok(NOT public.is_demo_account(), '2600: a self-set metadata flag does not make a demo account (and does not restrict)');
  PERFORM test.throws(format($q$select public.refresh_demo_dates(%1$L)$q$, sec), '42501', '2600: date shift refuses an unregistered (metadata-flagged) user');

  -- coverage: every public table carries the guard (a later migration must call demo_guard_all_tables())
  PERFORM test.reset();
  SELECT string_agg(c.relname, ', ') INTO missing FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
   WHERE s.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname NOT IN ('demo_accounts', 'demo_date_anchors')
     AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'zz_demo_readonly');
  PERFORM test.ok(missing IS NULL, format('2600: every public table has zz_demo_readonly (missing: %s)', coalesce(missing, 'none')));
  PERFORM test.ok((SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND permissive = 'RESTRICTIVE' AND policyname LIKE 'Demo account%') = 3, '2600: three restrictive storage policies');

  -- auth: credentials / e-mail / metadata of the demo identity are frozen when the auth guard could be installed
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'zz_demo_auth_guard' AND tgrelid = 'auth.users'::regclass) THEN
    PERFORM test.throws(format($q$update auth.users set encrypted_password = 'x' where id = %L$q$, d), '42501', '2600: demo password cannot be changed');
    PERFORM test.throws(format($q$update auth.users set email = 'evil@example.test' where id = %L$q$, d), '42501', '2600: demo e-mail cannot be changed');
    PERFORM test.throws(format($q$update auth.users set raw_user_meta_data = '{"demo": false}' where id = %L$q$, d), '42501', '2600: demo metadata cannot be changed');
    UPDATE auth.users SET last_sign_in_at = now() WHERE id = d;
    PERFORM test.ok(true, '2600: sign-in bookkeeping on the demo identity still works');
    PERFORM set_config('clearspace.demo_admin', 'on', true);
    UPDATE auth.users SET encrypted_password = encrypted_password || '' WHERE id = d;
    PERFORM set_config('clearspace.demo_admin', '', true);
    PERFORM test.ok(true, '2600: an operator can change the demo identity with clearspace.demo_admin = on');
    UPDATE auth.users SET raw_user_meta_data = '{"x": 1}' WHERE id = n;
    PERFORM test.ok(true, '2600: other users keep changing their own metadata');
  ELSE
    RAISE NOTICE 'ok - 2600: auth guard not installable here (hosted fallback: Supabase Auth "Secure password change")';
  END IF;
END $$;
