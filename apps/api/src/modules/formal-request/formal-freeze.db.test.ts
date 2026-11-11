import { before, after, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';

const skip = !process.env.DATABASE_URL;
let pool: pg.Pool;
let database: typeof import('../../shared/db/index.js');
before(async () => { if (!skip) { pool = new pg.Pool(pgConnectionConfig()); database = await import('../../shared/db/index.js'); } });
after(async () => { await pool?.end(); await database?.db.$client.end(); });
it('M4 ordinary guard freezes an active closure, closure transitions explicitly opt in', { skip }, async () => {
  const { lockFormalPhase } = await import('./formal-phase-guard.js');
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];
  const key = `F2F${Date.now()}`;
  const org = await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key]);
  const applicant = await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'P',$2,'x') RETURNING id", [org.id, `${key}@test.local`]);
  const request = await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant.id, org.id]);
  const phase = await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M4') RETURNING id", [request.id]);
  await one("INSERT INTO phase_closure_circuits(phase_id,request_id,draft_document_url,created_by) VALUES($1,$2,'/api/files/999999',1) RETURNING id", [phase.id, request.id]);
  await assert.rejects(database.db.transaction(tx => lockFormalPhase(tx, request.id)), /FORMAL_WORKFLOW_FROZEN/);
  assert.equal((await database.db.transaction(tx => lockFormalPhase(tx, request.id, true, true))).id, phase.id);
});
