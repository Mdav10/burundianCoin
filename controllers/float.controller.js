const pool = require('../config/db');
const { logAudit } = require('../utils/audit');
const { genRef } = require('../utils/helpers');
const { findAccount, postEntry } = require('../utils/ledger');

async function createFloatRequest(req, res) {
  try {
    const { amount_bif, payment_account_id, payment_reference, proof_url } = req.body;
    const amt = Number(amount_bif);
    if (!(amt > 0)) return res.status(400).json({ error: 'amount_bif must be > 0' });
    if (!payment_reference) return res.status(400).json({ error: 'payment_reference required' });
    if (!proof_url) return res.status(400).json({ error: 'Payment proof photo is required' });

    let feePct = 0;
    const f = await pool.query(
      `SELECT fee_amount FROM fees WHERE service_type='float_purchase' ORDER BY effective_from DESC LIMIT 1`
    );
    if (f.rowCount > 0) feePct = Number(f.rows[0].fee_amount);
    if (feePct === 0) {
      const cfg = await pool.query("SELECT value FROM system_config WHERE key='float_purchase_fee_percentage'");
      if (cfg.rowCount > 0) feePct = Number(cfg.rows[0].value);
    }

    const fee_bif = +(amt * feePct / 100).toFixed(2);
    const float_buc = +(amt - fee_bif).toFixed(2);
    const ref = genRef('FP');

    const r = await pool.query(
      `INSERT INTO float_purchase_requests
       (request_ref, agent_id, amount_bif, fee_percentage, fee_bif, float_buc, payment_account_id, payment_reference, proof_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [ref, req.user.id, amt, feePct, fee_bif, float_buc, payment_account_id || null, payment_reference, proof_url]
    );

    await logAudit({ userId: req.user.id, action: 'CREATE_FLOAT_REQUEST', entityType: 'float_request', entityId: r.rows[0].id, newValue: r.rows[0], ip: req.ip });
    res.status(201).json({ message: 'Float purchase request submitted. Awaiting approval.', request: r.rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to create float request' });
  }
}

async function myFloatRequests(req, res) {
  try {
    const r = await pool.query('SELECT * FROM float_purchase_requests WHERE agent_id=$1 ORDER BY created_at DESC', [req.user.id]);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function listFloatRequests(req, res) {
  try {
    const { status } = req.query;
    let q = `SELECT fr.*, u.full_name AS agent_name, u.agent_code
             FROM float_purchase_requests fr JOIN users u ON u.id = fr.agent_id`;
    const params = [];
    if (status) { q += ' WHERE fr.status=$1'; params.push(status); }
    q += ' ORDER BY fr.created_at DESC';
    const r = await pool.query(q, params);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function approveFloatRequest(req, res) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const fr = await client.query('SELECT * FROM float_purchase_requests WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (fr.rowCount === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Not found' }); }
    const request = fr.rows[0];
    if (request.status !== 'pending') { await client.query('ROLLBACK'); return res.status(400).json({ error: `Already ${request.status}` }); }

    await client.query(
      `UPDATE float_purchase_requests SET status='approved', reviewed_by=$1, reviewed_at=NOW(), updated_at=NOW() WHERE id=$2`,
      [req.user.id, request.id]
    );

    const bankAcc = await findAccount(client, 'BUC_BANK_BIF');
    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');
    const agentEfloat = await client.query(
      `SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%EFLOAT_BUC' LIMIT 1`, [request.agent_id]
    );
    if (agentEfloat.rowCount === 0) throw new Error('Agent electronic float account missing');

    const txRef = request.request_ref;

    await postEntry(client, { ref: txRef, accountId: bankAcc.id, entryType: 'debit', amount: request.amount_bif, currency: 'BIF', description: `Float purchase ${txRef} from agent`, createdBy: req.user.id });
    await postEntry(client, { ref: txRef, accountId: agentEfloat.rows[0].id, entryType: 'debit', amount: request.float_buc, currency: 'BUC', description: `Electronic float credited (${txRef})`, createdBy: req.user.id });

    if (Number(request.fee_bif) > 0) {
      await postEntry(client, { ref: txRef, accountId: revenueAcc.id, entryType: 'credit', amount: request.fee_bif, currency: 'BIF', description: `Float purchase fee ${txRef}`, createdBy: req.user.id });
    }

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, agent_id, amount, currency, fee_amount, owner_share, agent_share, status, metadata)
       VALUES ($1,'float_purchase',$2,$2,$3,'BIF',$4,$4,0,'completed',$5)`,
      [txRef, request.agent_id, request.amount_bif, request.fee_bif, JSON.stringify({ float_buc: request.float_buc, request_id: request.id })]
    );

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'APPROVE_FLOAT_REQUEST', entityType: 'float_request', entityId: request.id, newValue: { status: 'approved' }, ip: req.ip });
    res.json({ message: 'Float request approved. Electronic float credited.', request_ref: txRef, float_buc: request.float_buc, fee_bif: request.fee_bif });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: e.message || 'Approval failed' });
  } finally { client.release(); }
}

async function rejectFloatRequest(req, res) {
  try {
    const { rejection_reason } = req.body;
    if (!rejection_reason) return res.status(400).json({ error: 'rejection_reason required' });
    const fr = await pool.query('SELECT * FROM float_purchase_requests WHERE id=$1', [req.params.id]);
    if (fr.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    if (fr.rows[0].status !== 'pending') return res.status(400).json({ error: 'Already processed' });

    const r = await pool.query(
      `UPDATE float_purchase_requests SET status='rejected', reviewed_by=$1, reviewed_at=NOW(), rejection_reason=$2, updated_at=NOW() WHERE id=$3 RETURNING *`,
      [req.user.id, rejection_reason, req.params.id]
    );
    await logAudit({ userId: req.user.id, action: 'REJECT_FLOAT_REQUEST', entityType: 'float_request', entityId: req.params.id, newValue: { rejection_reason }, ip: req.ip });
    res.json(r.rows[0]);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

module.exports = { createFloatRequest, myFloatRequests, listFloatRequests, approveFloatRequest, rejectFloatRequest };
