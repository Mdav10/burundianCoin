const pool = require('../config/db');

async function customerTransactions(req, res) {
  try {
    const { customer_id } = req.params;
    const r = await pool.query(
      `SELECT * FROM transactions WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [customer_id]
    );
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function agentTransactions(req, res) {
  try {
    const r = await pool.query(
      `SELECT * FROM transactions WHERE agent_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [req.user.id]
    );
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function allTransactions(req, res) {
  try {
    const r = await pool.query(
      `SELECT t.*, a.full_name AS agent_name, c.full_name AS customer_name
       FROM transactions t
       LEFT JOIN users a ON a.id = t.agent_id
       LEFT JOIN users c ON c.id = t.customer_id
       ORDER BY t.created_at DESC LIMIT 500`
    );
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function ledgerByRef(req, res) {
  try {
    const r = await pool.query(
      `SELECT le.*, acc.account_name, acc.account_code
       FROM ledger_entries le JOIN accounts acc ON acc.id = le.account_id
       WHERE le.transaction_ref=$1 ORDER BY le.created_at`,
      [req.params.ref]
    );
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

module.exports = { customerTransactions, agentTransactions, allTransactions, ledgerByRef };
