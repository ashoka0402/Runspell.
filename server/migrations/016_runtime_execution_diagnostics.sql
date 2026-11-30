BEGIN;

ALTER TABLE runspell.runtime_runs ADD COLUMN diagnostic_code text;
ALTER TABLE runspell.runtime_steps ADD COLUMN diagnostic_code text;
CREATE UNIQUE INDEX runtime_timeline_edge_once
 ON runspell.runtime_timeline(run_id, (event->>'edgeId')) WHERE event->>'kind'='edge';

CREATE OR REPLACE FUNCTION runspell.runtime_worker_save(target_run uuid,target_node text,value jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE wid uuid; definition jsonb;
BEGIN
  SELECT r.workspace_id,r.definition INTO wid,definition
    FROM runspell.runtime_runs r WHERE r.id=target_run AND r.status='running' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RUN_NOT_RUNNING'; END IF;
  IF value->>'status' NOT IN ('running','succeeded','needs_attention','failed','awaiting_approval') THEN
    RAISE EXCEPTION 'INVALID_STEP_STATUS';
  END IF;
  IF value->>'status'='running' AND value ? 'edgeIds' THEN
    INSERT INTO runspell.runtime_timeline(workspace_id,run_id,event)
    SELECT wid,target_run,jsonb_strip_nulls(jsonb_build_object(
      'kind','edge','edgeId',edge->>'id','sourceId',edge->>'source','targetId',edge->>'target','branch',edge->>'branch'))
    FROM jsonb_array_elements(definition->'edges') AS edges(edge)
    JOIN runspell.runtime_steps source_step
      ON source_step.run_id=target_run AND source_step.workspace_id=wid AND source_step.node_id=edge->>'source'
    WHERE (value->'edgeIds') ? (edge->>'id') AND edge->>'target'=target_node AND source_step.status='succeeded'
      AND (edge->>'branch' IS NULL OR edge->>'branch'=source_step.output->>'result')
    ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO runspell.runtime_steps AS step(run_id,workspace_id,node_id,status,operation_id,output,input_hash,diagnostic_code)
   VALUES(target_run,wid,target_node,value->>'status',(value->>'operationId')::uuid,value->'output',value->>'inputHash',value->>'diagnosticCode')
   ON CONFLICT(run_id,node_id) DO UPDATE SET status=EXCLUDED.status,output=EXCLUDED.output,input_hash=EXCLUDED.input_hash,
    diagnostic_code=EXCLUDED.diagnostic_code,updated_at=clock_timestamp(),
    attempt=CASE WHEN EXCLUDED.status='running' THEN step.attempt+1 ELSE step.attempt END;
END;$$;

CREATE OR REPLACE FUNCTION runspell.capture_runtime_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE input_fields jsonb;
BEGIN
  IF TG_TABLE_NAME='runtime_runs' THEN
    INSERT INTO runspell.runtime_timeline(workspace_id,run_id,event) VALUES(NEW.workspace_id,NEW.id,
      jsonb_strip_nulls(jsonb_build_object('kind','run','status',NEW.status,'source',NEW.source,'diagnosticCode',NEW.diagnostic_code)));
  ELSE
    IF NEW.status='running' THEN
      NEW.started_at=clock_timestamp(); NEW.finished_at=NULL; NEW.duration_ms=NULL;
    ELSE
      NEW.finished_at=clock_timestamp();
      NEW.duration_ms=GREATEST(0,(extract(epoch FROM(NEW.finished_at-NEW.started_at))*1000)::integer);
    END IF;
    SELECT jsonb_agg(field ORDER BY field) INTO input_fields
      FROM runspell.runtime_runs run
      CROSS JOIN LATERAL jsonb_array_elements(run.definition->'nodes') node
      CROSS JOIN LATERAL jsonb_object_keys(node->'inputs') field
      WHERE run.id=NEW.run_id AND run.workspace_id=NEW.workspace_id AND node->>'id'=NEW.node_id;
    INSERT INTO runspell.runtime_timeline(workspace_id,run_id,event) VALUES(NEW.workspace_id,NEW.run_id,
      jsonb_strip_nulls(jsonb_build_object('kind','step','nodeId',NEW.node_id,'status',NEW.status,'attempt',NEW.attempt,
        'durationMs',NEW.duration_ms,'diagnosticCode',NEW.diagnostic_code,'inputFields',COALESCE(input_fields,'[]'::jsonb),
        'outputFields',CASE WHEN jsonb_typeof(NEW.output)='object' THEN
          (SELECT COALESCE(jsonb_agg(field ORDER BY field),'[]'::jsonb) FROM jsonb_object_keys(NEW.output) field)
          ELSE '[]'::jsonb END)));
  END IF;
  RETURN NEW;
END;$$;

CREATE FUNCTION runspell.finish_runtime_run(target_run uuid,final_status text,diagnostic text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF final_status NOT IN ('succeeded','failed','cancelled','needs_attention','awaiting_approval') THEN
    RAISE EXCEPTION 'INVALID_RUN_STATUS';
  END IF;
  UPDATE runspell.runtime_runs SET status=final_status,diagnostic_code=diagnostic WHERE id=target_run AND status='running';
  DELETE FROM runspell.runtime_outbox WHERE run_id=target_run;
END;$$;
REVOKE ALL ON FUNCTION runspell.finish_runtime_run(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runspell.finish_runtime_run(uuid,text,text) TO runspell_mock_worker;

COMMIT;
