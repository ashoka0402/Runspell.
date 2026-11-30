BEGIN;
CREATE TABLE runspell.runtime_connection_leases(connection_id uuid PRIMARY KEY REFERENCES runspell.connections(id),run_id uuid NOT NULL REFERENCES runspell.runtime_runs(id),expires_at timestamptz NOT NULL);
REVOKE ALL ON runspell.runtime_connection_leases FROM PUBLIC,runspell_runtime;
CREATE FUNCTION runspell.runtime_worker_lease(target_run uuid,release boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE connection runspell.connections;holder uuid;
BEGIN
 IF release THEN DELETE FROM runspell.runtime_connection_leases WHERE run_id=target_run;RETURN true;END IF;
 FOR connection IN SELECT c.* FROM runspell.connections c JOIN runspell.runtime_runs r ON r.workspace_id=c.workspace_id WHERE r.id=target_run AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.definition->'nodes')n WHERE n->>'connectionId'='connection_'||replace(c.id::text,'-','')) ORDER BY c.id FOR UPDATE OF c LOOP
  SELECT run_id INTO holder FROM runspell.runtime_connection_leases WHERE connection_id=connection.id AND run_id<>target_run;
  IF holder IS NOT NULL THEN DELETE FROM runspell.runtime_connection_leases WHERE run_id=target_run;RETURN false;END IF;
  INSERT INTO runspell.runtime_connection_leases(connection_id,run_id,expires_at)VALUES(connection.id,target_run,clock_timestamp()+interval '6 minutes')ON CONFLICT(connection_id)DO UPDATE SET expires_at=EXCLUDED.expires_at WHERE runtime_connection_leases.run_id=target_run;
 END LOOP;
 RETURN true;
END;$$;
CREATE FUNCTION runspell.reconcile_runtime() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE affected integer;
BEGIN
 UPDATE runspell.runtime_approvals SET status='expired' WHERE status='pending' AND expires_at<=clock_timestamp();
 UPDATE runspell.runtime_runs r SET status='failed' WHERE status='awaiting_approval' AND EXISTS(SELECT 1 FROM runspell.runtime_approvals a WHERE a.run_id=r.id AND a.status='expired') AND NOT EXISTS(SELECT 1 FROM runspell.runtime_approvals a WHERE a.run_id=r.id AND a.status='pending');
 GET DIAGNOSTICS affected=ROW_COUNT;
 UPDATE runspell.runtime_runs SET status='cancelled' WHERE cancel_requested AND status IN ('accepted','awaiting_approval');
 DELETE FROM runspell.runtime_outbox o USING runspell.runtime_runs r WHERE r.id=o.run_id AND r.status IN ('failed','cancelled','succeeded','needs_attention');
 -- Never steal an expired browser lease while its provider session may remain alive.
 UPDATE runspell.runtime_runs r SET status='needs_attention' WHERE r.status='running' AND EXISTS(SELECT 1 FROM runspell.runtime_connection_leases l WHERE l.run_id=r.id AND l.expires_at<clock_timestamp());
 DELETE FROM runspell.runtime_connection_leases l USING runspell.runtime_runs r WHERE r.id=l.run_id AND r.status IN ('failed','cancelled','succeeded') AND NOT EXISTS(SELECT 1 FROM runspell.runtime_sessions s WHERE s.run_id=r.id AND NOT s.closed);
 RETURN affected;
END;$$;
CREATE FUNCTION runspell.pending_runtime_dispatches() RETURNS SETOF jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ SELECT jsonb_build_object('id',o.run_id,'key',o.dispatch_key) FROM runspell.runtime_outbox o JOIN runspell.runtime_runs r ON r.id=o.run_id WHERE r.status='accepted' AND NOT r.cancel_requested ORDER BY o.created_at LIMIT 100;$$;
REVOKE ALL ON FUNCTION runspell.runtime_worker_lease(uuid,boolean),runspell.reconcile_runtime(),runspell.pending_runtime_dispatches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runspell.runtime_worker_lease(uuid,boolean),runspell.reconcile_runtime(),runspell.pending_runtime_dispatches() TO runspell_mock_worker;
COMMIT;
