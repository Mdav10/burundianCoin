const pool = require('../config/db');

async function logAudit({ userId, action, entityType, entityId, oldValue, newValue, ip }) {
  try {
    await pool.query(
      `INSERT INTO audit_log (user_id, action, entity_type, entity_id, old_value, new_value, ip_address)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [userId || null, action, entityType || null, entityId || null,
       oldValue ? JSON.stringify(oldValue) : null,
       newValue ? JSON.stringify(newValue) : null, ip || null]
    );
  } catch (e) {
    console.error('[AUDIT]', e.message);
  }
}
module.exports = { logAudit };
