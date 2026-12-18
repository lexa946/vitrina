-- Existing sessions retain cabinet access but need fresh email verification for reports.
ALTER TABLE cabinet_sessions ADD COLUMN email_verified boolean NOT NULL DEFAULT false;

CREATE TABLE analytics_events (
  visitor text NOT NULL,
  event_id uuid NOT NULL,
  occurred timestamptz NOT NULL DEFAULT clock_timestamp(),
  kind text NOT NULL,
  series text,
  template text,
  actor text,
  PRIMARY KEY (visitor,event_id)
);
CREATE INDEX analytics_time ON analytics_events(occurred);
CREATE INDEX analytics_series ON analytics_events(series,occurred) WHERE series IS NOT NULL;

CREATE TABLE analytics_daily (
  day date PRIMARY KEY,
  registrations bigint NOT NULL DEFAULT 0,
  projects bigint NOT NULL DEFAULT 0
);
INSERT INTO analytics_daily
SELECT (created_at AT TIME ZONE 'Europe/Moscow')::date, count(*), 0 FROM cabinet_accounts GROUP BY 1;
INSERT INTO analytics_daily
SELECT (created_at AT TIME ZONE 'Europe/Moscow')::date, 0, count(*) FROM cabinet_projects GROUP BY 1
ON CONFLICT(day) DO UPDATE SET projects=excluded.projects;

CREATE FUNCTION analytics_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO analytics_daily VALUES ((NEW.created_at AT TIME ZONE 'Europe/Moscow')::date,
    (TG_TABLE_NAME='cabinet_accounts')::int, (TG_TABLE_NAME='cabinet_projects')::int)
  ON CONFLICT(day) DO UPDATE SET registrations=analytics_daily.registrations+excluded.registrations,
    projects=analytics_daily.projects+excluded.projects;
  RETURN NEW;
END $$;
CREATE TRIGGER analytics_registration AFTER INSERT ON cabinet_accounts FOR EACH ROW EXECUTE FUNCTION analytics_count();
CREATE TRIGGER analytics_project AFTER INSERT ON cabinet_projects FOR EACH ROW EXECUTE FUNCTION analytics_count();
