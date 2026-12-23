CREATE TABLE payment_environment (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode text NOT NULL CHECK (mode IN ('test','live')),
  shop_id text
);
-- All orders created before this migration used the sandbox.
INSERT INTO payment_environment(mode) SELECT 'test' WHERE EXISTS (SELECT FROM pro_payments);
