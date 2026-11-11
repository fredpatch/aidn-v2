import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import { seedVerifiedFormalReturn } from '../../shared/testing/formal-fixtures.js';

const skip = !process.env.DATABASE_URL;
let pool: pg.Pool;
let database: typeof import('../../shared/db/index.js');
before(async () => { if (!skip) { pool = new pg.Pool(pgConnectionConfig()); database = await import('../../shared/db/index.js'); } });
after(async () => { await pool?.end(); await database?.db.$client.end(); });
let sequence = 0;
async function fixture() {
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];
  const key = `F2R${Date.now()}${++sequence}`;
  const org = await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key]);
  const applicant = await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'P',$2,'x') RETURNING id", [org.id, `${key}@test.local`]);
  const request = await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant.id, org.id]);
  const phase = await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M4') RETURNING id", [request.id]);
  return { requestId: request.id as number, phaseId: phase.id as number };
}
it('bulk Formal proof distinguishes verified physical return from status-only legacy without N+1', { skip }, async () => {
  const evidence = await import('./formal-letter-evidence.js');
  const verified = await fixture();
  const legacy = await fixture();
  await seedVerifiedFormalReturn(pool, verified.requestId);
  await pool.query("INSERT INTO dg_circuit_documents(request_id,entity_type,status) VALUES($1,'formal_request_letter','pending_review')", [legacy.requestId]);
  const actual = await evidence.loadVerifiedFormalReturns(database.db, [verified.requestId, legacy.requestId]);
  assert.equal(actual.get(verified.requestId), true);
  assert.equal(actual.get(legacy.requestId), false);
});
it('historical Formal read keeps original submission separate from later current version', { skip }, async () => {
  const { getBundleForRequest } = await import('./formal-request.service.js');
  const f = await fixture();
  const slot = (await pool.query("INSERT INTO formal_request_documents(phase_id,slot,status,file_url,submitted_at) VALUES($1,'quality_manual','submitted','/api/files/900001',now()-interval '2 days') RETURNING id", [f.phaseId])).rows[0];
  await pool.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,is_current,trashed_at,uploaded_at) VALUES('formal_request_document',$1,'/api/files/900001','application/pdf',false,now(),now()-interval '2 days'),('formal_request_document',$1,'/api/files/900002','application/pdf',true,NULL,now())", [slot.id]);
  const document = (await getBundleForRequest(f.requestId, 'staff')).documents.find(row => row.slot === 'quality_manual')!;
  assert.equal(document.fileUrl, '/api/files/900002');
  assert.equal(document.originalFileUrl, '/api/files/900001');
  assert.ok(document.currentVersionUploadedAt!.getTime() > document.originalSubmittedAt!.getTime());
});
it('Formal bundle never guesses the latest appointment when authority is ambiguous', { skip }, async () => {
  const { getBundleForRequest } = await import('./formal-request.service.js');
  const f = await fixture();
  const attempts = (await pool.query("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status,confirmed_at) VALUES($1,'formal',1,now()-interval '2 days','held','confirmed',now()),($1,'formal',1,now()-interval '1 day','no_show','confirmed',now()) RETURNING id", [f.phaseId])).rows;
  assert.equal((await getBundleForRequest(f.requestId, 'staff')).meeting, null);
  await pool.query("INSERT INTO audit_logs(request_id,action,module,entity_id,details) VALUES($1,'FORMAL_MEETING_AUTHORITY_SELECTED','M4',$2,$3)", [f.requestId, f.phaseId, { phaseId: f.phaseId, authoritativeMeetingId: attempts[0].id, coveredMeetingIds: attempts.map(row => row.id), reason: 'Explicit reconciliation', recovery: true }]);
  assert.equal((await getBundleForRequest(f.requestId, 'staff')).meeting?.id, attempts[0].id);
});
