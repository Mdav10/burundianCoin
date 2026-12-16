const bcrypt = require('bcryptjs');
const pool = require('../config/db');

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

async function verifyPin(userId, pin) {
  const r = await pool.query('SELECT pin_hash, pin_attempts, pin_locked_until FROM users WHERE id=$1', [userId]);
  if (r.rowCount === 0) return { ok: false, reason: 'User not found' };
  const user = r.rows[0];

  if (user.pin_locked_until && new Date(user.pin_locked_until) > new Date()) {
    return { ok: false, reason: 'PIN locked. Try again later.' };
  }
  if (!user.pin_hash) return { ok: false, reason: 'PIN not set for this user' };

  const ok = await bcrypt.compare(String(pin), user.pin_hash);
  if (ok) {
    await pool.query('UPDATE users SET pin_attempts=0, pin_locked_until=NULL WHERE id=$1', [userId]);
    return { ok: true };
  }

  const attempts = (user.pin_attempts || 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    const until = new Date(Date.now() + LOCK_MINUTES * 60000);
    await pool.query('UPDATE users SET pin_attempts=$1, pin_locked_until=$2 WHERE id=$3', [attempts, until, userId]);
    return { ok: false, reason: `PIN locked for ${LOCK_MINUTES} minutes` };
  }
  await pool.query('UPDATE users SET pin_attempts=$1 WHERE id=$2', [attempts, userId]);
  return { ok: false, reason: 'Invalid PIN' };
}

module.exports = { verifyPin };
