-- FINAL POLISH FP-01 (migration 2200): template columns get their role only when they are unambiguously the untouched template.
DO $$
DECLARE v_n integer;
BEGIN
  INSERT INTO public.projects (id, name) VALUES ('fpA', 'A'), ('fp.B', 'B');
  INSERT INTO public.columns (id, project_id, name, position, role, role_source) VALUES
    ('fpA-column-1', 'fpA', 'Nápady', 0, NULL, NULL),
    ('fpA-column-2', 'fpA', 'Naplánováno', 1, NULL, 'backfill'),
    ('fpA-column-3', 'fpA', 'V průběhu', 2, NULL, NULL),
    ('fpA-column-4', 'fpA', 'K revizi', 3, 'review', 'backfill'),
    ('fpA-column-5', 'fpA', 'Hotovo', 4, NULL, 'user'),          -- a person cleared it: never re-guessed
    ('fp.B-column-3', 'fp.B', 'Rozpracováno', 0, NULL, NULL),    -- renamed template column: ambiguous, left alone
    ('fp.B-column-5', 'fp.B', 'Hotovo', 1, 'doing', 'user'),     -- a person's role wins over the template
    ('fp.B-custom', 'fp.B', 'V průběhu', 2, NULL, NULL),         -- template NAME but not a template id: left alone
    ('fpA-column-9', 'fpA', 'Hotovo', 5, NULL, NULL);            -- not a template position
  INSERT INTO public.cards (id, column_id, title, position) VALUES ('fpc1', 'fpA-column-3', 'x', 0);

  v_n := public.fp01_backfill_template_roles();
  PERFORM test.ok(v_n = 3, '2200: exactly the 3 unambiguous template columns get a role (got ' || v_n || ')');
  PERFORM test.ok((SELECT role FROM public.columns WHERE id = 'fpA-column-1') = 'todo', '2200: Nápady -> todo');
  PERFORM test.ok((SELECT role FROM public.columns WHERE id = 'fpA-column-2') = 'todo', '2200: Naplánováno (earlier no-match backfill) -> todo');
  PERFORM test.ok((SELECT role || role_source FROM public.columns WHERE id = 'fpA-column-3') = 'doingbackfill', '2200: V průběhu -> doing, marked backfill');
  PERFORM test.ok((SELECT role FROM public.columns WHERE id = 'fpA-column-4') = 'review', '2200: an existing role is preserved');
  PERFORM test.ok((SELECT role IS NULL AND role_source = 'user' FROM public.columns WHERE id = 'fpA-column-5'), '2200: an explicit clear by a person is never overwritten');
  PERFORM test.ok((SELECT role IS NULL FROM public.columns WHERE id = 'fp.B-column-3'), '2200: a renamed template column is left without a role');
  PERFORM test.ok((SELECT role FROM public.columns WHERE id = 'fp.B-column-5') = 'doing', '2200: a person''s role is never replaced by the template');
  PERFORM test.ok((SELECT role IS NULL FROM public.columns WHERE id = 'fp.B-custom'), '2200: a custom column is never inferred from its name');
  PERFORM test.ok((SELECT role IS NULL FROM public.columns WHERE id = 'fpA-column-9'), '2200: only template positions 1-5');
  PERFORM test.ok((SELECT column_id || position FROM public.cards WHERE id = 'fpc1') = 'fpA-column-30', '2200: cards and positions are untouched');
  PERFORM test.ok((SELECT count(*) FROM public.fp01_column_role_backfill WHERE column_id LIKE 'fpA-%') = 3, '2200: every change is recorded for the rollback');

  v_n := public.fp01_backfill_template_roles();
  PERFORM test.ok(v_n = 0, '2200: idempotent (second run changes nothing)');

  PERFORM test.act_as(test.mkuser('fp01@x.test'), 'fp01@x.test');
  PERFORM test.throws('select public.fp01_backfill_template_roles()', '42501', '2200: clients cannot run the backfill');
  PERFORM test.throws('select * from public.fp01_column_role_backfill', '42501', '2200: clients cannot read the audit table');
  PERFORM test.reset();
END $$;
