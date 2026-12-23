CREATE TABLE pro_refunds (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES pro_payments(id),
  provider_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  provider_at timestamptz,
  cents integer NOT NULL CHECK (cents BETWEEN 0 AND 49000),
  status text NOT NULL CHECK(status IN ('pending','succeeded','canceled','rejected')),
  reason text,
  actor text,
  terminate boolean NOT NULL DEFAULT false
);
CREATE INDEX pro_refund_order ON pro_refunds(order_id,status);
CREATE UNIQUE INDEX one_local_refund ON pro_refunds(order_id) WHERE status='pending' AND actor IS NOT NULL;
ALTER TABLE pro_payments ADD COLUMN captured_at timestamptz;

CREATE VIEW pro_ledger AS
SELECT p.id,p.id AS order_id,p.provider_id AS payment_id,NULL::text AS refund_id,
  coalesce(p.captured_at,p.paid_at,p.created_at) AS occurred,p.created_at AS requested,
  'payment' AS kind,p.status,49000 AS cents,NULL::text AS reason,NULL::text AS actor,a.email
FROM pro_payments p LEFT JOIN cabinet_accounts a ON p.account_id=a.id
UNION ALL
SELECT r.id,p.id,p.provider_id,r.provider_id,coalesce(r.provider_at,r.created_at),r.created_at,
  CASE WHEN r.terminate THEN 'termination' ELSE 'refund' END,r.status,r.cents,r.reason,r.actor,a.email
FROM pro_refunds r JOIN pro_payments p ON p.id=r.order_id LEFT JOIN cabinet_accounts a ON a.id=p.account_id;
