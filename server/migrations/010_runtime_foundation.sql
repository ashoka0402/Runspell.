BEGIN;
ALTER TABLE runspell.connections ADD CONSTRAINT connections_workspace_unique UNIQUE (workspace_id,id);
CREATE TABLE runspell.runtime_credentials (
  workspace_id uuid NOT NULL REFERENCES runspell.workspaces(id),
  connection_id uuid NOT NULL,
  envelope text NOT NULL,
  verified_at timestamptz,
  PRIMARY KEY (workspace_id, connection_id),
  FOREIGN KEY (workspace_id,connection_id) REFERENCES runspell.connections(workspace_id,id)
);
CREATE TABLE runspell.runtime_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES runspell.workspaces(id),
  actor_id uuid NOT NULL REFERENCES runspell.users(id),
  workflow_id uuid NOT NULL,
  definition jsonb NOT NULL,
  mode text NOT NULL CHECK (mode IN ('read_only', 'controlled_write')),
  source text NOT NULL CHECK (source IN ('manual', 'webhook', 'schedule')),
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','running','awaiting_approval','succeeded','failed','cancelled','needs_attention')),
  cancel_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (workspace_id, workflow_id, actor_id, idempotency_key)
);
CREATE TABLE runspell.runtime_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  revision integer NOT NULL,
  definition jsonb NOT NULL,
  mode text NOT NULL CHECK(mode IN ('read_only','controlled_write')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(workspace_id,workflow_id) REFERENCES runspell.workflows(workspace_id,id),
  UNIQUE(workspace_id,workflow_id,id),
  UNIQUE(workspace_id,workflow_id,revision,mode)
);
ALTER TABLE runspell.runtime_runs ADD COLUMN version_id uuid NOT NULL REFERENCES runspell.runtime_versions(id),
  ADD COLUMN trigger_input jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT runtime_runs_scoped_id UNIQUE(workspace_id,id),
  ADD FOREIGN KEY(workspace_id,workflow_id,version_id) REFERENCES runspell.runtime_versions(workspace_id,workflow_id,id);
ALTER TABLE runspell.workflows ADD COLUMN active_runtime_version_id uuid,
  ADD FOREIGN KEY(workspace_id,id,active_runtime_version_id) REFERENCES runspell.runtime_versions(workspace_id,workflow_id,id);
GRANT UPDATE(active_runtime_version_id) ON runspell.workflows TO runspell_runtime;
ALTER TABLE runspell.runtime_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_runtime_versions ON runspell.runtime_versions FOR SELECT USING(runspell.workspace_role(workspace_id) IS NOT NULL);
CREATE POLICY insert_runtime_versions ON runspell.runtime_versions FOR INSERT WITH CHECK(runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
GRANT SELECT,INSERT ON runspell.runtime_versions TO runspell_runtime;
CREATE TABLE runspell.runtime_steps (
  run_id uuid NOT NULL REFERENCES runspell.runtime_runs(id),
  workspace_id uuid NOT NULL REFERENCES runspell.workspaces(id),
  node_id text NOT NULL,
  status text NOT NULL,
  operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  attempt integer NOT NULL DEFAULT 1,
  output jsonb,
  input_hash text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, node_id)
);
CREATE TABLE runspell.runtime_outbox (
  run_id uuid PRIMARY KEY REFERENCES runspell.runtime_runs(id),
  workspace_id uuid NOT NULL REFERENCES runspell.workspaces(id),
  dispatch_key text NOT NULL DEFAULT 'initial',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE runspell.runtime_steps ADD FOREIGN KEY(workspace_id,run_id) REFERENCES runspell.runtime_runs(workspace_id,id);
ALTER TABLE runspell.runtime_outbox ADD FOREIGN KEY(workspace_id,run_id) REFERENCES runspell.runtime_runs(workspace_id,id);
ALTER TABLE runspell.runtime_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE runspell.runtime_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE runspell.runtime_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE runspell.runtime_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY credentials_member ON runspell.runtime_credentials USING (runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
CREATE POLICY runtime_runs_read ON runspell.runtime_runs FOR SELECT USING (runspell.workspace_role(workspace_id) IS NOT NULL);
CREATE POLICY runtime_runs_write ON runspell.runtime_runs FOR ALL USING (runspell.workspace_role(workspace_id) IN ('owner','admin','editor')) WITH CHECK (runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
CREATE POLICY runtime_steps_read ON runspell.runtime_steps FOR SELECT USING (runspell.workspace_role(workspace_id) IS NOT NULL);
CREATE POLICY runtime_steps_write ON runspell.runtime_steps FOR ALL USING (runspell.workspace_role(workspace_id) IN ('owner','admin','editor')) WITH CHECK (runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
CREATE POLICY runtime_outbox_read ON runspell.runtime_outbox FOR SELECT USING (runspell.workspace_role(workspace_id) IS NOT NULL);
CREATE POLICY runtime_outbox_write ON runspell.runtime_outbox FOR ALL USING (runspell.workspace_role(workspace_id) IN ('owner','admin','editor')) WITH CHECK (runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
GRANT SELECT,INSERT,UPDATE ON runspell.runtime_credentials,runspell.runtime_runs,runspell.runtime_steps,runspell.runtime_outbox TO runspell_runtime;
COMMIT;


