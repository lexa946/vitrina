CREATE TABLE cabinet_login_challenges (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  client_ip inet NOT NULL,
  login_hash text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX cabinet_login_email ON cabinet_login_challenges (email, created_at DESC);
CREATE INDEX cabinet_login_ip ON cabinet_login_challenges (client_ip, created_at DESC);
