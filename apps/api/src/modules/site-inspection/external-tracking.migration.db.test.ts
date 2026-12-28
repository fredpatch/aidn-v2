import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';

const connection = process.env.DATABASE_URL;
const local = connection && ['localhost', '127.0.0.1'].includes(new URL(connection).hostname);

it('0029 preserves historical M6 data and migration runner replay is safe', { skip: !local }, async () => {
  const url = new URL(connection!);
  const name = `aidn_m6_ext_migration_${Date.now()}`;
  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  let client: pg.Client | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    url.pathname = `/${name}`;
    client = new pg.Client({ connectionString: url.href });
    await client.connect();
    await client.query('CREATE SCHEMA drizzle');
    await client.query('CREATE TABLE drizzle.__drizzle_migrations(id SERIAL PRIMARY KEY,hash text NOT NULL,created_at bigint)');
    const migrations = readMigrationFiles({ migrationsFolder: './drizzle' });
    for (const migration of migrations.slice(0, 29)) {
      await client.query('BEGIN');
      for (const statement of migration.sql) await client.query(statement);
      await client.query('INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)', [migration.hash,migration.folderMillis]);
      await client.query('COMMIT');
    }
    await client.query("INSERT INTO users(employee_code,full_name,email) VALUES('LEGACY','Legacy','legacy@test.local')");
    await client.query("INSERT INTO organisations(name,normalized_name,legal_address) VALUES('Legacy','legacy','L')");
    await client.query("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES(1,'P','legacy@app.test','x')");
    await client.query("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES('LEGACY',1,1,'issuance','in_progress')");
    await client.query("INSERT INTO phases(request_id,phase_code) VALUES(1,'M6')");
    await client.query("INSERT INTO payments(phase_id,status) VALUES(1,'validated')");
    await client.query("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status) VALUES(1,'site_visit',1,now(),'held','not_required')");
    await client.query("INSERT INTO site_inspections(phase_id,meeting_id,r3_agent_id,verdict,note) VALUES(1,1,1,'compliant','Historical')");
    const tables = ['phases','payments','meetings','site_inspections','inspection_audit_plans','inspection_result_packages','inspection_fncs','inspection_fnc_pac_submissions','inspection_m6_closures','document_versions'];
    const snapshot = async () => {
      const rows: unknown[] = [];
      for (const table of tables) rows.push((await client!.query(`SELECT * FROM ${table} ORDER BY id`)).rows);
      return rows;
    };
    const prior = await snapshot();
    for (let replay=0; replay<2; replay++) {
      const run = spawnSync(process.execPath, ['--import','tsx','src/scripts/migrate.ts'], { env: { ...process.env, DATABASE_URL:url.href }, encoding:'utf8' });
      assert.equal(run.status,0,run.stderr);
    }
    assert.deepEqual(await snapshot(),prior);
    assert.equal((await client.query('SELECT count(*)::int n FROM inspection_external_tracking')).rows[0].n,0);
    assert.equal((await client.query('SELECT count(*)::int n FROM drizzle.__drizzle_migrations')).rows[0].n,migrations.length);
  } finally {
    await client?.end();
    if (created) await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
  }
});
