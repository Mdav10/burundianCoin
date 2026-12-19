-- Store proof images directly in DB (survives Render redeploys/sleep)
ALTER TABLE float_purchase_requests ADD COLUMN IF NOT EXISTS proof_data BYTEA;
ALTER TABLE float_purchase_requests ADD COLUMN IF NOT EXISTS proof_mime VARCHAR(50);
