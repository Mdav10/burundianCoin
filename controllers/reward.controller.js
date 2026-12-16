const pool = require('../config/db');
const { logAudit } = require('../utils/audit');
const { findAccount, postEntry } = require('../utils/ledger');

async function getSettings(req, res) {
  try {
    const r = await pool.query('SELECT * FROM reward_settings ORDER BY effective_from DESC LIMIT 1');
    res.json(r.rows[0] || null);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

async function updateSettings(req, res) {
  try {
    const { min_transactions, window_days, reward_percentage, max_reward_cap, cooldown_days } = req.body;
    const old = await pool.query('SELECT * FROM reward_settings ORDER BY effective_from DESC LIMIT 1');

    const r = await pool.query(
      `INSERT INTO reward_settings
       (min_transactions, window_days, reward_percentage, max_reward_cap, cooldown_days, effective_from, created_by)
       VALUES (COALESCE($1,50), COALESCE($2,30), COALESCE($3,5), COALESCE($4,10000), COALESCE($5,30), NOW(), $6)
       RETURNING *`,
      [
        min_transactions ?? null,
        window_days ?? null,
        reward_percentage ?? null,
        max_reward_cap ?? null,
        cooldown_days ?? null,
        req.user.id
      ]
    );

    await logAudit({
      userId: req.user.id,
      action: 'UPDATE_REWARD_SETTINGS',
      entityType: 'reward_settings',
      entityId: r.rows[0].id,
      oldValue: old.rows[0] || null,
      newValue: r.rows[0],
      ip: req.ip
    });
    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to update reward settings' });
  }
}

// Evaluate a customer's 30-day window and create a pending reward request if eligible
async function evaluateCustomer(client, customerId, settings) {
  const windowDays = settings.window_days;
  const windowEnd = new Date();
  const windowStart = new Date(Date.now() - windowDays * 24 * 3600 * 1000);

  // Check cooldown: last approved reward for this customer
  const lastApproved = await client.query(
    `SELECT reviewed_at FROM reward_requests
     WHERE customer_id=$1 AND status='approved'
     ORDER BY reviewed_at DESC LIMIT 1`,
    [customerId]
  );
  if (lastApproved.rowCount > 0) {
    const cooldownUntil = new Date(new Date(lastApproved.rows[0].reviewed_at).getTime() + settings.cooldown_days * 24 * 3600 * 1000);
    if (cooldownUntil > new Date()) {
      return { eligible: false, reason: 'cooldown_active', cooldown_until: cooldownUntil };
    }
  }

  // Count approved transactions (not self-transfers, not float_purchase, not reward)
  const stats = await client.query(
    `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(fee_amount),0) AS total_fees
     FROM transactions
     WHERE customer_id=$1
       AND status='completed'
       AND created_at >= $2
       AND created_at <= $3
       AND transaction_type IN ('deposit','withdraw','transfer_agent','transfer_customer','payment')`,
    [customerId, windowStart, windowEnd]
  );

  const cnt = stats.rows[0].cnt;
  const totalFees = Number(stats.rows[0].total_fees);

  if (cnt < settings.min_transactions) {
    return { eligible: false, reason: 'not_enough_transactions', count: cnt, needed: settings.min_transactions };
  }

  // Check duplicate for this window
  const dup = await client.query(
    `SELECT 1 FROM reward_requests
     WHERE customer_id=$1 AND window_start=$2::date AND window_end=$3::date`,
    [customerId, windowStart.toISOString().slice(0,10), windowEnd.toISOString().slice(0,10)]
  );
  if (dup.rowCount > 0) return { eligible: false, reason: 'already_requested' };

  const calculated = +(totalFees * Number(settings.reward_percentage) / 100).toFixed(2);
  const finalReward = Math.min(calculated, Number(settings.max_reward_cap));

  const rr = await client.query(
    `INSERT INTO reward_requests
     (customer_id, window_start, window_end, transaction_count, total_fees_buc,
      reward_percentage_used, calculated_reward, final_reward, reward_settings_id, status)
     VALUES ($1,$2::date,$3::date,$4,$5,$6,$7,$8,$9,'pending')
     RETURNING *`,
    [
      customerId,
      windowStart.toISOString().slice(0,10),
      windowEnd.toISOString().slice(0,10),
      cnt, totalFees, settings.reward_percentage,
      calculated, finalReward, settings.id
    ]
  );
  return { eligible: true, request: rr.rows[0] };
}

// Scan all customers and create pending reward requests where eligible
async function scanEligible(req, res) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const s = await client.query('SELECT * FROM reward_settings ORDER BY effective_from DESC LIMIT 1');
    if (s.rowCount === 0) throw new Error('Reward settings not configured');
    const settings = s.rows[0];

    const customers = await client.query("SELECT id, full_name FROM users WHERE role='customer' AND status='active'");
    const created = [];
    for (const c of customers.rows) {
      const result = await evaluateCustomer(client, c.id, settings);
      if (result.eligible) created.push({ customer: c.full_name, request: result.request });
    }

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'REWARD_SCAN', entityType: 'reward', newValue: { created_count: created.length }, ip: req.ip });
    res.json({ scanned: customers.rowCount, created_count: created.length, created });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: e.message || 'Scan failed' });
  } finally { client.release(); }
}

// List reward requests (filter by status)
async function listRewardRequests(req, res) {
  try {
    const { status } = req.query;
    let q = `SELECT rr.*, u.full_name AS customer_name, u.customer_code
             FROM reward_requests rr JOIN users u ON u.id = rr.customer_id`;
    const params = [];
    if (status) { q += ' WHERE rr.status=$1'; params.push(status); }
    q += ' ORDER BY rr.created_at DESC';
    const r = await pool.query(q, params);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

// Approve a reward -> credit customer wallet, debit marketing expense
async function approveReward(req, res) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rr = await client.query('SELECT * FROM reward_requests WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (rr.rowCount === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Not found' }); }
    const reqRow = rr.rows[0];
    if (reqRow.status !== 'pending') { await client.query('ROLLBACK'); return res.status(400).json({ error: `Already ${reqRow.status}` }); }

    const wallet = await client.query(
      "SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE 'CUST_%_WALLET_BUC' LIMIT 1",
      [reqRow.customer_id]
    );
    if (wallet.rowCount === 0) throw new Error('Customer wallet not found');

    const marketing = await findAccount(client, 'MARKETING_EXPENSE_BUC');
    const ref = 'RWD-' + reqRow.id.slice(0,8).toUpperCase();
    const amount = Number(reqRow.final_reward);

    // Ledger: Debit marketing expense, Credit customer wallet
    await postEntry(client, { ref, accountId: marketing.id, entryType: 'debit', amount, currency: 'BUC', description: `Reward expense ${ref}`, createdBy: req.user.id });
    await postEntry(client, { ref, accountId: wallet.rows[0].id, entryType: 'credit', amount, currency: 'BUC', description: `Reward credit ${ref}`, createdBy: req.user.id });

    await client.query(
      `UPDATE reward_requests SET status='approved', reviewed_by=$1, reviewed_at=NOW() WHERE id=$2`,
      [req.user.id, reqRow.id]
    );

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, customer_id, amount, currency, fee_amount, owner_share, agent_share, status, metadata)
       VALUES ($1,'reward',$2,$3,$4,'BUC',0,0,0,'completed',$5)`,
      [ref, req.user.id, reqRow.customer_id, amount, JSON.stringify({ reward_request_id: reqRow.id })]
    );

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'APPROVE_REWARD', entityType: 'reward_request', entityId: reqRow.id, newValue: { amount }, ip: req.ip });
    res.json({ message: 'Reward approved and credited', transaction_ref: ref, amount_buc: amount });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: e.message || 'Approval failed' });
  } finally { client.release(); }
}

async function denyReward(req, res) {
  try {
    const { denial_reason } = req.body;
    if (!denial_reason) return res.status(400).json({ error: 'denial_reason required' });
    const rr = await pool.query('SELECT * FROM reward_requests WHERE id=$1', [req.params.id]);
    if (rr.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    if (rr.rows[0].status !== 'pending') return res.status(400).json({ error: 'Already processed' });

    const r = await pool.query(
      `UPDATE reward_requests SET status='denied', reviewed_by=$1, reviewed_at=NOW(), denial_reason=$2 WHERE id=$3 RETURNING *`,
      [req.user.id, denial_reason, req.params.id]
    );
    await logAudit({ userId: req.user.id, action: 'DENY_REWARD', entityType: 'reward_request', entityId: req.params.id, newValue: { denial_reason }, ip: req.ip });
    res.json(r.rows[0]);
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

// Customer: progress + history
async function customerProgress(req, res) {
  try {
    const s = await pool.query('SELECT * FROM reward_settings ORDER BY effective_from DESC LIMIT 1');
    const settings = s.rows[0];
    const since = new Date(Date.now() - settings.window_days * 24 * 3600 * 1000);

    const stats = await pool.query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(fee_amount),0) AS total_fees
       FROM transactions
       WHERE customer_id=$1 AND status='completed' AND created_at >= $2
         AND transaction_type IN ('deposit','withdraw','transfer_agent','transfer_customer','payment')`,
      [req.user.id, since]
    );

    const history = await pool.query(
      'SELECT * FROM reward_requests WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 20',
      [req.user.id]
    );

    res.json({
      window_days: settings.window_days,
      min_transactions: settings.min_transactions,
      reward_percentage: settings.reward_percentage,
      current_window_count: stats.rows[0].cnt,
      current_window_fees: Number(stats.rows[0].total_fees),
      eligible_now: stats.rows[0].cnt >= settings.min_transactions,
      history: history.rows
    });
  } catch (e) { res.status(500).json({ error: 'Failed' }); }
}

module.exports = { getSettings, updateSettings, scanEligible, listRewardRequests, approveReward, denyReward, customerProgress };
