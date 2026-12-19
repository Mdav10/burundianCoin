require('dotenv').config();
const pool = require('../config/db');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Find all approved float requests
    const reqs = await client.query(
      `SELECT fr.*, u.full_name, u.agent_code
       FROM float_purchase_requests fr
       JOIN users u ON u.id = fr.agent_id
       WHERE fr.status = 'approved'
       ORDER BY fr.reviewed_at ASC`
    );

    console.log(`Found ${reqs.rowCount} approved float requests`);

    for (const r of reqs.rows) {
      // Check if Cash Float was already debited (look for ledger entry with description containing 'paid from Agent Cash')
      const ledger = await client.query(
        `SELECT 1 FROM ledger_entries WHERE transaction_ref=$1 AND description LIKE 'Float purchase%paid from Agent Cash%'`,
        [r.request_ref]
      );
      if (ledger.rowCount > 0) {
        console.log(`Already debited: ${r.request_ref} (${r.full_name})`);
        continue;
      }

      const agentCash = await client.query(
        `SELECT * FROM accounts WHERE owner_id=$1 AND account_code LIKE '%CASH_BIF' LIMIT 1`,
        [r.agent_id]
      );
      if (agentCash.rowCount === 0) {
        console.log(`No cash account for agent ${r.agent_id}`);
        continue;
      }

      const cashBal = Number(agentCash.rows[0].balance);
      if (cashBal < Number(r.amount_bif)) {
        console.log(`Insufficient cash to debit ${r.request_ref}: ${cashBal} < ${r.amount_bif}`);
        continue;
      }

      // Debit Cash Float
      await client.query(
        `UPDATE accounts SET balance = balance - $1, updated_at = NOW() WHERE id=$2`,
        [Number(r.amount_bif), agentCash.rows[0].id]
      );

      // Write ledger entry
      await client.query(
        `INSERT INTO ledger_entries (transaction_ref, account_id, entry_type, amount, currency, description, created_by)
         VALUES ($1,$2,'credit',$3,'BIF',$4,$5)`,
        [r.request_ref, agentCash.rows[0].id, r.amount_bif, `Backfill: Float purchase ${r.request_ref} paid from Agent Cash`, null]
      );

      console.log(`Debited ${r.full_name}: -${r.amount_bif} BIF`);
    }

    await client.query('COMMIT');
    console.log('Backfill complete.');
    process.exit(0);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    process.exit(1);
  } finally { client.release(); }
}
run();
