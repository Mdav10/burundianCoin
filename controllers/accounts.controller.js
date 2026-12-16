const pool = require('../config/db');
const { logAudit } = require('../utils/audit');

async function createPaymentAccount(req, res) {
  try {
    const { account_type, account_name, account_number, provider } = req.body;
    if (!['bank', 'mobile_money'].includes(account_type)) return res.status(400).json({ error: 'Invalid account_type' });
    if (!account_name || !account_number) return res.status(400).json({ error: 'account_name and account_number required' });

    const r = await pool.query(
      `INSERT INTO payment_accounts (account_type, account_name, account_number, provider, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$5) RETURNING *`,
      [account_type, account_name, account_number, provider || null, req.user.id]
    );
    await logAudit({ userId: req.user.id, action: 'CREATE_PAYMENT_ACCOUNT', entityType: 'payment_account', entityId: r.rows[0].id, newValue: r.rows[0], ip: req.ip });
    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed' });
  }
}

async function listPaymentAccounts(req, res) {
  try {
    const r = await pool.query('SELECT * FROM payment_accounts ORDER BY created_at DESC');
    res.json(r.rows);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

async function updatePaymentAccount(req, res) {
  try {
    const { account_name, account_number, provider, status } = req.body;
    const old = await pool.query('SELECT * FROM payment_accounts WHERE id=$1', [req.params.id]);
    if (old.rowCount === 0) return res.status(404).json({ error: 'Not found' });

    const r = await pool.query(
      `UPDATE payment_accounts SET account_name=COALESCE($1,account_name),
       account_number=COALESCE($2,account_number), provider=COALESCE($3,provider),
       status=COALESCE($4,status), updated_by=$5, updated_at=NOW() WHERE id=$6 RETURNING *`,
      [account_name || null, account_number || null, provider || null, status || null, req.user.id, req.params.id]
    );
    await logAudit({ userId: req.user.id, action: 'UPDATE_PAYMENT_ACCOUNT', entityType: 'payment_account', entityId: req.params.id, oldValue: old.rows[0], newValue: r.rows[0], ip: req.ip });
    res.json(r.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

module.exports = { createPaymentAccount, listPaymentAccounts, updatePaymentAccount };
