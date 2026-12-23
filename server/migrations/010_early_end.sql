ALTER TABLE pro_payments
  ADD COLUMN end_on_refund boolean NOT NULL DEFAULT false,
  ADD COLUMN ended_early_at timestamptz;
