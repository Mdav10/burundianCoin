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

async function updateUser(req, res) {
  try {
    const { full_name, phone, email, username, status, new_password, new_pin } = req.body;
    const old = await pool.query('SELECT * FROM users WHERE id=$1', [req.params.id]);
    if (old.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    if (old.rows[0].role === 'owner') return res.status(403).json({ error: 'Cannot edit owner' });

    const cleanPhone = phone !== undefined ? (phone && phone.trim() ? phone.trim() : null) : old.rows[0].phone;
    const cleanEmail = email !== undefined ? (email && email.trim() ? email.trim() : null) : old.rows[0].email;
    const cleanUsername = username !== undefined ? (username && username.trim() ? username.trim() : null) : old.rows[0].username;

    let password_hash = old.rows[0].password_hash;
    if (new_password) password_hash = await bcrypt.hash(new_password, 10);

    let pin_hash = old.rows[0].pin_hash;
    if (new_pin) pin_hash = await bcrypt.hash(String(new_pin), 10);

    const r = await pool.query(
      `UPDATE users SET full_name=COALESCE($1,full_name),
       phone=$2, email=$3, username=$4,
       status=COALESCE($5,status), password_hash=$6, pin_hash=$7,
       updated_at=NOW() WHERE id=$8
       RETURNING id, role, username, full_name, phone, email, status, agent_code, customer_code`,
      [full_name || null, cleanPhone, cleanEmail, cleanUsername, status || null, password_hash, pin_hash, req.params.id]
    );

    await logAudit({ userId: req.user.id, action: 'UPDATE_USER', entityType: 'user', entityId: req.params.id, oldValue: old.rows[0], newValue: r.rows[0], ip: req.ip });
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    if (e.code === '23505') return res.status(409).json({ error: 'Duplicate username, phone, or email' });
    res.status(500).json({ error: 'Failed to update user' });
  }
}

async function deleteUser(req, res) {
  const client = await pool.connect();
  try {
    const old = await client.query('SELECT * FROM users WHERE id=$1', [req.params.id]);
    if (old.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    if (old.rows[0].role === 'owner') return res.status(403).json({ error: 'Cannot delete owner' });

    await client.query('BEGIN');

    // Check if user has any account balance
    const accts = await client.query('SELECT SUM(ABS(balance))::numeric AS total FROM accounts WHERE owner_id=$1', [req.params.id]);
    const total = Number(accts.rows[0].total || 0);
    if (total > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Cannot delete user with non-zero account balances. Set status to closed instead.' });
    }

    // Delete dependent records safely (keep ledger/transactions history)
    await client.query('UPDATE transactions SET customer_id=NULL WHERE customer_id=$1', [req.params.id]);
    await client.query('UPDATE transactions SET agent_id=NULL WHERE agent_id=$1', [req.params.id]);
    await client.query('UPDATE transactions SET initiated_by=NULL WHERE initiated_by=$1', [req.params.id]);
    await client.query('UPDATE audit_log SET user_id=NULL WHERE user_id=$1', [req.params.id]);
    await client.query('DELETE FROM float_purchase_requests WHERE agent_id=$1', [req.params.id]);
    await client.query('DELETE FROM reward_requests WHERE customer_id=$1', [req.params.id]);
    await client.query('DELETE FROM accounts WHERE owner_id=$1', [req.params.id]);
    await client.query('UPDATE users SET created_by=NULL WHERE created_by=$1', [req.params.id]);

    const r = await client.query('DELETE FROM users WHERE id=$1 RETURNING id', [req.params.id]);

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'DELETE_USER', entityType: 'user', entityId: req.params.id, oldValue: { full_name: old.rows[0].full_name, role: old.rows[0].role }, ip: req.ip });
    res.json({ message: 'User deleted', id: r.rows[0].id });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Failed to delete user' });
  } finally { client.release(); }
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

module.exports = { createUser, listUsers, getUser, updateUser, deleteUser, updateUserStatus };
