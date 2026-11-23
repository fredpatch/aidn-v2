import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.JWT_SECRET ??= 'formal-gate-access-test';

describe('FORMAL-RECON-3 real Form010 gate and existing DG circuit', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let service: typeof import('./formal-request.service.js');
  let tasks: typeof import('../courrier-tasks/courrier-tasks.service.js');
  let database: typeof import('../../shared/db/index.js');
  let root: string;
  let actor: number;
  let server: Server;
  let baseUrl: string;
  let sequence = 0;
  const tag = `rg-${Date.now().toString(36)}`;
  const assets: number[] = [];
  const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0];
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig());
    service = await import('./formal-request.service.js');
    tasks = await import('../courrier-tasks/courrier-tasks.service.js');
    database = await import('../../shared/db/index.js');
    root = (await import('../../shared/uploads-root.js')).UPLOADS_ROOT;
    actor = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Gate',$2) RETURNING id", [tag, `${tag}@test.local`])).id;
    const [{ default: express }, { default: cookieParser }, { default: filesRoute }, { default: dnRoute }] = await Promise.all([
      import('express'), import('cookie-parser'), import('../files/files.route.js'), import('../dn-annotation/dn-annotation.route.js'),
    ]);
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/files', filesRoute);
    app.use('/api/dn-annotation-tasks', dnRoute);
    server = await new Promise<Server>(resolve => { const listening = app.listen(0, () => resolve(listening)); });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (assets.length) for (const row of (await pool.query('SELECT storage_key FROM upload_assets WHERE id=ANY($1::int[])', [assets])).rows) fs.rmSync(path.join(root, row.storage_key), { force: true });
    await pool?.end();
    await database?.db.$client.end();
  });
  async function fixture() {
    const key = `${tag}-${++sequence}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'P',$2,'x') RETURNING id", [org, `${key}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id;
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M3','closed')", [request]);
    const phase = (await service.openFormalPhase(request, actor)).id;
    return { request, phase, applicant, org, task: `formal_request_letter:${request}` };
  }
  async function asset(applicant?: number): Promise<PreparedAttachment> {
    const key = `${tag}/${++sequence}.pdf`;
    fs.mkdirSync(path.join(root, tag), { recursive: true });
    fs.writeFileSync(path.join(root, key), '%PDF-1.4 real gate');
    const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES('pending',$1,'form.pdf','application/pdf',20,$2,$3,$4) RETURNING id", [key, applicant ? null : actor, applicant ?? null, applicant ? 'portal' : 'admin'])).id;
    assets.push(id);
    const fileUrl = `/api/files/${id}`;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, id]);
    return { assetId: id, fileUrl, originalName: 'form.pdf', mimeType: 'application/pdf', sizeBytes: 20, uploadedByUserId: applicant ? null : actor, actor: applicant ? { kind: 'applicant', applicantId: applicant } : { kind: 'staff', userId: actor } };
  }
  async function historicalForm(f: Awaited<ReturnType<typeof fixture>>) {
    const upload = await asset(f.applicant);
    const slot = await one("UPDATE formal_request_documents SET status='submitted',file_url=$1,submitted_at=now() WHERE phase_id=$2 AND slot='form_dn_air_r2_3_f_e_010' RETURNING id", [upload.fileUrl, f.phase]);
    const version = await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by) VALUES('formal_request_document',$1,$2,'application/pdf',$3) RETURNING id", [slot.id, upload.fileUrl, actor]);
    await pool.query("UPDATE upload_assets SET linked_owner_type='formal_request_document',linked_owner_id=$1,linked_at=now() WHERE id=$2", [slot.id, upload.assetId]);
    return { upload, slot, version };
  }
  for (const status of ['submitted', 'in_signature_circuit', 'pending_review']) {
    it(`explicitly replaces historical Form010 and restarts its ${status} circuit without changing old evidence`, async () => {
      const f = await fixture();
      const letter = await asset(f.applicant);
      const circuit = await service.submitFormalLetter(f.request, letter);
      await pool.query("UPDATE audit_logs SET details=jsonb_build_object('requestId',$1::int) WHERE request_id=$1 AND action='FORMAL_LETTER_SUBMITTED'", [f.request]);
      const old = await historicalForm(f);
      await pool.query("UPDATE dg_circuit_documents SET status=$1,signature_sent_at=now(),signed_at=now(),pending_review_at=now() WHERE id=$2", [status, circuit.id]);
      const before = await service.getBundleForRequest(f.request, 'applicant');
      assert.equal((before as unknown as { gateNeedsResubmission: boolean }).gateNeedsResubmission, true);
      assert.equal(before.letterCircuit?.fileUrl, letter.fileUrl);
      const replacement = await asset(f.applicant);
      await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', replacement);
      const after = await service.getBundleForRequest(f.request, 'staff');
      assert.equal((after as unknown as { gateNeedsResubmission: boolean }).gateNeedsResubmission, false);
      assert.equal(after.gateCircuit?.id, circuit.id);
      assert.equal(after.gateCircuit?.status, 'submitted');
      assert.equal(after.letterCircuit?.fileUrl, letter.fileUrl);
      assert.equal(after.verifiedGateReturn, false);
      const archived = await one('SELECT * FROM document_versions WHERE id=$1', [old.version.id]);
      assert.equal(archived.file_url, old.upload.fileUrl);
      assert.equal(archived.is_current, false);
      assert.ok(archived.trashed_at);
      assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [old.upload.assetId])).linked_owner_id, old.slot.id);
      assert.equal((await one("SELECT count(*)::int n FROM dg_circuit_documents WHERE request_id=$1", [f.request])).n, 1);
      await assert.rejects(service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant)), /DOCUMENT_ALREADY_SUBMITTED/);
      await tasks.confirmPrintedForSignature(f.task, actor);
      await tasks.returnSigned(f.task, await asset(), actor);
      const returned = await service.getBundleForRequest(f.request, 'staff');
      assert.equal(returned.verifiedGateReturn, true);
      assert.equal((returned as unknown as { gateNeedsResubmission: boolean }).gateNeedsResubmission, false);
      await assert.rejects(service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant)), /DOCUMENT_ALREADY_SUBMITTED/);
    });
  }
  for (const blocked of ['closed', 'frozen']) {
    it(`keeps ${blocked} historical Form010 immutable`, async () => {
      const f = await fixture();
      const old = await historicalForm(f);
      if (blocked === 'closed') await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [f.phase]);
      else await pool.query("INSERT INTO phase_closure_circuits(phase_id,request_id,draft_document_url,created_by) VALUES($1,$2,'/api/files/999999',$3)", [f.phase, f.request, actor]);
      const bundle = await service.getBundleForRequest(f.request, 'applicant');
      assert.equal((bundle as unknown as { gateNeedsResubmission: boolean }).gateNeedsResubmission, false);
      await assert.rejects(service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant)), blocked === 'closed' ? /FORMAL_PHASE_NOT_OPEN/ : /FORMAL_WORKFLOW_FROZEN/);
      assert.equal((await one('SELECT is_current FROM document_versions WHERE id=$1', [old.version.id])).is_current, true);
    });
  }
  for (const letter of [false, true]) {
    it(`missing Form010 refuses progression with optional letter ${letter ? 'present' : 'absent'}`, async () => {
      const f = await fixture();
      if (letter) await service.submitFormalLetter(f.request, await asset(f.applicant));
      const bundle = await service.getBundleForRequest(f.request, 'staff');
      assert.equal((bundle as unknown as { gateSatisfied: boolean }).gateSatisfied, false);
      if (letter) await assert.rejects(tasks.confirmPrintedForSignature(f.task, actor), /FORMAL_GATE_DOCUMENT_REQUIRED/);
    });
    it(`Form010 alone unlocks the single DG circuit with optional letter ${letter ? 'present' : 'absent'}`, async () => {
      const f = await fixture();
      const form = await asset(f.applicant);
      await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', form);
      const letterUpload = letter ? await asset(f.applicant) : null;
      if (letterUpload) await service.submitFormalLetter(f.request, letterUpload);
      const before = await service.getBundleForRequest(f.request, 'staff');
      assert.equal((before as unknown as { gateSatisfied: boolean }).gateSatisfied, true);
      assert.equal((before as unknown as { verifiedGateReturn: boolean }).verifiedGateReturn, false);
      assert.equal(before.letterCircuit?.fileUrl ?? null, letterUpload?.fileUrl ?? null);
      assert.equal((await one("SELECT count(*)::int n FROM dg_circuit_documents WHERE request_id=$1", [f.request])).n, 1);
      const linked = await one('SELECT linked_owner_type,linked_owner_id FROM upload_assets WHERE id=$1', [form.assetId]);
      const slot = await one("SELECT id FROM formal_request_documents WHERE phase_id=$1 AND slot='form_dn_air_r2_3_f_e_010'", [f.phase]);
      assert.equal(linked.linked_owner_type, 'formal_request_document');
      assert.equal(linked.linked_owner_id, slot.id);
      await tasks.confirmPrintedForSignature(f.task, actor);
      await tasks.returnSigned(f.task, await asset(), actor);
      const returned = await service.getBundleForRequest(f.request, 'staff');
      assert.equal((returned as unknown as { verifiedGateReturn: boolean }).verifiedGateReturn, true);
      assert.equal(returned.letterCircuit?.fileUrl ?? null, letterUpload?.fileUrl ?? null);
      fs.rmSync(path.join(root, (await one('SELECT storage_key FROM upload_assets WHERE id=$1', [form.assetId])).storage_key));
      assert.equal(((await service.getBundleForRequest(f.request, 'staff')) as unknown as { verifiedGateReturn: boolean }).verifiedGateReturn, false);
    });
  }
  it('requires exact current source provenance and rejects changed slot pointers or audit proof', async () => {
    const f = await fixture();
    const form = await asset(f.applicant);
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', form);
    await pool.query("UPDATE formal_request_documents SET file_url='/api/files/999999' WHERE phase_id=$1 AND slot='form_dn_air_r2_3_f_e_010'", [f.phase]);
    await assert.rejects(tasks.confirmPrintedForSignature(f.task, actor), /FORMAL_GATE_DOCUMENT_REQUIRED/);
    await pool.query("UPDATE formal_request_documents SET file_url=$1 WHERE phase_id=$2 AND slot='form_dn_air_r2_3_f_e_010'", [form.fileUrl, f.phase]);
    const audit = await one("SELECT id,details FROM audit_logs WHERE request_id=$1 AND action='FORMAL_GATE_SUBMITTED'", [f.request]);
    await pool.query("UPDATE audit_logs SET details=details || '{\"slotVersionId\":-1}'::jsonb WHERE id=$1", [audit.id]);
    await assert.rejects(tasks.confirmPrintedForSignature(f.task, actor), /FORMAL_GATE_SOURCE_REQUIRED/);
    await pool.query('UPDATE audit_logs SET details=$1 WHERE id=$2', [audit.details, audit.id]);
    await tasks.confirmPrintedForSignature(f.task, actor);
    await tasks.returnSigned(f.task, await asset(), actor);
    const evidence = await import('./formal-gate-evidence.js');
    assert.equal(await evidence.hasVerifiedFormalGateReturn(database.db, f.request), true);
    await pool.query("UPDATE audit_logs SET details=details || '{\"circuitSourceVersionId\":-1}'::jsonb WHERE id=$1", [audit.id]);
    assert.equal(await evidence.hasVerifiedFormalGateReturn(database.db, f.request), false);
  });
  it('preserves an optional letter and progressed legacy evidence when a real Form010 restarts the same circuit', async () => {
    const f = await fixture();
    const letter = await asset(f.applicant);
    const old = await service.submitFormalLetter(f.request, letter);
    // The pre-workshop upload audit recorded only requestId.
    await pool.query("UPDATE audit_logs SET details=jsonb_build_object('requestId',$1::int) WHERE request_id=$1 AND action='FORMAL_LETTER_SUBMITTED'", [f.request]);
    await pool.query("UPDATE dg_circuit_documents SET status='pending_review',signed_at=now(),pending_review_at=now() WHERE id=$1", [old.id]);
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant));
    const bundle = await service.getBundleForRequest(f.request, 'staff');
    assert.equal(bundle.letterCircuit?.fileUrl, letter.fileUrl);
    assert.equal(bundle.gateCircuit?.id, old.id);
    assert.equal(bundle.gateCircuit?.status, 'submitted');
    assert.equal(bundle.verifiedGateReturn, false);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [letter.assetId])).linked_owner_id, old.id);
    assert.equal((await one("SELECT count(*)::int n FROM document_versions WHERE owner_type='dg_circuit_document' AND owner_id=$1", [old.id])).n, 2);
    await tasks.confirmPrintedForSignature(f.task, actor);
  });
  it('requires a distinct completed Director DN return after the DG return, with replay and closed-M4 protection', async () => {
    const f = await fixture();
    const dn = await import('../dn-annotation/dn-annotation.service.js');
    const meeting = await import('../meetings/meetings.service.js');
    const command = () => meeting.scheduleMeeting({ phaseId: f.phase, meetingType: 'formal', dnAgentId: actor, actorUserId: actor, scheduledAt: '2035-01-05T10:00:00Z', location: 'DN' });
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant));
    await assert.rejects(command(), /FORMAL_GATE_RETURN_REQUIRED/);
    await tasks.confirmPrintedForSignature(f.task, actor);
    await assert.rejects(command(), /FORMAL_GATE_RETURN_REQUIRED/);
    const dgReturn = await asset();
    await tasks.returnSigned(f.task, dgReturn, actor);
    const taskId = `formal_request_dn_annotation:${f.request}`;
    const initial = (await dn.listDnAnnotationTasks({})).items.find(row => row.id === taskId);
    assert.ok(initial);
    assert.equal(initial.source, 'formal_request_dn_annotation');
    assert.equal(initial.bucket, 'to_send');
    assert.notEqual(initial.fileUrl, dgReturn.fileUrl);
    await assert.rejects(command(), /FORMAL_DN_RETURN_REQUIRED/);
    await dn.sendToDirector(taskId, actor);
    await assert.rejects(command(), /FORMAL_DN_RETURN_REQUIRED/);
    const annotated = await asset();
    await dn.returnAnnotated(taskId, annotated, actor);
    await dn.returnAnnotated(taskId, annotated, actor);
    const bundle = await service.getBundleForRequest(f.request, 'staff');
    assert.equal((bundle as unknown as { verifiedDnReturn: boolean }).verifiedDnReturn, true);
    assert.equal((await one("SELECT count(*)::int n FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_dn_annotation'", [f.request])).n, 1);
    await command();
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [f.phase]);
    await assert.rejects(dn.returnAnnotated(taskId, annotated, actor), /FORMAL_PHASE_NOT_OPEN/);
  });
  it('discovers historical DG returns without writes and explicitly prepares one real DN copy', async () => {
    const f = await fixture();
    const dn = await import('../dn-annotation/dn-annotation.service.js');
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant));
    await tasks.confirmPrintedForSignature(f.task, actor);
    await tasks.returnSigned(f.task, await asset(), actor);
    await pool.query("DELETE FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_dn_annotation'", [f.request]);
    const taskId = `formal_request_dn_annotation:${f.request}`;
    for (let i = 0; i < 2; i++) {
      const item = (await dn.listDnAnnotationTasks({})).items.find(row => row.id === taskId);
      assert.equal(item?.circuitDocumentId, null);
      assert.deepEqual(item?.availableActions, ['prepare']);
    }
    assert.equal((await one("SELECT count(*)::int n FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_dn_annotation'", [f.request])).n, 0);
    const prepared = await dn.prepareFormalDn(taskId, actor);
    assert.ok(prepared.circuitDocumentId);
    assert.equal((await dn.prepareFormalDn(taskId, actor)).circuitDocumentId, prepared.circuitDocumentId);
    assert.equal((await service.getBundleForRequest(f.request, 'staff')).canInviteFormalMeeting, false);
    await dn.sendToDirector(taskId, actor);
    await dn.returnAnnotated(taskId, await asset(), actor);
    assert.equal((await service.getBundleForRequest(f.request, 'staff')).canInviteFormalMeeting, true);
    const applicantBundle = await service.getBundleForRequest(f.request, 'applicant');
    assert.equal(applicantBundle.dnCircuit, null);
    assert.equal(applicantBundle.verifiedDnReturn, true);
    await pool.query("UPDATE audit_logs SET details=details || '{\"dgReturnedVersionId\":-1}'::jsonb WHERE request_id=$1 AND action='FORMAL_DN_CIRCUIT_PREPARED'", [f.request]);
    assert.equal((await service.getBundleForRequest(f.request, 'staff')).verifiedDnReturn, false);
  });
  it('refuses DN completion when its copied source provenance was tampered with', async () => {
    const f = await fixture();
    const dn = await import('../dn-annotation/dn-annotation.service.js');
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant));
    await tasks.confirmPrintedForSignature(f.task, actor);
    await tasks.returnSigned(f.task, await asset(), actor);
    const taskId = `formal_request_dn_annotation:${f.request}`;
    await dn.sendToDirector(taskId, actor);
    await pool.query("UPDATE audit_logs SET details=details || '{\"dnSourceVersionId\":-1}'::jsonb WHERE request_id=$1 AND action='FORMAL_DN_CIRCUIT_PREPARED'", [f.request]);
    const returned = await asset();
    await assert.rejects(dn.returnAnnotated(taskId, returned, actor), /FORMAL_DN_RETURN_REQUIRED/);
    assert.equal((await service.getBundleForRequest(f.request, 'staff')).dnCircuit?.status, 'in_signature_circuit');
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [returned.assetId])).linked_owner_id, null);
  });
  it('denies foreign actors and foreign attachments on the existing DN routes', async () => {
    const f = await fixture();
    const foreign = await fixture();
    const dn = await import('../dn-annotation/dn-annotation.service.js');
    const jwt = await import('../../shared/utils/jwt.js');
    const taskId = `formal_request_dn_annotation:${f.request}`;
    const url = `${baseUrl}/api/dn-annotation-tasks/${taskId}`;
    const staff = (role: string) => `aidn_access=${jwt.signAccessToken({ kind: 'staff', userId: actor, employeeCode: tag, roles: [role] })}`;
    const applicant = `aidn_applicant_access=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: foreign.applicant, organisationId: foreign.org, email: 'foreign@test.local' })}`;
    for (const action of ['prepare', 'send-to-director', 'return-annotated']) {
      for (const cookie of [staff('reception'), staff('assistant_dg'), staff('dn_agent'), applicant]) {
        const response = await fetch(`${url}/${action}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
        assert.ok([401, 403].includes(response.status), `${action}: ${response.status}`);
      }
    }
    await assert.rejects(dn.prepareFormalDn(taskId, actor), /FORMAL_GATE_DOCUMENT_REQUIRED/);
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant));
    await tasks.confirmPrintedForSignature(f.task, actor);
    await tasks.returnSigned(f.task, await asset(), actor);
    await dn.sendToDirector(taskId, actor);
    const ownedElsewhere = await asset(foreign.applicant);
    await service.submitDocument(foreign.request, 'form_dn_air_r2_3_f_e_010', ownedElsewhere);
    await assert.rejects(dn.returnAnnotated(taskId, ownedElsewhere, actor), /UPLOAD_ASSET_/);
    assert.equal((await service.getBundleForRequest(f.request, 'staff')).verifiedDnReturn, false);
  });
  it('removes the generated DN copy if the DG-return transaction fails at commit', async () => {
    const f = await fixture();
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', await asset(f.applicant));
    await tasks.confirmPrintedForSignature(f.task, actor);
    const returned = await asset();
    const directory = path.join(root, 'generated', 'dn-annotation-circuit');
    const names = () => fs.existsSync(directory) ? fs.readdirSync(directory) : [];
    const before = new Set(names());
    await pool.query(`CREATE FUNCTION recon4_reject_dn_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id = ${Number(f.request)} THEN RAISE EXCEPTION 'recon4-test deferred commit failure'; END IF; RETURN NEW; END; $$`);
    await pool.query("CREATE CONSTRAINT TRIGGER recon4_reject_dn_commit AFTER INSERT ON dg_circuit_documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.entity_type='formal_request_dn_annotation') EXECUTE FUNCTION recon4_reject_dn_commit()");
    try {
      await assert.rejects(tasks.returnSigned(f.task, returned, actor), (error: unknown) => error instanceof Error && error.cause instanceof Error && /recon4-test deferred commit failure/.test(error.cause.message));
      assert.equal((await one('SELECT status FROM dg_circuit_documents WHERE request_id=$1', [f.request])).status, 'in_signature_circuit');
      assert.equal(Number((await one("SELECT count(*) n FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_dn_annotation'", [f.request])).n), 0);
      assert.deepEqual(names().filter(name => !before.has(name)), []);
    } finally {
      await pool.query('DROP TRIGGER recon4_reject_dn_commit ON dg_circuit_documents');
      await pool.query('DROP FUNCTION recon4_reject_dn_commit()');
      for (const name of names().filter(name => !before.has(name))) fs.rmSync(path.join(directory, name), { force: true });
    }
  });

  it('allows existing DG staff to print only the verified Form010 source and keeps applicant ownership', async () => {
    const f = await fixture();
    const foreign = await fixture();
    const form = await asset(f.applicant);
    const support = await asset(f.applicant);
    await service.submitDocument(f.request, 'form_dn_air_r2_3_f_e_010', form);
    await service.submitDocument(f.request, 'quality_manual', support);
    const jwt = await import('../../shared/utils/jwt.js');
    const cookies = ['reception', 'assistant_dg'].map(role => `aidn_access=${jwt.signAccessToken({ kind: 'staff', userId: actor, employeeCode: tag, roles: [role] })}`);
    const applicantCookie = (id: number, org: number) => `aidn_applicant_access=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: id, organisationId: org, email: 'test@test.local' })}`;
    const direct = (id: number, cookie: string) => fetch(`${baseUrl}/api/files/${id}`, { headers: { Cookie: cookie } });
    const grant = (id: number, cookie: string) => fetch(`${baseUrl}/api/files/${id}/access`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ disposition: 'attachment' }) });
    for (const cookie of cookies) {
      assert.equal((await direct(form.assetId, cookie)).status, 200);
      assert.equal((await grant(form.assetId, cookie)).status, 200);
      assert.equal((await direct(support.assetId, cookie)).status, 404);
      assert.equal((await grant(support.assetId, cookie)).status, 404);
    }
    assert.equal((await direct(form.assetId, applicantCookie(f.applicant, f.org))).status, 200);
    assert.equal((await direct(form.assetId, applicantCookie(foreign.applicant, foreign.org))).status, 404);
    await pool.query("UPDATE audit_logs SET details=details || '{\"slotVersionId\":-1}'::jsonb WHERE request_id=$1 AND action='FORMAL_GATE_SUBMITTED'", [f.request]);
    for (const cookie of cookies) assert.equal((await direct(form.assetId, cookie)).status, 404);
  });
});
