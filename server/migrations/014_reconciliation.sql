CREATE TABLE billing_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event text NOT NULL,
  object_id text NOT NULL,
  payment_id text NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','done','review','error')),
  detail text,
  deliveries integer NOT NULL DEFAULT 1,
  attempts integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  retry_at timestamptz,
  UNIQUE(event,object_id,payment_id)
);
CREATE INDEX billing_retry ON billing_events(retry_at) WHERE retry_at IS NOT NULL;
CREATE INDEX billing_recent ON billing_events(updated_at DESC);
CREATE TABLE billing_scan (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  started_at timestamptz,
  finished_at timestamptz,
  successful_at timestamptz,
  failed boolean NOT NULL DEFAULT false,
  payments integer NOT NULL DEFAULT 0,
  refunds integer NOT NULL DEFAULT 0
);
INSERT INTO billing_scan DEFAULT VALUES;
