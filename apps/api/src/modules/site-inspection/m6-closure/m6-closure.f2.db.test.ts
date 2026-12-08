import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/** INSPECTION-V2F-F2 - DG circuit, signed return, atomic M6 closure, trusted
 *  provenance and M7 on real PostgreSQL. Races use the phase-lock barrier
 *  (pg_stat_activity), never sleeps. */
describe('FB-24 F2 trusted M6 closure completion', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let uploadsRoot: string;
  let dbModule: typeof import('../../../shared/db/index.js');
  let evidence: typeof import('../result-evidence/result-evidence.service.js');
  let pacService: typeof import('../pac/pac.service.js');
  let review: typeof import('../pac/pac.review.service.js');
  let inspection: typeof import('../site-inspection.service.js');
  let applicantView: typeof import('../applicant-view.js');
  let closure: typeof import('./m6-closure.service.js');
  let trust: typeof import('./m6-closure.trust.js');
  let phaseClosure: typeof import('../../phase-closure/phase-closure.service.js');
  let certificates: typeof import('../../certificates/certificates.service.js');
  let files: typeof import('../../files/files.service.js');
  let uploads: typeof import('../../uploads/uploads.service.js');
  let uploadAttachment: typeof import('../../uploads/upload-attachment.js');
  let courriers: typeof import('../../courrier-tasks/courrier-tasks.service.js');
  const tag = `F2CLO${process.pid}`;
  const written: string[] = [];
  let sequence = 0;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];
  const count = async (sql: string, values: unknown[] = []) => Number((await one(sql, values)).count);

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    dbModule = await import('../../../shared/db/index.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
    evidence = await import('../result-evidence/result-evidence.service.js');
    pacService = await import('../pac/pac.service.js');
    review = await import('../pac/pac.review.service.js');
    inspection = await import('../site-inspection.service.js');
    applicantView = await import('../applicant-view.js');
    closure = await import('./m6-closure.service.js');
    trust = await import('./m6-closure.trust.js');
    phaseClosure = await import('../../phase-closure/phase-closure.service.js');
    certificates = await import('../../certificates/certificates.service.js');
    files = await import('../../files/files.service.js');
    uploads = await import('../../uploads/uploads.service.js');
    uploadAttachment = await import('../../uploads/upload-attachment.js');
    courriers = await import('../../courrier-tasks/courrier-tasks.service.js');
  });
  after(async () => {
    const rows = pool ? (await pool.query('SELECT storage_key FROM upload_assets WHERE original_name LIKE $1', [`${tag}-%`])).rows : [];
    for (const row of rows) await fs.unlink(path.join(uploadsRoot, row.storage_key)).catch(() => undefined);
    for (const file of written) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  async function upload(actor: { user?: number; applicant?: number }, label: string) {
    const bytes = `%PDF-1.4\n${label}\n%%EOF`;
    const storageKey = `tests/${tag}/${++sequence}-${label}.pdf`;
    const full = path.join(uploadsRoot, storageKey);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes); written.push(full);
    const row = await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES($1,$2,$3,'application/pdf',$4,$5,$6,$7) RETURNING id", [`pending-${tag}-${sequence}`, storageKey, `${tag}-${label}.pdf`, Buffer.byteLength(bytes), actor.user ?? null, actor.applicant ?? null, actor.applicant ? 'portal' : 'admin']);
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${row.id}`, row.id]);
    return row.id as number;
  }
  async function user(label: string, role?: string) {
    const key = `${tag}U${++sequence}`;
    const id = (await one('INSERT INTO users(employee_code,full_name,email,active) VALUES($1,$2,$3,true) RETURNING id', [key, `F2 ${label}`, `${key}@staff.test`])).id as number;
    if (role) await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]);
    return id;
  }
  const assetPath = async (assetId: number) => path.join(uploadsRoot, (await one('SELECT storage_key FROM upload_assets WHERE id=$1', [assetId])).storage_key);

  /** Managed dossier, completed D3 result, `fncCount` documented FNCs; the
   *  final team are two dn_agent members (never signature actors). */
  async function managed(fncCount: number) {
    const key = `${tag}${++sequence}`;
    const member = await user('memberA', 'dn_agent');
    const memberB = await user('memberB', 'dn_agent');
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'F2 owner',$2,'x') RETURNING id", [org, `${key}@app.test`])).id as number;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id as number;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id as number;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'F2',$2,now()) RETURNING id", [request, member])).id;
    for (const id of [member, memberB]) await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, id]);
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'validated')", [phase]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'TEST','held','not_required') RETURNING id", [phase, member])).id;
    const planDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`plan-${key}`, member])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,now(),'TEST','F2',$3,$3,'confirmed',$4,now(),$5) RETURNING id", [phase, planDocument, member, applicant, visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, planDocument]);
    await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, member]);
    const actor = { userId: member };
    let revision = (await evidence.recordSupervisionReport(phase, actor, { uploadAssetId: await upload({ user: member }, 'supervision'), expectedRevision: 0, expectedDocumentVersionId: null })).resultEvidence.revision;
    const fncs: number[] = [];
    for (let index = 0; index < fncCount; index++) {
      const created = await evidence.createInspectionFnc(phase, actor, { clientCreationId: crypto.randomUUID(), businessReference: `FNC-${index + 1}`, description: `Écart ${index + 1}`, uploadAssetId: await upload({ user: member }, `fnc-${index}`), expectedRevision: revision });
      revision = created.resultEvidence.revision;
      fncs.push(created.resultEvidence.fncs.at(-1)!.id);
    }
    const prepared = await evidence.recordClosureMeetingPreparedCr(phase, actor, { uploadAssetId: await upload({ user: member }, 'prepared'), expectedRevision: revision, expectedDocumentVersionId: null });
    await evidence.recordClosureMeetingSignedReturn(phase, actor, { uploadAssetId: await upload({ user: member }, 'signed'), expectedRevision: prepared.resultEvidence.revision, expectedPreparedDocumentVersionId: prepared.resultEvidence.closureMeetingReport.prepared.documentVersionId });
    for (const fncId of fncs) {
      const submission = (await pacService.submitInspectionFncPac(fncId, applicant, { uploadAssetId: await upload({ applicant }, `pac-${fncId}`), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null })).pac.currentSubmission!.id;
      await review.reviewPacSubmission(submission, { userId: member }, { decision: 'accepted' });
    }
    return { member, memberB, applicant, request, phase, fncs };
  }
  type Dossier = Awaited<ReturnType<typeof managed>>;

  /** A deposited attempt: { closureId, circuitId, officialVersion, officialAsset }. */
  async function deposited(data: Dossier) {
    const officialAsset = await upload({ user: data.member }, 'official');
    await closure.depositM6ClosureCourrier(data.request, { userId: data.member }, { uploadAssetId: officialAsset });
    const row = await one('SELECT * FROM inspection_m6_closures WHERE phase_id=$1 AND cancelled_at IS NULL', [data.phase]);
    return { closureId: row.id as number, circuitId: row.closure_circuit_id as number, officialVersion: row.official_document_version_id as number, officialAsset };
  }
  const send = (circuitId: number, userId: number) => closure.sendM6ClosureToDg(circuitId, { userId });
  const signedReturn = (circuitId: number, userId: number, uploadAssetId: number, expectedOfficialDocumentVersionId: number) =>
    closure.recordManagedM6SignedReturn(circuitId, { userId }, { uploadAssetId, expectedOfficialDocumentVersionId });
  async function openState(data: Dossier, attempt: { closureId: number; circuitId: number }, circuitStatus: string) {
    assert.deepEqual(await one('SELECT status, closed_at, closure_document_url FROM phases WHERE id=$1', [data.phase]), { status: 'open', closed_at: null, closure_document_url: null });
    const row = await one('SELECT completed_at, signed_document_version_id FROM inspection_m6_closures WHERE id=$1', [attempt.closureId]);
    assert.deepEqual(row, { completed_at: null, signed_document_version_id: null });
    assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1', [attempt.circuitId])).status, circuitStatus);
    assert.equal(await count("SELECT count(*) FROM document_versions WHERE owner_type='inspection_m6_closure_courrier_signed' AND owner_id=$1", [attempt.closureId]), 0);
    assert.equal(await count("SELECT count(*) FROM upload_assets WHERE linked_owner_type='inspection_m6_closure_courrier_signed' AND linked_owner_id=$1", [attempt.closureId]), 0);
    assert.equal(await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request]), 0);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), false);
  }
  async function raceBehindPhaseLock<T>(phaseId: number, actions: Array<() => Promise<T>>) {
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM phases WHERE id=$1 FOR UPDATE', [phaseId]);
    const pending = actions.map(action => action());
    try {
      for (let attempt = 0; attempt < 500; attempt++) {
        const waiting = await count("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE '%from \"phases\"%' AND query ILIKE '%for update%'");
        if (waiting >= actions.length) break;
        if (attempt === 499) throw new Error('commands never reached the phase lock barrier');
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    } finally {
      await blocker.query('COMMIT');
      blocker.release();
    }
    return Promise.allSettled(pending);
  }

  it('A - zero FNC: deposit, send to DG, signed return closes M6 atomically; trusted; applicant sees only the signed courrier; M7 explicit', async () => {
    const data = await managed(0);
    const reception = await user('reception', 'reception');
    const assistantDg = await user('assistantDg', 'assistant_dg');
    const attempt = await deposited(data);
    await send(attempt.circuitId, reception);
    await openState(data, attempt, 'in_signature_circuit');
    const sent = await one("SELECT user_id, module, details FROM audit_logs WHERE action='PHASE_CLOSURE_SENT_TO_DG' AND entity_id=$1", [attempt.circuitId]);
    assert.equal(sent.user_id, reception); assert.equal(sent.module, 'M6');
    assert.deepEqual([sent.details.closureId, sent.details.closureCircuitId, sent.details.officialDocumentVersionId], [attempt.closureId, attempt.circuitId, attempt.officialVersion]);
    let task = (await courriers.listCourrierTasks({ source: 'phase_closure' })).items.find(item => item.id === `phase_closure:${attempt.circuitId}`);
    assert.deepEqual(task?.availableActions, ['upload_signed_return']);
    const pendingApplicant = applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(data.request, 'applicant'));
    assert.deepEqual(pendingApplicant.closureCourrier, { state: 'in_progress' });

    const signedAsset = await upload({ user: assistantDg }, 'dg-signed');
    await signedReturn(attempt.circuitId, assistantDg, signedAsset, attempt.officialVersion);
    const row = await one('SELECT * FROM inspection_m6_closures WHERE id=$1', [attempt.closureId]);
    const phase = await one('SELECT status, closed_at, closure_document_url FROM phases WHERE id=$1', [data.phase]);
    const circuit = await one('SELECT * FROM phase_closure_circuits WHERE id=$1', [attempt.circuitId]);
    assert.equal(row.completed_by_user_id, assistantDg);
    assert.equal(phase.status, 'closed');
    assert.equal(phase.closed_at.getTime(), row.completed_at.getTime());
    assert.equal(circuit.signed_at.getTime(), row.completed_at.getTime());
    assert.equal(phase.closure_document_url, `/api/files/${signedAsset}`);
    assert.equal(circuit.status, 'signed_returned'); assert.equal(circuit.signed_document_url, `/api/files/${signedAsset}`);
    assert.deepEqual(await one('SELECT owner_type, owner_id, is_current FROM document_versions WHERE id=$1', [row.signed_document_version_id]), { owner_type: 'inspection_m6_closure_courrier_signed', owner_id: attempt.closureId, is_current: true });
    assert.notEqual(row.signed_document_version_id, row.official_document_version_id);
    assert.deepEqual(await one('SELECT owner_type, owner_id, is_current, trashed_at FROM document_versions WHERE id=$1', [attempt.officialVersion]), { owner_type: 'inspection_m6_closure_courrier', owner_id: attempt.closureId, is_current: true, trashed_at: null });
    assert.deepEqual(await one('SELECT linked_owner_type, linked_owner_id FROM upload_assets WHERE id=$1', [signedAsset]), { linked_owner_type: 'inspection_m6_closure_courrier_signed', linked_owner_id: attempt.closureId });
    const returned = await one("SELECT details FROM audit_logs WHERE action='PHASE_CLOSURE_RETURNED' AND entity_id=$1", [attempt.circuitId]);
    assert.deepEqual([returned.details.closureId, returned.details.signedDocumentVersionId, returned.details.officialDocumentVersionId, returned.details.closureCircuitId, typeof returned.details.resultPackageId],
      [attempt.closureId, row.signed_document_version_id, attempt.officialVersion, attempt.circuitId, 'number']);
    assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action='PHASE_CLOSED' AND module='M6' AND entity_id=$1", [data.phase]), 1);
    assert.equal(await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request]), 0); // never automatic
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), true);

    // Read models.
    const internal = (await inspection.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.member)).resultEvidence!.m6Closure!;
    assert.equal(internal.state, 'closed'); assert.equal(internal.circuitStatus, 'signed_returned');
    assert.equal(internal.activeAttempt?.signedDocument?.assetId, signedAsset);
    assert.deepEqual(internal.capabilities, { canDeposit: false, canCancel: false, canRecoverLegacyCircuit: false });
    const applicant = applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(data.request, 'applicant'));
    assert.equal(applicant.closureCourrier?.state, 'closed');
    assert.equal(applicant.closureCourrier?.state === 'closed' && applicant.closureCourrier.signedCourrier.fileUrl, `/api/files/${signedAsset}`);
    const serialized = JSON.stringify(applicant);
    for (const leak of [`/api/files/${attempt.officialAsset}`, 'm6Closure', 'closureCircuitId', 'storageKey', 'completedBy']) assert.equal(serialized.includes(leak), false, leak);
    // The closure object itself is a strict whitelist (no attempt, circuit, actor or version ids).
    assert.deepEqual(Object.keys(applicant.closureCourrier!).sort(), ['closedAt', 'signedCourrier', 'state']);
    assert.deepEqual(Object.keys((applicant.closureCourrier as { signedCourrier: object }).signedCourrier).sort(), ['fileUrl', 'mimeType', 'originalName', 'sizeBytes']);
    task = (await courriers.listCourrierTasks({ source: 'phase_closure' })).items.find(item => item.id === `phase_closure:${attempt.circuitId}`);
    assert.deepEqual(task?.availableActions, []); assert.equal(task?.fileUrl, `/api/files/${signedAsset}`);

    // File grants.
    const foreign = await managed(0);
    assert.ok(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, signedAsset));
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, attempt.officialAsset), null);
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: foreign.applicant }, signedAsset), null);
    for (const assetId of [signedAsset, attempt.officialAsset]) {
      assert.ok(await files.authorizeFile({ kind: 'staff', userId: reception, roles: ['reception'] }, assetId));
      assert.equal(await files.authorizeFile({ kind: 'staff', userId: reception, roles: ['s5_agent'] }, assetId), null);
    }

    // Immutable after completion: no cancel, no generic mutation, no generic closure.
    await assert.rejects(closure.cancelM6ClosureAttempt(attempt.closureId, { userId: data.member }, { reason: 'Trop tard' }), /INSPECTION_M6_CLOSURE_COMPLETED|INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN/);
    for (const ownerType of ['inspection_m6_closure_courrier', 'inspection_m6_closure_courrier_signed'] as const) {
      await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: await upload({ user: data.member }, 'stray'), ownerType, ownerId: attempt.closureId, actorUserId: data.member, allowRelink: true }), /INSPECTION_M6_CLOSURE_BUSINESS_OWNED/);
      await assert.rejects(dbModule.db.transaction(tx => uploadAttachment.trashCurrentVersions(tx, ownerType, attempt.closureId)), /INSPECTION_M6_CLOSURE_BUSINESS_OWNED/);
    }
    for (const assetId of [signedAsset, attempt.officialAsset]) {
      await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: assetId, ownerType: 'phase_closure_document', ownerId: data.phase, actorUserId: data.member, allowRelink: true }), /INSPECTION_M6_CLOSURE_BUSINESS_OWNED/);
    }
    await assert.rejects(phaseClosure.markPhaseClosureInCircuit(attempt.circuitId, reception), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);

    // M7: explicit, and only now.
    const opened = await certificates.openDeliveryPhase(data.request, data.member);
    assert.equal((await one('SELECT phase_code FROM phases WHERE id=$1', [opened.id])).phase_code, 'M7');
  });

  it('B - accepted PACs: M6 closes only at the signed return; SU runs the circuit', async () => {
    const data = await managed(2);
    const su = await user('su', 'SU');
    const attempt = await deposited(data);
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.member), /M6_NOT_CLOSED/);
    await send(attempt.circuitId, su);
    await openState(data, attempt, 'in_signature_circuit');
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.member), /M6_NOT_CLOSED/);
    await signedReturn(attempt.circuitId, su, await upload({ user: su }, 'su-signed'), attempt.officialVersion);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), true);
    assert.equal(await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request]), 0);
    await certificates.openDeliveryPhase(data.request, data.member);
  });

  it('only signature-circuit actors send or record the return; final team, DN, CI and Finance are refused', async () => {
    const data = await managed(0);
    const attempt = await deposited(data);
    const refused = [data.member, data.memberB, await user('dnSupervisor', 'dn_supervisor'), await user('ci', 'r3_agent'), await user('finance', 's5_agent'), await user('none')];
    for (const userId of refused) await assert.rejects(send(attempt.circuitId, userId), /INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED/);
    await openState(data, attempt, 'submitted');
    await send(attempt.circuitId, await user('assistantDg', 'assistant_dg'));
    for (const userId of refused) {
      await assert.rejects(signedReturn(attempt.circuitId, userId, await upload({ user: userId }, 'refused'), attempt.officialVersion), /INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED/);
    }
    await openState(data, attempt, 'in_signature_circuit');
  });

  it('send-to-DG: exact replay by the same actor is safe; another actor, cancelled and completed attempts are refused', async () => {
    const data = await managed(0);
    const reception = await user('reception', 'reception');
    const other = await user('reception2', 'reception');
    const attempt = await deposited(data);
    assert.deepEqual(await send(attempt.circuitId, reception), { changed: true });
    assert.deepEqual(await send(attempt.circuitId, reception), { changed: false });
    await assert.rejects(send(attempt.circuitId, other), /INSPECTION_M6_CLOSURE_ALREADY_IN_SIGNATURE/);
    assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action='PHASE_CLOSURE_SENT_TO_DG' AND entity_id=$1", [attempt.circuitId]), 1);
    await signedReturn(attempt.circuitId, reception, await upload({ user: reception }, 'signed'), attempt.officialVersion);
    await assert.rejects(send(attempt.circuitId, reception), /INSPECTION_M6_CLOSURE_ALREADY_COMPLETED/);

    const cancelled = await managed(0);
    const v1 = await deposited(cancelled);
    await closure.cancelM6ClosureAttempt(v1.closureId, { userId: cancelled.member }, { reason: 'Erreur' });
    await assert.rejects(send(v1.circuitId, reception), /INSPECTION_M6_CLOSURE_STALE/);
    // A generic circuit (no FB-24 row) is not routed here.
    const legacy = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by) VALUES($1,$2,'submitted','legacy',$3) RETURNING id", [cancelled.phase, cancelled.request, cancelled.member])).id;
    await assert.rejects(send(legacy, reception), /INSPECTION_M6_CLOSURE_NOT_FOUND/);
    await assert.rejects(courriers.confirmPrintedForSignature(`phase_closure:${legacy}`, reception), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
  });

  it('signed return: submitted, stale v1, wrong pin, replay and conflicting asset', async () => {
    const data = await managed(0);
    const dg = await user('assistantDg', 'assistant_dg');
    const v1 = await deposited(data);
    await assert.rejects(signedReturn(v1.circuitId, dg, await upload({ user: dg }, 'too-early'), v1.officialVersion), /INSPECTION_M6_CLOSURE_NOT_IN_SIGNATURE/);
    await send(v1.circuitId, dg);
    await closure.cancelM6ClosureAttempt(v1.closureId, { userId: data.member }, { reason: 'Courrier erroné' });
    const v2 = await deposited(data);
    // The DG signed v1: never attached to v2, whatever the pin says.
    await assert.rejects(signedReturn(v1.circuitId, dg, await upload({ user: dg }, 'stale-v1'), v1.officialVersion), /INSPECTION_M6_CLOSURE_STALE/);
    await assert.rejects(signedReturn(v1.circuitId, dg, await upload({ user: dg }, 'stale-v1b'), v2.officialVersion), /INSPECTION_M6_CLOSURE_STALE/);
    await send(v2.circuitId, dg);
    await assert.rejects(signedReturn(v2.circuitId, dg, await upload({ user: dg }, 'wrong-pin'), v1.officialVersion), /INSPECTION_M6_CLOSURE_STALE/);
    await openState(data, v2, 'in_signature_circuit');
    // Through the courrier inbox, with the strict input contract.
    const signed = await upload({ user: dg }, 'signed');
    await assert.rejects(courriers.returnManagedM6Signed(`phase_closure:${v2.circuitId}`, dg, { uploadAssetId: signed }), /INSPECTION_M6_SIGNED_RETURN_INPUT_INVALID/);
    await assert.rejects(courriers.returnManagedM6Signed(`phase_closure:${v2.circuitId}`, dg, { uploadAssetId: signed, expectedOfficialDocumentVersionId: v2.officialVersion, phaseId: data.phase }), /INSPECTION_M6_SIGNED_RETURN_INPUT_INVALID/);
    const task = await courriers.returnManagedM6Signed(`phase_closure:${v2.circuitId}`, dg, { uploadAssetId: signed, expectedOfficialDocumentVersionId: v2.officialVersion });
    assert.equal(task?.circuitStatus, 'signed_returned');
    const completedAt = (await one('SELECT completed_at FROM inspection_m6_closures WHERE id=$1', [v2.closureId])).completed_at.getTime();
    assert.deepEqual(await signedReturn(v2.circuitId, dg, signed, v2.officialVersion), { changed: false }); // exact replay
    await assert.rejects(signedReturn(v2.circuitId, dg, await upload({ user: dg }, 'another'), v2.officialVersion), /INSPECTION_M6_CLOSURE_ALREADY_COMPLETED/);
    await assert.rejects(signedReturn(v2.circuitId, await user('reception', 'reception'), signed, v2.officialVersion), /INSPECTION_M6_CLOSURE_ALREADY_COMPLETED|UPLOAD/);
    assert.equal((await one('SELECT completed_at FROM inspection_m6_closures WHERE id=$1', [v2.closureId])).completed_at.getTime(), completedAt);
    assert.equal(await count("SELECT count(*) FROM document_versions WHERE owner_type='inspection_m6_closure_courrier_signed' AND owner_id=$1", [v2.closureId]), 1);
    for (const action of ['PHASE_CLOSURE_RETURNED', 'PHASE_CLOSED']) assert.equal(await count('SELECT count(*) FROM audit_logs WHERE action=$1 AND request_id=$2', [action, data.request]), 1);
    // Courrier inbox returns of a generic circuit keep the generic path.
    assert.equal(await courriers.returnManagedM6Signed('phase_closure:999999999', dg, {}), null);
  });

  it('C - readiness degraded after deposit: send and return refused, attempt and evidence kept, M6 open, M7 denied', async () => {
    const data = await managed(1);
    const reception = await user('reception', 'reception');
    const attempt = await deposited(data);
    const pacFile = await one('SELECT ua.id FROM inspection_fnc_pac_submissions s JOIN document_versions d ON d.id=s.document_version_id JOIN upload_assets ua ON ua.file_url=d.file_url WHERE s.fnc_id=$1', [data.fncs[0]]);
    const pacPath = await assetPath(pacFile.id);
    const pacBytes = await fs.readFile(pacPath);
    await fs.unlink(pacPath);
    await assert.rejects(send(attempt.circuitId, reception), /INSPECTION_M6_CLOSURE_NOT_READY/);
    await openState(data, attempt, 'submitted');
    await fs.writeFile(pacPath, pacBytes);
    await send(attempt.circuitId, reception);
    await fs.unlink(pacPath);
    const signed = await upload({ user: reception }, 'signed');
    await assert.rejects(signedReturn(attempt.circuitId, reception, signed, attempt.officialVersion), /INSPECTION_M6_CLOSURE_NOT_READY/);
    await openState(data, attempt, 'in_signature_circuit');
    assert.equal(await count('SELECT count(*) FROM inspection_m6_closures WHERE id=$1 AND cancelled_at IS NULL', [attempt.closureId]), 1);
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.member), /M6_NOT_CLOSED/);
    // A broken official courrier is refused too.
    await fs.writeFile(pacPath, pacBytes);
    const officialPath = await assetPath(attempt.officialAsset);
    await fs.writeFile(officialPath, 'not a pdf at all');
    await assert.rejects(signedReturn(attempt.circuitId, reception, signed, attempt.officialVersion), /INSPECTION_M6_CLOSURE_OFFICIAL_DOCUMENT_INVALID/);
    await openState(data, attempt, 'in_signature_circuit');
  });

  it('no partial completion: a failure at any completion step rolls everything back', async () => {
    const data = await managed(0);
    const reception = await user('reception', 'reception');
    const attempt = await deposited(data);
    await send(attempt.circuitId, reception);
    const signed = await upload({ user: reception }, 'signed');
    await pool.query("CREATE OR REPLACE FUNCTION f2_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'F2_FAULT_INJECTED'; END $$");
    const points: Array<[string, string]> = [
      ['document_versions', `BEFORE INSERT ON document_versions FOR EACH ROW WHEN (NEW.owner_type='inspection_m6_closure_courrier_signed' AND NEW.owner_id=${attempt.closureId})`],
      ['upload_assets', `BEFORE UPDATE ON upload_assets FOR EACH ROW WHEN (NEW.linked_owner_type='inspection_m6_closure_courrier_signed' AND NEW.linked_owner_id=${attempt.closureId})`],
      ['inspection_m6_closures', `BEFORE UPDATE ON inspection_m6_closures FOR EACH ROW WHEN (NEW.id=${attempt.closureId} AND NEW.completed_at IS NOT NULL)`],
      ['phase_closure_circuits', `BEFORE UPDATE ON phase_closure_circuits FOR EACH ROW WHEN (NEW.id=${attempt.circuitId} AND NEW.status='signed_returned')`],
      ['phases', `BEFORE UPDATE ON phases FOR EACH ROW WHEN (NEW.id=${data.phase} AND NEW.status='closed')`],
      ['audit_logs', `BEFORE INSERT ON audit_logs FOR EACH ROW WHEN (NEW.action='PHASE_CLOSED' AND NEW.entity_id=${data.phase})`],
    ];
    try {
      for (const [table, definition] of points) {
        await pool.query(`CREATE TRIGGER f2_fault_trigger ${definition} EXECUTE FUNCTION f2_fault()`);
        try {
          await assert.rejects(signedReturn(attempt.circuitId, reception, signed, attempt.officialVersion), (error: Error & { cause?: unknown }) => /F2_FAULT_INJECTED/.test(`${error.message} ${String(error.cause)}`), table);
        } finally {
          await pool.query(`DROP TRIGGER f2_fault_trigger ON ${table}`);
        }
        await openState(data, attempt, 'in_signature_circuit');
        assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action IN ('PHASE_CLOSURE_RETURNED','PHASE_CLOSED') AND request_id=$1", [data.request]), 0, table);
      }
    } finally {
      await pool.query('DROP FUNCTION IF EXISTS f2_fault()');
    }
    await signedReturn(attempt.circuitId, reception, signed, attempt.officialVersion);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), true);
  });

  it('trusted predicate and M7 fail closed on broken provenance; manual or generic M6 closure never counts; legacy M7 unchanged', async () => {
    const complete = async () => {
      const data = await managed(0);
      const dg = await user('assistantDg', 'assistant_dg');
      const attempt = await deposited(data);
      await send(attempt.circuitId, dg);
      const signedAsset = await upload({ user: dg }, 'signed');
      await signedReturn(attempt.circuitId, dg, signedAsset, attempt.officialVersion);
      assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), true);
      return { data, attempt, signedAsset };
    };
    const denied = async (data: Dossier, label: string) => {
      assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), false, label);
      await assert.rejects(certificates.openDeliveryPhase(data.request, data.member), /INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED/, label);
      assert.equal(await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request]), 0, label);
    };

    const brokenSigned = await complete();
    const signedPath = await assetPath(brokenSigned.signedAsset);
    const signedBytes = await fs.readFile(signedPath);
    await fs.unlink(signedPath);
    await denied(brokenSigned.data, 'signed file missing');
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: brokenSigned.data.applicant }, brokenSigned.signedAsset), null);
    const anomaly = (await inspection.getBundleForRequest(brokenSigned.data.request, 'dn', ['dn_agent'], brokenSigned.data.member)).resultEvidence!.m6Closure!;
    assert.equal(anomaly.state, 'anomaly'); assert.ok(anomaly.anomalies.includes('trusted_closure_evidence_invalid'));
    assert.equal(applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(brokenSigned.data.request, 'applicant')).closureCourrier, null);
    await fs.writeFile(signedPath, signedBytes);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, brokenSigned.data.phase), true);

    const brokenOfficial = await complete();
    await fs.writeFile(await assetPath(brokenOfficial.attempt.officialAsset), 'garbage');
    await denied(brokenOfficial.data, 'official file invalid');

    const mismatch = await complete();
    await pool.query("UPDATE phases SET closed_at = closed_at + interval '1 second' WHERE id=$1", [mismatch.data.phase]);
    await denied(mismatch.data, 'closed_at mismatch');

    const circuitState = await complete();
    await pool.query("UPDATE phase_closure_circuits SET status='in_signature_circuit', signed_at=NULL, signed_document_url=NULL WHERE id=$1", [circuitState.attempt.circuitId]);
    await denied(circuitState.data, 'circuit not signed_returned');

    const closureDoc = await complete();
    await pool.query("UPDATE phases SET closure_document_url='/api/files/0' WHERE id=$1", [closureDoc.data.phase]);
    await denied(closureDoc.data, 'closure document is not the signed return');

    const manual = await managed(0);
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [manual.phase]);
    await denied(manual, 'manual closure without trusted row');

    const generic = await managed(0);
    const genericCircuit = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by,signature_sent_at,signed_at,signed_document_url) VALUES($1,$2,'signed_returned','d',$3,now(),now(),'s') RETURNING id", [generic.phase, generic.request, generic.member])).id;
    await pool.query("UPDATE phases SET status='closed', closed_at=now(), closure_document_url='s' WHERE id=$1", [generic.phase]);
    assert.ok(genericCircuit);
    await denied(generic, 'historical generic closure');

    const incomplete = await managed(0);
    await deposited(incomplete);
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [incomplete.phase]);
    await denied(incomplete, 'started but incomplete');

    // Truly legacy (no plan, no result package): M6.status alone still opens M7.
    const key = `${tag}L${++sequence}`;
    const legacyUser = await user('legacy', 'dn_agent');
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'L',$2,'x') RETURNING id", [org, `${key}@app.test`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id;
    await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M6','closed',now())", [request]);
    await certificates.openDeliveryPhase(request, legacyUser);
    assert.equal(await count('SELECT count(*) FROM inspection_m6_closures WHERE request_id=$1', [request]), 0);
  });

  it('races: competing returns, duplicate return, cancel vs return, M7 vs completion', async () => {
    // Two actors, different signed scans: exactly one completion.
    const competing = await managed(0);
    const [dgA, dgB] = [await user('dgA', 'assistant_dg'), await user('dgB', 'reception')];
    const a = await deposited(competing);
    await send(a.circuitId, dgA);
    const assets = [await upload({ user: dgA }, 'scan-a'), await upload({ user: dgB }, 'scan-b')];
    const settled = await raceBehindPhaseLock(competing.phase, [
      () => signedReturn(a.circuitId, dgA, assets[0], a.officialVersion),
      () => signedReturn(a.circuitId, dgB, assets[1], a.officialVersion),
    ]);
    assert.deepEqual(settled.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    assert.match(String((settled.find(item => item.status === 'rejected') as PromiseRejectedResult).reason), /INSPECTION_M6_CLOSURE_ALREADY_COMPLETED/);
    assert.equal(await count("SELECT count(*) FROM document_versions WHERE owner_type='inspection_m6_closure_courrier_signed' AND owner_id=$1", [a.closureId]), 1);
    for (const action of ['PHASE_CLOSURE_RETURNED', 'PHASE_CLOSED']) assert.equal(await count('SELECT count(*) FROM audit_logs WHERE action=$1 AND request_id=$2', [action, competing.request]), 1);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, competing.phase), true);

    // Same actor, same scan, twice: one completion, both succeed.
    const duplicate = await managed(0);
    const d = await deposited(duplicate);
    await send(d.circuitId, dgA);
    const scan = await upload({ user: dgA }, 'scan');
    const both = await raceBehindPhaseLock(duplicate.phase, [1, 2].map(() => () => signedReturn(d.circuitId, dgA, scan, d.officialVersion)));
    assert.deepEqual(both.map(item => item.status), ['fulfilled', 'fulfilled']);
    assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action='PHASE_CLOSED' AND request_id=$1", [duplicate.request]), 1);

    // Cancel vs return: one wins; never completed AND cancelled.
    const contested = await managed(0);
    const c = await deposited(contested);
    await send(c.circuitId, dgA);
    const raceScan = await upload({ user: dgA }, 'race-scan');
    const outcome = await raceBehindPhaseLock<unknown>(contested.phase, [
      () => closure.cancelM6ClosureAttempt(c.closureId, { userId: contested.member }, { reason: 'Course' }),
      () => signedReturn(c.circuitId, dgA, raceScan, c.officialVersion),
    ]);
    assert.deepEqual(outcome.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    const row = await one('SELECT cancelled_at, completed_at FROM inspection_m6_closures WHERE id=$1', [c.closureId]);
    assert.ok((row.cancelled_at === null) !== (row.completed_at === null));
    const loser = String((outcome.find(item => item.status === 'rejected') as PromiseRejectedResult).reason);
    assert.match(loser, row.completed_at ? /INSPECTION_M6_CLOSURE_COMPLETED|INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN/ : /INSPECTION_M6_CLOSURE_STALE/);
    assert.equal((await one('SELECT status FROM phases WHERE id=$1', [contested.phase])).status, row.completed_at ? 'closed' : 'open');

    // M7 racing completion: M7 exists only with a committed trusted closure.
    const delivery = await managed(0);
    const m = await deposited(delivery);
    await send(m.circuitId, dgA);
    await assert.rejects(certificates.openDeliveryPhase(delivery.request, delivery.member), /M6_NOT_CLOSED/);
    const deliveryScan = await upload({ user: dgA }, 'delivery-scan');
    const race = await raceBehindPhaseLock<unknown>(delivery.phase, [
      () => signedReturn(m.circuitId, dgA, deliveryScan, m.officialVersion),
      () => certificates.openDeliveryPhase(delivery.request, delivery.member),
    ]);
    assert.equal(race[0].status, 'fulfilled');
    const m7 = await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [delivery.request]);
    if (race[1].status === 'rejected') {
      assert.match(String(race[1].reason), /M6_NOT_CLOSED/);
      assert.equal(m7, 0);
      await certificates.openDeliveryPhase(delivery.request, delivery.member); // retry after commit
    } else assert.equal(m7, 1);
    assert.equal(await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [delivery.request]), 1);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, delivery.phase), true);
  });
});
