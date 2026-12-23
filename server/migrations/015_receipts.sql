CREATE TABLE pro_receipts (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES pro_payments(id),
  url text UNIQUE,
  cents integer NOT NULL CHECK (cents BETWEEN 0 AND 49000),
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz,
  CHECK ((cents=0)=(url IS NULL))
);
CREATE INDEX receipt_order ON pro_receipts(order_id,created_at DESC);
CREATE INDEX receipt_due ON pro_receipts(retry_at) WHERE retry_at IS NOT NULL;

CREATE VIEW receipt_queue AS
SELECT p.id,p.account_id,a.email,coalesce(p.captured_at,p.paid_at,p.created_at) AS paid_at,
  p.provider_id,p.receipt_sent,49000-(p.refunded*100)::int AS cents,
  r.id AS revision,r.url,r.sent_at,r.attempts,r.retry_at,
  CASE WHEN p.refund_target IS NOT NULL OR EXISTS
    (SELECT FROM pro_refunds WHERE order_id=p.id AND status='pending') THEN 'waiting'
    WHEN r.cents=0 THEN 'closed'
    WHEN p.refunded=490 THEN 'cancel'
    WHEN r.cents IS DISTINCT FROM 49000-(p.refunded*100)::int
      THEN CASE WHEN p.refunded>0 THEN 'correct' ELSE 'issue' END
    WHEN r.sent_at IS NOT NULL THEN 'sent'
    WHEN r.attempts>0 THEN 'error' ELSE 'queued' END AS state
FROM pro_payments p LEFT JOIN cabinet_accounts a ON a.id=p.account_id
LEFT JOIN LATERAL (SELECT * FROM pro_receipts WHERE order_id=p.id ORDER BY created_at DESC LIMIT 1) r ON true
WHERE p.status='succeeded';
