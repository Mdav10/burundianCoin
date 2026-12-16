const pool = require('../config/db');

async function findAccount(client, code) {
  const r = await client.query('SELECT * FROM accounts WHERE account_code=$1', [code]);
  if (r.rowCount === 0) throw new Error(`Account not found: ${code}`);
  return r.rows[0];
}

async function postEntry(client, { ref, accountId, entryType, amount, currency, description, createdBy }) {
  const amt = Number(amount);
  if (!(amt > 0)) throw new Error('Ledger amount must be > 0');

  await client.query(
    `INSERT INTO ledger_entries (transaction_ref, account_id, entry_type, amount, currency, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [ref, accountId, entryType, amt, currency, description || null, createdBy || null]
  );

  const acc = await client.query('SELECT account_type FROM accounts WHERE id=$1', [accountId]);
  const type = acc.rows[0].account_type;
  const isDebitNormal = ['asset', 'expense'].includes(type);

  const delta = isDebitNormal
    ? (entryType === 'debit' ? amt : -amt)
    : (entryType === 'credit' ? amt : -amt);

  await client.query(
    'UPDATE accounts SET balance = balance + $1, updated_at = NOW() WHERE id = $2',
    [delta, accountId]
  );
}

module.exports = { findAccount, postEntry };
