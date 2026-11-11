/** Fixtures require an explicitly supplied migrated disposable PostgreSQL. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { inspectFormalAnomalies } from './formal-anomalies.js';
import { pgConnectionConfig } from '../../shared/db/connection.js';

test('inventory reads real anomalous M4 data under read-only snapshot without database changes', {
  skip: process.env.DATABASE_URL ? false : 'Requires disposable DATABASE_URL',
}, async () => {
  const pool = new Pool(pgConnectionConfig(process.env.DATABASE_URL));
  const client = await pool.connect();
  try {
    const tag = `inventory-${Date.now().toString(36)}`;
    const org = (await client.query(`INSERT INTO organisations(name, normalized_name, legal_address) VALUES ($1,$1,'Libreville') RETURNING id`, [tag])).rows[0].id;
    const applicant = (await client.query(`INSERT INTO applicants(organisation_id, full_name, email, password_hash) VALUES ($1,'Inventory',$2,'x') RETURNING id`, [org, `${tag}@test.local`])).rows[0].id;
    const request = (await client.query(`INSERT INTO requests(reference, applicant_id, organisation_id, request_type, status) VALUES ($1,$2,$3,'issuance','in_progress') RETURNING id`, [tag, applicant, org])).rows[0].id;
    const phase = (await client.query(`INSERT INTO phases(request_id,phase_code,status) VALUES ($1,'M4','closed') RETURNING id`, [request])).rows[0].id;
    const circuit = (await client.query(`INSERT INTO dg_circuit_documents(request_id,entity_type,status) VALUES ($1,'formal_request_letter','signed') RETURNING id`, [request])).rows[0].id;
    await client.query(`INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES ('formal_request_document',$1,'/uploads/private-inventory.pdf','application/pdf')`, [circuit]);
    for (let i = 0; i < 2; i++) {
      await client.query(`INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status) VALUES ($1,'formal',1,$2,'scheduled','awaiting_applicant')`, [phase, new Date(Date.now() + (i + 1) * 86400000)]);
    }
    const state = async () => (await client.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(p)) FROM phases p WHERE id=$1) AS phases,
      (SELECT jsonb_agg(to_jsonb(m)) FROM meetings m WHERE phase_id=$1) AS meetings,
      (SELECT jsonb_agg(to_jsonb(c)) FROM dg_circuit_documents c WHERE request_id=$2) AS circuits,
      (SELECT count(*) FROM document_versions) AS versions,
      (SELECT count(*) FROM upload_assets) AS assets,
      (SELECT count(*) FROM audit_logs) AS audits,
      (SELECT count(*) FROM formal_request_documents) AS slots`, [phase, request])).rows[0];
    const before = await state();
    let observedReadOnly = false;
    let observedIsolation = false;
    const issues = await inspectFormalAnomalies({
      query: async (sql) => {
        if (sql.startsWith('SELECT')) {
          const settings = await client.query(`SELECT current_setting('transaction_read_only') AS readonly, current_setting('transaction_isolation') AS isolation`);
          observedReadOnly = settings.rows[0].readonly === 'on';
          observedIsolation = settings.rows[0].isolation === 'repeatable read';
        }
        return client.query(sql);
      },
    }, () => false);
    assert.equal(observedReadOnly, true);
    assert.equal(observedIsolation, true);
    const own = issues.filter((i) => i.phaseId === phase);
    console.log(`Disposable inventory findings: ${own.map((i) => i.issueCode).join(', ')}`);
    assert.equal(own.length, 6);
    assert.equal(new Set(own.map((i) => i.issueCode)).size, 6);
    assert.deepEqual(await state(), before);
    assert.equal((await client.query(`SHOW transaction_read_only`)).rows[0].transaction_read_only, 'off');
    assert.ok(!JSON.stringify(own).includes('/uploads/'));
  } finally {
    client.release();
    await pool.end();
  }
});
