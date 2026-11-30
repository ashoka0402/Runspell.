BEGIN;
ALTER TABLE runspell.runtime_steps ADD COLUMN started_at timestamptz NOT NULL DEFAULT clock_timestamp(),ADD COLUMN finished_at timestamptz,ADD COLUMN duration_ms integer;
CREATE TABLE runspell.runtime_timeline(
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,workspace_id uuid NOT NULL,run_id uuid NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),event jsonb NOT NULL,
 FOREIGN KEY(workspace_id,run_id)REFERENCES runspell.runtime_runs(workspace_id,id)
);
CREATE INDEX runtime_timeline_run ON runspell.runtime_timeline(workspace_id,run_id,sequence);
ALTER TABLE runspell.runtime_timeline ENABLE ROW LEVEL SECURITY;
CREATE POLICY timeline_read ON runspell.runtime_timeline FOR SELECT USING(runspell.workspace_role(workspace_id)IS NOT NULL);
GRANT SELECT ON runspell.runtime_timeline TO runspell_runtime;
CREATE FUNCTION runspell.capture_runtime_evidence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='runtime_runs' THEN
  INSERT INTO runspell.runtime_timeline(workspace_id,run_id,event)VALUES(NEW.workspace_id,NEW.id,jsonb_build_object('kind','run','status',NEW.status,'source',NEW.source));
 ELSE
  IF NEW.status='running' THEN NEW.started_at=clock_timestamp();NEW.finished_at=NULL;NEW.duration_ms=NULL;
  ELSE NEW.finished_at=clock_timestamp();NEW.duration_ms=GREATEST(0,(extract(epoch FROM(NEW.finished_at-NEW.started_at))*1000)::integer);END IF;
  INSERT INTO runspell.runtime_timeline(workspace_id,run_id,event)VALUES(NEW.workspace_id,NEW.run_id,jsonb_build_object('kind','step','nodeId',NEW.node_id,'status',NEW.status,'attempt',NEW.attempt,'durationMs',NEW.duration_ms,'outputFields',CASE WHEN jsonb_typeof(NEW.output)='object' THEN (SELECT jsonb_agg(k)FROM jsonb_object_keys(NEW.output)k) ELSE '[]'::jsonb END));
 END IF;
 RETURN NEW;
END;$$;
REVOKE ALL ON FUNCTION runspell.capture_runtime_evidence() FROM PUBLIC;
CREATE TRIGGER runtime_run_evidence AFTER INSERT OR UPDATE OF status ON runspell.runtime_runs FOR EACH ROW EXECUTE FUNCTION runspell.capture_runtime_evidence();
CREATE TRIGGER runtime_step_evidence BEFORE INSERT OR UPDATE ON runspell.runtime_steps FOR EACH ROW EXECUTE FUNCTION runspell.capture_runtime_evidence();
COMMIT;
