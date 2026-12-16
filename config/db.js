const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
});

pool.on('connect', () => console.log('[DB] Connected to Neon PostgreSQL'));
pool.on('error', (err) => console.error('[DB] Error:', err.message));

module.exports = pool;
