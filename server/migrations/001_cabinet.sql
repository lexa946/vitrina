CREATE TABLE cabinet_accounts (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE cabinet_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  csrf text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz
);

CREATE TABLE cabinet_projects (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  head_revision integer NOT NULL CHECK (head_revision > 0),
  last_exported_render_revision integer,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  pending_delete uuid,
  deleted_at timestamptz,
  UNIQUE (id, owner_id)
);

CREATE INDEX cabinet_project_list ON cabinet_projects (owner_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE cabinet_revisions (
  project_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  render_revision integer NOT NULL CHECK (render_revision > 0),
  project_name text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, revision),
  UNIQUE (project_id, owner_id, revision),
  FOREIGN KEY (project_id, owner_id) REFERENCES cabinet_projects (id, owner_id)
);

ALTER TABLE cabinet_projects ADD CONSTRAINT cabinet_project_head
  FOREIGN KEY (id, head_revision) REFERENCES cabinet_revisions (project_id, revision)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE cabinet_upload_intents (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  scope_kind text NOT NULL CHECK (scope_kind IN ('project', 'draft-import', 'project-fork')),
  scope_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('source', 'thumbnail')),
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 12000000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  state text NOT NULL CHECK (state IN ('empty', 'receiving', 'ready', 'rejected', 'expired')),
  expires_at timestamptz NOT NULL,
  attempt_id uuid,
  lease_until timestamptz,
  UNIQUE (id, owner_id)
);

CREATE INDEX cabinet_intent_lookup ON cabinet_upload_intents (owner_id, scope_kind, scope_id, kind, sha256);

CREATE TABLE cabinet_upload_attempts (
  id uuid PRIMARY KEY,
  intent_id uuid NOT NULL REFERENCES cabinet_upload_intents(id),
  object_key text NOT NULL UNIQUE,
  collect_after timestamptz NOT NULL,
  closed_at timestamptz
);

CREATE TABLE cabinet_assets (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  attempt_id uuid NOT NULL UNIQUE REFERENCES cabinet_upload_attempts(id),
  kind text NOT NULL CHECK (kind IN ('source', 'thumbnail')),
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'deleting')),
  mime text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg')),
  raw_width integer NOT NULL,
  raw_height integer NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  FOREIGN KEY (id, owner_id) REFERENCES cabinet_upload_intents (id, owner_id),
  UNIQUE (id, owner_id, kind)
);

CREATE TABLE cabinet_revision_assets (
  project_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  revision integer NOT NULL,
  asset_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('source', 'thumbnail')),
  PRIMARY KEY (project_id, revision, asset_id),
  FOREIGN KEY (project_id, owner_id, revision) REFERENCES cabinet_revisions (project_id, owner_id, revision) ON DELETE CASCADE,
  FOREIGN KEY (asset_id, owner_id, kind) REFERENCES cabinet_assets (id, owner_id, kind)
);

CREATE INDEX cabinet_asset_references ON cabinet_revision_assets (asset_id);

CREATE TABLE cabinet_operations (
  owner_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  key uuid NOT NULL,
  request_hash text NOT NULL,
  status integer NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner_id, key)
);

CREATE TABLE cabinet_draft_imports (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  local_draft_id uuid NOT NULL,
  local_revision integer NOT NULL CHECK (local_revision > 0),
  result_project_id uuid REFERENCES cabinet_projects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (owner_id, local_draft_id)
);

CREATE TABLE cabinet_project_forks (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES cabinet_accounts(id),
  original_id uuid NOT NULL,
  project_name text NOT NULL,
  result_project_id uuid REFERENCES cabinet_projects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (original_id, owner_id) REFERENCES cabinet_projects(id, owner_id)
);
