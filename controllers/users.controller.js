const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { logAudit } = require('../utils/audit');
const { genNumericCode } = require('../utils/helpers');

async function createUser(req, res) {
  const client = await pool.connect();
  try {
    const { role, full_name, phone, email, username, password, pin, initial_capital_bif } = req.body;
    if (!['finance_manager', 'agent', 'customer'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    if (!full_name || !password) return res.status(400).json({ error: 'full_name and password required' });

    await client.query('BEGIN');

    const password_hash = await bcrypt.hash(password, 10);
    const pin_hash = pin ? await bcrypt.hash(String(pin), 10) : null;

    // Convert empty strings to null to avoid unique constraint collisions
    const cleanUsername = username && username.trim() ? username.trim() : null;
    const cleanPhone = phone && phone.trim() ? phone.trim() : null;
    const cleanEmail = email && email.trim() ? email.trim() : null;

    let agent_code = null;
    let customer_code = null;
    if (role === 'agent') agent_code = genNumericCode(6);
    if (role === 'customer') customer_code = genNumericCode(6);

    const u = await client.query(
      `INSERT INTO users (role, username, full_name, phone, email, password_hash, pin_hash, agent_code, customer_code, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [role, cleanUsername, full_name, cleanPhone, cleanEmail,
       password_hash, pin_hash, agent_code, customer_code, req.user.id]
    );
    const user = u.rows[0];

    if (role === 'agent') {
      const capital = Number(initial_capital_bif || 0);
      const accts = [
        [`AGENT_${agent_code}_CAPITAL_BIF`, `${full_name} Capital (BIF)`, 'asset', 'BIF', capital],
        [`AGENT_${agent_code}_CASH_BIF`, `${full_name} Cash Float (BIF)`, 'asset', 'BIF', capital],
        [`AGENT_${agent_code}_EFLOAT_BUC`, `${full_name} Electronic Float (BUC)`, 'asset', 'BUC', 0],
        [`AGENT_${agent_code}_COMM_BUC`, `${full_name} Commission (BUC)`, 'revenue', 'BUC', 0],
      ];
      for (const [code, name, type, curr, bal] of accts) {
        await client.query(
          `INSERT INTO accounts (owner_id, account_code, account_name, account_type, currency, balance)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [user.id, code, name, type, curr, bal]
        );
      }
    }

    if (role === 'customer') {
      await client.query(
        `INSERT INTO accounts (owner_id, account_code, account_name, account_type, currency, balance)
         VALUES ($1,$2,$3,'liability','BUC',0)`,
        [user.id, `CUST_${customer_code}_WALLET_BUC`, `${full_name} Wallet (BUC)`]
      );
    }

    await client.query('COMMIT');

    await logAudit({
      userId: req.user.id, action: 'CREATE_USER', entityType: 'user',
      entityId: user.id, newValue: { role, full_name, agent_code, customer_code }, ip: req.ip
    });

    res.status(201).json({
      id: user.id, role: user.role, username: user.username, full_name: user.full_name,
      phone: user.phone, agent_code: user.agent_code, customer_code: user.customer_code
    });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    if (e.code === '23505') return res.status(409).json({ error: 'Duplicate username, phone, or email' });
    res.status(500).json({ error: 'Failed to create user' });
  } finally {
    client.release();
  }
}

async function listUsers(req, res) {
  try {
    const { role } = req.query;
    let q = 'SELECT id, role, username, full_name, phone, email, status, agent_code, customer_code, created_at FROM users';
    const params = [];
    if (role) { q += ' WHERE role=$1'; params.push(role); }
    q += ' ORDER BY created_at DESC';
    const r = await pool.query(q, params);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed to list users' }); }
}

async function getUser(req, res) {
  try {
    const r = await pool.query(
      'SELECT id, role, username, full_name, phone, email, status, agent_code, customer_code, created_at FROM users WHERE id=$1',
      [req.params.id]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    const accounts = await pool.query('SELECT * FROM accounts WHERE owner_id=$1', [req.params.id]);
    res.json({ user: r.rows[0], accounts: accounts.rows });
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function updateUserStatus(req, res) {
  try {
    const { status } = req.body;
    if (!['active', 'suspended', 'closed'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const r = await pool.query(
      'UPDATE users SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING id, status',
      [status, req.params.id]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    await logAudit({ userId: req.user.id, action: 'UPDATE_USER_STATUS', entityType: 'user', entityId: req.params.id, newValue: { status }, ip: req.ip });
    res.json(r.rows[0]);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

module.exports = { createUser, listUsers, getUser, updateUserStatus };
