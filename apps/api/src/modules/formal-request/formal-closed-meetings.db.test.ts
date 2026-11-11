import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

const connection = process.env.DATABASE_URL;
describe('FORMAL-V2B1 closed M4 remains immutable with an operational later dossier', { skip: !connection }, () => {
  let pool: pg.Pool;
  let meeting: typeof import('../meetings/meetings.service.js');
  let negotiation: typeof import('../meetings/meeting-negotiation.service.js');
  let signed: typeof import('../meetings/meeting-signed-report.service.js');
  let end: () => Promise<void>;
  let server: Server;
  let baseUrl: string;
  let staffCookie: (userId: number) => string;
  let applicantCookie: (applicantId: number, organisationId: number) => string;
  const tag = `B1C${Date.now()}`;
  let serial = 0;
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig(connection));
    meeting = await import('../meetings/meetings.service.js');
    negotiation = await import('../meetings/meeting-negotiation.service.js');
    signed = await import('../meetings/meeting-signed-report.service.js');
    const { db } = await import('../../shared/db/index.js');
    end = () => db.$client.end();
    process.env.JWT_SECRET ??= 'formal-closed-http-secret';
    const [express, cookieParser, meetingRoutes, formalRoutes, jwt, guards] = await Promise.all([
      import('express'), import('cookie-parser'), import('../meetings/meetings.route.js'),
      import('./formal-request.route.js'), import('../../shared/utils/jwt.js'),
      import('../../shared/guards/auth.middleware.js'),
    ]);
    const app = express.default();
    app.use(express.default.json());
    app.use(cookieParser.default());
    app.use('/api/meetings', meetingRoutes.default);
    app.use('/api/formal-request', formalRoutes.default);
    server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    staffCookie = userId => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId, employeeCode: 'T', roles: ['SU'] })}`;
    applicantCookie = (applicantId, organisationId) => `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId, organisationId, email: 'a@test.local' })}`;
  });
  after(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await end?.(); await pool?.end(); });
  async function fixture(status = 'scheduled', confirmation = 'awaiting_applicant') {
    const key = `${tag}${++serial}`;
    const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];
    const user = await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Closed Formal agent',$2) RETURNING id", [key, `${key}@test.local`]);
    const org = await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key]);
    const applicant = await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Applicant',$2,'x') RETURNING id", [org.id, `a${key}@test.local`]);
    const request = await one("INSERT INTO requests(reference,organisation_id,applicant_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, org.id, applicant.id]);
    const phase = await one("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M4','closed',now()) RETURNING id", [request.id]);
    await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M5') RETURNING id", [request.id]);
    const row = await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status,confirmed_at,alternate_scheduled_at,alternate_remark,cr_document_url) VALUES($1,'formal',$2,now()+interval '2 days','L',$3,$4::meeting_confirmation_status,CASE WHEN $4::text='confirmed' THEN now() ELSE NULL END,CASE WHEN $4::text='awaiting_dn' THEN now()+interval '3 days' ELSE NULL END,CASE WHEN $4::text='awaiting_dn' THEN 'Alternate' ELSE NULL END,'/api/files/formal-existing-report') RETURNING id", [phase.id, user.id, status, confirmation]);
    return { user: user.id as number, applicant: applicant.id as number, organisation: org.id as number, request: request.id as number, phase: phase.id as number, id: row.id as number };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const attachment = { assetId: 999999999, fileUrl: '/api/files/not-linked', actor: { kind: 'staff', userId: 1 } } as PreparedAttachment;
  const cases: Array<[string, string, string, (f: Fixture) => Promise<unknown>]> = [
    ['applicant confirmation', 'scheduled', 'awaiting_applicant', f => negotiation.confirmMeeting(f.id, f.applicant)],
    ['applicant alternate', 'scheduled', 'awaiting_applicant', f => negotiation.proposeAlternate(f.id, f.applicant, { scheduledAt: new Date(Date.now() + 5 * 86400000).toISOString(), remark: 'New proposal' })],
    ['DN accept alternate', 'scheduled', 'awaiting_dn', f => negotiation.acceptAlternate(f.id, f.user)],
    ['DN refuse alternate', 'scheduled', 'awaiting_dn', f => negotiation.refuseAlternate(f.id, f.user, 'Reason')],
    ['DN offline confirmation', 'scheduled', 'awaiting_applicant', f => negotiation.confirmOnBehalf(f.id, f.user, 'Telephone')],
    ['replanning', 'scheduled', 'confirmed', f => meeting.rescheduleMeeting(f.id, f.user, new Date(Date.now() + 6 * 86400000).toISOString())],
    ['held status', 'scheduled', 'confirmed', f => meeting.markMeetingStatus(f.id, f.user, 'held')],
    ['dossier cancellation', 'scheduled', 'confirmed', f => meeting.markMeetingStatus(f.id, f.user, 'file_cancelled')],
    ['DN report', 'held', 'confirmed', f => meeting.attachMeetingReport(f.id, f.user, attachment)],
    ['applicant signed report', 'held', 'confirmed', f => signed.submitSignedMeetingReport(f.id, f.applicant, attachment)],
    ['new meeting', 'held', 'confirmed', f => meeting.scheduleMeeting({ phaseId: f.phase, dnAgentId: f.user, actorUserId: f.user, meetingType: 'formal', scheduledAt: new Date(Date.now() + 7 * 86400000).toISOString(), location: 'L' })],
  ];
  for (const [name, status, confirmation, action] of cases) it(`refuses ${name} before changing state/evidence/audits`, async () => {
    const f = await fixture(status, confirmation);
    const snapshot = async () => JSON.stringify((await pool.query(`SELECT
      (SELECT row_to_json(r) FROM requests r WHERE id=$1) AS request,
      (SELECT json_agg(m ORDER BY id) FROM meetings m WHERE phase_id=$2) AS meetings,
      (SELECT count(*) FROM document_versions) AS versions,
      (SELECT count(*) FROM upload_assets WHERE linked_owner_type IS NOT NULL) AS linked,
      (SELECT count(*) FROM audit_logs) AS audits,
      (SELECT count(*) FROM meeting_negotiation_events) AS events`, [f.request, f.phase])).rows);
    const before = await snapshot();
    await assert.rejects(action(f), /FORMAL_PHASE_NOT_OPEN/);
    assert.equal(await snapshot(), before);
  });
  it('real HTTP keeps closed-meeting refusals409 and retired shortcuts410 with French wording', async () => {
    const f = await fixture();
    for (const suffix of ['mark-signed', 'mark-pending-review']) {
      const response = await fetch(`${baseUrl}/api/formal-request/requests/${f.request}/letter/${suffix}`, { method: 'POST', headers: { Cookie: staffCookie(f.user) } });
      assert.equal(response.status, 410);
      assert.equal((await response.json() as { code: string }).code, 'FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED');
    }
    const response = await fetch(`${baseUrl}/api/meetings/${f.id}/confirm`, { method: 'POST', headers: { Cookie: applicantCookie(f.applicant, f.organisation), Origin: 'http://localhost:5174' } });
    assert.equal(response.status, 409);
    const body = await response.json() as { code: string; message: string };
    assert.equal(body.code, 'FORMAL_PHASE_NOT_OPEN');
    assert.match(body.message, /phase de demande formelle.*clôturée/);
  });
});
