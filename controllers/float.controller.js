const pool = require('../config/db');
const { logAudit } = require('../utils/audit');
const { genRef } = require('../utils/helpers');
const { findAccount, postEntry } = require('../utils/ledger');

// 1) Upload proof image -> store in DB -> return a temporary request token (not yet saved)
// Actually we keep upload as separate endpoint that stores in memory table? Simpler:
// We'll accept proof image directly in createFloatRequest via multipart.

async function createFloatRequest(req, res) {
  const client = await pool.connect();
  try {
    const { amount_bif, payment_account_id, payment_reference } = req.body;
    const amt = Number(amount_bif);
    if (!(amt > 0)) return res.status(400).json({ error: 'amount_bif must be > 0' });
    if (!payment_reference) return res.status(400).json({ error: 'payment_reference required' });
    if (!req.file) return res.status(400).json({ error: 'Payment proof photo is required' });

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

    await client.query('BEGIN');

    const r = await client.query(
      `INSERT INTO float_purchase_requests
       (request_ref, agent_id, amount_bif, fee_percentage, fee_bif, float_buc, payment_account_id, payment_reference, proof_data, proof_mime)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [ref, req.user.id, amt, feePct, fee_bif, float_buc, payment_account_id || null, payment_reference, req.file.buffer, req.file.mimetype]
    );

    await client.query('COMMIT');

    await logAudit({ userId: req.user.id, action: 'CREATE_FLOAT_REQUEST', entityType: 'float_request', entityId: r.rows[0].id, newValue: { ref, amt }, ip: req.ip });
    res.status(201).json({ message: 'Float purchase request submitted. Awaiting approval.', request: { ...r.rows[0], proof_data: undefined } });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: e.message || 'Failed to create float request' });
  } finally { client.release(); }
}

async function getProofImage(req, res) {
  try {
    const r = await pool.query('SELECT proof_data, proof_mime FROM float_purchase_requests WHERE id=$1', [req.params.id]);
    if (r.rowCount === 0 || !r.rows[0].proof_data) return res.status(404).json({ error: 'No proof image' });
    res.setHeader('Content-Type', r.rows[0].proof_mime || 'image/jpeg');
    res.send(r.rows[0].proof_data);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function myFloatRequests(req, res) {
  try {
    const r = await pool.query(
      `SELECT id, request_ref, amount_bif, fee_percentage, fee_bif, float_buc, payment_account_id, payment_reference,
              (proof_data IS NOT NULL) AS has_proof, status, rejection_reason, reviewed_at, created_at
       FROM float_purchase_requests WHERE agent_id=$1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function listFloatRequests(req, res) {
  try {
    const { status } = req.query;
    let q = `SELECT fr.id, fr.request_ref, fr.agent_id, fr.amount_bif, fr.fee_percentage, fr.fee_bif, fr.float_buc,
                    fr.payment_account_id, fr.payment_reference, (fr.proof_data IS NOT NULL) AS has_proof,
                    fr.status, fr.rejection_reason, fr.reviewed_by, fr.reviewed_at, fr.created_at,
                    u.full_name AS agent_name, u.agent_code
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

    // Find accounts
    const bankAcc = await findAccount(client, 'BUC_BANK_BIF');
    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');
    const agentCash = await client.query(
      `SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%CASH_BIF' LIMIT 1`, [request.agent_id]
    );
    const agentEfloat = await client.query(
      `SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%EFLOAT_BUC' LIMIT 1`, [request.agent_id]
    );
    if (agentCash.rowCount === 0 || agentEfloat.rowCount === 0) throw new Error('Agent accounts missing');

    // Check Agent Cash Float has enough BIF to cover amount_bif
    const cashBal = Number(agentCash.rows[0].balance);
    if (cashBal < Number(request.amount_bif)) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Agent Cash Float insufficient: has ${cashBal} BIF, needs ${request.amount_bif} BIF`
      });
    }

    await client.query(
      `UPDATE float_purchase_requests SET status='approved', reviewed_by=$1, reviewed_at=NOW(), updated_at=NOW() WHERE id=$2`,
      [req.user.id, request.id]
    );

    const txRef = request.request_ref;

    // 1) BUC Bank (BIF) increases by amount_bif (asset increase = debit)
    await postEntry(client, {
      ref: txRef, accountId: bankAcc.id, entryType: 'debit',
      amount: request.amount_bif, currency: 'BIF',
      description: `Float purchase ${txRef} deposit to BUC Bank`, createdBy: req.user.id
    });

    // 2) Agent Cash Float (BIF) decreases by amount_bif (asset decrease = credit)
    await postEntry(client, {
      ref: txRef, accountId: agentCash.rows[0].id, entryType: 'credit',
      amount: request.amount_bif, currency: 'BIF',
      description: `Float purchase ${txRef} paid from Agent Cash`, createdBy: req.user.id
    });

    // 3) Agent Electronic Float (BUC) increases by float_buc (asset increase = debit)
    await postEntry(client, {
      ref: txRef, accountId: agentEfloat.rows[0].id, entryType: 'debit',
      amount: request.float_buc, currency: 'BUC',
      description: `Electronic float credited (${txRef})`, createdBy: req.user.id
    });

    // 4) Owner Revenue (BIF) increases by fee_bif (revenue increase = credit)
    if (Number(request.fee_bif) > 0) {
      await postEntry(client, {
        ref: txRef, accountId: revenueAcc.id, entryType: 'credit',
        amount: request.fee_bif, currency: 'BIF',
        description: `Float purchase fee ${txRef}`, createdBy: req.user.id
      });
    }

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, agent_id, amount, currency, fee_amount, owner_share, agent_share, status, metadata)
       VALUES ($1,'float_purchase',$2,$2,$3,'BIF',$4,$4,0,'completed',$5)`,
      [txRef, request.agent_id, request.amount_bif, request.fee_bif,
       JSON.stringify({ float_buc: request.float_buc, request_id: request.id })]
    );

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'APPROVE_FLOAT_REQUEST', entityType: 'float_request', entityId: request.id, newValue: { status: 'approved' }, ip: req.ip });
    res.json({
      message: 'Float request approved. Cash Float debited, Electronic Float credited.',
      request_ref: txRef,
      cash_bif_deducted: request.amount_bif,
      float_buc_credited: request.float_buc,
      fee_bif: request.fee_bif
    });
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
      `UPDATE float_purchase_requests SET status='rejected', reviewed_by=$1, reviewed_at=NOW(), rejection_reason=$2, updated_at=NOW() WHERE id=$3 RETURNING id, request_ref, status, rejection_reason`,
      [req.user.id, rejection_reason, req.params.id]
    );
    await logAudit({ userId: req.user.id, action: 'REJECT_FLOAT_REQUEST', entityType: 'float_request', entityId: req.params.id, newValue: { rejection_reason }, ip: req.ip });
    res.json(r.rows[0]);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

module.exports = { createFloatRequest, getProofImage, myFloatRequests, listFloatRequests, approveFloatRequest, rejectFloatRequest };
