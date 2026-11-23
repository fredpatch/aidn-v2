import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import { resolveStoragePath } from '../files/file-delivery.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

const skip = process.env.DATABASE_URL ? false : 'requires a migrated disposable DATABASE_URL';
describe('FORMAL-V2B1 physical DG return evidence', { skip }, () => {
  let pool: pg.Pool;
  let service: typeof import('../courrier-tasks/courrier-tasks.service.js');
  let evidence: typeof import('./formal-letter-evidence.js');
  let database: typeof import('../../shared/db/index.js');
  let root: string;
  let actor: number;
  let n = 0;
  const tag = `b1dg-${Date.now()}`;
  const files: string[] = [];
  const assets: number[] = [];
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig(process.env.DATABASE_URL));
    service = await import('../courrier-tasks/courrier-tasks.service.js');
    evidence = await import('./formal-letter-evidence.js');
    database = await import('../../shared/db/index.js');
    root = (await import('../../shared/uploads-root.js')).UPLOADS_ROOT;
    actor = (await one(`INSERT INTO users (employee_code, full_name, email, password_hash) VALUES ($1, 'B1 DG', $2, 'x') RETURNING id`, [tag, `${tag}@test.local`])).id;
  });
  after(async () => {
    if (assets.length) {
      const currentKeys = await pool.query('SELECT storage_key FROM upload_assets WHERE id=ANY($1::int[])', [assets]);
      for (const { storage_key: key } of currentKeys.rows) {
        const file = resolveStoragePath(root, key);
        assert.ok(file, 'created asset cleanup stays inside uploads root');
        fs.rmSync(file, { force: true });
      }
    }
    for (const file of files) fs.rmSync(file, { force: true });
    await pool?.end();
    await database?.db.$client.end();
  });
  async function asset(): Promise<PreparedAttachment> {
    const key = `${tag}/${++n}.pdf`;
    const file = path.join(root, key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '%PDF-1.4 DG evidence');
    files.push(file);
    const { id } = await one(`INSERT INTO upload_assets (file_url, storage_key, original_name, mime_type, size_bytes, uploaded_by_user_id, uploaded_from_app) VALUES ('pending', $1, 'return.pdf', 'application/pdf', 20, $2, 'admin') RETURNING id`, [key, actor]);
    assets.push(id);
    const fileUrl = `/api/files/${id}`;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, id]);
    return { assetId: id, fileUrl, mimeType: 'application/pdf', originalName: 'return.pdf', sizeBytes: 20, uploadedByUserId: actor, actor: { kind: 'staff', userId: actor } };
  }
  async function fixture() {
    const key = `${tag}-${++n}`;
    const org = (await one(`INSERT INTO organisations (name, normalized_name, legal_address) VALUES ($1,$1,'Gabon') RETURNING id`, [key])).id;
    const applicant = (await one(`INSERT INTO applicants (organisation_id,full_name,email,password_hash) VALUES ($1,'P',$2,'x') RETURNING id`, [org, `${key}@test.local`])).id;
    const request = (await one(`INSERT INTO requests (reference,applicant_id,organisation_id,request_type,status) VALUES ($1,$2,$3,'issuance','in_progress') RETURNING id`, [key, applicant, org])).id;
    const phase = (await one(`INSERT INTO phases (request_id,phase_code,status) VALUES ($1,'M4','open') RETURNING id`, [request])).id;
    const circuit = (await one(`INSERT INTO dg_circuit_documents (request_id,entity_type,status) VALUES ($1,'formal_request_letter','submitted') RETURNING id`, [request])).id;
    const original = await asset();
    await pool.query(`UPDATE upload_assets SET linked_owner_type='dg_circuit_document',linked_owner_id=$1,linked_at=now() WHERE id=$2`, [circuit, original.assetId]);
    await pool.query(`INSERT INTO document_versions (owner_type,owner_id,file_url,mime_type) VALUES ('dg_circuit_document',$1,$2,'application/pdf')`, [circuit, original.fileUrl]);
    const slot = (await one("INSERT INTO formal_request_documents(phase_id,slot,status,file_url,submitted_at) VALUES($1,'form_dn_air_r2_3_f_e_010','submitted',$2,now()) RETURNING id", [phase, original.fileUrl])).id;
    await pool.query("UPDATE upload_assets SET linked_owner_type='formal_request_document',linked_owner_id=$1 WHERE id=$2", [slot, original.assetId]);
    const slotVersion = await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES('formal_request_document',$1,$2,'application/pdf') RETURNING id", [slot, original.fileUrl]);
    const source = await one("SELECT id FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1 AND is_current", [circuit]);
    await pool.query("INSERT INTO audit_logs(request_id,action,module,entity_id,details) VALUES($1,'FORMAL_GATE_SUBMITTED','M4',$2,$3)", [request, circuit, { requestId: request, slotId: slot, slotVersionId: slotVersion.id, circuitSourceVersionId: source.id }]);
    return { request, phase, circuit, original, task: `formal_request_letter:${request}` };
  }
  it('prints and returns an actual distinct scan, preserving current version, linked asset and audit; replay is idempotent', async () => {
    const f = await fixture();
    await service.confirmPrintedForSignature(f.task, actor);
    await assert.rejects(service.returnSigned(f.task, f.original, actor), /UPLOAD_ASSET_ALREADY_LINKED/);
    assert.equal((await one('SELECT status FROM dg_circuit_documents WHERE id=$1', [f.circuit])).status, 'in_signature_circuit');
    const returned = await asset();
    await service.returnSigned(f.task, returned, actor);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), true);
    const current = await one(`SELECT * FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1 AND is_current`, [f.circuit]);
    const audit = await one(`SELECT * FROM audit_logs WHERE action='COURRIER_SIGNED_RETURNED' AND entity_id=$1 AND module='M4'`, [f.circuit]);
    assert.equal(current.file_url, returned.fileUrl);
    assert.equal(audit.details.returnedVersionId, current.id);
    assert.equal(audit.details.returnedAssetId, returned.assetId);
    await service.returnSigned(f.task, returned, actor);
    assert.equal((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE action='COURRIER_SIGNED_RETURNED' AND entity_id=$1 AND module='M4'`, [f.circuit])).n, 1);
    await pool.query(`UPDATE upload_assets SET linked_owner_id=$1 WHERE id=$2`, [f.circuit + 1000000, returned.assetId]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), false);
    await assert.rejects(evidence.assertVerifiedFormalReturn(database.db, f.request), /FORMAL_RETURN_EVIDENCE_REQUIRED/);
  });
  it('status and dates with only the original letter never prove return', async () => {
    const f = await fixture();
    await pool.query(`UPDATE dg_circuit_documents SET status='pending_review',signed_at=now(),pending_review_at=now() WHERE id=$1`, [f.circuit]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), false);
  });
  it('rejects audit/version tampering and a disappeared returned file', async () => {
    const f = await fixture();
    await service.confirmPrintedForSignature(f.task, actor);
    const returned = await asset();
    await service.returnSigned(f.task, returned, actor);
    const audit = await one(`SELECT id,details FROM audit_logs WHERE action='COURRIER_SIGNED_RETURNED' AND entity_id=$1 AND module='M4'`, [f.circuit]);
    await pool.query(`UPDATE audit_logs SET details=details || '{"returnedAssetId":-1}'::jsonb WHERE id=$1`, [audit.id]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), false);
    await pool.query('UPDATE audit_logs SET details=$1 WHERE id=$2', [audit.details, audit.id]);
    await pool.query(`UPDATE document_versions SET owner_id=$1 WHERE id=$2`, [f.circuit + 1000000, audit.details.returnedVersionId]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), false);
    await pool.query(`UPDATE document_versions SET owner_id=$1 WHERE id=$2`, [f.circuit, audit.details.returnedVersionId]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), true);
    const { storage_key: key } = await one('SELECT storage_key FROM upload_assets WHERE id=$1', [returned.assetId]);
    fs.rmSync(path.join(root, key));
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), false);
  });
  it('preserves deterministic historical return provenance from same-transaction audit/version', async () => {
    const f = await fixture();
    await service.confirmPrintedForSignature(f.task, actor);
    const returned = await asset();
    await service.returnSigned(f.task, returned, actor);
    await pool.query(`UPDATE audit_logs SET details=jsonb_build_object('requestId',$1::int,'entityType','formal_request_letter') WHERE entity_id=$2 AND action='COURRIER_SIGNED_RETURNED' AND module='M4'`, [f.request, f.circuit]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), true);
    await pool.query(`UPDATE audit_logs SET created_at=created_at + interval '1 second' WHERE entity_id=$1 AND action='COURRIER_SIGNED_RETURNED' AND module='M4'`, [f.circuit]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), false);
  });
  it('uses documentary provenance across app/database clock skew instead of comparing signature timestamps', async () => {
    const f = await fixture();
    await service.confirmPrintedForSignature(f.task, actor);
    // PostgreSQL defaultNow and application Date writes use different clocks.
    // Force both directions, rather than relying on incidental millisecond skew.
    await pool.query(`UPDATE dg_circuit_documents SET signature_sent_at=(SELECT uploaded_at - interval '2 seconds' FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1 AND is_current) WHERE id=$1`, [f.circuit]);
    const returned = await asset();
    await service.returnSigned(f.task, returned, actor);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), true);
    await pool.query(`UPDATE audit_logs SET details=jsonb_build_object('requestId',$1::int,'entityType','formal_request_letter') WHERE entity_id=$2 AND action='COURRIER_SIGNED_RETURNED' AND module='M4'`, [f.request, f.circuit]);
    await pool.query(`UPDATE dg_circuit_documents SET signature_sent_at=(SELECT uploaded_at + interval '2 seconds' FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1 AND is_current) WHERE id=$1`, [f.circuit]);
    assert.equal(await evidence.hasVerifiedFormalReturn(database.db, f.request), true);
  });
  it('rejects missing physical scan after prepare with no linked asset/version/audit', async () => {
    const f = await fixture();
    await service.confirmPrintedForSignature(f.task, actor);
    const returned = await asset();
    const { storage_key: key } = await one('SELECT storage_key FROM upload_assets WHERE id=$1', [returned.assetId]);
    fs.rmSync(path.join(root, key));
    await assert.rejects(service.returnSigned(f.task, returned, actor), /FORMAL_RETURN_EVIDENCE_REQUIRED/);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [returned.assetId])).linked_owner_id, null);
    assert.equal((await one(`SELECT count(*)::int AS n FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1`, [f.circuit])).n, 1);
    assert.equal((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND action='COURRIER_SIGNED_RETURNED'`, [f.circuit])).n, 0);
  });
  it('closed M4 refuses print and return while dossier stays open, with no side effects', async () => {
    const f = await fixture();
    await pool.query(`UPDATE phases SET status='closed' WHERE id=$1`, [f.phase]);
    await assert.rejects(service.confirmPrintedForSignature(f.task, actor), /FORMAL_PHASE_NOT_OPEN/);
    await pool.query(`UPDATE dg_circuit_documents SET status='in_signature_circuit' WHERE id=$1`, [f.circuit]);
    const returned = await asset();
    await assert.rejects(service.returnSigned(f.task, returned, actor), /FORMAL_PHASE_NOT_OPEN/);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [returned.assetId])).linked_owner_id, null);
    assert.equal((await one(`SELECT count(*)::int AS n FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1`, [f.circuit])).n, 1);
    assert.equal((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND request_id=$2 AND module='M4' AND action IN ('COURRIER_SENT_TO_SIGNATURE','COURRIER_SIGNED_RETURNED')`, [f.circuit, f.request])).n, 0);
  });
});
