ALTER TABLE reward_requests ADD COLUMN IF NOT EXISTS reward_settings_id UUID REFERENCES reward_settings(id);
ALTER TABLE reward_requests ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE reward_requests ADD COLUMN IF NOT EXISTS ledger_entry_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_customer_window
  ON reward_requests(customer_id, window_start, window_end);

CREATE INDEX IF NOT EXISTS idx_txn_customer_created
  ON transactions(customer_id, created_at);

CREATE INDEX IF NOT EXISTS idx_txn_agent_created
  ON transactions(agent_id, created_at);
