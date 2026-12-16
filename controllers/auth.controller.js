const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { logAudit } = require('../utils/audit');
require('dotenv').config();

async function login(req, res) {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
    const r = await pool.query('SELECT * FROM users WHERE username=$1', [username]);
    if (r.rowCount === 0) return res.status(401).json({ error: 'Invalid credentials' });
    const user = r.rows[0];
    if (user.status !== 'active') return res.status(403).json({ error: 'Account not active' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user.id, role: user.role, username: user.username },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    await logAudit({ userId: user.id, action: 'LOGIN', entityType: 'user', entityId: user.id, ip: req.ip });

    res.json({
      token,
      user: { id: user.id, role: user.role, username: user.username, full_name: user.full_name }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
}

async function me(req, res) {
  try {
    const r = await pool.query(
      'SELECT id, role, username, full_name, phone, email, status, agent_code, customer_code FROM users WHERE id=$1',
      [req.user.id]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'User not found' });
    res.json(r.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

module.exports = { login, me };
