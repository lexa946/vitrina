ALTER TABLE cabinet_upload_intents DROP CONSTRAINT cabinet_upload_intents_scope_kind_check;
ALTER TABLE cabinet_upload_intents ADD CONSTRAINT cabinet_upload_intents_scope_kind_check
  CHECK (scope_kind IN ('project', 'draft-import', 'project-fork', 'project-creation'));

CREATE TABLE cabinet_project_creations (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  project_name text NOT NULL,
  template jsonb NOT NULL,
  result_project_id uuid REFERENCES cabinet_projects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
