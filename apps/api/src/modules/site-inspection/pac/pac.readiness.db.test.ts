import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/** E3 - PAC aggregate readiness on real PostgreSQL, plus the managed M6/M7
 *  guards. Readiness is eligibility for the future FB-24 workflow only. */
describe('PAC closure readiness and managed M6/M7 guards', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let uploadsRoot: string;
  let dbModule: typeof import('../../../shared/db/index.js');
  let evidence: typeof import('../result-evidence/result-evidence.service.js');
  let pacService: typeof import('./pac.service.js');
  let review: typeof import('./pac.review.service.js');
  let inspection: typeof import('../site-inspection.service.js');
  let applicantView: typeof import('../applicant-view.js');
  let closure: typeof import('../../phase-closure/phase-closure.service.js');
  let certificates: typeof import('../../certificates/certificates.service.js');
  let uploads: typeof import('../../uploads/upload-attachment.js');
  let guard: typeof import('./m6-closure.guard.js');
  const tag = `E3PAC${process.pid}`;
  const files: string[] = [];
  let sequence = 0;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    dbModule = await import('../../../shared/db/index.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
    evidence = await import('../result-evidence/result-evidence.service.js');
    pacService = await import('./pac.service.js');
    review = await import('./pac.review.service.js');
    inspection = await import('../site-inspection.service.js');
    applicantView = await import('../applicant-view.js');
    closure = await import('../../phase-closure/phase-closure.service.js');
    certificates = await import('../../certificates/certificates.service.js');
    uploads = await import('../../uploads/upload-attachment.js');
    guard = await import('./m6-closure.guard.js');
  });
  after(async () => {
    const rows = pool ? (await pool.query('SELECT storage_key FROM upload_assets WHERE original_name LIKE $1', [`${tag}-%`])).rows : [];
    for (const row of rows) await fs.unlink(path.join(uploadsRoot, row.storage_key)).catch(() => undefined);
    for (const file of files) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  async function upload(actor: { user?: number; applicant?: number }, label: string) {
    const bytes = `%PDF-1.4\n${label}\n%%EOF`;
    const storageKey = `tests/${tag}/${++sequence}-${label}.pdf`;
    const full = path.join(uploadsRoot, storageKey);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes); files.push(full);
    const row = await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES($1,$2,$3,'application/pdf',$4,$5,$6,$7) RETURNING id", [`pending-${tag}-${sequence}`, storageKey, `${tag}-${label}.pdf`, Buffer.byteLength(bytes), actor.user ?? null, actor.applicant ?? null, actor.applicant ? 'portal' : 'admin']);
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${row.id}`, row.id]);
    return row.id as number;
  }

  async function base(key: string) {
    const user = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'E3 member',$2) RETURNING id", [key, `${key}@staff.test`])).id as number;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'E3 owner',$2,'x') RETURNING id", [org, `${key}@app.test`])).id as number;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id as number;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id as number;
    return { user, applicant, request, phase };
  }

  /** Managed dossier with a completed D3 result and `fncCount` documented FNCs. */
  async function managed(fncCount: number) {
    const key = `${tag}${++sequence}`;
    const { user, applicant, request, phase } = await base(key);
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'E3',$2,now()) RETURNING id", [request, user])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, user]);
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'validated')", [phase]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'TEST','held','not_required') RETURNING id", [phase, user])).id;
    const planDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`plan-${key}`, user])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,now(),'TEST','E3',$3,$3,'confirmed',$4,now(),$5) RETURNING id", [phase, planDocument, user, applicant, visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, planDocument]);
    await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, user]);
    const actor = { userId: user };
    let revision = (await evidence.recordSupervisionReport(phase, actor, { uploadAssetId: await upload({ user }, 'supervision'), expectedRevision: 0, expectedDocumentVersionId: null })).resultEvidence.revision;
    const fncs: number[] = [];
    for (let index = 0; index < fncCount; index++) {
      const created = await evidence.createInspectionFnc(phase, actor, { clientCreationId: crypto.randomUUID(), businessReference: `FNC-${index + 1}`, description: `Écart ${index + 1}`, uploadAssetId: await upload({ user }, `fnc-${index}`), expectedRevision: revision });
      revision = created.resultEvidence.revision;
      fncs.push(created.resultEvidence.fncs.at(-1)!.id);
    }
    const prepared = await evidence.recordClosureMeetingPreparedCr(phase, actor, { uploadAssetId: await upload({ user }, 'prepared'), expectedRevision: revision, expectedDocumentVersionId: null });
    const complete = await evidence.recordClosureMeetingSignedReturn(phase, actor, { uploadAssetId: await upload({ user }, 'signed'), expectedRevision: prepared.resultEvidence.revision, expectedPreparedDocumentVersionId: prepared.resultEvidence.closureMeetingReport.prepared.documentVersionId });
    assert.ok(complete.resultEvidence.completedAt);
    return { user, applicant, request, phase, fncs, packageId: complete.resultEvidence.packageId };
  }

  async function submit(data: { applicant: number }, fncId: number, expected: number | null, label: string) {
    const result = await pacService.submitInspectionFncPac(fncId, data.applicant, { uploadAssetId: await upload({ applicant: data.applicant }, label), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: expected });
    return result.pac.currentSubmission!.id;
  }
  async function accept(data: { user: number; applicant: number }, fncId: number) {
    const id = await submit(data, fncId, null, `pac-${fncId}`);
    await review.reviewPacSubmission(id, { userId: data.user }, { decision: 'accepted' });
    return id;
  }
  const dnBundle = (data: { request: number; user: number }) => inspection.getBundleForRequest(data.request, 'dn', ['dn_supervisor'], data.user);
  const readiness = async (data: { request: number; user: number }) => (await dnBundle(data)).resultEvidence?.pacReadiness;
  async function breakSubmissionFile(submissionId: number) {
    const row = await one('SELECT ua.storage_key FROM inspection_fnc_pac_submissions s JOIN document_versions d ON d.id=s.document_version_id JOIN upload_assets ua ON ua.file_url=d.file_url WHERE s.id=$1', [submissionId]);
    await fs.unlink(path.join(uploadsRoot, row.storage_key));
  }
  async function m6State(phase: number) {
    return one("SELECT p.status, p.closed_at, (SELECT count(*)::int FROM phases m7 WHERE m7.request_id=p.request_id AND m7.phase_code='M7') AS m7 FROM phases p WHERE p.id=$1", [phase]);
  }
  async function attachment(user: number, label: string) {
    return uploads.prepareUploadAttachment(await upload({ user }, label), { kind: 'staff', userId: user });
  }

  it('zero FNC: PAC requirement satisfied, closure-workflow ready, M6 open, no M7, safe applicant summary', async () => {
    const data = await managed(0);
    assert.deepEqual(await readiness(data), { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true });
    const applicant = applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(data.request, 'applicant'));
    assert.deepEqual(applicant.resultDossier?.pacSummary, { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true });
    assert.equal(JSON.stringify(applicant).includes('pac_'), false);
    assert.equal(JSON.stringify(applicant).includes('readyForClosureWorkflow'), false);
    assert.deepEqual(await m6State(data.phase), { status: 'open', closed_at: null, m7: 0 });
  });

  it('multiple FNCs: 2/3 with one revision blocker, then 3/3 after acceptance, without closing M6', async () => {
    const data = await managed(3);
    const [a, b, c] = data.fncs;
    await accept(data, a); await accept(data, b);
    const cV1 = await submit(data, c, null, 'pac-c-v1');
    await review.reviewPacSubmission(cV1, { userId: data.user }, { decision: 'revision_requested', reason: 'Préciser les délais' });
    assert.deepEqual(await readiness(data), { fncCount: 3, acceptedCount: 2, allRequiredPacsAccepted: false, blockers: [`pac_revision_requested:${c}`], readyForClosureWorkflow: false });
    const applicant = applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(data.request, 'applicant'));
    assert.deepEqual(applicant.resultDossier?.pacSummary, { fncCount: 3, acceptedCount: 2, allRequiredPacsAccepted: false });
    assert.deepEqual(Object.keys(applicant.resultDossier!.pacSummary).sort(), ['acceptedCount', 'allRequiredPacsAccepted', 'fncCount']);
    assert.equal(JSON.stringify(applicant).includes('pac_revision_requested'), false);
    const cV2 = await submit(data, c, cV1, 'pac-c-v2');
    const reviewed = await review.reviewPacSubmission(cV2, { userId: data.user }, { decision: 'accepted' });
    assert.deepEqual(reviewed.resultEvidence.pacReadiness, { fncCount: 3, acceptedCount: 3, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true });
    const queue = await inspection.getMyQueue({ userId: data.user, roles: ['dn_agent'] });
    assert.equal(queue.items.find(item => item.requestId === data.request)?.resultEvidence?.pacReadiness?.readyForClosureWorkflow, true);
    assert.deepEqual(await m6State(data.phase), { status: 'open', closed_at: null, m7: 0 });
  });

  it('deterministic blockers: missing, awaiting review, revision requested, broken accepted PDF', async () => {
    const data = await managed(4);
    const [a, b, c, d] = data.fncs;
    await submit(data, b, null, 'pac-b');
    const cId = await submit(data, c, null, 'pac-c');
    await review.reviewPacSubmission(cId, { userId: data.user }, { decision: 'revision_requested', reason: 'À reprendre' });
    await breakSubmissionFile(await accept(data, d));
    assert.deepEqual((await readiness(data))?.blockers, [`pac_missing:${a}`, `pac_awaiting_review:${b}`, `pac_revision_requested:${c}`, `pac_document_invalid:${d}`]);
  });

  it('the latest revision is authoritative: an older accepted PAC never overrides it', async () => {
    const data = await managed(1);
    const [fnc] = data.fncs;
    const v1 = await submit(data, fnc, null, 'pac-v1');
    await review.reviewPacSubmission(v1, { userId: data.user }, { decision: 'revision_requested', reason: 'Compléter' });
    const v2 = await submit(data, fnc, v1, 'pac-v2');
    // Fixture: historical v1 marked accepted while v2 awaits review.
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='accepted',review_reason=NULL WHERE id=$1", [v1]);
    assert.deepEqual(await readiness(data), { fncCount: 1, acceptedCount: 0, allRequiredPacsAccepted: false, blockers: [`pac_awaiting_review:${fnc}`], readyForClosureWorkflow: false });
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='revision_requested',review_reason='Encore',reviewed_by_user_id=$1,reviewed_at=now() WHERE id=$2", [data.user, v2]);
    assert.deepEqual((await readiness(data))?.blockers, [`pac_revision_requested:${fnc}`]);
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='accepted',review_reason=NULL WHERE id=$1", [v2]);
    assert.equal((await readiness(data))?.readyForClosureWorkflow, true);
    await breakSubmissionFile(v2);
    assert.deepEqual(await readiness(data), { fncCount: 1, acceptedCount: 0, allRequiredPacsAccepted: false, blockers: [`pac_document_invalid:${fnc}`], readyForClosureWorkflow: false });
  });

  it('broken live D3 integrity blocks closure-workflow readiness without clearing completed_at', async () => {
    const data = await managed(0);
    const completed = await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [data.packageId]);
    const row = await one("SELECT ua.storage_key FROM document_versions d JOIN upload_assets ua ON ua.file_url=d.file_url WHERE d.owner_type='inspection_supervision_report' AND d.owner_id=$1 AND d.is_current", [data.packageId]);
    await fs.unlink(path.join(uploadsRoot, row.storage_key));
    assert.deepEqual(await readiness(data), { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: false });
    assert.deepEqual((await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [data.packageId])).completed_at, completed.completed_at);
  });

  it('managed M6 refuses the generic closure courrier, before and after all PACs are accepted, and historical circuits cannot close it', async () => {
    const data = await managed(1);
    await assert.rejects(closure.startPhaseClosure(data.phase, data.user, await attachment(data.user, 'close-early')), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
    const locked = (phase: number) => dbModule.db.transaction(tx => guard.lockM6ClosureWorkflowReadiness(tx, phase));
    const early = await locked(data.phase);
    assert.deepEqual({ managed: early.managed, readiness: early.readiness }, { managed: true, readiness: { fncCount: 1, acceptedCount: 0, allRequiredPacsAccepted: false, blockers: [`pac_missing:${data.fncs[0]}`], readyForClosureWorkflow: false } });
    await accept(data, data.fncs[0]);
    assert.equal((await readiness(data))?.readyForClosureWorkflow, true);
    const late = await locked(data.phase);
    assert.deepEqual({ managed: late.managed, readiness: late.readiness }, { managed: true, readiness: await readiness(data) });
    await assert.rejects(closure.startPhaseClosure(data.phase, data.user, await attachment(data.user, 'close-ready')), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
    assert.equal((await one('SELECT count(*)::int count FROM phase_closure_circuits WHERE phase_id=$1', [data.phase])).count, 0);
    // Historical/manual residue: a circuit already in signature.
    const circuit = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by,signature_sent_at) VALUES($1,$2,'in_signature_circuit',$3,$4,now()) RETURNING id", [data.phase, data.request, `legacy-draft-${data.phase}`, data.user])).id;
    await assert.rejects(closure.recordPhaseClosureReturn(circuit, data.user, await attachment(data.user, 'signed-return')), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
    const after = await one('SELECT status, signed_at FROM phase_closure_circuits WHERE id=$1', [circuit]);
    assert.deepEqual(after, { status: 'in_signature_circuit', signed_at: null });
    assert.deepEqual(await m6State(data.phase), { status: 'open', closed_at: null, m7: 0 });
    await pool.query("UPDATE phase_closure_circuits SET status='submitted',signature_sent_at=NULL WHERE id=$1", [circuit]);
    await assert.rejects(closure.markPhaseClosureInCircuit(circuit, data.user), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.user), /M6_NOT_CLOSED/);
  });

  it('managed M7 needs trusted closure provenance: an anomalous closed M6 never unlocks it; legacy dossiers keep their behavior', async () => {
    const data = await managed(0);
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.user), /M6_NOT_CLOSED/);
    // Fixture anomaly: managed M6 closed outside any FB-24 workflow.
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [data.phase]);
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.user), /INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED/);
    assert.equal((await m6State(data.phase)).m7, 0);

    const legacy = await base(`${tag}L${++sequence}`);
    await assert.rejects(certificates.openDeliveryPhase(legacy.request, legacy.user), /M6_NOT_CLOSED/);
    await assert.rejects(closure.startPhaseClosure(legacy.phase, legacy.user, await attachment(legacy.user, 'legacy-close')), /PHASE_CLOSURE_NOT_SUPPORTED/);
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [legacy.phase]);
    const opened = await certificates.openDeliveryPhase(legacy.request, legacy.user);
    assert.ok(opened.id);
    assert.equal((await one("SELECT count(*)::int count FROM payments WHERE phase_id=$1", [opened.id])).count, 1);
    assert.equal((await one("SELECT count(*)::int count FROM audit_logs WHERE action='PHASE_OPENED' AND entity_id=$1", [opened.id])).count, 1);
    await assert.rejects(certificates.openDeliveryPhase(legacy.request, legacy.user), /PHASE_ALREADY_OPEN/);
  });

  it('ANO-14 applicant action follows the real PAC flow: missing, submitted, revision, accepted; zero FNC and foreign applicant get none', async () => {
    const actions = await import('../../applicant-actions/applicant-actions.service.js');
    const pacActions = async (applicant: number) => (await actions.listApplicantActions(applicant)).filter(a => a.key === 'inspection_pac_submission');
    const data = await managed(2);
    const [a, b] = data.fncs;
    const listed = async () => (await pacActions(data.applicant)).map(x => [x.requestId, x.phaseCode, x.anchor, x.count]);
    assert.deepEqual(await listed(), [[data.request, 'M6', 'pac', 2]]);
    const aV1 = await submit(data, a, null, `ano14-a1-${a}`);
    assert.deepEqual(await listed(), [[data.request, 'M6', 'pac', 1]]);
    await accept(data, b);
    assert.deepEqual(await listed(), [], 'submitted awaiting review + accepted: no applicant action');
    await review.reviewPacSubmission(aV1, { userId: data.user }, { decision: 'revision_requested', reason: 'Préciser' });
    assert.deepEqual(await listed(), [[data.request, 'M6', 'pac', 1]], 'revision requested reactivates the action');
    const aV2 = await submit(data, a, aV1, `ano14-a2-${a}`);
    assert.deepEqual(await listed(), []);
    await review.reviewPacSubmission(aV2, { userId: data.user }, { decision: 'accepted' });
    assert.deepEqual(await listed(), []);

    const zero = await managed(0);
    assert.deepEqual(await pacActions(zero.applicant), []);
    const other = await managed(1);
    assert.deepEqual((await pacActions(other.applicant)).map(x => x.requestId), [other.request]);
    assert.ok((await pacActions(data.applicant)).every(x => x.requestId === data.request), 'never another dossier');
    await pool.query("UPDATE phases SET status='closed' WHERE id=$1", [other.phase]);
    assert.deepEqual(await pacActions(other.applicant), [], 'closed M6');
    await pool.query("UPDATE phases SET status='open' WHERE id=$1", [other.phase]);
    await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1", [other.request]);
    assert.deepEqual(await pacActions(other.applicant), [], 'closed dossier');
  });

  it('managed inspection keeps refusing the legacy verdict', async () => {
    const data = await managed(0);
    await assert.rejects(inspection.submitInspectionVerdict(data.phase, data.user, 'compliant', 'note'), /INSPECTION_LEGACY_VERDICT_NOT_ALLOWED/);
    assert.deepEqual(await m6State(data.phase), { status: 'open', closed_at: null, m7: 0 });
  });
});
