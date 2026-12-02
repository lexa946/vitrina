BEGIN;
UPDATE cabinet_sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
DELETE FROM cabinet_login_challenges;
COMMIT;
