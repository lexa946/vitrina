-- Never submit old unattended orders as new checkouts. Orders already
-- registered with the provider remain available for status reconciliation.
UPDATE pro_payments SET status='canceled', checked_at=now()
WHERE status='pending' AND provider_id IS NULL AND (recurring OR consent);

DROP INDEX renewal_due;
ALTER TABLE cabinet_accounts DROP COLUMN renewal_method;
ALTER TABLE pro_payments DROP COLUMN recurring, DROP COLUMN consent, DROP COLUMN opted_out;
