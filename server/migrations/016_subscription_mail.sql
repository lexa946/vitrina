CREATE TABLE subscription_mail (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES pro_payments(id),
  kind text NOT NULL CHECK(kind IN ('activated','partial','full','ended','expiring','expired')),
  event_key text NOT NULL,
  cents integer NOT NULL CHECK(cents BETWEEN 0 AND 49000),
  occurred timestamptz NOT NULL,
  deadline timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sent','skipped','failed')),
  attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE(order_id,kind,event_key)
);
CREATE INDEX subscription_mail_due ON subscription_mail(retry_at) WHERE state='queued';
