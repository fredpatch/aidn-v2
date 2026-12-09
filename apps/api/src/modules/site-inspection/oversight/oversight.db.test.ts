import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';

process.env.JWT_SECRET ??= 'oversight-g1-test-secret';
process.env.JWT_REFRESH_SECRET ??= 'oversight-g1-test-refresh-secret';

/** INSPECTION-V2G-G1 - FB-25 Cellule Inspection oversight on real PostgreSQL:
 *  database-backed authority, every M6 dossier, server stages, whitelisted
 *  projections, owner-by-owner file grants with live revalidation, bounded
 *  queries without disk reads in list mode, and the HTTP mutation matrix. */
describe('FB-25 G1 Cellule Inspection oversight', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let uploadsRoot: string;
  let dbModule: typeof import('../../../shared/db/index.js');
  let evidence: typeof import('../result-evidence/result-evidence.service.js');
  let pacService: typeof import('../pac/pac.service.js');
  let review: typeof import('../pac/pac.review.service.js');
  let inspection: typeof import('../site-inspection.service.js');
  let closure: typeof import('../m6-closure/m6-closure.service.js');
  let certificates: typeof import('../../certificates/certificates.service.js');
  let files: typeof import('../../files/files.service.js');
  let access: typeof import('./oversight.access.js');
  let oversight: typeof import('./oversight.service.js');
  let jwt: typeof import('../../../shared/utils/jwt.js');
  let server: Server;
  let baseUrl = '';
  let cookieName = '';
  const tag = `G1OVS${process.pid}`;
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
    closure = await import('../m6-closure/m6-closure.service.js');
    certificates = await import('../../certificates/certificates.service.js');
    files = await import('../../files/files.service.js');
    access = await import('./oversight.access.js');
    oversight = await import('./oversight.service.js');
    jwt = await import('../../../shared/utils/jwt.js');
    const [{ default: express }, { default: cookieParser }, guards] = await Promise.all([
      import('express'), import('cookie-parser'), import('../../../shared/guards/auth.middleware.js'),
    ]);
    cookieName = guards.ACCESS_TOKEN_COOKIE;
    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/site-inspection', (await import('../site-inspection.route.js')).default);
    app.use('/api/courrier-tasks', (await import('../../courrier-tasks/courrier-tasks.route.js')).default);
    app.use('/api/phase-closures', (await import('../../phase-closure/phase-closure.route.js')).default);
    app.use('/api/certificates', (await import('../../certificates/certificates.route.js')).default);
    app.use('/api', (await import('../../dossier-teams/dossier-teams.route.js')).default);
    app.use('/api/files', (await import('../../files/files.route.js')).default);
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', () => resolve()); });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    const rows = pool ? (await pool.query('SELECT storage_key FROM upload_assets WHERE original_name LIKE $1', [`${tag}-%`])).rows : [];
    for (const row of rows) await fs.unlink(path.join(uploadsRoot, row.storage_key)).catch(() => undefined);
    for (const file of written) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  // ── Fixtures ─────────────────────────────────────────────────────────────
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
    const id = (await one('INSERT INTO users(employee_code,full_name,email,active) VALUES($1,$2,$3,true) RETURNING id', [key, `G1 ${label}`, `${key}@staff.test`])).id as number;
    if (role) await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]);
    return id;
  }
  async function request(phaseCodes: string[] = ['M6']) {
    const key = `${tag}${++sequence}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [`ORG ${key}`])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,phone,password_hash) VALUES($1,'G1 Owner',$2,'+000 PRIVATE','x') RETURNING id", [org, `${key}@app.test`])).id as number;
    const requestId = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id as number;
    const phaseIds: Record<string, number> = {};
    for (const code of phaseCodes) phaseIds[code] = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,$2,'open') RETURNING id", [requestId, code])).id;
    return { key, applicant, request: requestId, phase: phaseIds.M6, phaseIds };
  }
  async function team(requestId: number, ...members: number[]) {
    const id = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'G1',$2,now()) RETURNING id", [requestId, members[0]])).id;
    for (const member of members) await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [id, member]);
  }
  /** Audit plan with a real linked PDF (so it is a readable current plan). */
  async function plan(phase: number, member: number, applicant: number, status: 'pending_response' | 'confirmed', visit: number | null, version = 1) {
    const asset = await upload({ user: member }, `plan-v${version}`);
    const document = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`/api/files/${asset}`, member])).id;
    const id = (await one(`INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id)
      VALUES($1,$2,$3,now(),'Site G1','Périmètre G1',$4,$4,$5,$6,$7,$8) RETURNING id`, [phase, version, document, member, status, status === 'confirmed' ? applicant : null, status === 'confirmed' ? new Date() : null, status === 'confirmed' ? visit : null])).id as number;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [id, document]);
    await pool.query("UPDATE upload_assets SET linked_owner_type='inspection_audit_plan', linked_owner_id=$1 WHERE id=$2", [id, asset]);
    return { id, asset, document };
  }
  async function visit(phase: number, agent: number, status = 'scheduled') {
    return (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now() + interval '1 day','TEST',$3,'not_required') RETURNING id", [phase, agent, status])).id as number;
  }

  /** Managed dossier with a completed D3 result and `decisions.length` FNCs
   *  whose PAC is: 'accepted' | 'revision_requested' | 'submitted' | 'none'. */
  async function completed(decisions: Array<'accepted' | 'revision_requested' | 'submitted' | 'none'>) {
    const base = await request();
    const member = await user('memberA', 'dn_agent');
    const memberB = await user('memberB', 'dn_agent');
    await team(base.request, member, memberB);
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [base.phase]);
    const visitId = await visit(base.phase, member, 'held');
    const auditPlan = await plan(base.phase, member, base.applicant, 'confirmed', visitId);
    await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [base.phase, auditPlan.id, visitId, member]);
    const actor = { userId: member };
    let revision = (await evidence.recordSupervisionReport(base.phase, actor, { uploadAssetId: await upload({ user: member }, 'supervision'), expectedRevision: 0, expectedDocumentVersionId: null })).resultEvidence.revision;
    const fncs: number[] = [];
    for (let index = 0; index < decisions.length; index++) {
      const created = await evidence.createInspectionFnc(base.phase, actor, { clientCreationId: crypto.randomUUID(), businessReference: `FNC-${index + 1}`, description: `Écart ${index + 1}`, uploadAssetId: await upload({ user: member }, `fnc-${index}`), expectedRevision: revision });
      revision = created.resultEvidence.revision;
      fncs.push(created.resultEvidence.fncs.at(-1)!.id);
    }
    const prepared = await evidence.recordClosureMeetingPreparedCr(base.phase, actor, { uploadAssetId: await upload({ user: member }, 'prepared'), expectedRevision: revision, expectedDocumentVersionId: null });
    await evidence.recordClosureMeetingSignedReturn(base.phase, actor, { uploadAssetId: await upload({ user: member }, 'signed'), expectedRevision: prepared.resultEvidence.revision, expectedPreparedDocumentVersionId: prepared.resultEvidence.closureMeetingReport.prepared.documentVersionId });
    const submissions: number[] = [];
    for (const [index, fncId] of fncs.entries()) {
      if (decisions[index] === 'none') continue;
      const submission = (await pacService.submitInspectionFncPac(fncId, base.applicant, { uploadAssetId: await upload({ applicant: base.applicant }, `pac-${fncId}`), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null })).pac.currentSubmission!.id;
      submissions.push(submission);
      if (decisions[index] === 'accepted') await review.reviewPacSubmission(submission, actor, { decision: 'accepted' });
      if (decisions[index] === 'revision_requested') await review.reviewPacSubmission(submission, actor, { decision: 'revision_requested', reason: 'Préciser le délai' });
    }
    return { ...base, member, memberB, fncs, submissions, visit: visitId, plan: auditPlan };
  }
  async function deposited(data: { request: number; member: number; phase: number }) {
    const officialAsset = await upload({ user: data.member }, 'official');
    await closure.depositM6ClosureCourrier(data.request, { userId: data.member }, { uploadAssetId: officialAsset });
    const row = await one('SELECT * FROM inspection_m6_closures WHERE phase_id=$1 AND cancelled_at IS NULL', [data.phase]);
    return { closureId: row.id as number, circuitId: row.closure_circuit_id as number, officialVersion: row.official_document_version_id as number, officialAsset };
  }

  type World = Awaited<ReturnType<typeof buildWorld>>;
  let worldPromise: Promise<World> | null = null;
  const world = () => (worldPromise ??= buildWorld());
  async function buildWorld() {
    const ci = await user('Cellule', 'r3_agent');
    const reception = await user('reception', 'reception');
    // Planning: plan sent, no answer, no invoice.
    const planning = await request();
    const planner = await user('planner', 'dn_agent');
    await team(planning.request, planner);
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'awaiting_invoice')", [planning.phase]);
    const planningPlanV1 = await plan(planning.phase, planner, planning.applicant, 'pending_response', null, 1);
    await pool.query('UPDATE inspection_audit_plans SET superseded_at=now() WHERE id=$1', [planningPlanV1.id]);
    const planningPlan = await plan(planning.phase, planner, planning.applicant, 'pending_response', null, 2);
    // Awaiting payment: plan confirmed, visit scheduled, proof awaited; invoice/proof files exist.
    const awaiting = await request();
    await team(awaiting.request, planner);
    const awaitingVisit = await visit(awaiting.phase, planner);
    await plan(awaiting.phase, planner, awaiting.applicant, 'confirmed', awaitingVisit);
    const payment = (await one("INSERT INTO payments(phase_id,status,invoice_uploaded_at) VALUES($1,'pending_validation',now()) RETURNING id", [awaiting.phase])).id;
    const invoice = await upload({ user: planner }, 'invoice');
    const proof = await upload({ applicant: awaiting.applicant }, 'proof');
    await pool.query("UPDATE upload_assets SET linked_owner_type='payment_invoice', linked_owner_id=$1 WHERE id=$2", [payment, invoice]);
    await pool.query("UPDATE upload_assets SET linked_owner_type='payment_proof', linked_owner_id=$1 WHERE id=$2", [payment, proof]);
    // Scheduled: paid, visit to hold (used for the held refusal).
    const scheduled = await request();
    const scheduler = await user('scheduler', 'dn_agent');
    await team(scheduled.request, scheduler);
    const scheduledVisit = await visit(scheduled.phase, ci);
    const scheduledPlan = await plan(scheduled.phase, scheduler, scheduled.applicant, 'confirmed', scheduledVisit);
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [scheduled.phase]);

    const pacProgress = await completed(['accepted', 'revision_requested', 'submitted']);
    const ready = await completed([]);
    const inSignature = await completed(['accepted']);
    const signatureAttempt = await deposited(inSignature);
    await closure.sendM6ClosureToDg(signatureAttempt.circuitId, { userId: reception });
    const closed = await completed([]);
    const closedAttempt = await deposited(closed);
    await closure.sendM6ClosureToDg(closedAttempt.circuitId, { userId: reception });
    const signedAsset = await upload({ user: reception }, 'dg-signed');
    await closure.recordManagedM6SignedReturn(closedAttempt.circuitId, { userId: reception }, { uploadAssetId: signedAsset, expectedOfficialDocumentVersionId: closedAttempt.officialVersion });
    await certificates.openDeliveryPhase(closed.request, closed.member);
    // A cancelled then redeposited attempt (its first courrier must stay unreadable).
    const cancelled = await completed([]);
    const cancelledAttempt = await deposited(cancelled);
    await closure.cancelM6ClosureAttempt(cancelledAttempt.closureId, { userId: cancelled.member }, { reason: 'Erreur de version' });
    // Managed anomaly: M6 closed without any trusted closure.
    const anomaly = await completed([]);
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [anomaly.phase]);
    // Legacy: no plan, no result package; assigned CI agent, opinion recorded.
    const legacy = await request();
    const legacyAgent = await user('legacy agent', 'r3_agent');
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [legacy.phase]);
    const legacyVisit = await visit(legacy.phase, legacyAgent, 'held');
    await pool.query("INSERT INTO site_inspections(phase_id,meeting_id,r3_agent_id,verdict,note) VALUES($1,$2,$3,'compliant','NOTE INTERNE G1')", [legacy.phase, legacyVisit, legacyAgent]);
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [legacy.phase]);
    const legacyClosure = await upload({ user: legacyAgent }, 'legacy-closure');
    await pool.query("UPDATE upload_assets SET linked_owner_type='phase_closure_document', linked_owner_id=$1 WHERE id=$2", [legacy.phase, legacyClosure]);
    // In-flight legacy mission for the operational exception.
    const legacyOpen = await request();
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [legacyOpen.phase]);
    const legacyOpenVisit = await visit(legacyOpen.phase, legacyAgent);
    // No M6 at all.
    const noM6 = await request(['M5']);
    return {
      ci, reception, planning, planningPlan, planningPlanV1, awaiting, invoice, proof, scheduled, scheduledVisit, scheduledPlan,
      pacProgress, ready, inSignature, signatureAttempt, closed, closedAttempt, signedAsset, cancelled, cancelledAttempt,
      anomaly, legacy, legacyAgent, legacyVisit, legacyClosure, legacyOpen, legacyOpenVisit, noM6,
    };
  }
  const itemOf = <T extends { requestId: number }>(items: T[], requestId: number) => items.find(item => item.requestId === requestId);

  // ── Authority ────────────────────────────────────────────────────────────
  it('re-reads oversight authority from the database: active r3_agent / SU yes; inactive, revoked and other roles no', async () => {
    const ci = await user('ci-auth', 'r3_agent');
    const su = await user('su-auth', 'SU');
    assert.equal((await access.loadInspectionOversightReader(dbModule.db, ci)).canViewInspectionOversight, true);
    assert.equal((await access.loadInspectionOversightReader(dbModule.db, su)).canViewInspectionOversight, true);
    for (const role of ['dn_agent', 'dn_supervisor', 's5_agent', 'reception', 'assistant_dg', 'assistant_dn']) {
      await assert.rejects(access.assertInspectionOversightReader(dbModule.db, await user(role, role)), /INSPECTION_OVERSIGHT_FORBIDDEN/, role);
    }
    await pool.query('UPDATE users SET active=false WHERE id=$1', [ci]);
    await assert.rejects(access.assertInspectionOversightReader(dbModule.db, ci), /INSPECTION_OVERSIGHT_FORBIDDEN/);
    const revoked = await user('ci-revoked', 'r3_agent');
    await pool.query("DELETE FROM user_roles WHERE user_id=$1 AND role='r3_agent'", [revoked]);
    await assert.rejects(access.assertInspectionOversightReader(dbModule.db, revoked), /INSPECTION_OVERSIGHT_FORBIDDEN/);
  });

  // ── List ─────────────────────────────────────────────────────────────────
  it('lists every M6 dossier with server stages and excludes dossiers without M6', async () => {
    const w = await world();
    const { items, counts } = await oversight.listInspectionOversight();
    const expected: Array<[number, string]> = [
      [w.planning.request, 'planning'], [w.awaiting.request, 'awaiting_payment'], [w.scheduled.request, 'scheduled'],
      [w.pacProgress.request, 'pac_in_progress'], [w.ready.request, 'ready_for_closure'], [w.inSignature.request, 'closure_in_signature'],
      [w.closed.request, 'closed'], [w.cancelled.request, 'ready_for_closure'], [w.anomaly.request, 'anomaly'], [w.legacy.request, 'legacy'],
      [w.legacyOpen.request, 'legacy'],
    ];
    for (const [requestId, stage] of expected) assert.equal(itemOf(items, requestId)?.stage, stage, `request ${requestId}`);
    assert.equal(itemOf(items, w.noM6.request), undefined);
    assert.equal(counts.all, items.length);
    assert.equal(Object.values(counts).reduce((sum, value) => sum + value, 0) - counts.all, items.length);

    const pac = itemOf(items, w.pacProgress.request)!;
    assert.deepEqual(pac.pac, { accepted: 1, awaitingReview: 1, revisionRequested: 1, awaitingSubmission: 0, allRequiredAccepted: false });
    assert.equal(pac.fncCount, 3);
    assert.deepEqual(itemOf(items, w.ready.request)!.pac, { accepted: 0, awaitingReview: 0, revisionRequested: 0, awaitingSubmission: 0, allRequiredAccepted: true });
    const closedItem = itemOf(items, w.closed.request)!;
    assert.equal(closedItem.closure?.state, 'closed');
    assert.equal(closedItem.closure?.circuitStatus, 'signed_returned');
    assert.equal(closedItem.m7.opened, true);
    assert.ok(closedItem.m7.openedAt && closedItem.closure?.signedAt);
    assert.equal(itemOf(items, w.inSignature.request)!.closure?.circuitStatus, 'in_signature_circuit');
    assert.equal(itemOf(items, w.anomaly.request)!.closure?.state, 'anomaly');
    assert.deepEqual(itemOf(items, w.awaiting.request)!.payment, { milestone: 'proof_to_validate' });
    assert.deepEqual(itemOf(items, w.planning.request)!.auditPlan?.state, 'sent');
    const legacy = itemOf(items, w.legacy.request)!;
    assert.deepEqual([legacy.managed, legacy.auditPlan, legacy.pac, legacy.closure], [false, null, null, null]);
    assert.ok(legacy.legacyOpinionRecordedAt);
    assert.deepEqual(itemOf(items, w.pacProgress.request)!.teamMemberNames, ['G1 memberA', 'G1 memberB']);

    // Explicit whitelist: no ids, codes, Finance data, contacts or capabilities.
    const keys = Object.keys(pac).sort();
    assert.deepEqual(keys, ['applicantName', 'auditPlan', 'closure', 'dossierClosed', 'fncCount', 'id', 'legacyOpinionRecordedAt', 'm7', 'managed',
      'organisationName', 'pac', 'payment', 'performedAt', 'phase', 'requestId', 'requestReference', 'requestType', 'resultCompletedAt', 'stage', 'stepSince', 'teamMemberNames', 'visit']);
    const serialized = JSON.stringify(items.filter(item => Object.values(w).some(value => typeof value === 'object' && value && 'request' in value && value.request === item.requestId)));
    for (const leak of ['documentVersionId', 'assetId', 'storageKey', '/api/files/', 'blockers', 'anomalies', 'capabilities', 'reviewedBy', 'UserId', 'invoiceFile', 'invoiceUploaded', 'proofFile', 'rejectionReason', '@app.test', 'PRIVATE', 'NOTE INTERNE', 'closureCircuitId']) {
      assert.equal(serialized.includes(leak), false, leak);
    }
  });

  it('keeps a constant statement count as dossiers, FNCs and PACs grow, and never touches the disk in list mode', async () => {
    await world();
    const appPool = dbModule.db.$client;
    const measure = async () => {
      let statements = 0;
      const original = appPool.query.bind(appPool);
      (appPool as unknown as { query: unknown }).query = (...args: unknown[]) => { statements += 1; return (original as (...a: unknown[]) => unknown)(...args); };
      try {
        const { items } = await oversight.listInspectionOversight();
        return { statements, items: items.length };
      } finally {
        (appPool as unknown as { query: unknown }).query = original;
      }
    };
    const small = await measure();
    assert.ok(small.items >= 11);
    assert.equal(small.statements, 13, 'one base query + 12 fixed batches');
    await completed(['accepted', 'submitted', 'revision_requested', 'none']);
    await completed([]);
    await request();
    const larger = await measure();
    assert.equal(larger.items, small.items + 3);
    assert.equal(larger.statements, small.statements);

    // No physical read: stat/readFile/open are never called while listing.
    const fsDefault = fsPromises as unknown as Record<string, (...args: unknown[]) => unknown>;
    const spied = ['stat', 'readFile', 'open'] as const;
    const originals = spied.map(name => fsDefault[name]);
    let touches = 0;
    spied.forEach((name, index) => { fsDefault[name] = (...args: unknown[]) => { touches += 1; return originals[index](...args); }; });
    try {
      await oversight.listInspectionOversight();
      assert.equal(touches, 0, 'list mode reads no file');
      await oversight.getInspectionOversightBundle((await world()).pacProgress.request);
      assert.ok(touches > 0, 'the drill-down still validates documents on disk');
    } finally {
      spied.forEach((name, index) => { fsDefault[name] = originals[index]; });
    }
  });

  // ── Dossier drill-down ───────────────────────────────────────────────────
  it('serves pure CI the oversight audience and keeps every existing audience', async () => {
    const w = await world();
    assert.equal(await inspection.resolveInspectionReadAudience(w.pacProgress.request, w.ci, ['r3_agent']), 'oversight');
    assert.equal(await inspection.resolveInspectionReadAudience(w.scheduled.request, w.ci, ['r3_agent']), 'oversight', 'assigned visit on a managed dossier is not legacy');
    assert.equal(await inspection.resolveInspectionReadAudience(w.legacyOpen.request, w.legacyAgent, ['r3_agent']), 'oversight', 'ANO-07: a legacy assigned CI agent reads, read-only');
    assert.equal(await inspection.resolveInspectionReadAudience(w.legacy.request, w.ci, ['r3_agent']), 'oversight');
    assert.equal(await inspection.resolveInspectionReadAudience(w.pacProgress.request, w.pacProgress.member, ['dn_agent']), 'dn');
    assert.equal(await inspection.resolveInspectionReadAudience(w.pacProgress.request, await user('fin', 's5_agent'), ['s5_agent']), 'finance');
    await assert.rejects(inspection.resolveInspectionReadAudience(w.noM6.request, w.ci, ['r3_agent']), /SITE_VISIT_NOT_ASSIGNED/);
    await assert.rejects(inspection.resolveInspectionReadAudience(w.pacProgress.request, await user('rec', 'reception'), ['reception']), /SITE_VISIT_NOT_ASSIGNED/);
    const stale = await user('stale', 'r3_agent');
    await pool.query("DELETE FROM user_roles WHERE user_id=$1", [stale]);
    await assert.rejects(inspection.resolveInspectionReadAudience(w.pacProgress.request, stale, ['r3_agent']), /SITE_VISIT_NOT_ASSIGNED/, 'stale JWT role');
  });

  it('drill-down bundle: approved sections only, PAC history, final CR, FB-24 documents, activity, names; nothing internal', async () => {
    const w = await world();
    const bundle = (await oversight.getInspectionOversightBundle(w.pacProgress.request))!;
    assert.equal(bundle.audience, 'oversight');
    assert.equal(bundle.stage, 'pac_in_progress');
    assert.equal(bundle.auditPlan?.state, 'confirmed');
    assert.equal(bundle.auditPlan?.document?.fileUrl, `/api/files/${w.pacProgress.plan.asset}`);
    assert.ok(bundle.result?.supervisionReport?.fileUrl);
    assert.equal(bundle.result?.fncs.length, 3);
    assert.deepEqual(bundle.result?.fncs.map(fnc => fnc.pac.state), ['accepted', 'revision_requested', 'submitted']);
    assert.equal(bundle.result?.fncs[1].pac.submissions[0].revisionReason, 'Préciser le délai');
    assert.ok(bundle.result?.fncs[0].pac.acceptedAt);
    assert.equal(bundle.result?.closureMeetingCr.finalized, true);
    assert.ok(bundle.result?.closureMeetingCr.document?.fileUrl);
    assert.deepEqual(bundle.teamMemberNames, ['G1 memberA', 'G1 memberB']);
    assert.ok(bundle.activity.some(event => event.label === 'PAC examiné'));
    assert.ok(Object.values(bundle.capabilities).every(value => value === false));
    assert.deepEqual(Object.keys(bundle.activity[0]).sort(), ['actorName', 'at', 'label']);
    const serialized = JSON.stringify(bundle);
    for (const leak of ['documentVersionId', 'assetId', 'storageKey', 'reviewedByUserId', 'blockers', 'anomalies', 'integrityBlocker', 'invoiceFileUrl', 'proofFileUrl', 'rejectionReason', '@app.test', 'PRIVATE', '"details"', 'INSPECTION_', '"id":']) {
      assert.equal(serialized.includes(leak), false, leak);
    }
    const preparedVersion = (await one('SELECT closure_prepared_document_version_id FROM inspection_result_packages WHERE phase_id=$1', [w.pacProgress.phase])).closure_prepared_document_version_id;
    const preparedAsset = (await one('SELECT a.id FROM document_versions v JOIN upload_assets a ON a.file_url=v.file_url WHERE v.id=$1', [preparedVersion])).id;
    assert.equal(serialized.includes(`/api/files/${preparedAsset}"`), false, 'prepared CR never offered');

    const closed = (await oversight.getInspectionOversightBundle(w.closed.request))!;
    assert.equal(closed.stage, 'closed');
    assert.equal(closed.closure?.signedCourrier?.fileUrl, `/api/files/${w.signedAsset}`);
    assert.equal(closed.closure?.officialCourrier?.fileUrl, `/api/files/${w.closedAttempt.officialAsset}`);
    assert.equal(closed.m7.opened, true);
    const signature = (await oversight.getInspectionOversightBundle(w.inSignature.request))!;
    assert.equal(signature.closure?.officialCourrier?.fileUrl, `/api/files/${w.signatureAttempt.officialAsset}`);
    assert.equal(signature.closure?.signedCourrier, null);
    const cancelled = (await oversight.getInspectionOversightBundle(w.cancelled.request))!;
    assert.equal(cancelled.closure?.officialCourrier, null);
    assert.equal(cancelled.closure?.cancelledAttempts.length, 1);
    assert.equal(JSON.stringify(cancelled).includes(`/api/files/${w.cancelledAttempt.officialAsset}`), false);
    const anomaly = (await oversight.getInspectionOversightBundle(w.anomaly.request))!;
    assert.deepEqual([anomaly.stage, anomaly.closure?.state], ['anomaly', 'anomaly']);
    const legacy = (await oversight.getInspectionOversightBundle(w.legacy.request))!;
    assert.deepEqual([legacy.stage, legacy.managed, legacy.auditPlan, legacy.result, legacy.closure], ['legacy', false, null, null, null]);
    assert.equal(JSON.stringify(legacy).includes('NOTE INTERNE'), false);
    const payment = (await oversight.getInspectionOversightBundle(w.awaiting.request))!;
    assert.deepEqual(payment.payment, { milestone: 'proof_to_validate' });
    assert.ok(payment.activity.every(event => !['Facture envoyée', 'Paiement validé', 'Paiement rejeté'].includes(event.label) || event.actorName === null));
    assert.equal(await oversight.getInspectionOversightBundle(w.noM6.request), null);
  });

  // ── Files ────────────────────────────────────────────────────────────────
  it('file matrix: approved inspection owners readable, Finance / prepared / superseded / cancelled / generic denied', async () => {
    const w = await world();
    const ci = { kind: 'staff' as const, userId: w.ci, roles: ['r3_agent'] };
    const owners: Record<string, string> = {
      inspection_supervision_report: 'SELECT id FROM inspection_result_packages WHERE phase_id=$2',
      inspection_closure_meeting_cr: 'SELECT id FROM inspection_result_packages WHERE phase_id=$2',
      inspection_closure_meeting_cr_signed: 'SELECT id FROM inspection_result_packages WHERE phase_id=$2',
      inspection_fnc: 'SELECT f.id FROM inspection_fncs f JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id=$2',
      inspection_fnc_pac: 'SELECT s.id FROM inspection_fnc_pac_submissions s JOIN inspection_fncs f ON f.id=s.fnc_id JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id=$2',
    };
    const assetsOf = async (phaseId: number, ownerType: string) => (await pool.query(
      `SELECT a.id FROM upload_assets a JOIN document_versions v ON v.file_url=a.file_url WHERE v.owner_type=$1 AND a.linked_owner_type=$1 AND v.is_current AND a.linked_owner_id IN (${owners[ownerType]}) ORDER BY a.id`,
      [ownerType, phaseId])).rows.map(row => row.id as number);
    const allowed = [
      w.pacProgress.plan.asset,
      ...(await assetsOf(w.pacProgress.phase, 'inspection_supervision_report')),
      ...(await assetsOf(w.pacProgress.phase, 'inspection_fnc')),
      ...(await assetsOf(w.pacProgress.phase, 'inspection_fnc_pac')),
      ...(await assetsOf(w.pacProgress.phase, 'inspection_closure_meeting_cr_signed')),
      w.signatureAttempt.officialAsset, w.closedAttempt.officialAsset, w.signedAsset,
    ];
    assert.ok(allowed.length >= 10);
    for (const asset of allowed) assert.ok(await files.authorizeFile(ci, asset), `allowed ${asset}`);
    const denied = [
      ...(await assetsOf(w.pacProgress.phase, 'inspection_closure_meeting_cr')),
      w.planningPlanV1.asset, w.invoice, w.proof, w.legacyClosure, w.cancelledAttempt.officialAsset,
      await upload({ user: w.reception }, 'unlinked-foreign'),
    ];
    assert.equal(denied.length, 7);
    for (const asset of denied) assert.equal(await files.authorizeFile(ci, asset), null, `denied ${asset}`);
    // The current plan of the planning dossier is readable; its superseded v1 is not.
    assert.ok(await files.authorizeFile(ci, w.planningPlan.asset));
    // Finance keeps its own documents; the legacy assigned agent no longer reads Finance files.
    assert.ok(await files.authorizeFile({ kind: 'staff', userId: 1, roles: ['s5_agent'] }, w.invoice));
    assert.equal(await files.authorizeFile({ kind: 'staff', userId: w.legacyAgent, roles: ['r3_agent'] }, w.invoice), null);
    // A token role without live authority opens nothing.
    const tokenOnly = await user('token-only');
    assert.equal(await files.authorizeFile({ kind: 'staff', userId: tokenOnly, roles: ['r3_agent'] }, w.signedAsset), null);
  });

  it('a grant stops working as soon as r3_agent is removed in the database (no token refresh)', async () => {
    const w = await world();
    const ci = await user('ci-grant', 'r3_agent');
    const pacAsset = (await one("SELECT a.id FROM upload_assets a WHERE a.linked_owner_type='inspection_fnc_pac' AND a.linked_owner_id=$1", [w.pacProgress.submissions[0]])).id as number;
    const token = jwt.signAccessToken({ kind: 'staff', userId: ci, employeeCode: `E${ci}`, roles: ['r3_agent'] });
    const grantFor = async (asset: number) => {
      const response = await fetch(`${baseUrl}/api/files/${asset}/access`, { method: 'POST', headers: { Cookie: `${cookieName}=${token}`, 'content-type': 'application/json' }, body: '{}' });
      assert.equal(response.status, 200);
      return ((await response.json()) as { url: string }).url;
    };
    const grants = [await grantFor(w.signedAsset), await grantFor(pacAsset), await grantFor(w.pacProgress.plan.asset)];
    for (const url of grants) assert.equal((await fetch(`${baseUrl}${url}`)).status, 200);
    await pool.query("DELETE FROM user_roles WHERE user_id=$1 AND role='r3_agent'", [ci]);
    for (const url of grants) assert.equal((await fetch(`${baseUrl}${url}`)).status, 403, url);
    // Direct reads and new grants with the same (still valid) JWT are refused too.
    assert.equal((await fetch(`${baseUrl}/api/files/${w.signedAsset}`, { headers: { Cookie: `${cookieName}=${token}` } })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/files/${pacAsset}/access`, { method: 'POST', headers: { Cookie: `${cookieName}=${token}` } })).status, 404);
    assert.equal(await files.authorizeProtectedEvidenceGrant({ kind: 'staff', userId: ci }, w.signedAsset), null);
  });

  // ── HTTP ─────────────────────────────────────────────────────────────────
  it('GET /oversight: active CI and SU only; stale token, other roles and inactive accounts refused', async () => {
    const w = await world();
    const call = (userId: number, roles: string[]) => fetch(`${baseUrl}/api/site-inspection/oversight`, {
      headers: { Cookie: `${cookieName}=${jwt.signAccessToken({ kind: 'staff', userId, employeeCode: `E${userId}`, roles })}` },
    });
    const ok = await call(w.ci, ['r3_agent']);
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { items: Array<{ requestId: number }>; counts: Record<string, number> };
    assert.ok(itemOf(body.items, w.closed.request));
    assert.equal(body.counts.all, body.items.length);
    assert.equal((await call(await user('su', 'SU'), ['SU'])).status, 200);
    for (const role of ['dn_agent', 'dn_supervisor', 's5_agent', 'reception', 'assistant_dg']) {
      assert.equal((await call(await user(role, role), [role])).status, 403, role);
    }
    const stale = await user('stale-http', 'r3_agent');
    await pool.query('DELETE FROM user_roles WHERE user_id=$1', [stale]);
    assert.equal((await call(stale, ['r3_agent'])).status, 403, 'JWT role but none in the database');
    const inactive = await user('inactive-http', 'r3_agent');
    await pool.query('UPDATE users SET active=false WHERE id=$1', [inactive]);
    assert.equal((await call(inactive, ['r3_agent'])).status, 403);
    // The drill-down goes through the bundle route with the oversight whitelist.
    const bundle = await fetch(`${baseUrl}/api/site-inspection/by-request/${w.closed.request}`, {
      headers: { Cookie: `${cookieName}=${jwt.signAccessToken({ kind: 'staff', userId: w.ci, employeeCode: 'E', roles: ['r3_agent'] })}` },
    });
    assert.equal(bundle.status, 200);
    assert.equal(((await bundle.json()) as { audience: string }).audience, 'oversight');
  });

  it('pure CI is refused every managed mutation, with no state or audit change', async () => {
    const w = await world();
    const token = jwt.signAccessToken({ kind: 'staff', userId: w.ci, employeeCode: `E${w.ci}`, roles: ['r3_agent'] });
    const asset = await upload({ user: w.ci }, 'ci-attempt');
    const fnc = w.pacProgress.fncs[2];
    const submission = w.pacProgress.submissions[2];
    const snapshot = async () => ({
      audits: await count('SELECT count(*) FROM audit_logs'),
      rows: (await one(`SELECT
        (SELECT count(*) FROM inspection_audit_plans) plans, (SELECT count(*) FROM inspection_result_packages) packages,
        (SELECT count(*) FROM inspection_fncs) fncs, (SELECT count(*) FROM inspection_fnc_pac_submissions WHERE review_decision IS NOT NULL) reviews,
        (SELECT count(*) FROM inspection_m6_closures) closures, (SELECT count(*) FROM inspection_m6_closures WHERE cancelled_at IS NOT NULL) cancels,
        (SELECT count(*) FROM phase_closure_circuits) circuits, (SELECT count(*) FROM phase_closure_circuits WHERE status='in_signature_circuit') sent,
        (SELECT count(*) FROM phases WHERE status='closed') closed, (SELECT count(*) FROM phases WHERE phase_code='M7') m7,
        (SELECT count(*) FROM document_versions) versions, (SELECT count(*) FROM meetings WHERE status='held') held,
        (SELECT count(*) FROM site_inspections) opinions, (SELECT count(*) FROM dossier_team_members) members,
        (SELECT count(*) FROM upload_assets WHERE linked_owner_type IS NOT NULL) linked`)),
    });
    const before = await snapshot();
    const commands: Array<[string, string, unknown]> = [
      ['POST', `/api/site-inspection/phases/${w.planning.phase}/audit-plans`, { uploadAssetId: asset }],
      ['PATCH', `/api/site-inspection/site-visits/${w.scheduledVisit}/held`, { expectedPlanId: w.scheduledPlan.id, expectedDocumentVersionId: w.scheduledPlan.document }],
      ['POST', `/api/site-inspection/phases/${w.scheduled.phase}/verdict`, { verdict: 'compliant', note: 'x' }],
      ['POST', `/api/site-inspection/phases/${w.pacProgress.phase}/supervision-report`, { uploadAssetId: asset, expectedRevision: 0, expectedDocumentVersionId: null }],
      ['POST', `/api/site-inspection/phases/${w.pacProgress.phase}/fncs`, { clientCreationId: crypto.randomUUID(), description: 'x', expectedRevision: 0 }],
      ['PATCH', `/api/site-inspection/fncs/${fnc}`, { description: 'x', expectedRevision: 0 }],
      ['POST', `/api/site-inspection/fncs/${fnc}/document`, { uploadAssetId: asset, expectedRevision: 0, expectedDocumentVersionId: null }],
      ['POST', `/api/site-inspection/phases/${w.pacProgress.phase}/closure-meeting-cr/report`, { uploadAssetId: asset, expectedRevision: 0, expectedDocumentVersionId: null }],
      ['POST', `/api/site-inspection/phases/${w.pacProgress.phase}/closure-meeting-cr/signed-report`, { uploadAssetId: asset, expectedRevision: 0, expectedPreparedDocumentVersionId: 1 }],
      ['POST', `/api/site-inspection/pac-submissions/${submission}/review`, { decision: 'accepted' }],
      ['POST', `/api/site-inspection/fncs/${fnc}/pac-submissions`, { uploadAssetId: asset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: submission }],
      ['POST', `/api/site-inspection/requests/${w.ready.request}/m6-closure/courrier`, { uploadAssetId: asset }],
      ['POST', `/api/site-inspection/m6-closures/${w.signatureAttempt.closureId}/cancel`, { reason: 'CI' }],
      ['POST', `/api/site-inspection/m6-closure/legacy-circuits/${w.signatureAttempt.circuitId}/cancel`, { reason: 'CI' }],
      ['POST', `/api/courrier-tasks/${encodeURIComponent(`phase_closure:${w.signatureAttempt.circuitId}`)}/confirm-printed-for-signature`, {}],
      ['POST', `/api/courrier-tasks/${encodeURIComponent(`phase_closure:${w.signatureAttempt.circuitId}`)}/return-signed`, { uploadAssetId: asset, expectedOfficialDocumentVersionId: w.signatureAttempt.officialVersion }],
      ['POST', `/api/phase-closures/phases/${w.ready.phase}`, {}],
      ['POST', `/api/phase-closures/${w.signatureAttempt.circuitId}/return`, { uploadAssetId: asset }],
      ['POST', `/api/certificates/requests/${w.ready.request}/start-delivery`, {}],
      ['POST', `/api/site-inspection/requests/${w.noM6.request}/start-site-inspection`, {}],
      ['POST', `/api/site-inspection/phases/${w.planning.phase}/invoice`, { uploadAssetId: asset }],
      ['POST', `/api/site-inspection/phases/${w.awaiting.phase}/payment/validate`, {}],
      ['POST', `/api/site-inspection/phases/${w.planning.phase}/site-visit`, { scheduledAt: new Date().toISOString() }],
      ['POST', `/api/requests/${w.ready.request}/team/finalize`, {}],
      ['DELETE', `/api/files/${w.signedAsset}`, undefined],
      ['POST', `/api/files/${w.signedAsset}`, {}],
    ];
    for (const [method, url, body] of commands) {
      const response = await fetch(`${baseUrl}${url}`, {
        method, headers: { Cookie: `${cookieName}=${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      // Authority refusals only (role, final-team membership, managed verdict,
      // applicant-only, no route) - never an input error that would hide them.
      assert.ok([401, 403, 404, 409].includes(response.status), `${method} ${url} answered ${response.status}`);
    }
    assert.deepEqual(await snapshot(), before);
  });

  it('ANO-07: no legacy exception - the assigned CI agent reads its legacy visit but cannot record it held nor submit an opinion; managed visits stay refused', async () => {
    const w = await world();
    await assert.rejects(inspection.markAssignedSiteVisitHeld(w.scheduledVisit, w.ci, { expectedPlanId: w.scheduledPlan.id, expectedDocumentVersionId: w.scheduledPlan.document }, ['r3_agent']));
    const ci = await user('legacy CI', 'r3_agent');
    const legacy = await request();
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [legacy.phase]);
    const scheduled = await visit(legacy.phase, ci);
    await assert.rejects(inspection.markAssignedSiteVisitHeld(scheduled, ci, undefined, ['r3_agent']), /INSPECTION_OVERSIGHT_READ_ONLY/);
    await pool.query("UPDATE meetings SET status='held' WHERE id=$1", [scheduled]);
    await assert.rejects(inspection.submitInspectionVerdict(legacy.phase, ci, 'compliant', 'Avis CI', ['r3_agent']), /INSPECTION_OVERSIGHT_READ_ONLY/);
    assert.equal((await one('SELECT count(*) FROM site_inspections WHERE phase_id=$1', [legacy.phase])).count, '0');
    assert.equal((await one('SELECT status FROM phases WHERE id=$1', [legacy.phase])).status, 'open');
    assert.equal((await one("SELECT count(*) FROM audit_logs WHERE user_id=$1 AND action IN ('SITE_VISIT_HELD','INSPECTION_VERDICT_SUBMITTED','PHASE_CLOSED')", [ci])).count, '0');
    // Still readable, as oversight: the legacy dossier and its visit stay visible.
    assert.equal(await inspection.resolveInspectionReadAudience(legacy.request, ci, ['r3_agent']), 'oversight');
    assert.equal((await oversight.getInspectionOversightBundle(legacy.request))!.stage, 'legacy');
    assert.equal((await inspection.getMyQueue({ userId: ci, roles: ['r3_agent'] })).items.find(item => item.requestId === legacy.request)?.capabilities?.canSubmitLegacyVerdict, false);
  });

  it('ANO-07: the assigned agent who is a final dossier-team member is the operational actor and still records held and the opinion', async () => {
    const operator = await user('legacy operator', 'r3_agent');
    const legacy = await request();
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [legacy.phase]);
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'GA-ANO07',$2,now()) RETURNING id", [legacy.request, operator])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, operator]);
    const scheduled = await visit(legacy.phase, operator);
    const queued = (await inspection.getMyQueue({ userId: operator, roles: ['r3_agent'] })).items.find(item => item.requestId === legacy.request)!;
    assert.deepEqual(queued.capabilities, { canMarkInspectionPerformed: true, canSubmitLegacyVerdict: false });
    const bundle = await inspection.getBundleForRequest(legacy.request, 'dn', ['r3_agent'], operator);
    assert.equal(bundle.capabilities?.canMarkInspectionPerformed, true);
    assert.equal((await inspection.markAssignedSiteVisitHeld(scheduled, operator, undefined, ['r3_agent'])).status, 'held');
    assert.equal((await inspection.submitInspectionVerdict(legacy.phase, operator, 'compliant', 'Avis équipe', ['r3_agent'])).verdict, 'compliant');
  });
});
