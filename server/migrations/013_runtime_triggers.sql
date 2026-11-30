BEGIN;
CREATE TABLE runspell.runtime_triggers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,workflow_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES runspell.users(id),kind text NOT NULL CHECK(kind IN ('github','webhook','schedule')),
 envelope text,configuration jsonb NOT NULL DEFAULT '{}'::jsonb,enabled boolean NOT NULL DEFAULT false,
 provider_id text,next_run timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(workspace_id,workflow_id)REFERENCES runspell.workflows(workspace_id,id)
);
CREATE TABLE runspell.runtime_events(trigger_id uuid NOT NULL REFERENCES runspell.runtime_triggers(id),event_id text NOT NULL,run_id uuid REFERENCES runspell.runtime_runs(id),PRIMARY KEY(trigger_id,event_id));
ALTER TABLE runspell.runtime_triggers ENABLE ROW LEVEL SECURITY;
ALTER TABLE runspell.runtime_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY triggers_read ON runspell.runtime_triggers FOR SELECT USING(runspell.workspace_role(workspace_id) IS NOT NULL);
CREATE POLICY triggers_write ON runspell.runtime_triggers FOR ALL USING(runspell.workspace_role(workspace_id) IN ('owner','admin','editor'))WITH CHECK(runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
GRANT SELECT,INSERT,UPDATE,DELETE ON runspell.runtime_triggers TO runspell_runtime;
REVOKE ALL ON runspell.runtime_events FROM PUBLIC,runspell_runtime;
CREATE FUNCTION runspell.runtime_worker_trigger(target_trigger uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ SELECT to_jsonb(t) FROM runspell.runtime_triggers t WHERE id=target_trigger AND enabled;$$;
CREATE FUNCTION runspell.admit_runtime_event(target_trigger uuid,delivery text,inputs jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE binding runspell.runtime_triggers;version runspell.runtime_versions;result uuid;
BEGIN
 IF char_length(delivery)>200 OR delivery='' OR pg_column_size(inputs)>65536 THEN RAISE EXCEPTION 'INVALID_EVENT';END IF;
 SELECT * INTO binding FROM runspell.runtime_triggers WHERE id=target_trigger AND enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF binding.kind='github' AND EXISTS(SELECT 1 FROM jsonb_array_elements(version.definition->'nodes')n WHERE n->>'actionType'='github.read_pr' AND lower((n->'config'->>'owner')||'/'||(n->'config'->>'repository'))<>lower(inputs->>'repository')) THEN RETURN NULL;END IF;
 SELECT run_id INTO result FROM runspell.runtime_events WHERE trigger_id=target_trigger AND event_id=delivery;
 IF FOUND THEN RETURN result;END IF;
 IF NOT EXISTS(SELECT 1 FROM runspell.workspace_members m WHERE m.workspace_id=binding.workspace_id AND m.user_id=binding.actor_id AND m.role IN ('owner','admin','editor'))THEN RETURN NULL;END IF;
 SELECT v.* INTO version FROM runspell.workflows w JOIN runspell.runtime_versions v ON v.id=w.active_runtime_version_id AND v.workspace_id=w.workspace_id WHERE w.workspace_id=binding.workspace_id AND w.id=binding.workflow_id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF binding.kind='schedule' AND binding.configuration->>'overlap'='skip' AND EXISTS(SELECT 1 FROM runspell.runtime_runs r WHERE r.workspace_id=binding.workspace_id AND r.workflow_id=binding.workflow_id AND r.status IN ('accepted','running','awaiting_approval'))THEN
  INSERT INTO runspell.runtime_events(trigger_id,event_id)VALUES(target_trigger,delivery);RETURN NULL;
 END IF;
 INSERT INTO runspell.runtime_runs(workspace_id,actor_id,workflow_id,definition,mode,source,idempotency_key,version_id,trigger_input)
 VALUES(binding.workspace_id,binding.actor_id,binding.workflow_id,version.definition,version.mode,CASE WHEN binding.kind='schedule' THEN 'schedule' ELSE 'webhook' END,'trigger:'||target_trigger::text||':'||delivery,version.id,inputs) RETURNING id INTO result;
 INSERT INTO runspell.runtime_events(trigger_id,event_id,run_id)VALUES(target_trigger,delivery,result);
 INSERT INTO runspell.runtime_outbox(workspace_id,run_id)VALUES(binding.workspace_id,result);RETURN result;
END;$$;
REVOKE ALL ON FUNCTION runspell.runtime_worker_trigger(uuid),runspell.admit_runtime_event(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runspell.runtime_worker_trigger(uuid),runspell.admit_runtime_event(uuid,text,jsonb) TO runspell_mock_worker;
COMMIT;
