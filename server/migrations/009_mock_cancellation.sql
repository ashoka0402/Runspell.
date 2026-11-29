BEGIN;

ALTER TABLE runspell.runs
  DROP CONSTRAINT runs_status_check,
  DROP CONSTRAINT runs_mock_outcome_check,
  ADD CONSTRAINT runs_status_check CHECK (status IN ('accepted', 'succeeded', 'failed', 'cancelled')),
  ADD CONSTRAINT runs_mock_outcome_check CHECK (
    (status = 'accepted' AND finished_at IS NULL AND result IS NULL)
    OR (
      status IN ('succeeded', 'failed', 'cancelled')
      AND finished_at IS NOT NULL
      AND jsonb_typeof(result) = 'object'
      AND result->>'evidence' IS NOT DISTINCT FROM 'simulated'
    )
  );

CREATE FUNCTION runspell.cancel_mock_run(target_workspace uuid, target_run uuid)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  actor_id uuid := NULLIF(current_setting('runspell.user_id', true), '')::uuid;
  member_role text;
  current_status text;
BEGIN
  SELECT m.role INTO member_role FROM runspell.workspace_members AS m
  WHERE m.workspace_id = target_workspace AND m.user_id = actor_id FOR SHARE;
  IF member_role IS NULL OR member_role NOT IN ('owner', 'admin', 'editor') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Mock cancellation requires workspace edit access';
  END IF;

  SELECT r.status INTO current_status
  FROM runspell.dispatch_outbox AS o
  JOIN runspell.runs AS r ON r.workspace_id = o.workspace_id AND r.id = o.run_id
  WHERE o.workspace_id = target_workspace AND o.run_id = target_run AND r.mode = 'mock'
  FOR UPDATE OF o, r;

  IF NOT FOUND THEN
    SELECT r.status INTO current_status FROM runspell.runs AS r
    WHERE r.workspace_id = target_workspace AND r.id = target_run AND r.mode = 'mock' FOR UPDATE;
    RETURN current_status = 'cancelled';
  END IF;
  IF current_status <> 'accepted' THEN
    RETURN false;
  END IF;

  UPDATE runspell.runs AS r
  SET status = 'cancelled', finished_at = clock_timestamp(),
      result = '{"evidence":"simulated","code":"MOCK_RUN_CANCELLED"}'::jsonb
  WHERE r.workspace_id = target_workspace AND r.id = target_run AND r.status = 'accepted';
  DELETE FROM runspell.dispatch_outbox AS o
  WHERE o.workspace_id = target_workspace AND o.run_id = target_run;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION runspell.cancel_mock_run(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runspell.cancel_mock_run(uuid, uuid) TO runspell_runtime;

COMMIT;
