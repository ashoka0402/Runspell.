BEGIN;
CREATE TABLE runspell.runtime_sessions(run_id uuid PRIMARY KEY REFERENCES runspell.runtime_runs(id),provider_id text NOT NULL,closed boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON runspell.runtime_sessions FROM PUBLIC,runspell_runtime;
CREATE FUNCTION runspell.runtime_worker_session(target_run uuid,session_id text,is_closed boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  INSERT INTO runspell.runtime_sessions(run_id,provider_id,closed) SELECT id,session_id,is_closed FROM runspell.runtime_runs WHERE id=target_run AND status='running'
  ON CONFLICT(run_id) DO UPDATE SET closed=EXCLUDED.closed WHERE runtime_sessions.provider_id=EXCLUDED.provider_id;
$$;
CREATE FUNCTION runspell.claim_runtime_run(target_run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE claimed runspell.runtime_runs;
BEGIN
  UPDATE runspell.runtime_runs SET status='running' WHERE id=target_run AND status='accepted' AND NOT cancel_requested RETURNING * INTO claimed;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(claimed);
END;$$;
CREATE FUNCTION runspell.runtime_worker_connections(target_run uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'origin',c.origin,'envelope',s.envelope)),'[]'::jsonb)
  FROM runspell.runtime_runs r JOIN runspell.connections c ON c.workspace_id=r.workspace_id
  JOIN runspell.runtime_credentials s ON s.workspace_id=c.workspace_id AND s.connection_id=c.id
  WHERE r.id=target_run AND r.status='running' AND c.revoked_at IS NULL AND s.verified_at IS NOT NULL;
$$;
CREATE FUNCTION runspell.runtime_worker_read(target_run uuid,target_node text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('status',s.status,'operationId',s.operation_id,'output',s.output,'inputHash',s.input_hash)
  FROM runspell.runtime_steps s JOIN runspell.runtime_runs r ON r.id=s.run_id AND r.workspace_id=s.workspace_id
  WHERE r.id=target_run AND r.status='running' AND s.node_id=target_node;
$$;
CREATE FUNCTION runspell.runtime_worker_save(target_run uuid,target_node text,value jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE wid uuid;
BEGIN
  SELECT workspace_id INTO wid FROM runspell.runtime_runs WHERE id=target_run AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RUN_NOT_RUNNING'; END IF;
  IF value->>'status' NOT IN ('running','succeeded','needs_attention','failed') THEN RAISE EXCEPTION 'INVALID_STEP_STATUS'; END IF;
  INSERT INTO runspell.runtime_steps(run_id,workspace_id,node_id,status,operation_id,output,input_hash) VALUES(target_run,wid,target_node,value->>'status',(value->>'operationId')::uuid,value->'output',value->>'inputHash')
  ON CONFLICT(run_id,node_id) DO UPDATE SET status=EXCLUDED.status,output=EXCLUDED.output,input_hash=EXCLUDED.input_hash,updated_at=clock_timestamp();
END;$$;
CREATE FUNCTION runspell.runtime_worker_cancelled(target_run uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT NOT EXISTS(SELECT 1 FROM runspell.runtime_runs r WHERE r.id=target_run AND r.status='running' AND NOT r.cancel_requested)
    OR EXISTS(SELECT 1 FROM runspell.runtime_runs r JOIN runspell.connections c ON c.workspace_id=r.workspace_id WHERE r.id=target_run AND c.revoked_at IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.definition->'nodes') n WHERE n->>'connectionId'='connection_'||replace(c.id::text,'-','')));
$$;
CREATE FUNCTION runspell.finish_runtime_run(target_run uuid,final_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF final_status NOT IN ('succeeded','failed','cancelled','needs_attention') THEN RAISE EXCEPTION 'INVALID_RUN_STATUS'; END IF;
  UPDATE runspell.runtime_runs SET status=final_status WHERE id=target_run AND status='running';
  DELETE FROM runspell.runtime_outbox WHERE run_id=target_run;
END;$$;
REVOKE ALL ON FUNCTION runspell.claim_runtime_run(uuid),runspell.runtime_worker_connections(uuid),runspell.runtime_worker_read(uuid,text),runspell.runtime_worker_save(uuid,text,jsonb),runspell.runtime_worker_cancelled(uuid),runspell.finish_runtime_run(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION runspell.runtime_worker_session(uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runspell.runtime_worker_session(uuid,text,boolean) TO runspell_mock_worker;
GRANT EXECUTE ON FUNCTION runspell.claim_runtime_run(uuid),runspell.runtime_worker_connections(uuid),runspell.runtime_worker_read(uuid,text),runspell.runtime_worker_save(uuid,text,jsonb),runspell.runtime_worker_cancelled(uuid),runspell.finish_runtime_run(uuid,text) TO runspell_mock_worker;
COMMIT;
