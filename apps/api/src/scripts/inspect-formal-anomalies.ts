/** Read-only human-review inventory. Explicit DATABASE_URL required; deliberately
 * does not load .env or connect to the application's default database.
 * Run: node --import tsx src/scripts/inspect-formal-anomalies.ts [--check] */
import { Pool } from 'pg';
import { pgConnectionConfig } from '../shared/db/connection.js';
import { inspectFormalAnomalies } from '../modules/formal-request/formal-anomalies.js';

async function run(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('Explicit DATABASE_URL is required');
  const pool = new Pool({ ...pgConnectionConfig(process.env.DATABASE_URL), max: 1 });
  try {
    const client = await pool.connect();
    try {
      const issues = await inspectFormalAnomalies(client);
      console.log(JSON.stringify({ readOnly: true, recoverableAutomatically: false, issueCount: issues.length, issues }, null, 2));
      if (process.argv.includes('--check') && issues.length) process.exitCode = 1;
    } finally { client.release(); }
  } finally { await pool.end(); }
}

run().catch(() => {
  // Avoid printing driver errors containing connection strings or file paths.
  console.error('Formal anomaly inventory failed; verify the explicit database connection and schema.');
  process.exitCode = 2;
});
