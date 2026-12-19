const pool = require('../config/db');
const { logAudit } = require('../utils/audit');
const { genRef } = require('../utils/helpers');
const { postEntry, findAccount } = require('../utils/ledger');
const { verifyPin } = require('../utils/pin');

async function currentFee(client, service_type) {
  const r = await client.query(`SELECT * FROM fees WHERE service_type=$1 ORDER BY effective_from DESC LIMIT 1`, [service_type]);
  if (r.rowCount === 0) throw new Error(`No fee configured for ${service_type}`);
  return r.rows[0];
}

async function customerWallet(client, customerId) {
  const r = await client.query(`SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE 'CUST_%_WALLET_BUC' LIMIT 1`, [customerId]);
  if (r.rowCount === 0) throw new Error('Customer wallet not found');
  return r.rows[0];
}

async function agentAccounts(client, agentId) {
  const cash = await client.query(`SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%CASH_BIF' LIMIT 1`, [agentId]);
  const efloat = await client.query(`SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%EFLOAT_BUC' LIMIT 1`, [agentId]);
  const comm = await client.query(`SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%COMM_BUC' LIMIT 1`, [agentId]);
  if (cash.rowCount === 0 || efloat.rowCount === 0 || comm.rowCount === 0) throw new Error('Agent accounts missing');
  return { cash: cash.rows[0], efloat: efloat.rows[0], comm: comm.rows[0] };
}

function splitFee(fee, feeAmount) {
  const ownerShare = +(feeAmount * Number(fee.owner_percentage) / 100).toFixed(2);
  const agentShare = +(feeAmount - ownerShare).toFixed(2);
  return { ownerShare, agentShare };
}

async function deposit(req, res) {
  const client = await pool.connect();
  try {
    const { customer_id, amount_bif, pin } = req.body;
    const amt = Number(amount_bif);
    if (!customer_id || !(amt > 0)) return res.status(400).json({ error: 'customer_id and amount_bif > 0 required' });

    const pinCheck = await verifyPin(req.user.id, pin);
    if (!pinCheck.ok) return res.status(401).json({ error: pinCheck.reason });

    await client.query('BEGIN');
    const fee = await currentFee(client, 'deposit');
    const feeAmt = Number(fee.fee_amount);
    if (amt <= feeAmt) throw new Error('Amount must exceed fee');

    const customer = await client.query('SELECT * FROM users WHERE id=$1 AND role=$2', [customer_id, 'customer']);
    if (customer.rowCount === 0) throw new Error('Customer not found');

    const wallet = await customerWallet(client, customer_id);
    const agent = await agentAccounts(client, req.user.id);
    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');

    const ref = genRef('DEP');
    const { ownerShare, agentShare } = splitFee(fee, feeAmt);
    const netCredit = +(amt - feeAmt).toFixed(2);

    // Agent receives physical cash BIF -> Agent Cash Float increases
    await postEntry(client, { ref, accountId: agent.cash.id, entryType: 'debit', amount: amt, currency: 'BIF', description: `Deposit ${ref} cash received`, createdBy: req.user.id });
    // Customer wallet credited net BUC
    await postEntry(client, { ref, accountId: wallet.id, entryType: 'credit', amount: netCredit, currency: 'BUC', description: `Deposit ${ref} credited`, createdBy: req.user.id });
    // Fee to Owner Revenue
    await postEntry(client, { ref, accountId: revenueAcc.id, entryType: 'credit', amount: feeAmt, currency: 'BUC', description: `Deposit fee ${ref}`, createdBy: req.user.id });
    // Agent commission
    if (agentShare > 0) {
      await postEntry(client, { ref, accountId: agent.comm.id, entryType: 'credit', amount: agentShare, currency: 'BUC', description: `Deposit commission ${ref}`, createdBy: req.user.id });
    }

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, agent_id, customer_id, amount, currency, fee_amount, owner_share, agent_share, fee_id, status)
       VALUES ($1,'deposit',$2,$2,$3,$4,'BIF',$5,$6,$7,$8,'completed')`,
      [ref, req.user.id, customer_id, amt, feeAmt, ownerShare, agentShare, fee.id]
    );

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'DEPOSIT', entityType: 'transaction', entityId: null, newValue: { ref, customer_id, amt, feeAmt }, ip: req.ip });
    res.json({ message: 'Deposit completed', transaction_ref: ref, credited_buc: netCredit, fee_buc: feeAmt, agent_commission: agentShare, owner_share: ownerShare });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(400).json({ error: e.message || 'Deposit failed' });
  } finally { client.release(); }
}

async function withdraw(req, res) {
  const client = await pool.connect();
  try {
    const { customer_id, amount_buc, pin } = req.body;
    const amt = Number(amount_buc);
    if (!customer_id || !(amt > 0)) return res.status(400).json({ error: 'customer_id and amount_buc > 0 required' });

    const pinCheck = await verifyPin(req.user.id, pin);
    if (!pinCheck.ok) return res.status(401).json({ error: pinCheck.reason });

    await client.query('BEGIN');
    const fee = await currentFee(client, 'withdraw');
    const feeAmt = Number(fee.fee_amount);
    if (amt <= feeAmt) throw new Error('Amount must exceed fee');

    const customer = await client.query('SELECT * FROM users WHERE id=$1 AND role=$2', [customer_id, 'customer']);
    if (customer.rowCount === 0) throw new Error('Customer not found');

    const wallet = await customerWallet(client, customer_id);
    if (Number(wallet.balance) < amt) throw new Error('Insufficient customer balance');

    const agent = await agentAccounts(client, req.user.id);
    const cashGiven = +(amt - feeAmt).toFixed(2);
    if (Number(agent.cash.balance) < cashGiven) throw new Error(`Agent cash float insufficient (${agent.cash.balance} BIF available, need ${cashGiven} BIF)`);

    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');
    const ref = genRef('WDR');
    const { ownerShare, agentShare } = splitFee(fee, feeAmt);

    // 1) Debit customer wallet
    await postEntry(client, { ref, accountId: wallet.id, entryType: 'debit', amount: amt, currency: 'BUC', description: `Withdraw ${ref}`, createdBy: req.user.id });
    // 2) Credit agent cash float (asset decrease)
    await postEntry(client, { ref, accountId: agent.cash.id, entryType: 'credit', amount: cashGiven, currency: 'BIF', description: `Cash paid ${ref}`, createdBy: req.user.id });
    // 3) Debit agent electronic float by cashGiven (agent gets BUC value)
    await postEntry(client, { ref, accountId: agent.efloat.id, entryType: 'debit', amount: cashGiven, currency: 'BUC', description: `Electronic float settlement ${ref}`, createdBy: req.user.id });
    // 4) Fee revenue to Owner
    await postEntry(client, { ref, accountId: revenueAcc.id, entryType: 'credit', amount: feeAmt, currency: 'BUC', description: `Withdraw fee ${ref}`, createdBy: req.user.id });
    // 5) Agent commission
    if (agentShare > 0) {
      await postEntry(client, { ref, accountId: agent.comm.id, entryType: 'credit', amount: agentShare, currency: 'BUC', description: `Withdraw commission ${ref}`, createdBy: req.user.id });
    }

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, agent_id, customer_id, amount, currency, fee_amount, owner_share, agent_share, fee_id, status)
       VALUES ($1,'withdraw',$2,$2,$3,$4,'BUC',$5,$6,$7,$8,'completed')`,
      [ref, req.user.id, customer_id, amt, feeAmt, ownerShare, agentShare, fee.id]
    );

    await client.query('COMMIT');
    await logAudit({ userId: req.user.id, action: 'WITHDRAW', entityType: 'transaction', entityId: null, newValue: { ref, customer_id, amt, feeAmt }, ip: req.ip });
    res.json({ message: 'Withdraw completed', transaction_ref: ref, cash_given_bif: cashGiven, fee_buc: feeAmt, agent_commission: agentShare, owner_share: ownerShare });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(400).json({ error: e.message || 'Withdraw failed' });
  } finally { client.release(); }
}

async function transferAgent(req, res) {
  const client = await pool.connect();
  try {
    const { from_customer_id, to_customer_id, amount_buc, pin } = req.body;
    const amt = Number(amount_buc);
    if (!from_customer_id || !to_customer_id || !(amt > 0)) return res.status(400).json({ error: 'Missing fields' });
    if (from_customer_id === to_customer_id) return res.status(400).json({ error: 'Self-transfer not allowed' });

    const pinCheck = await verifyPin(req.user.id, pin);
    if (!pinCheck.ok) return res.status(401).json({ error: pinCheck.reason });

    await client.query('BEGIN');
    const fee = await currentFee(client, 'transfer_agent');
    const feeAmt = Number(fee.fee_amount);
    if (amt <= feeAmt) throw new Error('Amount must exceed fee');

    const fromWallet = await customerWallet(client, from_customer_id);
    const toWallet = await customerWallet(client, to_customer_id);
    if (Number(fromWallet.balance) < amt) throw new Error('Insufficient balance');

    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');
    const agent = await agentAccounts(client, req.user.id);
    const ref = genRef('TRA');
    const { ownerShare, agentShare } = splitFee(fee, feeAmt);
    const net = +(amt - feeAmt).toFixed(2);

    await postEntry(client, { ref, accountId: fromWallet.id, entryType: 'debit', amount: amt, currency: 'BUC', description: `Transfer out ${ref}`, createdBy: req.user.id });
    await postEntry(client, { ref, accountId: toWallet.id, entryType: 'credit', amount: net, currency: 'BUC', description: `Transfer in ${ref}`, createdBy: req.user.id });
    await postEntry(client, { ref, accountId: revenueAcc.id, entryType: 'credit', amount: feeAmt, currency: 'BUC', description: `Transfer fee ${ref}`, createdBy: req.user.id });
    if (agentShare > 0) {
      await postEntry(client, { ref, accountId: agent.comm.id, entryType: 'credit', amount: agentShare, currency: 'BUC', description: `Transfer commission ${ref}`, createdBy: req.user.id });
    }

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, agent_id, customer_id, amount, currency, fee_amount, owner_share, agent_share, fee_id, status, metadata)
       VALUES ($1,'transfer_agent',$2,$2,$3,$4,'BUC',$5,$6,$7,$8,'completed',$9)`,
      [ref, req.user.id, from_customer_id, amt, feeAmt, ownerShare, agentShare, fee.id, JSON.stringify({ to_customer_id })]
    );

    await client.query('COMMIT');
    res.json({ message: 'Transfer completed', transaction_ref: ref, credited_buc: net, fee_buc: feeAmt, agent_commission: agentShare, owner_share: ownerShare });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(400).json({ error: e.message || 'Transfer failed' });
  } finally { client.release(); }
}

async function transferCustomer(req, res) {
  const client = await pool.connect();
  try {
    const { to_customer_id, amount_buc, pin } = req.body;
    const amt = Number(amount_buc);
    if (!to_customer_id || !(amt > 0)) return res.status(400).json({ error: 'to_customer_id and amount_buc required' });
    if (to_customer_id === req.user.id) return res.status(400).json({ error: 'Self-transfer not allowed' });

    const pinCheck = await verifyPin(req.user.id, pin);
    if (!pinCheck.ok) return res.status(401).json({ error: pinCheck.reason });

    await client.query('BEGIN');
    const fee = await currentFee(client, 'transfer_customer');
    const feeAmt = Number(fee.fee_amount);
    if (amt <= feeAmt) throw new Error('Amount must exceed fee');

    const fromWallet = await customerWallet(client, req.user.id);
    const toWallet = await customerWallet(client, to_customer_id);
    if (Number(fromWallet.balance) < amt) throw new Error('Insufficient balance');

    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');
    const ref = genRef('TRC');
    const net = +(amt - feeAmt).toFixed(2);

    await postEntry(client, { ref, accountId: fromWallet.id, entryType: 'debit', amount: amt, currency: 'BUC', description: `Customer transfer out ${ref}`, createdBy: req.user.id });
    await postEntry(client, { ref, accountId: toWallet.id, entryType: 'credit', amount: net, currency: 'BUC', description: `Customer transfer in ${ref}`, createdBy: req.user.id });
    await postEntry(client, { ref, accountId: revenueAcc.id, entryType: 'credit', amount: feeAmt, currency: 'BUC', description: `Customer transfer fee ${ref}`, createdBy: req.user.id });

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, customer_id, amount, currency, fee_amount, owner_share, agent_share, fee_id, status, metadata)
       VALUES ($1,'transfer_customer',$2,$2,$3,'BUC',$4,$4,0,$5,'completed',$6)`,
      [ref, req.user.id, amt, feeAmt, fee.id, JSON.stringify({ to_customer_id })]
    );

    await client.query('COMMIT');
    res.json({ message: 'Customer transfer completed', transaction_ref: ref, credited_buc: net, fee_buc: feeAmt });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(400).json({ error: e.message || 'Transfer failed' });
  } finally { client.release(); }
}

async function payment(req, res) {
  const client = await pool.connect();
  try {
    const { customer_id, amount_buc, pin, merchant } = req.body;
    const amt = Number(amount_buc);
    if (!customer_id || !(amt > 0)) return res.status(400).json({ error: 'customer_id and amount_buc required' });

    const pinCheck = await verifyPin(req.user.id, pin);
    if (!pinCheck.ok) return res.status(401).json({ error: pinCheck.reason });

    await client.query('BEGIN');
    const fee = await currentFee(client, 'payment');
    const feeAmt = Number(fee.fee_amount);
    if (amt <= feeAmt) throw new Error('Amount must exceed fee');

    const wallet = await customerWallet(client, customer_id);
    if (Number(wallet.balance) < amt) throw new Error('Insufficient customer balance');

    const revenueAcc = await findAccount(client, 'OWNER_REVENUE_BUC');
    const agent = await agentAccounts(client, req.user.id);
    const ref = genRef('PAY');
    const { ownerShare, agentShare } = splitFee(fee, feeAmt);
    const net = +(amt - feeAmt).toFixed(2);

    await postEntry(client, { ref, accountId: wallet.id, entryType: 'debit', amount: amt, currency: 'BUC', description: `Payment ${ref}`, createdBy: req.user.id });
    await postEntry(client, { ref, accountId: revenueAcc.id, entryType: 'credit', amount: feeAmt, currency: 'BUC', description: `Payment fee ${ref}`, createdBy: req.user.id });
    if (agentShare > 0) {
      await postEntry(client, { ref, accountId: agent.comm.id, entryType: 'credit', amount: agentShare, currency: 'BUC', description: `Payment commission ${ref}`, createdBy: req.user.id });
    }

    await client.query(
      `INSERT INTO transactions (transaction_ref, transaction_type, initiated_by, agent_id, customer_id, amount, currency, fee_amount, owner_share, agent_share, fee_id, status, metadata)
       VALUES ($1,'payment',$2,$2,$3,$4,'BUC',$5,$6,$7,$8,'completed',$9)`,
      [ref, req.user.id, customer_id, amt, feeAmt, ownerShare, agentShare, fee.id, JSON.stringify({ merchant: merchant || null, net })]
    );

    await client.query('COMMIT');
    res.json({ message: 'Payment completed', transaction_ref: ref, net_buc: net, fee_buc: feeAmt, agent_commission: agentShare, owner_share: ownerShare });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(400).json({ error: e.message || 'Payment failed' });
  } finally { client.release(); }
}

module.exports = { deposit, withdraw, transferAgent, transferCustomer, payment };
