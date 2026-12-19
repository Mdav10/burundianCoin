const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
require('dotenv').config();

async function run() {
  try {
    console.log('[INIT] Applying schema...');
    await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    await pool.query(fs.readFileSync(path.join(__dirname, 'patch_v2.sql'), 'utf8'));
    await pool.query(fs.readFileSync(path.join(__dirname, 'patch_v3.sql'), 'utf8'));
    await pool.query(fs.readFileSync(path.join(__dirname, 'patch_v4.sql'), 'utf8'));
    await pool.query(fs.readFileSync(path.join(__dirname, 'patch_v5.sql'), 'utf8'));

    const passwordHash = await bcrypt.hash(process.env.OWNER_PASSWORD, 10);
    const ownerRes = await pool.query(
      `INSERT INTO users (role, username, full_name, password_hash)
       VALUES ('owner', $1, 'BUC Owner', $2)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash
       RETURNING id`,
      [process.env.OWNER_USERNAME, passwordHash]
    );
    const ownerId = ownerRes.rows[0].id;

    const sysAccounts = [
      ['BUC_BANK_BIF', 'BUC Bank Account (BIF)', 'asset', 'BIF'],
      ['OWNER_REVENUE_BUC', 'Owner Revenue (BUC)', 'revenue', 'BUC'],
      ['MARKETING_EXPENSE_BUC', 'Marketing Expense (BUC)', 'expense', 'BUC'],
      ['CASH_FLOAT_BIF', 'BUC Cash Float (BIF)', 'asset', 'BIF'],
    ];
    for (const [code, name, type, curr] of sysAccounts) {
      await pool.query(
        `INSERT INTO accounts (account_code, account_name, account_type, currency)
         VALUES ($1,$2,$3,$4) ON CONFLICT (account_code) DO NOTHING`,
        [code, name, type, curr]
      );
    }

    const fees = [
      ['deposit', 100, 60, 40],
      ['withdraw', 200, 60, 40],
      ['transfer_agent', 50, 60, 40],
      ['transfer_customer', 50, 100, 0],
      ['payment', 30, 50, 50],
      ['float_purchase', 0, 100, 0],
    ];
    for (const [s, amt, op, ap] of fees) {
      const ex = await pool.query('SELECT 1 FROM fees WHERE service_type=$1 LIMIT 1', [s]);
      if (ex.rowCount === 0) {
        await pool.query(
          `INSERT INTO fees (service_type, fee_amount, owner_percentage, agent_percentage, created_by)
           VALUES ($1,$2,$3,$4,$5)`,
          [s, amt, op, ap, ownerId]
        );
      }
    }

    const rs = await pool.query('SELECT 1 FROM reward_settings LIMIT 1');
    if (rs.rowCount === 0) {
      await pool.query(
        `INSERT INTO reward_settings (min_transactions, window_days, reward_percentage, max_reward_cap, cooldown_days, created_by)
         VALUES (50, 30, 5.00, 10000.00, 30, $1)`,
        [ownerId]
      );
    }

    await pool.query(`INSERT INTO system_config (key, value) VALUES ('parity_rate','1') ON CONFLICT (key) DO NOTHING`);
    await pool.query(`INSERT INTO system_config (key, value) VALUES ('float_purchase_fee_percentage','4') ON CONFLICT (key) DO NOTHING`);

    console.log('[INIT] Complete. Owner:', process.env.OWNER_USERNAME);
    process.exit(0);
  } catch (err) {
    console.error('[INIT] Error:', err);
    process.exit(1);
  }
}
run();
