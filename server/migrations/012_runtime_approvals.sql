BEGIN;
CREATE TABLE runspell.runtime_approvals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),run_id uuid NOT NULL REFERENCES runspell.runtime_runs(id),workspace_id uuid NOT NULL,
 node_id text NOT NULL,proposal_hash text NOT NULL,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','expired')),
 expires_at timestamptz NOT NULL,decided_by uuid REFERENCES runspell.users(id),
 FOREIGN KEY(workspace_id,run_id) REFERENCES runspell.runtime_runs(workspace_id,id),UNIQUE(run_id,node_id,proposal_hash)
);
ALTER TABLE runspell.runtime_approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY approvals_member ON runspell.runtime_approvals USING(runspell.workspace_role(workspace_id) IS NOT NULL);
GRANT SELECT ON runspell.runtime_approvals TO runspell_runtime;
CREATE FUNCTION runspell.runtime_worker_approval(target_run uuid,target_node text,target_hash text,ttl integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE wid uuid;result text;
BEGIN
 IF ttl<1 OR ttl>86400 THEN RAISE EXCEPTION 'INVALID_APPROVAL_EXPIRY';END IF;
 SELECT workspace_id INTO wid FROM runspell.runtime_runs WHERE id=target_run AND status='running';
 IF NOT FOUND THEN RAISE EXCEPTION 'RUN_NOT_RUNNING';END IF;
 INSERT INTO runspell.runtime_approvals(run_id,workspace_id,node_id,proposal_hash,expires_at) VALUES(target_run,wid,target_node,target_hash,clock_timestamp()+make_interval(secs=>ttl)) ON CONFLICT DO NOTHING;
 UPDATE runspell.runtime_approvals SET status='expired' WHERE run_id=target_run AND node_id=target_node AND proposal_hash=target_hash AND status='pending' AND expires_at<=clock_timestamp();
 SELECT status INTO result FROM runspell.runtime_approvals WHERE run_id=target_run AND node_id=target_node AND proposal_hash=target_hash;
 RETURN result;
END;$$;
CREATE FUNCTION runspell.decide_runtime_approval(target_workspace uuid,target_approval uuid,decision text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target_run uuid;
BEGIN
 IF runspell.workspace_role(target_workspace) IS NULL OR decision NOT IN ('approved','rejected') THEN RAISE insufficient_privilege;END IF;
 UPDATE runspell.runtime_approvals SET status=decision,decided_by=NULLIF(current_setting('runspell.user_id',true),'')::uuid
 WHERE workspace_id=target_workspace AND id=target_approval AND status='pending' AND expires_at>clock_timestamp()
 AND EXISTS(SELECT 1 FROM runspell.runtime_runs r WHERE r.id=runtime_approvals.run_id AND r.status='awaiting_approval' AND NOT r.cancel_requested) RETURNING run_id INTO target_run;
 IF target_run IS NULL THEN RETURN NULL;END IF;
 UPDATE runspell.runtime_runs SET status='accepted' WHERE id=target_run;
 INSERT INTO runspell.runtime_outbox(run_id,workspace_id,dispatch_key)VALUES(target_run,target_workspace,target_approval::text)ON CONFLICT DO NOTHING;
 RETURN target_run;
END;$$;
CREATE OR REPLACE FUNCTION runspell.finish_runtime_run(target_run uuid,final_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF final_status NOT IN ('succeeded','failed','cancelled','needs_attention','awaiting_approval') THEN RAISE EXCEPTION 'INVALID_RUN_STATUS';END IF;
 UPDATE runspell.runtime_runs SET status=final_status WHERE id=target_run AND status='running';
 DELETE FROM runspell.runtime_outbox WHERE run_id=target_run;
END;$$;
REVOKE ALL ON FUNCTION runspell.runtime_worker_approval(uuid,text,text,integer),runspell.decide_runtime_approval(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runspell.runtime_worker_approval(uuid,text,text,integer) TO runspell_mock_worker;
GRANT EXECUTE ON FUNCTION runspell.decide_runtime_approval(uuid,uuid,text) TO runspell_runtime;
COMMIT;
