const pool = require('../config/db');

async function listAllAccounts(req, res) {
  try {
    const r = await pool.query(
      `SELECT a.*, u.full_name AS owner_name, u.role AS owner_role
       FROM accounts a LEFT JOIN users u ON u.id = a.owner_id
       ORDER BY a.account_code`
    );
    res.json(r.rows);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

async function getMyAccounts(req, res) {
  try {
    const r = await pool.query('SELECT * FROM accounts WHERE owner_id=$1 ORDER BY account_code', [req.user.id]);
    res.json(r.rows);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

module.exports = { listAllAccounts, getMyAccounts };
