ALTER TABLE cabinet_accounts ADD COLUMN renewal_method text,
  ADD COLUMN reminder_for timestamptz;

CREATE TABLE pro_payments (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES cabinet_accounts ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  recurring boolean NOT NULL,
  consent boolean NOT NULL,
  opted_out boolean NOT NULL DEFAULT false,
  provider_id text UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','canceled')),
  paid_at timestamptz,
  granted_until timestamptz,
  refunded numeric(8,2) NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND 490),
  receipt_sent boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_pending_payment ON pro_payments(account_id) WHERE status='pending';
CREATE INDEX pro_payment_history ON pro_payments(account_id,created_at DESC);
CREATE INDEX renewal_due ON cabinet_accounts(pro_expires_at) WHERE renewal_method IS NOT NULL;
