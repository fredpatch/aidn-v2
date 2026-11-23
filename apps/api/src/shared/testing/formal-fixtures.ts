/** Documentary fixtures for downstream tests; actual DG commands have their
 * own integration coverage in formal-letter-evidence.db.test.ts. */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { UPLOADS_ROOT } from '../uploads-root.js';

/** Physical Form010 source for queue tests that intentionally choose circuit dates/status themselves. */
export async function seedFormalGateSource(pool: pg.Pool, requestId: number, actor = 1): Promise<void> {
  const phase = (await pool.query("SELECT id FROM phases WHERE request_id=$1 AND phase_code='M4'", [requestId])).rows[0];
  const circuit = (await pool.query("SELECT id FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_letter'", [requestId])).rows[0];
  if (!phase || !circuit) throw new Error('FORMAL_FIXTURE_CONTEXT_REQUIRED');
  const slot = (await pool.query("INSERT INTO formal_request_documents(phase_id,slot) VALUES($1,'form_dn_air_r2_3_f_e_010') RETURNING id", [phase.id])).rows[0];
  const key = `formal-source-test-${randomUUID()}.pdf`;
  const file = path.join(UPLOADS_ROOT, key);
  fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
  fs.writeFileSync(file, '%PDF-1.4 Form010 source');
  retainedFiles.push(file);
  const asset = (await pool.query("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app,linked_owner_type,linked_owner_id,linked_at) VALUES('pending',$1,'010.pdf','application/pdf',25,$2,'api','formal_request_document',$3,now()) RETURNING id", [key, actor, slot.id])).rows[0];
  const url = `/api/files/${asset.id}`;
  await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [url, asset.id]);
  await pool.query("UPDATE formal_request_documents SET status='submitted',file_url=$1,submitted_at=now() WHERE id=$2", [url, slot.id]);
  const version = (await pool.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES('formal_request_document',$1,$2,'application/pdf') RETURNING id", [slot.id, url])).rows[0];
  const source = (await pool.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES('dg_circuit_document',$1,$2,'application/pdf') RETURNING id", [circuit.id, url])).rows[0];
  await pool.query("INSERT INTO audit_logs(request_id,action,module,entity_id,details) VALUES($1,'FORMAL_GATE_SUBMITTED','M4',$2,$3)", [requestId, circuit.id, { requestId, slotId: slot.id, slotVersionId: version.id, circuitSourceVersionId: source.id }]);
}

export async function seedVerifiedFormalReturn(pool: pg.Pool, requestId: number, actor = 1): Promise<void> {
  const files: string[] = [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let circuit = (await client.query("SELECT id FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_letter'", [requestId])).rows[0];
    if (!circuit) circuit = (await client.query("INSERT INTO dg_circuit_documents(request_id,entity_type) VALUES($1,'formal_request_letter') RETURNING id", [requestId])).rows[0];
    const phase = (await client.query("SELECT id FROM phases WHERE request_id=$1 AND phase_code='M4'", [requestId])).rows[0];
    const slot = phase ? (await client.query("INSERT INTO formal_request_documents(phase_id,slot) VALUES($1,'form_dn_air_r2_3_f_e_010') ON CONFLICT(phase_id,slot) DO UPDATE SET slot=excluded.slot RETURNING id", [phase.id])).rows[0] : null;
    await client.query("UPDATE document_versions SET is_current=false,trashed_at=now() WHERE owner_type='dg_circuit_document' AND owner_id=$1 AND is_current", [circuit.id]);
    if (slot) await client.query("UPDATE document_versions SET is_current=false,trashed_at=now() WHERE owner_type='formal_request_document' AND owner_id=$1 AND is_current", [slot.id]);
    await client.query("UPDATE dg_circuit_documents SET status='pending_review',signature_sent_at=now()-interval '1 second',signed_at=now(),pending_review_at=now() WHERE id=$1", [circuit.id]);
    for (const returned of [false, true]) {
      const key = `formal-test-${randomUUID()}.pdf`;
      const file = path.join(UPLOADS_ROOT, key);
      fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
      fs.writeFileSync(file, `%PDF-1.4 ${returned ? 'returned' : 'original'} formal fixture`);
      files.push(file);
      const asset = (await client.query("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app,linked_owner_type,linked_owner_id,linked_at) VALUES('pending',$1,'formal.pdf','application/pdf',40,$2,'api','dg_circuit_document',$3,now()) RETURNING id", [key, actor, circuit.id])).rows[0];
      const url = `/api/files/${asset.id}`;
      await client.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [url, asset.id]);
      let slotVersion: { id: number } | null = null;
      if (!returned && slot) {
        await client.query("UPDATE upload_assets SET linked_owner_type='formal_request_document',linked_owner_id=$1 WHERE id=$2", [slot.id, asset.id]);
        slotVersion = (await client.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES('formal_request_document',$1,$2,'application/pdf') RETURNING id", [slot.id, url])).rows[0];
        await client.query("UPDATE formal_request_documents SET status='submitted',file_url=$1,submitted_at=now() WHERE id=$2", [url, slot.id]);
      }
      const version = (await client.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current,trashed_at,uploaded_at) VALUES('dg_circuit_document',$1,$2,'application/pdf',$3,$4,CASE WHEN $4 THEN NULL ELSE now() END,CASE WHEN $4 THEN now() ELSE now()-interval '2 seconds' END) RETURNING id", [circuit.id, url, actor, returned])).rows[0];
      if (!returned && slotVersion) await client.query("INSERT INTO audit_logs(user_id,request_id,action,module,entity_id,details) VALUES($1,$2,'FORMAL_GATE_SUBMITTED','M4',$3,$4)", [actor, requestId, circuit.id, { requestId, slotId: slot.id, slotVersionId: slotVersion.id, circuitSourceVersionId: version.id }]);
      if (returned) await client.query("INSERT INTO audit_logs(user_id,request_id,action,module,entity_id,details) VALUES($1,$2,'COURRIER_SIGNED_RETURNED','M4',$3,$4)", [actor, requestId, circuit.id, { requestId, entityType: 'formal_request_letter', returnedVersionId: version.id, returnedAssetId: asset.id }]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    for (const file of files) fs.rmSync(file, { force: true });
    throw error;
  } finally { client.release(); }
  retainedFiles.push(...files);
}

// Keep documentary fixtures through suite reads; remove only these task-owned
// physical files when this test worker exits, with one listener for all dossiers.
const retainedFiles: string[] = [];
process.once('exit', () => { for (const file of retainedFiles) fs.rmSync(file, { force: true }); });
