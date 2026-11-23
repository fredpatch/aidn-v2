import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';

describe('FORMAL-RECON-3 Formal report lifecycle', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool, server: Server, base: string;
  let meeting: typeof import('./meetings.service.js');
  let signed: typeof import('./meeting-signed-report.service.js');
  let end: () => Promise<void>;
  let staffCookie: (id: number, role?: string) => string;
  let applicantCookie: (id: number, org: number) => string;
  const files: string[] = [];
  const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0];
  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    meeting = await import('./meetings.service.js');
    signed = await import('./meeting-signed-report.service.js');
    const db = await import('../../shared/db/index.js');
    end = () => db.db.$client.end();
    const [express, cookies, routes, jwt, guards] = await Promise.all([
      import('express'), import('cookie-parser'), import('./meetings.route.js'),
      import('../../shared/utils/jwt.js'), import('../../shared/guards/auth.middleware.js'),
    ]);
    const app = express.default(); app.use(express.default.json()); app.use(cookies.default());
    app.use('/api/meetings', routes.default);
    app.use('/api/files', (await import('../files/files.route.js')).default);
    server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    staffCookie = (userId, role = 'dn_supervisor') => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId, roles: [role], employeeCode: 'CR3' })}`;
    applicantCookie = (applicantId, organisationId) => `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId, organisationId, email: 'cr@test.local' })}`;
  });
  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await end?.(); await pool?.end();
    for (const file of files) fs.rmSync(file, { force: true });
  });
  async function fixture(status = 'held') {
    const tag = randomUUID().slice(0, 18);
    const user = await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'DN',$2) RETURNING id", [tag, `${tag}@t.local`]);
    const org = await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [tag]);
    const applicant = await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'A',$2,'x') RETURNING id", [org.id, `a${tag}@t.local`]);
    const request = await one("INSERT INTO requests(reference,organisation_id,applicant_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [tag, org.id, applicant.id]);
    const phase = await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M4') RETURNING id", [request.id]);
    const row = await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status,confirmed_at) VALUES($1,'formal',$2,now(),$3,'confirmed',now()) RETURNING id", [phase.id, user.id, status]);
    return { user: user.id as number, applicant: applicant.id as number, org: org.id as number, phase: phase.id as number, id: row.id as number };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  async function asset(f: Fixture, applicant = false): Promise<PreparedAttachment> {
    const key = `formal-cr3-${randomUUID()}.pdf`, file = path.join(UPLOADS_ROOT, key);
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true }); fs.writeFileSync(file, '%PDF-1.4\n'); files.push(file);
    const row = await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES('pending',$1,'cr.pdf','application/pdf',9,$2,$3,$4) RETURNING id", [key, applicant ? null : f.user, applicant ? f.applicant : null, applicant ? 'portal' : 'admin']);
    const fileUrl = `/api/files/${row.id}`;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, row.id]);
    return { assetId: row.id, fileUrl, originalName: 'cr.pdf', mimeType: 'application/pdf', sizeBytes: 9, uploadedByUserId: applicant ? null : f.user, actor: applicant ? { kind: 'applicant', applicantId: f.applicant } : { kind: 'staff', userId: f.user } };
  }
  const post = (f: Fixture, suffix: string, a: PreparedAttachment, cookie = staffCookie(f.user)) => fetch(`${base}/api/meetings/${f.id}/${suffix}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'http://localhost:5174' }, body: JSON.stringify({ uploadAssetId: a.assetId }) });
  const error = async (response: Response, code: string, status = 409) => { assert.equal(response.status, status); assert.equal((await response.json() as { code: string }).code, code); };

  it('requires prepared then signed evidence, finalizes the actual Formal meeting once and freezes closed M4', async () => {
    const f = await fixture(), final = await asset(f);
    await error(await post(f, 'final-report', final), 'MEETING_REPORT_MISSING');
    const prepared = await asset(f); await meeting.attachMeetingReport(f.id, f.user, prepared);
    await error(await post(f, 'final-report', final), 'MEETING_SIGNED_REPORT_REQUIRED');
    const foreign = await fixture();
    assert.equal((await fetch(`${base}/api/meetings/${f.id}`, { headers: { Cookie: applicantCookie(foreign.applicant, foreign.org) } })).status, 404);
    await error(await post(f, 'signed-report', await asset(f, true), applicantCookie(foreign.applicant, foreign.org)), 'MEETING_NOT_FOUND', 404);
    const own = await fetch(`${base}/api/meetings/${f.id}`, { headers: { Cookie: applicantCookie(f.applicant, f.org) } });
    assert.equal(own.status, 200); assert.equal((await own.json() as { crDocumentUrl: string }).crDocumentUrl, prepared.fileUrl);
    for (const disposition of ['inline', 'attachment']) {
      const grant = await fetch(`${base}${prepared.fileUrl}/access`, { method: 'POST', headers: { Cookie: applicantCookie(f.applicant, f.org), 'Content-Type': 'application/json' }, body: JSON.stringify({ disposition }) });
      assert.equal(grant.status, 200);
      const address = (await grant.json() as { url: string }).url;
      const content = await fetch(`${base}${address}`);
      assert.equal(content.status, 200);
    }
    assert.equal((await fetch(`${base}${prepared.fileUrl}/access`, { method: 'POST', headers: { Cookie: applicantCookie(foreign.applicant, foreign.org), 'Content-Type': 'application/json' }, body: JSON.stringify({ disposition: 'inline' }) })).status, 404);
    const returned = await asset(f, true); assert.equal((await post(f, 'signed-report', returned, applicantCookie(f.applicant, f.org))).status, 200);
    await assert.rejects(meeting.attachMeetingReport(f.id, f.user, await asset(f)), /MEETING_REPORT_FROZEN_SIGNED/);
    assert.equal((await post(f, 'final-report', final, staffCookie(f.user, 'dn_agent'))).status, 403);
    const results = await Promise.all([post(f, 'final-report', final), post(f, 'final-report', await asset(f))]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const finalAudit = await one("SELECT a.request_id,p.request_id AS expected_request_id FROM audit_logs a JOIN phases p ON p.id=$2 WHERE a.action='FORMAL_REPORT_FINALIZED' AND a.entity_id=$1", [f.id, f.phase]);
    assert.equal(finalAudit.request_id, finalAudit.expected_request_id);
    const versions = (await pool.query("SELECT * FROM document_versions WHERE owner_id=$1 AND owner_type IN ('meeting_report','meeting_report_signed','orientation_report_final') ORDER BY id", [f.id])).rows;
    assert.equal(versions.length, 3); assert.equal(new Set(versions.map(v => v.file_url)).size, 3);
    assert.ok(versions.every(v => v.is_current && !v.trashed_at));
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [f.phase]);
    await error(await post(f, 'final-report', await asset(f)), 'FORMAL_PHASE_NOT_OPEN');
    await assert.rejects(signed.submitSignedMeetingReport(f.id, f.applicant, returned), /FORMAL_PHASE_NOT_OPEN/);
  });
  it('rejects prepared upload and finalization before the Formal meeting is held', async () => {
    const f = await fixture('scheduled');
    await assert.rejects(meeting.attachMeetingReport(f.id, f.user, await asset(f)), /MEETING_NOT_HELD/);
    await error(await post(f, 'final-report', await asset(f)), 'FORMAL_MEETING_NOT_HELD');
  });
  it('closed M4 exposes read-only signed-return controls before an applicant return exists', async () => {
    const f = await fixture();
    await meeting.attachMeetingReport(f.id, f.user, await asset(f));
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [f.phase]);
    const response = await fetch(`${base}/api/meetings/${f.id}`, { headers: { Cookie: applicantCookie(f.applicant, f.org) } });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { canSubmitSignedReport: boolean }).canSubmitSignedReport, false);
  });
  it('rejects stale, trashed, orphaned and physically missing prepared evidence', async () => {
    for (const state of ['stale', 'trashed', 'orphaned', 'physical']) {
      const f = await fixture(), prepared = await asset(f);
      await meeting.attachMeetingReport(f.id, f.user, prepared);
      await signed.submitSignedMeetingReport(f.id, f.applicant, await asset(f, true));
      if (state === 'stale') await pool.query("UPDATE document_versions SET is_current=false WHERE owner_type='meeting_report' AND owner_id=$1", [f.id]);
      if (state === 'trashed') await pool.query("UPDATE document_versions SET trashed_at=now() WHERE owner_type='meeting_report' AND owner_id=$1", [f.id]);
      if (state === 'orphaned') await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [prepared.assetId]);
      if (state === 'physical') fs.rmSync(files[files.length - 2]);
      await error(await post(f, 'final-report', await asset(f)), 'MEETING_REPORT_MISSING');
    }
  });
});
