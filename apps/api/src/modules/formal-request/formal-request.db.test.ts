/** FORMAL-V2B1 regression probes. Requires a migrated disposable PostgreSQL. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

const url = process.env.DATABASE_URL;
describe('FORMAL-V2B1 initialization, legacy ownership and closed-phase uploads', {
  skip: url ? false : 'Requires a migrated disposable DATABASE_URL',
}, () => {
  let pool: pg.Pool;
  let service: typeof import('./formal-request.service.js');
  let closeAppPool: () => Promise<void>;
  let actor: number;
  const tag = `fb1-${Date.now().toString(36)}`;
  let sequence = 0;
  const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0];
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig(url));
    service = await import('./formal-request.service.js');
    const { db } = await import('../../shared/db/index.js');
    closeAppPool = () => db.$client.end();
    actor = (await one(`INSERT INTO users(employee_code, full_name, email) VALUES ($1, 'Formal B1', $2) RETURNING id`, [tag, `${tag}@test.local`])).id;
  });
  after(async () => { await pool.end(); await closeAppPool(); });

  async function dossier(open = true) {
    const key = `${tag}-${++sequence}`;
    const org = (await one(`INSERT INTO organisations(name, normalized_name, legal_address) VALUES ($1, $1, 'Libreville') RETURNING id`, [key])).id;
    const applicant = (await one(`INSERT INTO applicants(organisation_id, full_name, email, password_hash) VALUES ($1, 'Applicant', $2, 'x') RETURNING id`, [org, `${key}@test.local`])).id;
    const request = (await one(`INSERT INTO requests(reference, applicant_id, organisation_id, request_type, status) VALUES ($1, $2, $3, 'issuance', 'in_progress') RETURNING id`, [key, applicant, org])).id;
    await pool.query(`INSERT INTO phases(request_id, phase_code, status) VALUES ($1, 'M3', 'closed')`, [request]);
    const phase = open ? (await service.openFormalPhase(request, actor)).id : null;
    return { request, applicant, phase };
  }
  async function asset(applicant: number): Promise<PreparedAttachment> {
    const key = `${tag}/${++sequence}.pdf`;
    const id = (await one(`INSERT INTO upload_assets(file_url, storage_key, original_name, mime_type, size_bytes, uploaded_by_applicant_id, uploaded_from_app) VALUES ('pending', $1, 'formal.pdf', 'application/pdf', 4, $2, 'portal') RETURNING id`, [key, applicant])).id;
    const fileUrl = `/api/files/${id}`;
    await pool.query(`UPDATE upload_assets SET file_url=$1 WHERE id=$2`, [fileUrl, id]);
    return { assetId: id, fileUrl, originalName: 'formal.pdf', mimeType: 'application/pdf', sizeBytes: 4, uploadedByUserId: null, actor: { kind: 'applicant', applicantId: applicant } };
  }
  async function assertUnlinked(upload: PreparedAttachment) {
    const row = await one(`SELECT linked_owner_id FROM upload_assets WHERE id=$1`, [upload.assetId]);
    assert.equal(row.linked_owner_id, null);
    assert.equal((await one(`SELECT count(*)::int AS n FROM document_versions WHERE file_url=$1`, [upload.fileUrl])).n, 0);
  }

  it('rolls phase, all slots and audit back on an audit failure; retry creates exactly eleven', async () => {
    const d = await dossier(false);
    // FK failure in audit occurs only after every slot has been inserted.
    await assert.rejects(service.openFormalPhase(d.request, 2147483647));
    assert.equal((await one(`SELECT count(*)::int AS n FROM phases WHERE request_id=$1 AND phase_code='M4'`, [d.request])).n, 0);
    assert.equal((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE request_id=$1 AND action='PHASE_OPENED'`, [d.request])).n, 0);
    const phase = await service.openFormalPhase(d.request, actor);
    const rows = (await pool.query(`SELECT slot FROM formal_request_documents WHERE phase_id=$1`, [phase.id])).rows;
    assert.deepEqual(rows.map((r) => r.slot).sort(), [...service.ALL_SLOTS].sort());
    assert.equal(rows.length, 11);
    assert.equal((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE request_id=$1 AND action='PHASE_OPENED'`, [d.request])).n, 1);
    await assert.rejects(service.openFormalPhase(d.request, actor), { message: 'PHASE_ALREADY_OPEN' });
  });

  it('serializes concurrent opening into one complete initialization', async () => {
    const d = await dossier(false);
    const result = await Promise.allSettled([service.openFormalPhase(d.request, actor), service.openFormalPhase(d.request, actor)]);
    assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
    const phase = await one(`SELECT id FROM phases WHERE request_id=$1 AND phase_code='M4'`, [d.request]);
    assert.equal((await one(`SELECT count(*)::int AS n FROM formal_request_documents WHERE phase_id=$1`, [phase.id])).n, 11);
  });

  it('retires both status-only shortcuts without versions, state changes or success audit', async () => {
    const d = await dossier();
    const letter = await service.submitFormalLetter(d.request, await asset(d.applicant));
    const before = await one(`SELECT count(*)::int AS n FROM audit_logs WHERE request_id=$1`, [d.request]);
    for (const command of [service.markLetterSigned, service.markLetterPendingReview]) {
      await assert.rejects(command(d.request, actor), { message: 'FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED' });
    }
    assert.equal((await one(`SELECT status FROM dg_circuit_documents WHERE id=$1`, [letter.id])).status, 'submitted');
    assert.equal((await one(`SELECT count(*)::int AS n FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1`, [letter.id])).n, 1);
    assert.equal((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE request_id=$1`, [d.request])).n, before.n);
  });

  it('never projects another dossier slot version through a coincident circuit ID', async () => {
    const a = await dossier();
    const b = await dossier();
    const slot = await one(`SELECT id FROM formal_request_documents WHERE phase_id=$1 LIMIT 1`, [b.phase]);
    // Use an unused explicit key so the regression is independent of sequences
    // advanced by other suites sharing this disposable database.
    const key = (await one(`SELECT greatest((SELECT coalesce(max(id),0) FROM dg_circuit_documents), (SELECT coalesce(max(id),0) FROM formal_request_documents)) + 1000 AS id`)).id;
    await pool.query(`UPDATE formal_request_documents SET id=$1 WHERE id=$2`, [key, slot.id]);
    slot.id = key;
    await pool.query(`INSERT INTO dg_circuit_documents(id, request_id, entity_type, status) VALUES ($1, $2, 'formal_request_letter', 'submitted')`, [slot.id, a.request]);
    const upload = await asset(b.applicant);
    await pool.query(`INSERT INTO document_versions(owner_type, owner_id, file_url, mime_type, is_current) VALUES ('formal_request_document', $1, $2, 'application/pdf', true)`, [slot.id, upload.fileUrl]);
    const bundle = await service.getBundleForRequest(a.request, 'staff');
    assert.equal(bundle.letterCircuit?.fileUrl, null);
    assert.equal(bundle.letterCircuit?.versionCount, 0);
    assert.equal(bundle.letterCircuit?.compatibilityRecoveryRequired, true);
  });

  it('preserves modern owned letter evidence', async () => {
    const d = await dossier();
    const upload = await asset(d.applicant);
    await service.submitFormalLetter(d.request, upload);
    const bundle = await service.getBundleForRequest(d.request, 'staff');
    assert.equal(bundle.letterCircuit?.fileUrl, upload.fileUrl);
    assert.equal(bundle.letterCircuit?.versionCount, 1);
  });

  it('closed M4 refuses new slot/letter assets and permits only committed same-asset replay', async () => {
    const d = await dossier();
    const original = await asset(d.applicant);
    await service.submitDocument(d.request, service.ALL_SLOTS[0], original);
    const letter = await asset(d.applicant);
    await service.submitFormalLetter(d.request, letter);
    await pool.query(`UPDATE phases SET status='closed' WHERE id=$1`, [d.phase]);
    await service.submitDocument(d.request, service.ALL_SLOTS[0], original);
    await service.submitFormalLetter(d.request, letter);
    const next = await asset(d.applicant);
    const nextLetter = await asset(d.applicant);
    await assert.rejects(service.submitDocument(d.request, service.ALL_SLOTS[1], next), { message: 'FORMAL_PHASE_NOT_OPEN' });
    await assert.rejects(service.submitFormalLetter(d.request, nextLetter), { message: 'FORMAL_PHASE_NOT_OPEN' });
    await assertUnlinked(next);
    await assertUnlinked(nextLetter);
    assert.equal((await one(`SELECT status FROM formal_request_documents WHERE phase_id=$1 AND slot=$2`, [d.phase, service.ALL_SLOTS[1]])).status, 'missing');
  });

  it('waits for the phase close lock and refuses the stale supporting upload after close commits', async () => {
    const d = await dossier();
    const upload = await asset(d.applicant);
    const closer = await pool.connect();
    try {
      await closer.query('BEGIN');
      // Hold the actual phase boundary independently of the request lock:
      // a stale non-locking phase read would see 'open' and commit evidence.
      await closer.query(`UPDATE phases SET status='closed' WHERE id=$1`, [d.phase]);
      const pid = (await closer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      let settled = false;
      const result = service.submitDocument(d.request, service.ALL_SLOTS[0], upload).then(
        () => { settled = true; return null; },
        (error: Error) => { settled = true; return error; }
      );
      let blocked = false;
      const deadline = Date.now() + 3000;
      while (!settled && !blocked && Date.now() < deadline) {
        blocked = (await one(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked`, [pid])).blocked;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(blocked, true, 'upload must block on the phase close boundary');
      assert.equal(settled, false);
      await closer.query('COMMIT');
      assert.equal((await result)?.message, 'FORMAL_PHASE_NOT_OPEN');
      await assertUnlinked(upload);
    } finally {
      await closer.query('ROLLBACK');
      closer.release();
    }
  });

  it('does not treat an ownership link without a committed slot version as a replay', async () => {
    const d = await dossier();
    const upload = await asset(d.applicant);
    const slot = await one(`SELECT id FROM formal_request_documents WHERE phase_id=$1 AND slot=$2`, [d.phase, service.ALL_SLOTS[0]]);
    await pool.query(`UPDATE upload_assets SET linked_owner_type='formal_request_document', linked_owner_id=$1 WHERE id=$2`, [slot.id, upload.assetId]);
    await pool.query(`UPDATE phases SET status='closed' WHERE id=$1`, [d.phase]);
    await assert.rejects(service.submitDocument(d.request, service.ALL_SLOTS[0], upload), { message: 'UPLOAD_ASSET_ALREADY_LINKED' });
    assert.equal((await one(`SELECT count(*)::int AS n FROM document_versions WHERE file_url=$1`, [upload.fileUrl])).n, 0);
  });
});
