/** B2 evidence safety: real PostgreSQL and physical uploads. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

const url = process.env.DATABASE_URL;
describe('FORMAL-V2B2 M5 evidence', { skip: url ? false : 'Requires disposable DATABASE_URL' }, () => {
  let pool: pg.Pool;
  let service: typeof import('./deep-evaluation.service.js');
  let formal: typeof import('../formal-request/formal-request.service.js');
  let close: () => Promise<void>;
  let actor: number;
  let seq = 0;
  const tag = `m5b2-${Date.now().toString(36)}`;
  const files: string[] = [];
  const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0];
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig(url));
    service = await import('./deep-evaluation.service.js');
    formal = await import('../formal-request/formal-request.service.js');
    const { db } = await import('../../shared/db/index.js');
    close = () => db.$client.end();
    actor = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'M5 B2',$2) RETURNING id", [tag, `${tag}@test.local`])).id;
  });
  after(async () => {
    await pool.end(); await close();
    for (const file of files) fs.rmSync(file, { force: true });
  });
  async function dossier() {
    const key = `${tag}-${++seq}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'Libreville') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Applicant',$2,'x') RETURNING id", [org, `${key}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id;
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M3','closed')", [request]);
    const m4 = (await formal.openFormalPhase(request, actor)).id;
    await pool.query("UPDATE phases SET status='closed' WHERE id=$1", [m4]);
    const m5 = (await service.openDeepEvaluationPhase(request, actor)).id;
    const row = await one('SELECT e.id, d.id AS document FROM document_evaluations e JOIN formal_request_documents d ON d.id=e.formal_request_document_id WHERE d.phase_id=$1 ORDER BY d.id LIMIT 1', [m4]);
    return { applicant, request, m4, m5, evaluation: row.id, document: row.document };
  }
  async function asset(applicant: number): Promise<PreparedAttachment> {
    const key = `${tag}-${++seq}.pdf`;
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    const file = path.join(UPLOADS_ROOT, key); files.push(file); fs.writeFileSync(file, '%PDF-1.4 B2 evidence');
    const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_applicant_id,uploaded_from_app) VALUES('pending',$1,'document.pdf','application/pdf',20,$2,'portal') RETURNING id", [key, applicant])).id;
    const fileUrl = `/api/files/${id}`;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, id]);
    return { assetId: id, fileUrl, originalName: 'document.pdf', mimeType: 'application/pdf', sizeBytes: 20, uploadedByUserId: null, actor: { kind: 'applicant', applicantId: applicant } };
  }
  it('refuses every fileless verdict then accepts legitimate first submission without reopening M4', async () => {
    const d = await dossier();
    // Evaluation and slot sequences are independent in real datasets.
    const evaluationId = d.evaluation + 100000;
    await pool.query('UPDATE document_evaluations SET id=$1 WHERE id=$2', [evaluationId, d.evaluation]);
    d.evaluation = evaluationId;
    assert.equal((await service.getBundleForRequest(d.request)).evaluations.length, 11);
    for (const verdict of ['validated', 'rejected', 'needs_correction'] as const) {
      await assert.rejects(service.setVerdict(d.evaluation, verdict, actor), { message: 'M5_SUPPORTING_EVIDENCE_REQUIRED' });
    }
    assert.equal((await one('SELECT verdict FROM document_evaluations WHERE id=$1', [d.evaluation])).verdict, null);
    const upload = await asset(d.applicant);
    assert.equal((await service.submitMissingDocument(d.evaluation, d.applicant, upload)).currentFileUrl, upload.fileUrl);
    await service.submitMissingDocument(d.evaluation, d.applicant, upload);
    assert.equal((await one("SELECT count(*)::int AS n FROM document_versions WHERE owner_type='formal_request_document' AND owner_id=$1", [d.document])).n, 1);
    assert.equal((await one('SELECT status FROM phases WHERE id=$1', [d.m4])).status, 'closed');
    const audit = await one("SELECT request_id, entity_id, applicant_id FROM audit_logs WHERE action='FORMAL_DOCUMENT_SUBMITTED' AND module='M5' AND details->>'formalRequestDocumentId'=$1", [String(d.document)]);
    assert.deepEqual(audit, { request_id: d.request, entity_id: d.document, applicant_id: d.applicant });
    assert.equal((await service.setVerdict(d.evaluation, 'validated', actor)).verdict, 'validated');
  });
  it('requires current version, linked nonorphaned asset and physical evidence', async () => {
    const d = await dossier(); const upload = await asset(d.applicant);
    await service.submitMissingDocument(d.evaluation, d.applicant, upload);
    const mutations: [string, string, number][] = [
      ["UPDATE formal_request_documents SET status='missing' WHERE id=$1", "UPDATE formal_request_documents SET status='submitted' WHERE id=$1", d.document],
      ["UPDATE document_versions SET is_current=false WHERE owner_type='formal_request_document' AND owner_id=$1", "UPDATE document_versions SET is_current=true WHERE owner_type='formal_request_document' AND owner_id=$1", d.document],
      ["UPDATE document_versions SET trashed_at=now() WHERE owner_type='formal_request_document' AND owner_id=$1", "UPDATE document_versions SET trashed_at=NULL WHERE owner_type='formal_request_document' AND owner_id=$1", d.document],
      ['UPDATE upload_assets SET linked_owner_id=NULL WHERE id=$1', 'UPDATE upload_assets SET linked_owner_id=$2 WHERE id=$1', upload.assetId],
      ['UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', 'UPDATE upload_assets SET orphaned_at=NULL WHERE id=$1', upload.assetId],
    ];
    for (const [breakSql, restoreSql, id] of mutations) {
      await pool.query(breakSql, [id]);
      await assert.rejects(service.setVerdict(d.evaluation, 'validated', actor), { message: 'M5_SUPPORTING_EVIDENCE_REQUIRED' });
      await pool.query(restoreSql, restoreSql.includes('$2') ? [id, d.document] : [id]);
    }
    const storage = await one('SELECT storage_key FROM upload_assets WHERE id=$1', [upload.assetId]);
    fs.rmSync(path.join(UPLOADS_ROOT, storage.storage_key));
    await assert.rejects(service.setVerdict(d.evaluation, 'validated', actor), { message: 'M5_SUPPORTING_EVIDENCE_REQUIRED' });
  });
  it('serializes first submissions and preserves original evidence through corrections', async () => {
    const d = await dossier(); const a = await asset(d.applicant); const b = await asset(d.applicant);
    const results = await Promise.allSettled([service.submitMissingDocument(d.evaluation, d.applicant, a), service.submitMissingDocument(d.evaluation, d.applicant, b)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message, 'SUPPORTING_DOCUMENT_ALREADY_SUBMITTED');
    const original = (await one('SELECT file_url FROM formal_request_documents WHERE id=$1', [d.document])).file_url;
    await service.setVerdict(d.evaluation, 'needs_correction', actor, 5);
    const correction = await asset(d.applicant);
    await service.resubmitDocument(d.evaluation, d.applicant, correction);
    assert.equal((await one('SELECT file_url FROM formal_request_documents WHERE id=$1', [d.document])).file_url, original);
    assert.equal((await service.getBundleForRequest(d.request)).evaluations.find((e) => e.id === d.evaluation)?.currentFileUrl, correction.fileUrl);
    await service.setVerdict(d.evaluation, 'validated', actor);
  });
  it('checks ownership before phase state and refuses closed M5/dossier writes', async () => {
    const d = await dossier(); const upload = await asset(d.applicant);
    await pool.query("UPDATE phases SET status='closed' WHERE id=$1", [d.m5]);
    await assert.rejects(service.submitMissingDocument(d.evaluation, d.applicant + 99999, upload), { message: 'EVALUATION_NOT_FOUND' });
    await assert.rejects(service.submitMissingDocument(d.evaluation, d.applicant, upload), { message: 'M5_NOT_OPEN' });
    await assert.rejects(service.resubmitDocument(d.evaluation, d.applicant, upload), { message: 'M5_NOT_OPEN' });
    await assert.rejects(service.setVerdict(d.evaluation, 'validated', actor), { message: 'M5_NOT_OPEN' });
    await pool.query("UPDATE phases SET status='open' WHERE id=$1", [d.m5]);
    await pool.query("UPDATE requests SET status='rejected' WHERE id=$1", [d.request]);
    await assert.rejects(service.submitMissingDocument(d.evaluation, d.applicant, upload), { message: 'DOSSIER_CLOSED' });
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [upload.assetId])).linked_owner_id, null);
  });
  it('does not use correction resubmission as a first submission for legacy fileless verdicts', async () => {
    const d = await dossier(); const upload = await asset(d.applicant);
    await pool.query("UPDATE document_evaluations SET verdict='needs_correction' WHERE id=$1", [d.evaluation]);
    await assert.rejects(service.resubmitDocument(d.evaluation, d.applicant, upload), { message: 'RESUBMISSION_NOT_ALLOWED' });
    assert.equal((await service.submitMissingDocument(d.evaluation, d.applicant, upload)).verdict, null);
  });
  it('waits for concurrent M5 closure and refuses after closure commits', async () => {
    const d = await dossier(); const upload = await asset(d.applicant); const closer = await pool.connect();
    try {
      await closer.query('BEGIN');
      await closer.query("UPDATE phases SET status='closed' WHERE id=$1", [d.m5]);
      const pid = (await closer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      let settled = false;
      const result = service.submitMissingDocument(d.evaluation, d.applicant, upload).then(() => { settled = true; return null; }, (error: Error) => { settled = true; return error; });
      let blocked = false; const deadline = Date.now() + 3000;
      while (!settled && !blocked && Date.now() < deadline) {
        blocked = (await one('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked', [pid])).blocked;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(blocked, true);
      await closer.query('COMMIT');
      assert.equal((await result)?.message, 'M5_NOT_OPEN');
      assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [upload.assetId])).linked_owner_id, null);
    } finally { await closer.query('ROLLBACK'); closer.release(); }
  });
});
