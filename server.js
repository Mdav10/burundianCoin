const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();
const pool = require('./config/db');

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 500 }));

app.get('/', (req, res) => {
  res.json({ service: 'BUC Financial Network', status: 'online', phase: 4, time: new Date().toISOString() });
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected' });
  } catch (e) {
    res.status(500).json({ status: 'db_error', error: e.message });
  }
});

app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/users', require('./routes/users.routes'));
app.use('/api/payment-accounts', require('./routes/payment_accounts.routes'));
app.use('/api/fees', require('./routes/fees.routes'));
app.use('/api/accounts', require('./routes/accounts_ledger.routes'));
app.use('/api/float', require('./routes/float.routes'));
app.use('/api/txn', require('./routes/txn.routes'));
app.use('/api/statements', require('./routes/statement.routes'));
app.use('/api/rewards', require('./routes/reward.routes'));
app.use('/api/dashboard', require('./routes/dashboard.routes'));

app.use((err, req, res, next) => {
  console.error('[ERR]', err);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`[BUC] Listening on ${PORT}`));
