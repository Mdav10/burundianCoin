CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role VARCHAR(20) NOT NULL CHECK (role IN ('owner','finance_manager','agent','customer')),
  username VARCHAR(80) UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) UNIQUE,
  email VARCHAR(150) UNIQUE,
  password_hash TEXT NOT NULL,
  pin_hash TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  agent_code VARCHAR(10) UNIQUE,
  customer_code VARCHAR(10) UNIQUE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_type VARCHAR(20) NOT NULL CHECK (account_type IN ('bank','mobile_money')),
  account_name VARCHAR(150) NOT NULL,
  account_number VARCHAR(80) NOT NULL,
  provider VARCHAR(80),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by UUID REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES users(id),
  account_code VARCHAR(60) UNIQUE NOT NULL,
  account_name VARCHAR(150) NOT NULL,
  account_type VARCHAR(40) NOT NULL,
  currency VARCHAR(10) NOT NULL CHECK (currency IN ('BUC','BIF')),
  balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_type VARCHAR(30) NOT NULL CHECK (service_type IN ('deposit','withdraw','transfer_agent','transfer_customer','payment')),
  fee_amount NUMERIC(18,2) NOT NULL,
  owner_percentage NUMERIC(5,2) NOT NULL CHECK (owner_percentage >= 0 AND owner_percentage <= 100),
  agent_percentage NUMERIC(5,2) NOT NULL CHECK (agent_percentage >= 0 AND agent_percentage <= 100),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (owner_percentage + agent_percentage = 100)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_ref VARCHAR(50) NOT NULL,
  account_id UUID NOT NULL REFERENCES accounts(id),
  entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('debit','credit')),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(10) NOT NULL CHECK (currency IN ('BUC','BIF')),
  description TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_ref VARCHAR(50) UNIQUE NOT NULL,
  transaction_type VARCHAR(30) NOT NULL,
  initiated_by UUID REFERENCES users(id),
  agent_id UUID REFERENCES users(id),
  customer_id UUID REFERENCES users(id),
  amount NUMERIC(18,2) NOT NULL,
  currency VARCHAR(10) NOT NULL CHECK (currency IN ('BUC','BIF')),
  fee_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  owner_share NUMERIC(18,2) NOT NULL DEFAULT 0,
  agent_share NUMERIC(18,2) NOT NULL DEFAULT 0,
  fee_id UUID REFERENCES fees(id),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','completed','failed','rejected')),
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS float_purchase_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_ref VARCHAR(50) UNIQUE NOT NULL,
  agent_id UUID NOT NULL REFERENCES users(id),
  amount_bif NUMERIC(18,2) NOT NULL,
  fee_percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
  fee_bif NUMERIC(18,2) NOT NULL DEFAULT 0,
  float_buc NUMERIC(18,2) NOT NULL,
  payment_account_id UUID REFERENCES payment_accounts(id),
  payment_reference VARCHAR(120),
  proof_url TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reward_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  min_transactions INT NOT NULL DEFAULT 50,
  window_days INT NOT NULL DEFAULT 30,
  reward_percentage NUMERIC(5,2) NOT NULL DEFAULT 5.00,
  max_reward_cap NUMERIC(18,2) NOT NULL DEFAULT 10000.00,
  cooldown_days INT NOT NULL DEFAULT 30,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reward_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES users(id),
  window_start DATE NOT NULL,
  window_end DATE NOT NULL,
  transaction_count INT NOT NULL,
  total_fees_buc NUMERIC(18,2) NOT NULL,
  reward_percentage_used NUMERIC(5,2) NOT NULL,
  calculated_reward NUMERIC(18,2) NOT NULL,
  final_reward NUMERIC(18,2) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  denial_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(50),
  entity_id UUID,
  old_value JSONB,
  new_value JSONB,
  ip_address VARCHAR(60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_config (
  key VARCHAR(80) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
