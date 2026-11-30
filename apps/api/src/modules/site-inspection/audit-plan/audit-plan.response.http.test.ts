import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';

describe('INSPECTION-V2C2 immutable applicant response and derived visit', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool, server: Server, base: string, root: string, closeDb: () => Promise<void>;
  let staff: (id: number, role?: string) => string, owner: (id: number) => string;
  const tag = `ar${Date.now().toString(36)}${process.pid}`, files: string[] = [];
  let n = 0;
  const one = async (q: string, args: unknown[] = []) => (await pool.query(q, args)).rows[0];
  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const [express, cookies, route, database, uploads, jwt, auth, actionsRoute] = await Promise.all([
      import('express'), import('cookie-parser'), import('../site-inspection.route.js'), import('../../../shared/db/index.js'),
      import('../../../shared/uploads-root.js'), import('../../../shared/utils/jwt.js'), import('../../../shared/guards/auth.middleware.js'), import('../../applicant-actions/applicant-actions.route.js'),
    ]);
    root = uploads.UPLOADS_ROOT; closeDb = () => database.db.$client.end();
    staff = (id, role = 'dn_agent') => `${auth.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: id, employeeCode: 'AR', roles: [role] })}`;
    owner = id => `${auth.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: id, organisationId: 1, email: 'response@test.local', authVersion: 1 })}`;
    const app = express.default(); app.use(cookies.default()); app.use(express.default.json()); app.use('/api/site-inspection', route.default);
    app.use('/api/applicant-actions', actionsRoute.default);
    server = await new Promise<Server>(resolve => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    for (const file of files) await fs.unlink(file).catch(() => {});
    if (root) await fs.rmdir(path.join(root, 'tests', tag)).catch(() => {});
    await pool?.end(); await closeDb?.();
  });
  async function user(role: string) {
    const k = `${tag}${++n}`;
    const id = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Response actor',$2) RETURNING id", [k, `${k}@test.local`])).id as number;
    await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]); return id;
  }
  async function dossier() {
    const k = `${tag}${++n}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [k])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Owner',$2,'x') RETURNING id", [org, `${k}@test.local`])).id as number;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [k, applicant, org])).id as number;
    const phase = (await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M6') RETURNING id", [request])).id as number;
    await pool.query('INSERT INTO payments(phase_id) VALUES($1)', [phase]);
    const actor = await user('dn_agent'), inspector = await user('dn_agent');
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'TEST-TEAM',$2,now()) RETURNING id", [request, actor])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2),($1,$3)', [team, actor, inspector]);
    return { applicant, request, phase, actor, inspector };
  }
  type Dossier = Awaited<ReturnType<typeof dossier>>;
  async function asset(actor: number) {
    const key = `tests/${tag}/${++n}.pdf`, full = path.join(root, key), bytes = '%PDF-1.4 response plan';
    await fs.mkdir(path.dirname(full), { recursive: true }); await fs.writeFile(full, bytes); files.push(full);
    const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES('pending',$1,'plan.pdf','application/pdf',$2,$3,'admin') RETURNING id", [key, Buffer.byteLength(bytes), actor])).id as number;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${id}`, id]); return id;
  }
  const post = (url: string, cookie: string, body: unknown) => fetch(`${base}/api/site-inspection${url}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  async function upload(d: Dossier, previous: number | null = null) {
    const r = await post(`/phases/${d.phase}/audit-plans`, staff(d.actor), { uploadAssetId: await asset(d.actor), expectedCurrentPlanId: previous,
      assignedInspectorId: d.inspector, plannedStartAt: '2030-04-15T08:00:00Z', plannedEndAt: null, location: 'Hangar', scope: 'Audit réel' });
    assert.equal(r.status, 201, await r.clone().text());
    return await r.json() as { planId: number; documentVersionId: number };
  }
  const confirm = (d: Dossier, plan: Awaited<ReturnType<typeof upload>>) => post(`/audit-plans/${plan.planId}/confirm`, owner(d.applicant), { expectedDocumentVersionId: plan.documentVersionId });
  const revision = (d: Dossier, plan: Awaited<ReturnType<typeof upload>>, comment: string) => post(`/audit-plans/${plan.planId}/request-revision`, owner(d.applicant), { expectedDocumentVersionId: plan.documentVersionId, applicantComment: comment });
  const row = (id: number) => one('SELECT * FROM inspection_audit_plans WHERE id=$1', [id]);
  const bundle = async (d: Dossier) => await (await fetch(`${base}/api/site-inspection/by-request/${d.request}`, { headers: { Cookie: owner(d.applicant) } })).json() as { capabilities: { canConfirmPlan: boolean; canRequestRevision: boolean }; currentAuditPlan: { applicantComment: string | null; respondedAt: string | null }; planningStage: string };

  async function lockedRace(d: Dossier, jobs: Array<() => Promise<Response>>) {
    const locker = await pool.connect(); await locker.query('BEGIN');
    await locker.query('SELECT id FROM payments WHERE phase_id=$1 FOR UPDATE', [d.phase]);
    const running = jobs.map(job => job());
    try {
      const deadline = Date.now() + 10000;
      let blocked = 0;
      while (Date.now() < deadline) {
        blocked = Number((await one("SELECT count(*) AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%payments%'" )).n);
        if (blocked >= jobs.length) break;
      }
      assert.ok(blocked >= jobs.length, 'both independent requests reached the payment-row barrier');
      await locker.query('COMMIT'); return await Promise.all(running);
    } finally { await locker.query('ROLLBACK'); locker.release(); await Promise.allSettled(running); }
  }
  it('owner confirms exact current PDF, creates one matching visit, and repeats without a new event', async () => {
    const d = await dossier(), p = await upload(d);
    const actions = await (await fetch(`${base}/api/applicant-actions`, { headers: { Cookie: owner(d.applicant) } })).json() as Array<{ key: string; planId?: number; documentVersionId?: number }>;
    const action = actions.find(item => item.key === 'respond_inspection_audit_plan');
    assert.equal(action?.planId, p.planId); assert.equal(action?.documentVersionId, p.documentVersionId);
    assert.deepEqual((await bundle(d)).capabilities, { canConfirmPlan: true, canRequestRevision: true });
    const result = await confirm(d, p); assert.equal(result.status, 200, await result.clone().text());
    const response = await result.json() as { respondedAt: string; applicantStatus: string };
    assert.equal(response.applicantStatus, 'confirmed');
    const first = await row(p.planId);
    const visit = await one('SELECT * FROM meetings WHERE id=$1', [first.site_visit_id]);
    assert.equal(visit.phase_id, d.phase); assert.equal(visit.meeting_type, 'site_visit'); assert.equal(visit.dn_agent_id, d.inspector);
    assert.equal(visit.location, 'Hangar'); assert.equal(new Date(visit.scheduled_at).getTime(), new Date(first.planned_start_at).getTime());
    assert.equal(visit.confirmation_status, 'not_required');
    const replay = await confirm(d, p); assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { respondedAt: string }).respondedAt, response.respondedAt);
    assert.deepEqual(await row(p.planId), first);
    assert.equal(Number((await one('SELECT count(*) FROM meetings WHERE phase_id=$1', [d.phase])).count), 1);
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE action='AUDIT_PLAN_CONFIRMED' AND entity_id=$1", [p.planId])).count), 1);
    assert.equal((await revision(d, p, 'changer')).status, 409);
    assert.deepEqual((await bundle(d)).capabilities, { canConfirmPlan: false, canRequestRevision: false });
  });
  it('reason is normalized/immutable, has no visit, and only a new transmitted version permits another response', async () => {
    const d = await dossier(), p = await upload(d);
    for (const reason of ['', '  ', '\t\n', 'a'.repeat(2001)]) assert.equal((await revision(d, p, reason)).status, 400);
    assert.equal((await revision(d, p, '  Revoir la date\n ')).status, 200);
    const first = await row(p.planId); assert.equal(first.applicant_comment, 'Revoir la date'); assert.equal(first.responded_by_applicant_id, d.applicant); assert.equal(first.site_visit_id, null);
    assert.equal((await revision(d, p, '\tRevoir la date ')).status, 200); assert.deepEqual(await row(p.planId), first);
    assert.equal((await revision(d, p, 'Autre raison')).status, 409); assert.equal((await confirm(d, p)).status, 409);
    const dn = await (await fetch(`${base}/api/site-inspection/by-request/${d.request}`, { headers: { Cookie: staff(d.actor) } })).json() as { currentAuditPlan: { applicantComment: string } };
    assert.equal(dn.currentAuditPlan.applicantComment, 'Revoir la date');
    const p2 = await upload(d, p.planId); const historical = await row(p.planId);
    assert.equal(historical.applicant_comment, first.applicant_comment); assert.equal(historical.responded_at.getTime(), first.responded_at.getTime());
    assert.ok(historical.superseded_at); assert.equal((await confirm(d, p)).status, 409); assert.equal((await confirm(d, p2)).status, 200);
  });
  it('foreign/nonexistent plans are 404, internal users cannot respond, and body identity/date substitution is rejected', async () => {
    const d = await dossier(), p = await upload(d), foreign = await dossier();
    assert.equal((await post(`/audit-plans/${p.planId}/confirm`, owner(foreign.applicant), { expectedDocumentVersionId: p.documentVersionId })).status, 404);
    assert.equal((await post('/audit-plans/2147483647/confirm', owner(d.applicant), { expectedDocumentVersionId: p.documentVersionId })).status, 404);
    for (const role of ['dn_agent', 'SU', 's5_agent']) assert.ok([401, 403].includes((await post(`/audit-plans/${p.planId}/confirm`, staff(d.actor, role), { expectedDocumentVersionId: p.documentVersionId })).status));
    assert.equal((await confirm(d, { ...p, documentVersionId: p.documentVersionId + 1 })).status, 409);
    for (const field of ['applicantId', 'phaseId', 'requestId', 'status', 'respondedAt', 'siteVisitId', 'plannedStartAt', 'location', 'assignedInspectorId']) {
      assert.equal((await post(`/audit-plans/${p.planId}/confirm`, owner(d.applicant), { expectedDocumentVersionId: p.documentVersionId, [field]: 1 })).status, 400);
    }
  });
  it('closed dossier/M6/M7 and broken current evidence deny response without mutation', async () => {
    for (const variant of ['dossier', 'phase', 'M7', 'file', 'owner', 'legacy_visit']) {
      const d = await dossier(), p = await upload(d), before = await row(p.planId);
      if (variant === 'dossier') await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1", [d.request]);
      if (variant === 'phase') await pool.query("UPDATE phases SET status='closed' WHERE id=$1", [d.phase]);
      if (variant === 'M7') await pool.query("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7')", [d.request]);
      if (variant === 'file') await pool.query('UPDATE document_versions SET is_current=false,trashed_at=now() WHERE id=$1', [p.documentVersionId]);
      if (variant === 'owner') await pool.query('UPDATE document_versions SET owner_id=owner_id+1000000 WHERE id=$1', [p.documentVersionId]);
      if (variant === 'legacy_visit') await pool.query("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,confirmation_status) VALUES($1,'site_visit',$2,'2030-04-16T08:00:00','not_required')", [d.phase, d.inspector]);
      assert.equal((await confirm(d, p)).status, 409, variant); assert.deepEqual(await row(p.planId), before);
    }
  });
  it('slot conflict leaves pending response and no visit or confirmation audit', async () => {
    const d = await dossier(), p = await upload(d), other = await dossier();
    await pool.query("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,confirmation_status) VALUES($1,'site_visit',$2,'2030-04-15T08:00:00','not_required')", [other.phase, d.inspector]);
    const result = await confirm(d, p); assert.equal(result.status, 409); assert.equal((await result.json() as { code: string }).code, 'MEETING_SLOT_CONFLICT');
    assert.equal((await row(p.planId)).applicant_status, 'pending_response'); assert.equal((await row(p.planId)).responded_at, null);
    assert.equal(Number((await one('SELECT count(*) FROM meetings WHERE phase_id=$1', [d.phase])).count), 0);
  });
  it('confirmed V1 retirement targets exactly its link and V2 requires a new response; held link is preserved/refused', async () => {
    const d = await dossier(), p = await upload(d); assert.equal((await confirm(d, p)).status, 200);
    const first = await row(p.planId), p2 = await upload(d, p.planId);
    assert.equal((await one('SELECT status FROM meetings WHERE id=$1', [first.site_visit_id])).status, 'rescheduled');
    const old = await row(p.planId); assert.equal(old.applicant_status, 'confirmed'); assert.equal(old.responded_at.getTime(), first.responded_at.getTime());
    assert.equal((await row(p2.planId)).applicant_status, 'pending_response'); assert.equal((await confirm(d, p2)).status, 200);
    const second = await row(p2.planId); assert.notEqual(second.site_visit_id, first.site_visit_id);
    await pool.query("UPDATE meetings SET status='held' WHERE id=$1", [second.site_visit_id]);
    const conflict = await post(`/phases/${d.phase}/audit-plans`, staff(d.actor), { uploadAssetId: await asset(d.actor), expectedCurrentPlanId: p2.planId, plannedStartAt: '2030-04-16T08:00:00Z', plannedEndAt: null, location: 'Hangar', scope: 'Audit réel', assignedInspectorId: d.inspector });
    assert.equal(conflict.status, 409); assert.equal((await row(p2.planId)).superseded_at, null);
    assert.equal((await one('SELECT status FROM meetings WHERE id=$1', [second.site_visit_id])).status, 'held');
  });
  it('payment-row barriers serialize duplicate/opposite responses and response vs V2 upload', async () => {
    for (const opposite of [false, true]) {
      const d = await dossier(), p = await upload(d);
      const results = await lockedRace(d, [() => confirm(d, p), () => opposite ? revision(d, p, 'Motif') : confirm(d, p)]);
      assert.deepEqual(results.map(r => r.status).sort(), opposite ? [200, 409] : [200, 200]);
      const saved = await row(p.planId);
      const count = Number((await one('SELECT count(*) FROM meetings WHERE phase_id=$1', [d.phase])).count);
      assert.equal(count, saved.applicant_status === 'confirmed' ? 1 : 0);
    }
    const d = await dossier(), p = await upload(d);
    const incoming = await asset(d.actor);
    const results = await lockedRace(d, [() => confirm(d, p), () => post(`/phases/${d.phase}/audit-plans`, staff(d.actor), {
      uploadAssetId: incoming, expectedCurrentPlanId: p.planId, plannedStartAt: '2030-04-16T08:00:00Z', plannedEndAt: null, location: 'Hangar', scope: 'V2', assignedInspectorId: d.inspector,
    })]);
    assert.ok([200, 409].includes(results[0].status)); assert.equal(results[1].status, 201);
    const active = await one('SELECT * FROM inspection_audit_plans WHERE phase_id=$1 AND superseded_at IS NULL', [d.phase]);
    assert.equal(active.version_number, 2); assert.equal(active.applicant_status, 'pending_response');
    assert.equal(Number((await one("SELECT count(*) FROM meetings WHERE phase_id=$1 AND status='scheduled'", [d.phase])).count), 0);
  });
});
