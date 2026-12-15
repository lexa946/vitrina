CREATE TABLE cabinet_object_deletions (
  object_key text PRIMARY KEY,
  collect_after timestamptz NOT NULL
);
CREATE INDEX cabinet_object_deletions_due ON cabinet_object_deletions (collect_after);
