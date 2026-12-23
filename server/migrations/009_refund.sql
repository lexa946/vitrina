ALTER TABLE pro_payments
  ADD COLUMN refund_target integer CHECK (refund_target BETWEEN 1 AND 49000),
  ADD COLUMN refund_started_at timestamptz;
