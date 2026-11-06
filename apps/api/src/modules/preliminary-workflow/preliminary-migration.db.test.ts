import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';

const connection = process.env.DATABASE_URL;
const local = connection && ['localhost', '127.0.0.1'].includes(new URL(connection).hostname);
it(
  'migrates legacy M3 meetings without changing IDs, documents, negotiation or closed history; fresh replay is idempotent',
  { skip: !local && 'requires a disposable loopback PostgreSQL with CREATE DATABASE' },
  async () => {
    const url = new URL(connection!);
    const name = `aidn_prelim_migration_test_${Date.now()}`;
    url.pathname = '/postgres';
    const admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
    let client: pg.Client | undefined;
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      url.pathname = `/${name}`;
      client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      await client.query('CREATE SCHEMA drizzle');
      await client.query(
        'CREATE TABLE drizzle.__drizzle_migrations(id SERIAL PRIMARY KEY,hash text NOT NULL,created_at bigint)'
      );
      const migrations = readMigrationFiles({ migrationsFolder: './drizzle' });
      // Reconstruct the actual previous release, not a hand-written approximation.
      for (const migration of migrations.slice(0, 15)) {
        await client.query('BEGIN');
        for (const statement of migration.sql) await client.query(statement);
        await client.query(
          'INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)',
          [migration.hash, migration.folderMillis]
        );
        await client.query('COMMIT');
      }
      await client.query(
        "INSERT INTO users(employee_code,full_name,email) VALUES ('LEGACY','Legacy actor','legacy@t.local')"
      );
      await client.query(
        "INSERT INTO organisations(name,normalized_name,legal_address) VALUES ('Legacy','legacy','L')"
      );
      await client.query(
        "INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES (1,'P','legacy-applicant@t.local','x')"
      );
      await client.query(
        "INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES ('LEGACY',1,1,'issuance','in_progress')"
      );
      await client.query(
        "INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES (1,'M3','closed',now()),(1,'M4','open',null)"
      );
      await client.query(`INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status,confirmed_at,cr_document_url,cr_uploaded_at,signed_cr_document_url,signed_cr_uploaded_at)
        VALUES (1,'preliminary',1,now()-interval '2 days','held','confirmed',now(),'/api/files/81',now(),'/api/files/82',now()),
        (1,'preliminary',1,now()-interval '1 day','rescheduled','confirmed',now(),null,null,null,null),
        (2,'formal',1,now(),'held','confirmed',now(),'/api/files/83',now(),'/api/files/84',now())`);
      await client.query(
        "INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by) VALUES ('meeting_report',1,'/api/files/81','application/pdf',1),('meeting_report_signed',1,'/api/files/82','application/pdf',1)"
      );
      await client.query(
        "INSERT INTO meeting_negotiation_events(meeting_id,kind,actor_user_id,slot_at) VALUES (1,'dn_proposed',1,now())"
      );
      const before = (await client.query('SELECT * FROM meetings ORDER BY id')).rows;
      const phasesBefore = (await client.query('SELECT * FROM phases ORDER BY id')).rows;
      const versionsBefore = (await client.query('SELECT * FROM document_versions ORDER BY id'))
        .rows;
      const historyBefore = (
        await client.query('SELECT * FROM meeting_negotiation_events ORDER BY id')
      ).rows;
      for (let replay = 0; replay < 2; replay++) {
        const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/scripts/migrate.ts'], {
          env: { ...process.env, DATABASE_URL: url.toString() },
          encoding: 'utf8',
        });
        assert.equal(run.status, 0, run.stderr);
      }
      const after = (await client.query('SELECT * FROM meetings ORDER BY id')).rows;
      assert.deepEqual(
        after.map(
          ({ final_cr_document_url, final_cr_uploaded_at, final_cr_uploaded_by, ...row }) => {
            assert.equal(final_cr_document_url, null);
            assert.equal(final_cr_uploaded_at, null);
            assert.equal(final_cr_uploaded_by, null);
            return row;
          }
        ),
        before.map((row) => ({
          ...row,
          meeting_type: row.phase_id === 1 ? 'orientation' : row.meeting_type,
        }))
      );
      assert.deepEqual((await client.query('SELECT * FROM phases ORDER BY id')).rows, phasesBefore);
      assert.deepEqual(
        (await client.query('SELECT * FROM document_versions ORDER BY id')).rows,
        versionsBefore
      );
      assert.deepEqual(
        (await client.query('SELECT * FROM meeting_negotiation_events ORDER BY id')).rows,
        historyBefore
      );
      assert.equal(
        (await client.query('SELECT count(*)::int n FROM legal_decision_tasks')).rows[0].n,
        0
      );
      assert.equal(
        (await client.query('SELECT count(*)::int n FROM dossier_team_proposals')).rows[0].n,
        0
      );
      assert.equal(
        (await client.query('SELECT count(*)::int n FROM drizzle.__drizzle_migrations')).rows[0].n,
        migrations.length
      );
    } finally {
      await client?.end();
      // Only the literal task-owned database name can reach this statement.
      assert.match(name, /^aidn_prelim_migration_test_\d+$/);
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
      await admin.end();
    }
  }
);
