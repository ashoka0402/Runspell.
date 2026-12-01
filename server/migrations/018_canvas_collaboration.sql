BEGIN;
CREATE TABLE runspell.canvas_rooms(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES runspell.workspaces(id),
  graph jsonb NOT NULL CHECK(jsonb_typeof(graph)='object'),
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  created_by uuid NOT NULL REFERENCES runspell.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,id)
);
CREATE TABLE runspell.canvas_presence(
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES runspell.users(id),
  session_id uuid NOT NULL,
  cursor jsonb,
  selected_id text,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,room_id,user_id,session_id),
  FOREIGN KEY(workspace_id,room_id) REFERENCES runspell.canvas_rooms(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX canvas_presence_recent ON runspell.canvas_presence(workspace_id,room_id,seen_at);
ALTER TABLE runspell.canvas_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE runspell.canvas_presence ENABLE ROW LEVEL SECURITY;
CREATE POLICY room_read ON runspell.canvas_rooms FOR SELECT TO runspell_runtime USING(runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
CREATE POLICY room_insert ON runspell.canvas_rooms FOR INSERT TO runspell_runtime WITH CHECK(runspell.workspace_role(workspace_id) IN ('owner','admin','editor') AND created_by=NULLIF(current_setting('runspell.user_id',true),'')::uuid);
CREATE POLICY room_update ON runspell.canvas_rooms FOR UPDATE TO runspell_runtime USING(runspell.workspace_role(workspace_id) IN ('owner','admin','editor')) WITH CHECK(runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
CREATE POLICY presence_read ON runspell.canvas_presence FOR SELECT TO runspell_runtime USING(runspell.workspace_role(workspace_id) IN ('owner','admin','editor'));
CREATE POLICY presence_insert ON runspell.canvas_presence FOR INSERT TO runspell_runtime WITH CHECK(runspell.workspace_role(workspace_id) IN ('owner','admin','editor') AND user_id=NULLIF(current_setting('runspell.user_id',true),'')::uuid);
CREATE POLICY presence_update ON runspell.canvas_presence FOR UPDATE TO runspell_runtime USING(runspell.workspace_role(workspace_id) IN ('owner','admin','editor') AND user_id=NULLIF(current_setting('runspell.user_id',true),'')::uuid) WITH CHECK(runspell.workspace_role(workspace_id) IN ('owner','admin','editor') AND user_id=NULLIF(current_setting('runspell.user_id',true),'')::uuid);
CREATE POLICY presence_delete ON runspell.canvas_presence FOR DELETE TO runspell_runtime USING(runspell.workspace_role(workspace_id) IN ('owner','admin','editor') AND (user_id=NULLIF(current_setting('runspell.user_id',true),'')::uuid OR seen_at<now()-interval '30 seconds'));
REVOKE ALL ON runspell.canvas_rooms,runspell.canvas_presence FROM PUBLIC,runspell_runtime;
GRANT SELECT ON runspell.canvas_rooms,runspell.canvas_presence TO runspell_runtime;
GRANT INSERT(workspace_id,graph,created_by),UPDATE(graph,revision,updated_at) ON runspell.canvas_rooms TO runspell_runtime;
GRANT INSERT,UPDATE(cursor,selected_id,seen_at),DELETE ON runspell.canvas_presence TO runspell_runtime;
COMMIT;
