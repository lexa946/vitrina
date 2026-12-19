ALTER TABLE cabinet_accounts ADD COLUMN pro_expires_at timestamptz;
CREATE FUNCTION cabinet_pro_active(enabled boolean, expires_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT enabled AND (expires_at IS NULL OR expires_at > statement_timestamp())
$$;
