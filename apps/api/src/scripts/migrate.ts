/** Reads Drizzle's journal and applies each migration in its own transaction.
 * New PostgreSQL enum values must commit before a later migration uses them.
 * A session advisory lock serializes runners across those transaction commits.
 * Existing journal hashes/timestamps and full SQL error reporting are retained.
 *
 *  Run: npx tsx src/scripts/migrate.ts  (or `npm run db:migrate`) */
import 'dotenv/config';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Client } from 'pg';
import { pgConnectionConfig } from '../shared/db/connection.js';

async function run(): Promise<void> {
  const client = new Client(pgConnectionConfig());
  await client.connect();

  try {
    // PRELIM-V2A: commit enum additions before the next migration uses their
    // values in data/checks. Keep Drizzle's journal format and serialize runners.
    await client.query("SELECT pg_advisory_lock(hashtext('aidn:db-migrate'))");
    await client.query('CREATE SCHEMA IF NOT EXISTS drizzle');
    await client.query(
      'CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)'
    );
    const result = await client.query(
      'SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1'
    );
    const last = Number(result.rows[0]?.created_at ?? 0);
    for (const migration of readMigrationFiles({ migrationsFolder: './drizzle' })) {
      if (migration.folderMillis <= last) continue;
      await client.query('BEGIN');
      try {
        for (const statement of migration.sql) await client.query(statement);
        await client.query(
          'INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)',
          [migration.hash, migration.folderMillis]
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    console.log('Migrations applied successfully.');
  } finally {
    await client.end();
  }
}

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Migration failed:', error);
    process.exit(1);
  });
