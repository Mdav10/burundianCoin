const pool = require('../config/db');
const { logAudit } = require('../utils/audit');

async function createFee(req, res) {
  try {
    const { service_type, fee_amount, owner_percentage, agent_percentage } = req.body;
    if (!['deposit','withdraw','transfer_agent','transfer_customer','payment','float_purchase'].includes(service_type)) {
      return res.status(400).json({ error: 'Invalid service_type' });
    }
    const op = Number(owner_percentage);
    const ap = Number(agent_percentage);
    if (op + ap !== 100) return res.status(400).json({ error: 'owner_percentage + agent_percentage must equal 100' });

    const r = await pool.query(
      `INSERT INTO fees (service_type, fee_amount, owner_percentage, agent_percentage, created_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [service_type, fee_amount, op, ap, req.user.id]
    );
    await logAudit({ userId: req.user.id, action: 'CREATE_FEE', entityType: 'fee', entityId: r.rows[0].id, newValue: r.rows[0], ip: req.ip });
    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed' });
  }
}

async function getCurrentFees(req, res) {
  try {
    const r = await pool.query(
      `SELECT DISTINCT ON (service_type) * FROM fees ORDER BY service_type, effective_from DESC`
    );
    res.json(r.rows);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

async function getFeeHistory(req, res) {
  try {
    const r = await pool.query('SELECT * FROM fees ORDER BY service_type, effective_from DESC');
    res.json(r.rows);
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
}

module.exports = { createFee, getCurrentFees, getFeeHistory };
