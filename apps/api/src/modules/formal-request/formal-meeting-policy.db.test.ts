import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import { seedVerifiedFormalDnReturn, seedVerifiedFormalReturn } from '../../shared/testing/formal-fixtures.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

describe('FORMAL-V2B2 authoritative attempts', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let service: typeof import('../meetings/meetings.service.js');
  let negotiation: typeof import('../meetings/meeting-negotiation.service.js');
  let signed: typeof import('../meetings/meeting-signed-report.service.js');
  let policy: typeof import('./formal-meeting-policy.js');
  let db: typeof import('../../shared/db/index.js')['db'];
  let serial = 0;
  let server: Server;
  let baseUrl: string;
  let staffCookie: (roles: string[]) => string;
  let applicantCookie: (applicantId: number) => string;
  const tag = `B2M${Date.now()}`;
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig(process.env.DATABASE_URL));
    service = await import('../meetings/meetings.service.js');
    negotiation = await import('../meetings/meeting-negotiation.service.js');
    signed = await import('../meetings/meeting-signed-report.service.js');
    policy = await import('./formal-meeting-policy.js');
    ({ db } = await import('../../shared/db/index.js'));
    process.env.JWT_SECRET ??= 'formal-meeting-authority-secret';
    const [express, cookieParser, routes, jwt, guards] = await Promise.all([
      import('express'), import('cookie-parser'), import('../meetings/meetings.route.js'), import('../../shared/utils/jwt.js'), import('../../shared/guards/auth.middleware.js'),
    ]);
    const app = express.default();
    app.use(express.default.json());
    app.use(cookieParser.default());
    app.use('/api/meetings', routes.default);
    server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    staffCookie = roles => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: 1, employeeCode: 'T', roles })}`;
    applicantCookie = applicantId => `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId, organisationId: 1, email: 'a@test.local' })}`;
  });
  after(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await db?.$client.end(); await pool?.end(); });
  async function fixture() {
    const key = `${tag}${++serial}`;
    const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0];
    const org = await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key]);
    const applicant = await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Applicant',$2,'x') RETURNING id", [org.id, `${key}@test.local`]);
    const request = await one("INSERT INTO requests(reference,organisation_id,applicant_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, org.id, applicant.id]);
    const phase = await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M4') RETURNING id", [request.id]);
    await seedVerifiedFormalReturn(pool, request.id);
    await seedVerifiedFormalDnReturn(pool, request.id);
    const schedule = (day = 1) => service.scheduleMeeting({ phaseId: phase.id, meetingType: 'formal', dnAgentId: 1, actorUserId: 1, scheduledAt: new Date(Date.now() + (serial * 30 + day) * 86400000).toISOString(), location: 'L' });
    return { phase: phase.id as number, request: request.id as number, applicant: applicant.id as number, schedule };
  }
  it('serializes competing schedules irrespective of confirmation', async () => {
    const f = await fixture();
    const results = await Promise.allSettled([f.schedule(1), f.schedule(2)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
    assert.match(String(rejected.reason), /FORMAL_MEETING_ACTIVE_EXISTS/);
    assert.equal((await pool.query("SELECT count(*)::int n FROM meetings WHERE phase_id=$1 AND status='scheduled'", [f.phase])).rows[0].n, 1);
  });
  it('preserves no-show history and blocks every stale mutation after explicit replacement', async () => {
    const f = await fixture();
    const old = (await f.schedule()).meeting;
    await negotiation.confirmMeeting(old.id, f.applicant);
    await service.markMeetingStatus(old.id, 1, 'no_show');
    const next = (await f.schedule(2)).meeting;
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).meeting?.id, next.id);
    const attachment = { assetId: 99999999 } as PreparedAttachment;
    const actions = [
      () => negotiation.confirmMeeting(old.id, f.applicant),
      () => negotiation.proposeAlternate(old.id, f.applicant, { scheduledAt: new Date(Date.now() + 86400000).toISOString(), remark: 'Another date' }),
      () => negotiation.acceptAlternate(old.id, 1),
      () => negotiation.refuseAlternate(old.id, 1, 'Reason'),
      () => negotiation.confirmOnBehalf(old.id, 1, 'Telephone'),
      () => service.rescheduleMeeting(old.id, 1, new Date(Date.now() + 86400000).toISOString()),
      () => service.markMeetingStatus(old.id, 1, 'held'),
      () => service.attachMeetingReport(old.id, 1, attachment),
      () => signed.submitSignedMeetingReport(old.id, f.applicant, attachment),
    ];
    const snapshot = async () => JSON.stringify((await pool.query(`SELECT
      (SELECT json_agg(m ORDER BY id) FROM meetings m WHERE phase_id=$1) AS meetings,
      (SELECT count(*) FROM audit_logs) AS audits,
      (SELECT count(*) FROM meeting_negotiation_events) AS events,
      (SELECT count(*) FROM document_versions) AS versions`, [f.phase])).rows);
    const before = await snapshot();
    for (const action of actions) await assert.rejects(action(), /FORMAL_MEETING_NOT_AUTHORITATIVE/);
    assert.equal(await snapshot(), before);
    assert.equal((await pool.query('SELECT status FROM meetings WHERE id=$1', [old.id])).rows[0].status, 'no_show');
    await negotiation.confirmMeeting(next.id, f.applicant);
    await service.markMeetingStatus(next.id, 1, 'held');
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).meeting?.status, 'held');
  });
  it('requires explicit audited idempotent recovery without changing terminal outcomes or evidence', async () => {
    const f = await fixture();
    const first = (await f.schedule()).meeting;
    await pool.query("UPDATE meetings SET status='held',cr_document_url='/historical-report' WHERE id=$1", [first.id]);
    const duplicate = (await pool.query("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status) VALUES($1,'formal',1,now()+interval '10 years','scheduled','awaiting_applicant') RETURNING id", [f.phase])).rows[0].id as number;
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).blockerCode, 'FORMAL_MEETING_RECOVERY_REQUIRED');
    await assert.rejects(f.schedule(3), /FORMAL_MEETING_RECOVERY_REQUIRED/);
    await service.recoverFormalMeetingAuthority(first.id, 1, 'Confirmed historical held attempt');
    const count = async () => (await pool.query("SELECT count(*)::int n FROM audit_logs WHERE action='FORMAL_MEETING_AUTHORITY_SELECTED' AND entity_id=$1", [f.phase])).rows[0].n;
    const before = await count();
    await service.recoverFormalMeetingAuthority(first.id, 1, 'Confirmed historical held attempt');
    assert.equal(await count(), before);
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).meeting?.id, first.id);
    const rows = (await pool.query('SELECT id,status,cr_document_url FROM meetings WHERE phase_id=$1 ORDER BY id', [f.phase])).rows;
    assert.equal(rows[0].status, 'held');
    assert.equal(rows[0].cr_document_url, '/historical-report');
    assert.equal(rows.find(r => r.id === duplicate)?.status, 'rescheduled');
  });
  it('retains dossier rejection on explicit formal cancellation', async () => {
    const f = await fixture();
    const row = (await f.schedule()).meeting;
    await negotiation.confirmMeeting(row.id, f.applicant);
    await service.markMeetingStatus(row.id, 1, 'file_cancelled');
    assert.equal((await pool.query('SELECT status FROM requests WHERE id=$1', [f.request])).rows[0].status, 'rejected');
    await assert.rejects(f.schedule(2), /DOSSIER_CLOSED/);
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).meeting?.status, 'file_cancelled');
  });
  it('allows an explicit attempt after held, and keeps authority across replan and accepted alternates', async () => {
    const f = await fixture();
    const first = (await f.schedule()).meeting;
    await negotiation.confirmMeeting(first.id, f.applicant);
    await service.markMeetingStatus(first.id, 1, 'held');
    const second = (await f.schedule(2)).meeting;
    const third = (await service.rescheduleMeeting(second.id, 1, new Date(Date.now() + (serial * 30 + 3) * 86400000).toISOString())).meeting;
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).meeting?.id, third.id);
    await negotiation.proposeAlternate(third.id, f.applicant, { scheduledAt: new Date(Date.now() + (serial * 30 + 4) * 86400000).toISOString(), remark: 'Available later' });
    const fourth = (await negotiation.acceptAlternate(third.id, 1)).meeting;
    assert.equal((await policy.loadAuthoritativeFormalMeeting(db, f.phase)).meeting?.id, fourth.id);
    assert.equal((await pool.query('SELECT status FROM meetings WHERE id=$1', [first.id])).rows[0].status, 'held');
    await assert.rejects(negotiation.confirmMeeting(third.id, f.applicant), /FORMAL_MEETING_NOT_AUTHORITATIVE/);
  });
  it('exposes recovery only to staff with DN authority, with a mandatory explicit reason', async () => {
    const f = await fixture();
    const first = (await f.schedule()).meeting;
    const url = `${baseUrl}/api/meetings/${first.id}/recover-formal-authority`;
    const post = (cookie: string, body: object) => fetch(url, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok([401, 403].includes((await post(applicantCookie(f.applicant), { reason: 'test' })).status));
    assert.equal((await post(staffCookie(['reception']), { reason: 'test' })).status, 403);
    assert.equal((await post(staffCookie(['dn_agent']), {})).status, 400);
    assert.equal((await post(staffCookie(['dn_agent']), { reason: 'Explicit staff selection' })).status, 200);
  });
});
