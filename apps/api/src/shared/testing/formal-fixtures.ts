/** Documentary fixtures for downstream tests; actual DG commands have their
 * own integration coverage in formal-letter-evidence.db.test.ts. */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { UPLOADS_ROOT } from '../uploads-root.js';

export async function seedVerifiedFormalReturn(pool: pg.Pool, requestId: number, actor = 1): Promise<void> {
  const files: string[] = [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let circuit = (await client.query("SELECT id FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_letter'", [requestId])).rows[0];
    if (!circuit) circuit = (await client.query("INSERT INTO dg_circuit_documents(request_id,entity_type) VALUES($1,'formal_request_letter') RETURNING id", [requestId])).rows[0];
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
      const version = (await client.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current,trashed_at,uploaded_at) VALUES('dg_circuit_document',$1,$2,'application/pdf',$3,$4,CASE WHEN $4 THEN NULL ELSE now() END,CASE WHEN $4 THEN now() ELSE now()-interval '2 seconds' END) RETURNING id", [circuit.id, url, actor, returned])).rows[0];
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
