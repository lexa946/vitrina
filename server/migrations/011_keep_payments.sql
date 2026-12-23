-- Keep provider IDs for reconciliation without retaining the deleted account.
ALTER TABLE pro_payments
  DROP CONSTRAINT pro_payments_account_id_fkey,
  ALTER COLUMN account_id DROP NOT NULL,
  ADD CONSTRAINT pro_payments_account_id_fkey FOREIGN KEY (account_id)
    REFERENCES cabinet_accounts(id) ON DELETE SET NULL;
