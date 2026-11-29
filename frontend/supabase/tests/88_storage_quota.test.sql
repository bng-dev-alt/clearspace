-- RUN 12 FINAL (migration 2100): the per-account storage quota holds in the database for EVERY writer (the Storage API writes the
-- real row as superuser). Sequential checks here; the concurrent ones run over the real Storage API (storage_quota_http.mjs).
DO $$
DECLARE
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  f text := 'pQ/' || gen_random_uuid();
BEGIN
  -- meeting audio: 4 per meeting folder (also across accounts), 20 per account and 24 h
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) SELECT 'meeting-audio', f || '/f' || g || '.mp3', a, a::text, '{"size": 1000}' FROM generate_series(1, 4) g;
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('meeting-audio', %L, %L, %L, '{"size": 1000}')$q$, f || '/f5.mp3', a, a::text),
    '42501', '2100: a 5th object in one meeting folder is refused for every writer (here: the superuser path of the Storage API)');
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('meeting-audio', %L, %L, %L, '{"size": 1000}')$q$, f || '/b.mp3', b, b::text),
    '42501', '2100: the per-meeting bound is not per account (another member cannot add a 5th)');
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata)
    SELECT 'meeting-audio', 'pQ/' || gen_random_uuid() || '/x.mp3', a, a::text, '{"size": 1000}' FROM generate_series(1, 16) g;
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('meeting-audio', %L, %L, %L, '{"size": 1000}')$q$, 'pQ/' || gen_random_uuid() || '/y.mp3', a, a::text),
    '42501', '2100: the 21st meeting-audio object of an account within 24 h is refused');
  UPDATE storage.objects SET created_at = now() - interval '25 hours' WHERE owner = a AND bucket_id = 'meeting-audio' AND name NOT LIKE f || '/%';
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) VALUES ('meeting-audio', 'pQ/' || gen_random_uuid() || '/z.mp3', a, a::text, '{"size": 1000}');
  PERFORM test.ok(true, '2100 control: objects older than 24 h do not count against the daily bound (they still count as bytes)');
  -- task files: 100 per account and 24 h
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) SELECT 'task-resources', 'tasks/kQ/t' || g, b, b::text, '{"size": 10}' FROM generate_series(1, 100) g;
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('task-resources', 'tasks/kQ/t101', %L, %L, '{"size": 10}')$q$, b, b::text),
    '42501', '2100: the 101st task file of an account within 24 h is refused');
  -- bytes: 1 GiB per account over both buckets; a missing size counts as the declared contentLength, else the bucket limit
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata, created_at)
    VALUES ('task-resources', 'tasks/kQ/ballast', a, a::text, jsonb_build_object('size', 1073741824 - 21000 - 1024), now() - interval '2 days');   -- + the 21 audio objects of 1000 bytes above = 1 GiB - 1 KiB
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('task-resources', 'tasks/kQ/big', %L, %L, '{"size": 4096}')$q$, a, a::text),
    '42501', '2100: an object that takes the account past 1 GiB is refused');
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('task-resources', 'tasks/kQ/trial', %L, %L, '{"contentLength": 4096}')$q$, a, a::text),
    '42501', '2100: the Storage API trial insert (declared contentLength, no size yet) is refused early too');
  PERFORM test.throws(format($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('task-resources', 'tasks/kQ/nosize', %L, %L, '{}')$q$, a, a::text),
    '42501', '2100: an object without any size counts as the bucket file size limit');
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) VALUES ('task-resources', 'tasks/kQ/small', a, a::text, '{"size": 512}');
  PERFORM test.throws($q$update storage.objects set metadata = '{"size": 900000}' where name = 'tasks/kQ/small'$q$,
    '42501', '2100: growing an object past the quota by an update is refused');
  DELETE FROM storage.objects WHERE name = 'tasks/kQ/ballast';
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id, metadata) VALUES ('task-resources', 'tasks/kQ/big', a, a::text, '{"size": 4096}');
  PERFORM test.ok(true, '2100 control: deleting a file frees its bytes');
  -- server-side writes without an owner and other buckets are not counted
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('meeting-audio', f || '/server.mp3', '{"size": 1}');
  PERFORM test.ok(true, '2100 control: a write without an owner (server tooling) is not bound');
  PERFORM test.ok(NOT has_function_privilege('authenticated', 'public.storage_quota_guard()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.storage_quota_guard()', 'EXECUTE'), '2100: the trigger function is not callable by clients');
  PERFORM test.ok(EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'clearspace_storage_quota' AND tgrelid = 'storage.objects'::regclass AND tgenabled = 'O'),
    '2100: the quota trigger is installed and enabled on storage.objects');
  DELETE FROM storage.objects WHERE owner IN (a, b) OR name LIKE f || '/%';
END $$;
