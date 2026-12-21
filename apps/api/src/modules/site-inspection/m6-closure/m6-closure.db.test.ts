import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/** INSPECTION-V2F-F1 - FB-24 deposit, cancellation and legacy recovery on real
 *  PostgreSQL. F1 never closes M6, never opens M7, never trusts a closure. */
describe('FB-24 trusted M6 closure foundation', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let uploadsRoot: string;
  let dbModule: typeof import('../../../shared/db/index.js');
  let evidence: typeof import('../result-evidence/result-evidence.service.js');
  let pacService: typeof import('../pac/pac.service.js');
  let review: typeof import('../pac/pac.review.service.js');
  let inspection: typeof import('../site-inspection.service.js');
  let applicantView: typeof import('../applicant-view.js');
  let closure: typeof import('./m6-closure.service.js');
  let phaseClosure: typeof import('../../phase-closure/phase-closure.service.js');
  let certificates: typeof import('../../certificates/certificates.service.js');
  let files: typeof import('../../files/files.service.js');
  let uploads: typeof import('../../uploads/uploads.service.js');
  let uploadAttachment: typeof import('../../uploads/upload-attachment.js');
  let courriers: typeof import('../../courrier-tasks/courrier-tasks.service.js');
  let trust: typeof import('./m6-closure.trust.js');
  const tag = `F1CLO${process.pid}`;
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
    phaseClosure = await import('../../phase-closure/phase-closure.service.js');
    certificates = await import('../../certificates/certificates.service.js');
    files = await import('../../files/files.service.js');
    uploads = await import('../../uploads/uploads.service.js');
    uploadAttachment = await import('../../uploads/upload-attachment.js');
    courriers = await import('../../courrier-tasks/courrier-tasks.service.js');
    trust = await import('./m6-closure.trust.js');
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
  async function user(label: string, role?: string, active = true) {
    const key = `${tag}U${++sequence}`;
    const id = (await one('INSERT INTO users(employee_code,full_name,email,active) VALUES($1,$2,$3,$4) RETURNING id', [key, `F1 ${label}`, `${key}@staff.test`, active])).id as number;
    if (role) await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]);
    return id;
  }

  /** Managed dossier, completed D3 result, `fncCount` documented FNCs, two final-team members. */
  async function managed(fncCount: number) {
    const key = `${tag}${++sequence}`;
    const member = await user('memberA', 'reception');
    const memberB = await user('memberB', 'dn_agent');
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'F1 owner',$2,'x') RETURNING id", [org, `${key}@app.test`])).id as number;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id as number;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id as number;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'F1',$2,now()) RETURNING id", [request, member])).id;
    for (const id of [member, memberB]) await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, id]);
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'validated')", [phase]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'TEST','held','not_required') RETURNING id", [phase, member])).id;
    const planDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`plan-${key}`, member])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,now(),'TEST','F1',$3,$3,'confirmed',$4,now(),$5) RETURNING id", [phase, planDocument, member, applicant, visit])).id;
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
    // ANO-16 - the applicant returns the signed closure-meeting CR.
    await evidence.recordApplicantClosureMeetingSignedReturn(phase, applicant, { uploadAssetId: await upload({ applicant: applicant }, 'signed'), expectedPreparedDocumentVersionId: prepared.resultEvidence.closureMeetingReport.prepared.documentVersionId });
    return { member, memberB, team, applicant, request, phase, fncs, packageId: prepared.resultEvidence.packageId };
  }
  type Dossier = Awaited<ReturnType<typeof managed>>;
  async function submitPac(data: Dossier, fncId: number, label: string) {
    return (await pacService.submitInspectionFncPac(fncId, data.applicant, { uploadAssetId: await upload({ applicant: data.applicant }, label), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null })).pac.currentSubmission!.id;
  }
  async function acceptAll(data: Dossier) {
    for (const fncId of data.fncs) await review.reviewPacSubmission(await submitPac(data, fncId, `pac-${fncId}`), { userId: data.member }, { decision: 'accepted' });
  }
  const deposit = async (data: Dossier, userId: number, assetId?: number) =>
    closure.depositM6ClosureCourrier(data.request, { userId }, { uploadAssetId: assetId ?? await upload({ user: userId }, 'courrier') });
  const attempts = (phase: number) => pool.query('SELECT * FROM inspection_m6_closures WHERE phase_id=$1 ORDER BY id', [phase]).then(result => result.rows);
  const circuits = (phase: number) => pool.query('SELECT * FROM phase_closure_circuits WHERE phase_id=$1 ORDER BY id', [phase]).then(result => result.rows);
  async function phaseInvariant(data: Dossier) {
    assert.deepEqual(await one('SELECT status, closed_at FROM phases WHERE id=$1', [data.phase]), { status: 'open', closed_at: null });
    assert.equal(await count("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request]), 0);
    assert.equal(await trust.hasTrustedManagedM6Closure(dbModule.db, data.phase), false);
    await assert.rejects(certificates.openDeliveryPhase(data.request, data.member), /M6_NOT_CLOSED/);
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

  it('zero FNC: a final-team member deposits; one attempt + one submitted circuit; M6 open; nothing trusted', async () => {
    const data = await managed(0);
    const assetId = await upload({ user: data.member }, 'official');
    const result = await deposit(data, data.member, assetId);
    const view = result.resultEvidence.m6Closure!;
    assert.equal(view.state, 'awaiting_dg_signature');
    assert.equal(view.circuitStatus, 'submitted');
    assert.equal(view.activeAttempt?.officialDocument?.assetId, assetId);
    assert.deepEqual(view.capabilities, { canDeposit: false, canCancel: true, canRecoverLegacyCircuit: false });
    const [row] = await attempts(data.phase);
    const [circuit] = await circuits(data.phase);
    assert.equal(row.closure_circuit_id, circuit.id);
    assert.equal(circuit.status, 'submitted');
    assert.equal(circuit.draft_document_url, `/api/files/${assetId}`);
    assert.deepEqual(await one('SELECT owner_type, owner_id FROM document_versions WHERE id=$1', [row.official_document_version_id]), { owner_type: 'inspection_m6_closure_courrier', owner_id: row.id });
    assert.deepEqual(await one('SELECT linked_owner_type, linked_owner_id FROM upload_assets WHERE id=$1', [assetId]), { linked_owner_type: 'inspection_m6_closure_courrier', linked_owner_id: row.id });
    assert.equal(row.signed_document_version_id, null); assert.equal(row.completed_at, null);
    const audit = await one("SELECT details FROM audit_logs WHERE action='INSPECTION_M6_CLOSURE_COURRIER_DEPOSITED' AND entity_id=$1", [row.id]);
    assert.equal(audit.details.closureCircuitId, circuit.id); assert.equal(audit.details.officialDocumentVersionId, row.official_document_version_id);
    const queue = await courriers.listCourrierTasks({ source: 'phase_closure' });
    const task = queue.items.find(item => item.id === `phase_closure:${circuit.id}`);
    assert.equal(task?.phaseCode, 'M6');
    assert.equal(task?.fileUrl, `/api/files/${assetId}`);
    // F2 - routed to the FB-24 handlers, pinned to the official version.
    assert.deepEqual(task?.availableActions, ['print', 'confirm_signature_circuit']);
    assert.deepEqual(task?.managedM6Closure, { officialDocumentVersionId: row.official_document_version_id });
    // An FB-24 circuit never widens Reception access to generic phase_closure_document files.
    const generic = await upload({ user: data.member }, 'generic-closure-file');
    await pool.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('phase_closure_document',$1,$2,'application/pdf',$3,true)", [data.phase, `/api/files/${generic}`, data.member]);
    await pool.query("UPDATE upload_assets SET linked_owner_type='phase_closure_document', linked_owner_id=$1 WHERE id=$2", [data.phase, generic]);
    const receptionist = await user('reception', 'reception');
    assert.equal(await files.authorizeFile({ kind: 'staff', userId: receptionist, roles: ['reception'] }, generic), null);
    assert.ok(await files.authorizeFile({ kind: 'staff', userId: receptionist, roles: ['reception'] }, assetId));
    await phaseInvariant(data);
    await assert.rejects(phaseClosure.markPhaseClosureInCircuit(circuit.id, data.member), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
  });

  it('all PACs accepted: a non-primary member deposits; not-ready, closed, M7 and broken evidence are refused without writes', async () => {
    const data = await managed(2);
    const before = { attempts: (await attempts(data.phase)).length, circuits: (await circuits(data.phase)).length };
    await assert.rejects(deposit(data, data.member), /INSPECTION_M6_CLOSURE_NOT_READY/); // PAC missing
    const first = await submitPac(data, data.fncs[0], 'pac-a');
    await assert.rejects(deposit(data, data.member), /INSPECTION_M6_CLOSURE_NOT_READY/); // submitted
    await review.reviewPacSubmission(first, { userId: data.member }, { decision: 'revision_requested', reason: 'Préciser' });
    await assert.rejects(deposit(data, data.member), /INSPECTION_M6_CLOSURE_NOT_READY/); // revision requested
    assert.deepEqual({ attempts: (await attempts(data.phase)).length, circuits: (await circuits(data.phase)).length }, before);

    const other = await managed(2);
    await acceptAll(other);
    const bundle = await inspection.getBundleForRequest(other.request, 'dn', ['dn_agent'], other.memberB);
    assert.equal(bundle.resultEvidence?.m6Closure?.state, 'ready_for_courrier');
    assert.equal(bundle.resultEvidence?.m6Closure?.capabilities.canDeposit, true);
    const result = await deposit(other, other.memberB);
    assert.equal(result.resultEvidence.m6Closure?.state, 'awaiting_dg_signature');
    await phaseInvariant(other);

    const broken = await managed(1);
    await acceptAll(broken);
    const pacFile = await one('SELECT ua.storage_key FROM inspection_fnc_pac_submissions s JOIN document_versions d ON d.id=s.document_version_id JOIN upload_assets ua ON ua.file_url=d.file_url WHERE s.fnc_id=$1', [broken.fncs[0]]);
    await fs.unlink(path.join(uploadsRoot, pacFile.storage_key));
    await assert.rejects(deposit(broken, broken.member), /INSPECTION_M6_CLOSURE_NOT_READY/);

    const d3 = await managed(0);
    const supervision = await one("SELECT ua.storage_key FROM document_versions d JOIN upload_assets ua ON ua.file_url=d.file_url WHERE d.owner_type='inspection_supervision_report' AND d.owner_id=$1 AND d.is_current", [d3.packageId]);
    await fs.unlink(path.join(uploadsRoot, supervision.storage_key));
    await assert.rejects(deposit(d3, d3.member), /INSPECTION_M6_CLOSURE_NOT_READY/);

    const closedDossier = await managed(0);
    await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1", [closedDossier.request]);
    await assert.rejects(deposit(closedDossier, closedDossier.member), /DOSSIER_CLOSED/);
    assert.equal((await attempts(closedDossier.phase)).length, 0);

    const closed = await managed(0);
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [closed.phase]);
    await assert.rejects(deposit(closed, closed.member), /INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN/);
    assert.equal((await inspection.getBundleForRequest(closed.request, 'dn', ['dn_agent'], closed.member)).resultEvidence?.m6Closure?.state, 'anomaly');

    const withM7 = await managed(0);
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M7','open')", [withM7.request]);
    await assert.rejects(deposit(withM7, withM7.member), /INSPECTION_M6_CLOSURE_M7_EXISTS/);
    assert.deepEqual((await inspection.getBundleForRequest(withM7.request, 'dn', ['dn_agent'], withM7.member)).resultEvidence?.m6Closure?.anomalies, ['m7_without_trusted_closure']);
  });

  it('deposit authority is live final-team membership, never a global role', async () => {
    const data = await managed(0);
    const foreign = await managed(0);
    const inactive = await user('inactive', 'dn_agent', false);
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [data.team, inactive]);
    const outsiders = [
      await user('dnSupervisor', 'dn_supervisor'), await user('su', 'SU'), await user('reception', 'reception'),
      await user('assistantDg', 'assistant_dg'), await user('r3', 'r3_agent'), await user('finance', 's5_agent'),
      inactive, foreign.member,
    ];
    for (const userId of outsiders) await assert.rejects(deposit(data, userId), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    // The primary inspector of the plan is member A; a non-member assigned inspector gets nothing either.
    await pool.query('UPDATE inspection_audit_plans SET assigned_inspector_id=$1 WHERE phase_id=$2', [outsiders[4], data.phase]);
    await assert.rejects(deposit(data, outsiders[4]), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    assert.equal((await attempts(data.phase)).length, 0);
    assert.equal((await inspection.getBundleForRequest(data.request, 'dn', ['dn_supervisor'], outsiders[0])).resultEvidence?.m6Closure?.capabilities.canDeposit, false);
  });

  it('exact replay is idempotent; a different asset conflicts; concurrent deposits produce one active attempt', async () => {
    const data = await managed(0);
    const assetId = await upload({ user: data.member }, 'official');
    const first = await deposit(data, data.member, assetId);
    const replay = await deposit(data, data.member, assetId);
    assert.equal(replay.resultEvidence.m6Closure?.activeAttempt?.id, first.resultEvidence.m6Closure?.activeAttempt?.id);
    assert.equal((await attempts(data.phase)).length, 1);
    assert.equal((await circuits(data.phase)).length, 1);
    assert.equal(await count("SELECT count(*) FROM document_versions WHERE owner_type='inspection_m6_closure_courrier' AND owner_id=$1", [first.resultEvidence.m6Closure!.activeAttempt!.id]), 1);
    assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_M6_CLOSURE_COURRIER_DEPOSITED' AND request_id=$1", [data.request]), 1);
    await assert.rejects(deposit(data, data.memberB), /INSPECTION_M6_CLOSURE_ATTEMPT_ACTIVE/);

    const race = await managed(0);
    const assets = [await upload({ user: race.member }, 'race-a'), await upload({ user: race.memberB }, 'race-b')];
    const settled = await raceBehindPhaseLock(race.phase, [() => deposit(race, race.member, assets[0]), () => deposit(race, race.memberB, assets[1])]);
    assert.deepEqual(settled.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    const rejected = settled.find(item => item.status === 'rejected') as PromiseRejectedResult;
    assert.match(String(rejected.reason), /INSPECTION_M6_CLOSURE_ATTEMPT_ACTIVE/);
    assert.equal((await attempts(race.phase)).length, 1);
    assert.equal((await circuits(race.phase)).length, 1);
    const same = await managed(0);
    const shared = await upload({ user: same.member }, 'shared');
    const both = await raceBehindPhaseLock(same.phase, [1, 2].map(() => () => deposit(same, same.member, shared)));
    assert.deepEqual(both.map(item => item.status), ['fulfilled', 'fulfilled']);
    assert.equal((await attempts(same.phase)).length, 1);
    assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_M6_CLOSURE_COURRIER_DEPOSITED' AND request_id=$1", [same.request]), 1);
  });

  it('cancellation is reasoned, audited once, keeps the official courrier, and allows a new deposit', async () => {
    const data = await managed(0);
    const v1Asset = await upload({ user: data.member }, 'official-v1');
    const v1 = (await deposit(data, data.member, v1Asset)).resultEvidence.m6Closure!.activeAttempt!.id;
    for (const body of [{}, { reason: '   ' }, { reason: 'x'.repeat(2001) }]) {
      await assert.rejects(closure.cancelM6ClosureAttempt(v1, { userId: data.member }, body), /INSPECTION_M6_CLOSURE_REASON_REQUIRED/);
    }
    const outsider = await user('outsider', 'dn_supervisor');
    await assert.rejects(closure.cancelM6ClosureAttempt(v1, { userId: outsider }, { reason: 'Non' }), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    const cancelled = await closure.cancelM6ClosureAttempt(v1, { userId: data.memberB }, { reason: '  Courrier   erroné ' });
    assert.equal(cancelled.resultEvidence.m6Closure?.state, 'ready_for_courrier');
    assert.equal(cancelled.resultEvidence.m6Closure?.attemptHistory[0].cancelReason, 'Courrier erroné');
    assert.equal(cancelled.resultEvidence.m6Closure?.attemptHistory[0].officialDocument?.assetId, v1Asset);
    await closure.cancelM6ClosureAttempt(v1, { userId: data.memberB }, { reason: 'Courrier erroné' }); // exact replay
    await assert.rejects(closure.cancelM6ClosureAttempt(v1, { userId: data.memberB }, { reason: 'Autre' }), /INSPECTION_M6_CLOSURE_ALREADY_CANCELLED/);
    assert.equal(await count("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_M6_CLOSURE_CANCELLED' AND entity_id=$1", [v1]), 1);
    const [row] = await attempts(data.phase);
    assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1', [row.closure_circuit_id])).status, 'cancelled');
    assert.equal(await count('SELECT count(*) FROM document_versions WHERE id=$1 AND is_current AND trashed_at IS NULL', [row.official_document_version_id]), 1);
    // The team still reads v1 internally; Reception no longer can (no circuit work left).
    const reception = await user('reception', 'reception');
    assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.memberB, roles: ['dn_agent'] }, v1Asset));
    assert.equal(await files.authorizeFile({ kind: 'staff', userId: reception, roles: ['reception'] }, v1Asset), null);

    const v2 = (await deposit(data, data.member, await upload({ user: data.member }, 'official-v2'))).resultEvidence.m6Closure!;
    assert.equal(v2.state, 'awaiting_dg_signature');
    assert.equal(v2.attemptHistory.length, 1);
    assert.equal(await count('SELECT count(*) FROM inspection_m6_closures WHERE phase_id=$1 AND cancelled_at IS NULL', [data.phase]), 1);
    await phaseInvariant(data);

    // Cancel racing a second deposit: never two active attempts.
    const race = await managed(0);
    const active = (await deposit(race, race.member)).resultEvidence.m6Closure!.activeAttempt!.id;
    const second = await upload({ user: race.memberB }, 'race-second');
    await raceBehindPhaseLock(race.phase, [
      () => closure.cancelM6ClosureAttempt(active, { userId: race.member }, { reason: 'Course' }),
      () => deposit(race, race.memberB, second),
    ]);
    assert.ok(await count('SELECT count(*) FROM inspection_m6_closures WHERE phase_id=$1 AND cancelled_at IS NULL', [race.phase]) <= 1);
    assert.ok(await count("SELECT count(*) FROM phase_closure_circuits WHERE phase_id=$1 AND status<>'cancelled'", [race.phase]) <= 1);
  });

  it('a pre-E3 unsigned generic circuit blocks deposit until its narrow audited recovery; signed residue stays an anomaly', async () => {
    const data = await managed(0);
    const legacy = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by,signature_sent_at) VALUES($1,$2,'in_signature_circuit','legacy-test-only',$3,now()) RETURNING id", [data.phase, data.request, data.member])).id;
    const view = (await inspection.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.member)).resultEvidence!.m6Closure!;
    assert.deepEqual({ state: view.state, blockers: view.blockers, legacy: view.legacyCircuit?.id, can: view.capabilities.canRecoverLegacyCircuit }, { state: 'not_ready', blockers: ['legacy_closure_circuit_active'], legacy, can: true });
    await assert.rejects(deposit(data, data.member), /INSPECTION_M6_CLOSURE_LEGACY_CIRCUIT_ACTIVE/);
    await assert.rejects(closure.recoverLegacyM6ClosureCircuit(legacy, { userId: await user('su', 'SU') }, { reason: 'Reprise' }), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    await assert.rejects(closure.recoverLegacyM6ClosureCircuit(legacy, { userId: data.member }, { reason: ' ' }), /INSPECTION_M6_CLOSURE_REASON_REQUIRED/);
    const recovered = await closure.recoverLegacyM6ClosureCircuit(legacy, { userId: data.member }, { reason: 'Circuit antérieur à FB-24' });
    assert.equal(recovered.resultEvidence.m6Closure?.state, 'ready_for_courrier');
    assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1', [legacy])).status, 'cancelled');
    const audit = await one("SELECT details FROM audit_logs WHERE action='INSPECTION_M6_LEGACY_CLOSURE_CIRCUIT_CANCELLED' AND entity_id=$1", [legacy]);
    assert.equal(audit.details.managedRecovery, true); assert.equal(audit.details.preFb24GenericCircuit, true); assert.equal(audit.details.reason, 'Circuit antérieur à FB-24');
    assert.equal((await attempts(data.phase)).length, 0); // nothing fabricated
    await assert.rejects(closure.recoverLegacyM6ClosureCircuit(legacy, { userId: data.member }, { reason: 'Encore' }), /INSPECTION_M6_LEGACY_CIRCUIT_NOT_ACTIVE/);
    const attempt = (await deposit(data, data.member)).resultEvidence.m6Closure!;
    assert.equal(attempt.state, 'awaiting_dg_signature');
    const [row] = await attempts(data.phase);
    await assert.rejects(closure.recoverLegacyM6ClosureCircuit(row.closure_circuit_id, { userId: data.member }, { reason: 'Non' }), /INSPECTION_M6_LEGACY_CIRCUIT_TRUSTED/);
    await phaseInvariant(data);

    const signed = await managed(0);
    const residue = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by,signature_sent_at,signed_at,signed_document_url) VALUES($1,$2,'signed_returned','legacy-draft',$3,now(),now(),'legacy-signed') RETURNING id", [signed.phase, signed.request, signed.member])).id;
    await assert.rejects(closure.recoverLegacyM6ClosureCircuit(residue, { userId: signed.member }, { reason: 'Non' }), /INSPECTION_M6_LEGACY_CIRCUIT_NOT_ACTIVE/);
    const anomaly = (await inspection.getBundleForRequest(signed.request, 'dn', ['dn_agent'], signed.member)).resultEvidence!.m6Closure!;
    assert.equal(anomaly.state, 'anomaly'); assert.deepEqual(anomaly.anomalies, ['generic_circuit_signed_returned']);
    assert.deepEqual(anomaly.capabilities, { canDeposit: false, canCancel: false, canRecoverLegacyCircuit: false });
    await assert.rejects(deposit(signed, signed.member), /INSPECTION_M6_CLOSURE_LEGACY_CIRCUIT_ACTIVE/);
  });

  it('official courrier is business-owned, internal, and never published to the applicant', async () => {
    const data = await managed(0);
    const assetId = await upload({ user: data.member }, 'official');
    await deposit(data, data.member, assetId);
    const [row] = await attempts(data.phase);
    const foreign = await managed(0);
    const staff = async (label: string, role: string) => ({ kind: 'staff' as const, userId: await user(label, role), roles: [role] });
    assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.memberB, roles: ['dn_agent'] }, assetId));
    assert.ok(await files.authorizeFile(await staff('dn', 'dn_supervisor'), assetId));
    assert.ok(await files.authorizeFile(await staff('reception', 'reception'), assetId));
    assert.ok(await files.authorizeFile(await staff('assistantDg', 'assistant_dg'), assetId));
    assert.equal(await files.authorizeFile(await staff('finance', 's5_agent'), assetId), null);
    // INSPECTION-V2G (FB-25): the Cellule Inspection reads the official courrier
    // of an active attempt read-only, from its live database role.
    assert.ok(await files.authorizeFile(await staff('ci', 'r3_agent'), assetId));
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, assetId), null);
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: foreign.applicant }, assetId), null);
    const applicantBundle = applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(data.request, 'applicant'));
    const serialized = JSON.stringify(applicantBundle);
    assert.equal(serialized.includes('m6Closure'), false); assert.equal(serialized.includes(`/api/files/${assetId}`), false);

    for (const ownerType of ['inspection_m6_closure_courrier', 'inspection_m6_closure_courrier_signed'] as const) {
      assert.throws(() => uploadAttachment.assertGenericUploadMutationAllowed(ownerType), /INSPECTION_M6_CLOSURE_BUSINESS_OWNED/);
      await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: await upload({ user: data.member }, 'stray'), ownerType, ownerId: row.id, actorUserId: data.member, allowRelink: true }), /INSPECTION_M6_CLOSURE_BUSINESS_OWNED/);
    }
    await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: assetId, ownerType: 'phase_closure_document', ownerId: data.phase, actorUserId: data.member, allowRelink: true }), /INSPECTION_M6_CLOSURE_BUSINESS_OWNED/);
    assert.deepEqual(await one('SELECT linked_owner_type, linked_owner_id FROM upload_assets WHERE id=$1', [assetId]), { linked_owner_type: 'inspection_m6_closure_courrier', linked_owner_id: row.id });
    await assert.rejects(phaseClosure.recordPhaseClosureReturn(row.closure_circuit_id, data.member, await uploadAttachment.prepareUploadAttachment(await upload({ user: data.member }, 'generic-return'), { kind: 'staff', userId: data.member })), /INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED/);
    await phaseInvariant(data);
  });

  it('legacy non-managed M6 is untouched by FB-24', async () => {
    const key = `${tag}L${++sequence}`;
    const member = await user('legacy', 'dn_agent');
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'L',$2,'x') RETURNING id", [org, `${key}@app.test`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'L',$2,now()) RETURNING id", [request, member])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, member]);
    await assert.rejects(closure.depositM6ClosureCourrier(request, { userId: member }, { uploadAssetId: await upload({ user: member }, 'legacy') }), /INSPECTION_M6_CLOSURE_MANAGED_REQUIRED/);
    assert.equal(await count('SELECT count(*) FROM inspection_m6_closures WHERE phase_id=$1', [phase]), 0);
    await assert.rejects(phaseClosure.startPhaseClosure(phase, member, await uploadAttachment.prepareUploadAttachment(await upload({ user: member }, 'legacy-generic'), { kind: 'staff', userId: member })), /PHASE_CLOSURE_NOT_SUPPORTED/);
  });

  it('schema enforces provenance coherence', async () => {
    const data = await managed(0);
    await deposit(data, data.member);
    const [row] = await attempts(data.phase);
    const tryUpdate = (sql: string, values: unknown[] = []) => assert.rejects(pool.query(sql, values));
    await tryUpdate('UPDATE inspection_m6_closures SET completed_at=now() WHERE id=$1', [row.id]); // completion without signed doc/actor
    await tryUpdate('UPDATE inspection_m6_closures SET signed_document_version_id=official_document_version_id, completed_at=now(), completed_by_user_id=started_by_user_id WHERE id=$1', [row.id]); // signed = official
    await tryUpdate('UPDATE inspection_m6_closures SET cancelled_at=now() WHERE id=$1', [row.id]); // no actor/reason
    await tryUpdate("UPDATE inspection_m6_closures SET cancelled_at=now(), cancelled_by_user_id=started_by_user_id, cancel_reason='  ' WHERE id=$1", [row.id]); // blank reason
    const circuit = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by) VALUES($1,$2,'cancelled','x',$3) RETURNING id", [data.phase, data.request, data.member])).id;
    await tryUpdate('INSERT INTO inspection_m6_closures(phase_id,request_id,result_package_id,closure_circuit_id,official_document_version_id,started_by_user_id) VALUES($1,$2,$3,$4,$5,$6)', [data.phase, data.request, data.packageId, circuit, row.official_document_version_id, data.member]); // second active / duplicate official
    await tryUpdate('INSERT INTO inspection_m6_closures(phase_id,request_id,result_package_id,closure_circuit_id,official_document_version_id,started_by_user_id) VALUES($1,$2,$3,$4,$5,$6)', [data.phase, data.request + 1000000, data.packageId, circuit, row.official_document_version_id, data.member]); // phase/request mismatch
    // Cross-phase wiring: another dossier's circuit or result package can never be attached.
    const other = await managed(0);
    const otherCircuit = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by) VALUES($1,$2,'cancelled','y',$3) RETURNING id", [other.phase, other.request, other.member])).id;
    const spareDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_m6_closure_courrier',0,$1,'application/pdf',$2,true) RETURNING id", [`spare-${tag}`, data.member])).id;
    await pool.query('UPDATE inspection_m6_closures SET cancelled_at=now(), cancelled_by_user_id=started_by_user_id, cancel_reason=$2 WHERE id=$1', [row.id, 'Test']);
    await tryUpdate('INSERT INTO inspection_m6_closures(phase_id,request_id,result_package_id,closure_circuit_id,official_document_version_id,started_by_user_id) VALUES($1,$2,$3,$4,$5,$6)', [data.phase, data.request, data.packageId, otherCircuit, spareDocument, data.member]);
    await tryUpdate('INSERT INTO inspection_m6_closures(phase_id,request_id,result_package_id,closure_circuit_id,official_document_version_id,started_by_user_id) VALUES($1,$2,$3,$4,$5,$6)', [data.phase, data.request, other.packageId, circuit, spareDocument, data.member]);
    await pool.query('INSERT INTO inspection_m6_closures(phase_id,request_id,result_package_id,closure_circuit_id,official_document_version_id,started_by_user_id) VALUES($1,$2,$3,$4,$5,$6)', [data.phase, data.request, data.packageId, circuit, spareDocument, data.member]); // coherent wiring is accepted
  });
});
