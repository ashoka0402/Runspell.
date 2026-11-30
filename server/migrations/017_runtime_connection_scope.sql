BEGIN;

CREATE OR REPLACE FUNCTION runspell.runtime_worker_connections(target_run uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'origin',c.origin,'envelope',s.envelope)),'[]'::jsonb)
    FROM runspell.runtime_runs r JOIN runspell.connections c ON c.workspace_id=r.workspace_id
    JOIN runspell.runtime_credentials s ON s.workspace_id=c.workspace_id AND s.connection_id=c.id
    WHERE r.id=target_run AND r.status='running' AND c.revoked_at IS NULL AND s.verified_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.definition->'nodes') node
      WHERE node->>'connectionId'='connection_'||replace(c.id::text,'-',''));
$$;

CREATE OR REPLACE FUNCTION runspell.runtime_worker_session(target_run uuid,session_id text,is_closed boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF is_closed THEN
    UPDATE runspell.runtime_sessions SET closed=true WHERE run_id=target_run AND provider_id=session_id;
    RETURN;
  END IF;
  PERFORM 1 FROM runspell.runtime_runs WHERE id=target_run AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RUN_NOT_RUNNING'; END IF;
  INSERT INTO runspell.runtime_sessions AS session (run_id,provider_id,closed)
    VALUES(target_run,session_id,false)
    ON CONFLICT(run_id) DO UPDATE SET provider_id=EXCLUDED.provider_id,closed=false,created_at=clock_timestamp()
    WHERE session.closed;
  IF NOT FOUND THEN RAISE EXCEPTION 'BROWSER_SESSION_STILL_OPEN'; END IF;
END;$$;

COMMIT;
