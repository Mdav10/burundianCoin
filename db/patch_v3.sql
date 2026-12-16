ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_locked_until TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_fp_ref ON float_purchase_requests(request_ref);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_ref ON transactions(transaction_ref);
