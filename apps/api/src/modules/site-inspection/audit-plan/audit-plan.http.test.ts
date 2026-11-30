import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';

describe('INSPECTION-V2C1 transmitted audit plans (HTTP + PostgreSQL)', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool, server: Server, base: string, root: string;
  let closeDb: () => Promise<void>;
  let staffCookie: (id: number, role: string) => string;
  let applicantCookie: (id: number) => string;
  const tag = `ap${Date.now().toString(36)}${process.pid}`;
  let n = 0;
  const files: string[] = [];
  const one = async (query: string, args: unknown[] = []) => (await pool.query(query, args)).rows[0];

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const [express, cookies, route, jwt, guards, database, uploads, meetingsRoute] = await Promise.all([
      import('express'), import('cookie-parser'), import('../site-inspection.route.js'),
      import('../../../shared/utils/jwt.js'), import('../../../shared/guards/auth.middleware.js'),
      import('../../../shared/db/index.js'), import('../../../shared/uploads-root.js'), import('../../meetings/meetings.route.js'),
    ]);
    root = uploads.UPLOADS_ROOT;
    closeDb = () => database.db.$client.end();
    staffCookie = (id, role) => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: id, employeeCode: 'AP', roles: [role] })}`;
    applicantCookie = id => `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: id, organisationId: 1, email: 'audit@example.test', authVersion: 1 })}`;
    const app = express.default();
    app.use(cookies.default()); app.use(express.default.json());
    app.use('/api/site-inspection', route.default); app.use('/api/meetings', meetingsRoute.default);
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
    const key = `${tag}${++n}`;
    const id = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Audit plan actor',$2) RETURNING id", [key, `${key}@test.local`])).id as number;
    await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]);
    return id;
  }
  it('offers only active final-team primary references, never R3 or proposed-team membership alone', async () => {
    const d = await dossier(), inactive = await user('dn_agent'), proposed = await user('dn_agent');
    await pool.query('UPDATE users SET active=false WHERE id=$1', [inactive]);
    const team = (await one('SELECT id FROM dossier_teams WHERE request_id=$1', [d.request])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, inactive]);
    await user('r3_agent');
    const proposal = (await one("INSERT INTO dossier_team_proposals(request_id,proposed_approval_number,proposed_by) VALUES($1,'D1-P',$2) RETURNING id", [d.request, d.actor])).id;
    await pool.query('INSERT INTO dossier_team_proposal_members(proposal_id,user_id) VALUES($1,$2)', [proposal, proposed]);
    const response = await fetch(`${base}/api/site-inspection/requests/${d.request}/primary-reference-candidates`, { headers: { Cookie: staffCookie(d.actor, 'dn_agent') } });
    assert.equal(response.status, 200);
    const candidates = await response.json() as Array<{ id: number }>;
    assert.deepEqual(candidates.map(x => x.id).sort((a,b) => a-b), [d.actor, d.inspector].sort((a,b) => a-b));
  });
  async function dossier(status = 'open', paymentStatus = 'awaiting_invoice') {
    const key = `${tag}${++n}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Owner',$2,'x') RETURNING id", [org, `${key}@test.local`])).id as number;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id as number;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6',$2) RETURNING id", [request, status])).id as number;
    await pool.query('INSERT INTO payments(phase_id,status) VALUES($1,$2)', [phase, paymentStatus]);
    const actor = await user('dn_agent'), inspector = await user('dn_agent');
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'TEST-TEAM',$2,now()) RETURNING id", [request, actor])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2),($1,$3)', [team, actor, inspector]);
    return { actor, inspector, applicant, request, phase };
  }
  it('rejects a new primary reference outside the active final team even with an R3 role', async () => {
    const d = await dossier(), outsider = await user('r3_agent');
    const input = await asset(d.actor);
    const denied = await upload(d, data(outsider, input));
    assert.equal(denied.status, 400);
    assert.equal((await denied.json() as { code: string }).code, 'AUDIT_PLAN_INSPECTOR_INVALID');
    assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1', [d.phase])).count), 0);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [input])).linked_owner_id, null);
    await pool.query('UPDATE users SET active=false WHERE id=$1', [d.inspector]);
    assert.equal((await upload(d, data(d.inspector, input))).status, 400);
  });
  async function asset(actor: number, bytes = '%PDF-1.4 audit plan', mime = 'application/pdf') {
    const key = `tests/${tag}/${++n}.pdf`, full = path.join(root, key);
    await fs.mkdir(path.dirname(full), { recursive: true }); await fs.writeFile(full, bytes); files.push(full);
    const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES('pending',$1,'plan.pdf',$2,$3,$4,'admin') RETURNING id", [key, mime, Buffer.byteLength(bytes), actor])).id as number;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${id}`, id]);
    return id;
  }
  const post = (url: string, cookie: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = (inspector: number, uploadAssetId: number, expectedCurrentPlanId: number | null = null) => ({ uploadAssetId, expectedCurrentPlanId, assignedInspectorId: inspector, plannedStartAt: '2030-01-15T08:00:00Z', plannedEndAt: '2030-01-15T16:00:00Z', location: 'Hangar Libreville', scope: 'Inspection de maintenance' });
  const upload = (d: Awaited<ReturnType<typeof dossier>>, body: unknown, role = 'dn_agent') => post(`/api/site-inspection/phases/${d.phase}/audit-plans`, staffCookie(d.actor, role), body);

  it('DN transmits V1, retries exactly, supersedes with V2, and applicant receives current only', async () => {
    const d = await dossier(), firstAsset = await asset(d.actor);
    const body = data(d.inspector, firstAsset);
    const response = await upload(d, body);
    assert.equal(response.status, 201, await response.clone().text());
    const first = await response.json() as { planId: number; versionNumber: number };
    assert.equal(first.versionNumber, 1);
    assert.equal((await upload(d, body)).status, 201);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1', [d.phase])).count), 1);
    const secondResponse = await upload(d, data(d.inspector, await asset(d.actor), first.planId));
    assert.equal(secondResponse.status, 201);
    const second = await secondResponse.json() as { planId: number; versionNumber: number };
    assert.equal(second.versionNumber, 2);
    assert.ok((await one('SELECT superseded_at FROM inspection_audit_plans WHERE id=$1', [first.planId])).superseded_at);
    const get = (cookie: string) => fetch(`${base}/api/site-inspection/by-request/${d.request}`, { headers: { Cookie: cookie } });
    const dn = await (await get(staffCookie(d.actor, 'dn_agent'))).json() as { currentAuditPlan: { planId: number }; auditPlanHistory: unknown[] };
    assert.equal(dn.currentAuditPlan.planId, second.planId); assert.equal(dn.auditPlanHistory.length, 1);
    const owner = await (await get(applicantCookie(d.applicant))).json() as { currentAuditPlan: { planId: number }; capabilities: Record<string, unknown> };
    assert.equal(owner.currentAuditPlan.planId, second.planId);
    for (const field of ['auditPlanHistory', 'assignedInspectorId', 'uploadedBy', 'supersededAt', 'siteVisitId', 'respondedByApplicantId']) {
      assert.equal(Object.hasOwn(owner, field), false); assert.equal(Object.hasOwn(owner.currentAuditPlan, field), false);
    }
    assert.equal(owner.capabilities.canConfirmPlan, true);
    const finance = await (await get(staffCookie(d.actor, 's5_agent'))).json() as Record<string, unknown>;
    assert.equal(Object.hasOwn(finance, 'currentAuditPlan'), false); assert.equal(Object.hasOwn(finance, 'auditPlanHistory'), false);
    assert.equal((await get(applicantCookie((await dossier()).applicant))).status, 404);
  });
  it('supervisor and SU can upload; other roles cannot', async () => {
    for (const role of ['dn_supervisor', 'SU']) {
      const d = await dossier(); d.actor = await user(role);
      assert.equal((await upload(d, data(d.inspector, await asset(d.actor)), role)).status, 201);
    }
    for (const role of ['s5_agent', 'r3_agent', 'assistant_dn', 'reception', 'assistant_dg']) {
      const d = await dossier();
      assert.equal((await upload(d, data(d.inspector, await asset(d.actor)), role)).status, 403);
    }
  });
  it('stale expectation and simultaneous uploads leave one coherent active row', async () => {
    const d = await dossier();
    const a = await asset(d.actor), b = await asset(d.actor);
    const results = await Promise.all([upload(d, data(d.inspector, a)), upload(d, data(d.inspector, b))]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1 AND superseded_at IS NULL', [d.phase])).count), 1);
    const stale = await upload(d, data(d.inspector, await asset(d.actor)));
    assert.equal(stale.status, 409); assert.equal((await stale.json() as { code: string }).code, 'AUDIT_PLAN_STALE');
  });
  it('closed M6, existing M7, genuine invoice and advanced payment freeze without backfill', async () => {
    for (const state of ['closed', 'M7', 'invoice', 'validated', 'rejected', 'cancelled', 'completed']) {
      const d = await dossier(state === 'closed' ? 'closed' : 'open', state === 'validated' ? 'validated' : 'awaiting_invoice');
      if (state === 'M7') await pool.query("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7')", [d.request]);
      if (state === 'invoice') await pool.query("UPDATE payments SET invoice_file_url='/uploads/historical.pdf',invoice_uploaded_at=now(),status='awaiting_proof' WHERE phase_id=$1", [d.phase]);
      if (['rejected', 'cancelled', 'completed'].includes(state)) await pool.query('UPDATE requests SET status=$2 WHERE id=$1', [d.request, state]);
      const before = await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]);
      assert.equal((await upload(d, data(d.inspector, await asset(d.actor)))).status, 409, state);
      assert.deepEqual(await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]), before);
      assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1', [d.phase])).count), 0);
    }
  });
  it('invalid file, foreign linked asset, malformed input and legacy visit are refused atomically', async () => {
    const d = await dossier();
    assert.equal((await upload(d, data(d.inspector, await asset(d.actor, 'not PDF')))).status, 400);
    const foreign = await asset(await user('dn_agent'));
    assert.equal((await upload(d, data(d.inspector, foreign))).status, 400); // Existing upload ownership policy conceals foreign assets.
    const linked = await asset(d.actor);
    const other = await dossier();
    const otherPayment = await one('SELECT id FROM payments WHERE phase_id=$1', [other.phase]);
    await pool.query("UPDATE upload_assets SET linked_owner_type='payment_invoice',linked_owner_id=$2 WHERE id=$1", [linked, otherPayment.id]);
    await pool.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES('payment_invoice',$1,$2,'application/pdf')", [otherPayment.id, `/api/files/${linked}`]);
    await pool.query("UPDATE payments SET invoice_file_url=$2,invoice_uploaded_at=now(),status='awaiting_proof' WHERE id=$1", [otherPayment.id, `/api/files/${linked}`]);
    assert.equal((await upload(d, data(d.inspector, linked))).status, 409);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [linked])).linked_owner_id, otherPayment.id);
    assert.equal((await upload(d, { ...data(d.inspector, await asset(d.actor)), expectedCurrentPlanId: undefined })).status, 400);
    assert.equal((await upload(d, { ...data(d.inspector, await asset(d.actor)), scope: '\t\n' })).status, 400);
    const visit = await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,confirmation_status) VALUES($1,'site_visit',$2,'2030-01-15','not_required') RETURNING *", [d.phase, d.inspector]);
    const rejected = await upload(d, data(d.inspector, await asset(d.actor)));
    assert.equal(rejected.status, 409); assert.equal((await rejected.json() as { code: string }).code, 'AUDIT_PLAN_LEGACY_VISIT_CONFLICT');
    assert.deepEqual(await one('SELECT * FROM meetings WHERE id=$1', [visit.id]), visit);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1', [d.phase])).count), 0);
  });
  it('managed phase refuses both independent scheduling paths; upload creates no meeting', async () => {
    const d = await dossier();
    assert.equal((await upload(d, data(d.inspector, await asset(d.actor)))).status, 201);
    const command = { phaseId: d.phase, meetingType: 'site_visit', r3AgentId: d.inspector, dnAgentId: d.inspector, scheduledAt: '2030-01-16T08:00:00Z' };
    assert.equal((await post(`/api/site-inspection/phases/${d.phase}/site-visit`, staffCookie(d.actor, 'dn_agent'), command)).status, 409);
    assert.equal((await post('/api/meetings', staffCookie(d.actor, 'dn_agent'), command)).status, 409);
    assert.equal(Number((await one('SELECT count(*) FROM meetings WHERE phase_id=$1', [d.phase])).count), 0);
    const historical = await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,confirmation_status) VALUES($1,'site_visit',$2,'2030-01-15','not_required') RETURNING id", [d.phase, d.inspector]);
    const reschedule = await post(`/api/meetings/${historical.id}/reschedule`, staffCookie(d.actor, 'dn_agent'), { newScheduledAt: '2030-02-01T10:00:00Z' });
    assert.equal(reschedule.status, 409);
    assert.equal((await one('SELECT status FROM meetings WHERE id=$1', [historical.id])).status, 'scheduled');
  });
  it('retains a historical response and rolls back supersession/document linking if audit fails', async () => {
    const d = await dossier(), firstAsset = await asset(d.actor);
    const first = await (await upload(d, data(d.inspector, firstAsset))).json() as { planId: number };
    // Future response schema fixture only: C1 exposes no response command.
    await pool.query("UPDATE inspection_audit_plans SET applicant_status='revision_requested',applicant_comment='Revoir le périmètre',responded_by_applicant_id=$2,responded_at=now() WHERE id=$1", [first.planId, d.applicant]);
    const before = await one('SELECT * FROM inspection_audit_plans WHERE id=$1', [first.planId]);
    const second = await (await upload(d, data(d.inspector, await asset(d.actor), first.planId))).json() as { planId: number };
    const after = await one('SELECT * FROM inspection_audit_plans WHERE id=$1', [first.planId]);
    assert.ok(after.superseded_at); delete before.superseded_at; delete after.superseded_at;
    assert.deepEqual(after, before);
    const superseded = await one("SELECT details FROM audit_logs WHERE entity_id=$1 AND action='AUDIT_PLAN_SUPERSEDED' ORDER BY id DESC LIMIT 1", [first.planId]);
    assert.equal(superseded.details.uploadAssetId, firstAsset);
    const trigger = `ap_failure_${process.pid}`;
    await pool.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='AUDIT_PLAN_UPLOADED' AND NEW.request_id=${d.request} THEN RAISE EXCEPTION 'forced audit failure'; END IF; RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
    const incoming = await asset(d.actor);
    try { assert.equal((await upload(d, data(d.inspector, incoming, second.planId))).status, 500); }
    finally { await pool.query(`DROP TRIGGER ${trigger} ON audit_logs`); await pool.query(`DROP FUNCTION ${trigger}()`); }
    assert.equal((await one('SELECT id FROM inspection_audit_plans WHERE phase_id=$1 AND superseded_at IS NULL', [d.phase])).id, second.planId);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1', [d.phase])).count), 2);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [incoming])).linked_owner_id, null);
    assert.equal(Number((await one('SELECT count(*) FROM document_versions WHERE file_url=$1', [`/api/files/${incoming}`])).count), 0);
  });
});
