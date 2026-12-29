import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pgConnectionConfig } from '../../shared/db/connection.js';

/** M6-EXT-08 - integrated recette: one dossier walks the whole external
 *  administrative lifecycle from the flag-driven opening to M7, and at every
 *  step the Admin, Finance and Portal projections must agree; an internal
 *  control dossier opened by the same service stays internal throughout. */
describe('M6-EXT-08 integrated external M6 recette (PostgreSQL)', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let close: () => Promise<void>;
  const key = 'inspection_externalization_enabled';
  let originalFlag: Record<string, unknown> | undefined;
  const users: number[] = [], requests: number[] = [], organisations: number[] = [], applicants: number[] = [], assets: number[] = [], files: string[] = [];
  const tag = `ext8-${Date.now().toString(36)}`;
  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];
  async function flag(value: string | null) {
    await pool.query('DELETE FROM system_parameters WHERE key=$1', [key]);
    if (value !== null) await pool.query("INSERT INTO system_parameters(key,value,type,module) VALUES($1,$2,'boolean','M6')", [key, value]);
  }
  async function actor(role: string) {
    const code = `${tag}-u${users.length}`;
    const id = Number((await one('INSERT INTO users(employee_code,full_name,email) VALUES($1,$1,$2) RETURNING id', [code, `${code}@test.local`])).id);
    users.push(id);
    await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]);
    return id;
  }
  async function dossier() {
    const code = `${tag}-${requests.length}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [code])).id;
    organisations.push(org);
    const applicant = Number((await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'P',$2,'x') RETURNING id", [org, `${code}@app.test`])).id);
    applicants.push(applicant);
    const request = Number((await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [`DEM-${code}`, applicant, org])).id);
    requests.push(request);
    await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M5','closed',now())", [request]);
    return { request, applicant, reference: `DEM-${code}` };
  }
  async function pdf(user: number) {
    const { UPLOADS_ROOT } = await import('../../shared/uploads-root.js');
    const { prepareUploadAttachment } = await import('../uploads/upload-attachment.js');
    const filename = `${tag}-${assets.length}.pdf`, bytes = '%PDF-1.4\n%%EOF\n';
    const file = path.join(UPLOADS_ROOT, filename);
    await fs.mkdir(UPLOADS_ROOT, { recursive: true }); await fs.writeFile(file, bytes); files.push(file);
    const id = Number((await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES($1,$1,$1,'application/pdf',$2,$3,'admin') RETURNING id", [filename, Buffer.byteLength(bytes), user])).id);
    assets.push(id);
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${id}`, id]);
    return prepareUploadAttachment(id, { kind: 'staff', userId: user });
  }
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig());
    close = async () => { await (await import('../../shared/db/index.js')).db.$client.end(); };
    originalFlag = await one('SELECT * FROM system_parameters WHERE key=$1', [key]);
  });
  after(async () => {
    if (!pool) return;
    await flag(null);
    if (originalFlag) await pool.query('INSERT INTO system_parameters(id,key,value,type,module,description,updated_by,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [originalFlag.id, originalFlag.key, originalFlag.value, originalFlag.type, originalFlag.module, originalFlag.description, originalFlag.updated_by, originalFlag.created_at, originalFlag.updated_at]);
    const phaseIds = 'SELECT id FROM phases WHERE request_id=ANY($1)';
    await pool.query('DELETE FROM notifications WHERE request_id=ANY($1)', [requests]);
    await pool.query('DELETE FROM audit_logs WHERE request_id=ANY($1)', [requests]);
    await pool.query('DELETE FROM courrier_tasks WHERE request_id=ANY($1)', [requests]).catch(() => undefined);
    await pool.query('DELETE FROM phase_closure_circuits WHERE request_id=ANY($1)', [requests]);
    await pool.query(`DELETE FROM document_versions WHERE owner_type='phase_closure_document' AND owner_id IN (${phaseIds})`, [requests]);
    await pool.query('DELETE FROM m7_document_deliverables WHERE request_id=ANY($1)', [requests]);
    await pool.query('DELETE FROM upload_assets WHERE id=ANY($1)', [assets]);
    for (const file of files) await fs.unlink(file).catch(() => undefined);
    await pool.query(`DELETE FROM inspection_external_tracking WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query(`DELETE FROM payments WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query('DELETE FROM phases WHERE request_id=ANY($1)', [requests]);
    await pool.query('DELETE FROM requests WHERE id=ANY($1)', [requests]);
    await pool.query('DELETE FROM applicants WHERE id=ANY($1)', [applicants]);
    await pool.query('DELETE FROM organisations WHERE id=ANY($1)', [organisations]);
    await pool.query('DELETE FROM user_roles WHERE user_id=ANY($1)', [users]);
    await pool.query('DELETE FROM users WHERE id=ANY($1)', [users]);
    await pool.end();
    await close?.();
  });

  it('walks opening, confirmation, revocation, the courrier circuit, official closure and M7 with agreeing projections', async () => {
    const inspection = await import('./site-inspection.service.js');
    const command = await import('./external-completion.service.js');
    const portalView = await import('./applicant-view.js');
    const generic = await import('../phase-closure/phase-closure.service.js');
    const courrier = await import('../courrier-tasks/courrier-tasks.service.js');
    const cert = await import('../certificates/certificates.service.js');
    const finance = await import('../payments/finance-queue.js');
    const actions = await import('../applicant-actions/applicant-actions.service.js');
    const { authorizeFile } = await import('../files/files.service.js');
    const dn = await actor('dn_supervisor'), reception = await actor('reception'), s5 = await actor('s5_agent');
    const supervisors = Number((await one("SELECT count(DISTINCT u.id) n FROM users u JOIN user_roles r ON r.user_id=u.id WHERE r.role='dn_supervisor' AND u.active")).n);

    // Internal control: opened while the flag is off, it stays internal when the flag is on.
    await flag('false');
    const internal = await dossier();
    const internalPhase = (await inspection.openSiteInspectionPhase(internal.request, dn)).id;
    const d = await dossier(), other = await dossier();
    await flag('true');
    const { id: phase } = await inspection.openSiteInspectionPhase(d.request, dn);
    const internalBundle = await inspection.getBundleForRequest(internal.request, 'dn', ['dn_supervisor'], dn);
    assert.equal(internalBundle.managementMode, 'internal');
    assert.notEqual(internalBundle.payment, null);
    assert.equal(internalBundle.externalTracking, undefined);
    assert.equal(Number((await one('SELECT count(*) n FROM inspection_external_tracking WHERE phase_id=$1', [internalPhase])).n), 0);

    // Opening: one M6, no payment, one tracking row, its audit trail.
    assert.equal(Number((await one("SELECT count(*) n FROM phases WHERE request_id=$1 AND phase_code='M6'", [d.request])).n), 1);
    assert.equal(Number((await one('SELECT count(*) n FROM payments WHERE phase_id=$1', [phase])).n), 0);
    assert.equal(Number((await one('SELECT count(*) n FROM inspection_external_tracking WHERE phase_id=$1', [phase])).n), 1);
    const secrets = ['confirmationId', 'confirmationNote', 'confirmedByUserId', 'externalReference', 'externalCompletedOn', 'capabilities', 'draftDocumentUrl', 'circuitId', 'closureCircuitId', 'auditLogId', 'Observation interne', 'REF-EXT-8', 'Motif interne'];
    async function views(expected: { state: string; confirmed: boolean; trusted: boolean; courrier: string | null }) {
      const admin = await inspection.getBundleForRequest(d.request, 'dn', ['dn_supervisor'], dn);
      const fin = await inspection.getBundleForRequest(d.request, 'finance', ['s5_agent'], s5);
      const portal = portalView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(d.request, 'applicant'));
      for (const view of [admin, fin, portal]) {
        assert.equal(view.managementMode, 'external');
        assert.equal(view.payment, null);
        assert.equal(view.siteVisit, null);
        assert.equal(view.inspection, null);
        assert.equal(view.externalTracking?.closureState, expected.state);
        assert.equal(view.externalTracking?.officialClosureTrusted, expected.trusted);
        assert.equal(String(view.externalTracking?.confirmedAt ?? null), String(admin.externalTracking?.confirmedAt ?? null));
        assert.equal(view.externalTracking?.confirmedAt != null, expected.confirmed);
      }
      assert.equal(fin.capabilities, undefined);
      assert.equal(fin.externalTracking?.applicationUrl, undefined);
      // Empty addresses: no link on either side, never the other side's address.
      assert.equal(admin.externalTracking?.applicationUrl, null);
      assert.equal(portal.externalTracking?.applicationUrl, null);
      assert.equal(portal.closureCourrier?.state ?? null, expected.courrier);
      assert.equal(portal.capabilities, undefined);
      assert.equal(portal.resultDossier, null);
      const json = JSON.stringify(portal);
      for (const secret of secrets) assert.ok(!json.includes(secret), secret);
      assert.ok(!(await finance.getFinanceQueue()).items.some(row => row.phaseId === phase));
      assert.equal((await actions.listApplicantActions(d.applicant)).length, 0);
      return admin;
    }
    let admin = await views({ state: 'not_started', confirmed: false, trusted: false, courrier: null });
    assert.equal(admin.capabilities?.canConfirmExternalCompletion, true);
    assert.equal(admin.capabilities?.canDeposit, false);
    await assert.rejects(cert.openDeliveryPhase(d.request, dn), /M6_NOT_CLOSED/);

    // Confirmation with metadata, revocation with its reason, reconfirmation without metadata.
    await assert.rejects(command.confirmExternalCompletion(phase, dn, { confirmationId: 1 }), /EXTERNAL_COMPLETION_INPUT_INVALID/);
    const first = await command.confirmExternalCompletion(phase, dn, { externalReference: 'REF-EXT-8', confirmationNote: 'Observation interne' });
    admin = await views({ state: 'not_started', confirmed: true, trusted: false, courrier: null });
    assert.equal(admin.externalTracking?.confirmationId, first.confirmationId);
    assert.equal(admin.externalTracking?.confirmationNote, 'Observation interne');
    await assert.rejects(command.revokeExternalCompletion(phase, dn, { expectedConfirmationId: first.confirmationId, reason: '  ' }), /EXTERNAL_COMPLETION_INPUT_INVALID/);
    await command.revokeExternalCompletion(phase, dn, { expectedConfirmationId: first.confirmationId, reason: 'Motif interne' });
    await views({ state: 'not_started', confirmed: false, trusted: false, courrier: null });
    const second = await command.confirmExternalCompletion(phase, dn, {});
    await assert.rejects(command.revokeExternalCompletion(phase, dn, { expectedConfirmationId: first.confirmationId, reason: 'x' }), /EXTERNAL_COMPLETION_STALE/);
    admin = await views({ state: 'not_started', confirmed: true, trusted: false, courrier: null });
    assert.equal(admin.externalTracking?.confirmationId, second.confirmationId);
    assert.equal(admin.capabilities?.canDeposit, true);

    // Official courrier: deposit, DG circuit, signed return, official closure.
    const draft = await pdf(dn), signed = await pdf(reception);
    const circuit = await generic.startPhaseClosure(phase, dn, draft);
    admin = await views({ state: 'submitted', confirmed: true, trusted: false, courrier: 'in_progress' });
    assert.equal(admin.capabilities?.canRevokeExternalCompletion, false);
    await assert.rejects(command.revokeExternalCompletion(phase, dn, { expectedConfirmationId: second.confirmationId, reason: 'x' }), /EXTERNAL_COMPLETION_COURRIER_DEPOSITED/);
    await assert.rejects(cert.openDeliveryPhase(d.request, dn), /M6_NOT_CLOSED/);
    await courrier.confirmPrintedForSignature(`phase_closure:${circuit.id}`, reception);
    await views({ state: 'in_signature_circuit', confirmed: true, trusted: false, courrier: 'in_progress' });
    await assert.rejects(cert.openDeliveryPhase(d.request, dn), /M6_NOT_CLOSED/);
    assert.equal(await authorizeFile({ kind: 'applicant', applicantId: d.applicant }, signed.assetId), null);
    await courrier.returnSigned(`phase_closure:${circuit.id}`, signed, reception);
    await generic.recordPhaseClosureReturn(circuit.id, reception, signed);
    admin = await views({ state: 'closed', confirmed: true, trusted: true, courrier: 'closed' });
    assert.equal(admin.capabilities?.canOpenM7, true);
    const portal = portalView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(d.request, 'applicant'));
    assert.equal(portal.closureCourrier?.state === 'closed' && portal.closureCourrier.signedCourrier.fileUrl, signed.fileUrl);
    assert.ok(await authorizeFile({ kind: 'applicant', applicantId: d.applicant }, signed.assetId));
    assert.equal(await authorizeFile({ kind: 'applicant', applicantId: other.applicant }, signed.assetId), null);
    assert.equal(await authorizeFile({ kind: 'applicant', applicantId: d.applicant }, draft.assetId), null);

    // M7 is eligible, never opened automatically, then opened explicitly once.
    assert.equal(Number((await one("SELECT count(*) n FROM phases WHERE request_id=$1 AND phase_code='M7'", [d.request])).n), 0);
    const m7 = await cert.openDeliveryPhase(d.request, dn);
    assert.equal(Number((await one('SELECT count(*) n FROM payments WHERE phase_id=$1', [m7.id])).n), 1);
    await assert.rejects(cert.openDeliveryPhase(d.request, dn), /PHASE_ALREADY_OPEN/);

    // No operational record was ever created for the external M6.
    for (const table of ['meetings', 'site_inspections', 'inspection_audit_plans', 'inspection_result_packages', 'inspection_m6_closures', 'payments']) {
      assert.equal(Number((await one(`SELECT count(*) n FROM ${table} WHERE phase_id=$1`, [phase])).n), 0, table);
    }
    const audit = (await pool.query('SELECT action FROM audit_logs WHERE request_id=$1 ORDER BY id', [d.request])).rows.map(row => row.action as string);
    assert.equal(audit.filter(a => a === 'PHASE_OPENED').length, 2, 'M6 then the explicit M7 opening');
    for (const action of ['M6_EXTERNAL_TRACKING_CREATED', 'PHASE_CLOSURE_CREATED', 'PHASE_CLOSURE_SENT_TO_DG', 'PHASE_CLOSURE_RETURNED', 'PHASE_CLOSED']) {
      assert.equal(audit.filter(a => a === action).length, 1, action);
    }

    // Notifications: the approved four events only, to the approved recipients, no internal data.
    const notes = (await pool.query('SELECT * FROM notifications WHERE request_id=$1 ORDER BY id', [d.request])).rows;
    const count = (type: string) => notes.filter(n => n.event_type === type).length;
    assert.equal(count('M6_EXTERNAL_OPENED'), 1);
    assert.equal(count('M6_EXTERNAL_COMPLETION_CONFIRMED'), 2 * supervisors);
    assert.equal(count('M6_EXTERNAL_COMPLETION_REVOKED'), supervisors);
    assert.equal(count('M6_EXTERNAL_CLOSED'), 1);
    assert.equal(notes.length, 2 + 3 * supervisors);
    for (const note of notes) {
      if (note.event_type === 'M6_EXTERNAL_OPENED' || note.event_type === 'M6_EXTERNAL_CLOSED') {
        assert.equal(note.recipient_type, 'applicant');
        assert.equal(note.applicant_id, d.applicant);
        assert.ok(note.message.includes(d.reference));
      } else assert.equal(note.recipient_type, 'internal');
      assert.doesNotMatch(note.message, /Observation interne|REF-EXT-8|Motif interne|\/api\/files|https?:/);
    }
    assert.equal(Number((await one('SELECT count(*) n FROM notifications WHERE request_id=ANY($1)', [[internal.request, other.request]])).n), 0);
  });
});
