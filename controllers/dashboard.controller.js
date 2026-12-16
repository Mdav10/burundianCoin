const pool = require('../config/db');

async function ownerDashboard(req, res) {
  try {
    const accounts = await pool.query(
      `SELECT account_code, account_name, account_type, currency, balance
       FROM accounts WHERE owner_id IS NULL ORDER BY account_code`
    );

    const counts = await pool.query(
      `SELECT role, COUNT(*)::int AS total FROM users GROUP BY role`
    );

    const txStats = await pool.query(
      `SELECT transaction_type, COUNT(*)::int AS cnt, COALESCE(SUM(amount),0) AS volume
       FROM transactions GROUP BY transaction_type`
    );

    const pendingFloat = await pool.query(
      `SELECT COUNT(*)::int AS pending FROM float_purchase_requests WHERE status='pending'`
    );
    const pendingRewards = await pool.query(
      `SELECT COUNT(*)::int AS pending FROM reward_requests WHERE status='pending'`
    );

    const recent = await pool.query(
      `SELECT t.transaction_ref, t.transaction_type, t.amount, t.currency, t.fee_amount, t.status, t.created_at,
              a.full_name AS agent_name, c.full_name AS customer_name
       FROM transactions t
       LEFT JOIN users a ON a.id = t.agent_id
       LEFT JOIN users c ON c.id = t.customer_id
       ORDER BY t.created_at DESC LIMIT 20`
    );

    res.json({
      system_accounts: accounts.rows,
      users: counts.rows,
      transactions_by_type: txStats.rows,
      pending: {
        float_requests: pendingFloat.rows[0].pending,
        reward_requests: pendingRewards.rows[0].pending
      },
      recent_transactions: recent.rows
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to load dashboard' });
  }
}

async function agentDashboard(req, res) {
  try {
    const accts = await pool.query('SELECT * FROM accounts WHERE owner_id=$1 ORDER BY account_code', [req.user.id]);
    const today = await pool.query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(fee_amount),0) AS fees, COALESCE(SUM(agent_share),0) AS commission
       FROM transactions
       WHERE agent_id=$1 AND status='completed' AND created_at::date = CURRENT_DATE`,
      [req.user.id]
    );
    const month = await pool.query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(agent_share),0) AS commission
       FROM transactions
       WHERE agent_id=$1 AND status='completed' AND created_at >= date_trunc('month', CURRENT_DATE)`,
      [req.user.id]
    );
    const floatReq = await pool.query(
      "SELECT COUNT(*)::int AS pending FROM float_purchase_requests WHERE agent_id=$1 AND status='pending'",
      [req.user.id]
    );
    const recent = await pool.query(
      `SELECT transaction_ref, transaction_type, amount, currency, fee_amount, agent_share, status, created_at
       FROM transactions WHERE agent_id=$1 ORDER BY created_at DESC LIMIT 15`,
      [req.user.id]
    );

    res.json({
      accounts: accts.rows,
      today: today.rows[0],
      this_month: month.rows[0],
      pending_float_requests: floatReq.rows[0].pending,
      recent_transactions: recent.rows
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed' });
  }
}

async function customerDashboard(req, res) {
  try {
    const wallet = await pool.query(
      "SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE 'CUST_%_WALLET_BUC' LIMIT 1",
      [req.user.id]
    );
    const recent = await pool.query(
      `SELECT transaction_ref, transaction_type, amount, currency, fee_amount, status, created_at
       FROM transactions WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 15`,
      [req.user.id]
    );
    res.json({
      wallet: wallet.rows[0] || null,
      recent_transactions: recent.rows
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed' });
  }
}

module.exports = { ownerDashboard, agentDashboard, customerDashboard };
