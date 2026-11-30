import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';

describe('INSPECTION-V2C2 first invoice gate (HTTP + PostgreSQL)', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool, server: Server, base: string, root: string;
  let closeDb: () => Promise<void>;
  let staffCookie: (id: number, role: string) => string;
  let applicantCookie: (id: number) => string;
  const tag = `fi${Date.now().toString(36)}${process.pid}`;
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


  const invoice = async (d: Awaited<ReturnType<typeof dossier>>, id?: number) => post(`/api/site-inspection/phases/${d.phase}/invoice`, staffCookie(d.actor, 's5_agent'), { uploadAssetId: id ?? await asset(d.actor) });
  const plan = async (d: Awaited<ReturnType<typeof dossier>>) => {
    const response = await upload(d, data(d.inspector, await asset(d.actor)));
    assert.equal(response.status, 201, await response.clone().text());
    return await response.json() as { planId: number; documentVersionId: number };
  };
  const confirm = async (d: Awaited<ReturnType<typeof dossier>>, p: { planId: number; documentVersionId: number }) => {
    const response = await post(`/api/site-inspection/audit-plans/${p.planId}/confirm`, applicantCookie(d.applicant), { expectedDocumentVersionId: p.documentVersionId });
    assert.equal(response.status, 200, await response.clone().text());
  };
  const queueItem = async (phase: number) => {
    const finance = await import('../../payments/finance-queue.js');
    return (await finance.getFinanceQueue()).items.find(item => item.phaseId === phase);
  };
  const attachment = async (d: Awaited<ReturnType<typeof dossier>>, id: number) => {
    const uploads = await import('../../uploads/upload-attachment.js');
    return uploads.prepareUploadAttachment(id, { kind: 'staff', userId: d.actor });
  };

  it('no plan, pending and revision block HTTP and shared mutation before all file/payment writes', async () => {
    const shared = await import('../../payments/payment-documents.js');
    for (const state of ['none', 'pending', 'revision']) {
      const d = await dossier();
      if (state !== 'none') {
        const p = await plan(d);
        if (state === 'revision') {
          const revision = await post(`/api/site-inspection/audit-plans/${p.planId}/request-revision`, applicantCookie(d.applicant), { expectedDocumentVersionId: p.documentVersionId, applicantComment: 'Change date' });
          assert.equal(revision.status, 200);
        }
      }
      const before = await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]);
      const id = await asset(d.actor);
      const response = await invoice(d, id);
      assert.equal(response.status, 409, await response.clone().text());
      await assert.rejects(shared.attachPaymentInvoice(d.phase, 'M6', await attachment(d, id), d.actor), /AUDIT_PLAN_(REQUIRED|CONFIRMATION_REQUIRED)/);
      assert.deepEqual(await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]), before);
      assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [id])).linked_owner_id, null);
      assert.equal(Number((await one('SELECT count(*) FROM document_versions WHERE file_url=$1', [`/api/files/${id}`])).count), 0);
      assert.equal(await queueItem(d.phase), undefined);
    }
  });

  it('current confirmation enables queue with confirmation aging and binds invoice audit', async () => {
    const d = await dossier(), p = await plan(d);
    await pool.query("UPDATE phases SET opened_at=now()-interval '30 days' WHERE id=$1", [d.phase]);
    await confirm(d, p);
    const current = await one("SELECT *,responded_at AT TIME ZONE 'UTC' AS response_utc FROM inspection_audit_plans WHERE id=$1", [p.planId]);
    const item = await queueItem(d.phase);
    assert.equal(item?.bucket, 'invoice_to_send');
    assert.equal(item?.stepSince, current.response_utc.toISOString());
    assert.equal(item?.urgency, 'normal');
    const response = await invoice(d);
    assert.equal(response.status, 200, await response.clone().text());
    const payment = await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]);
    const audit = await one("SELECT details FROM audit_logs WHERE action='INVOICE_UPLOADED' AND entity_id=$1 ORDER BY id DESC LIMIT 1", [payment.id]);
    assert.equal(audit.details.planId, p.planId);
    assert.equal(audit.details.documentVersionId, p.documentVersionId);
    assert.equal(audit.details.versionNumber, 1);
    assert.equal(audit.details.respondedAt, current.response_utc.toISOString());
  });

  it('V2 pending invalidates V1 confirmation; V2 confirmation restores task', async () => {
    const d = await dossier(), p = await plan(d);
    await confirm(d, p);
    assert.equal((await queueItem(d.phase))?.bucket, 'invoice_to_send');
    const response = await upload(d, data(d.inspector, await asset(d.actor), p.planId));
    assert.equal(response.status, 201, await response.clone().text());
    const p2 = await response.json() as { planId: number; documentVersionId: number };
    assert.equal(await queueItem(d.phase), undefined);
    assert.equal((await invoice(d)).status, 409);
    await confirm(d, p2);
    assert.equal((await queueItem(d.phase))?.bucket, 'invoice_to_send');
    assert.equal((await invoice(d)).status, 200);
  });

  it('broken physical file, response ownership and linked visit integrity block confirmed first invoices', async () => {
    for (const corrupt of ['file', 'owner', 'visit', 'document', 'asset', 'phase', 'dossier', 'M7']) {
      const d = await dossier(), p = await plan(d);
      await confirm(d, p);
      if (corrupt === 'file') {
        const row = await one('SELECT a.storage_key FROM upload_assets a JOIN document_versions v ON a.file_url=v.file_url WHERE v.id=$1', [p.documentVersionId]);
        await fs.writeFile(path.join(root, row.storage_key), 'not a PDF');
      }
      if (corrupt === 'owner') await pool.query('UPDATE inspection_audit_plans SET responded_by_applicant_id=$2 WHERE id=$1', [p.planId, (await dossier()).applicant]);
      if (corrupt === 'visit') await pool.query("UPDATE meetings SET location='Different' WHERE id=(SELECT site_visit_id FROM inspection_audit_plans WHERE id=$1)", [p.planId]);
      if (corrupt === 'document') await pool.query('UPDATE document_versions SET trashed_at=now() WHERE id=$1', [p.documentVersionId]);
      if (corrupt === 'asset') await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE file_url=(SELECT file_url FROM document_versions WHERE id=$1)', [p.documentVersionId]);
      if (corrupt === 'phase') await pool.query("UPDATE phases SET status='closed' WHERE id=$1", [d.phase]);
      if (corrupt === 'dossier') await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1", [d.request]);
      if (corrupt === 'M7') await pool.query("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7')", [d.request]);
      const before = await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]);
      const response = await invoice(d);
      assert.equal(response.status, 409, `${corrupt}: ${await response.clone().text()}`);
      assert.deepEqual(await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]), before);
      assert.equal(await queueItem(d.phase), undefined);
    }
  });

  it('historical invoice without plan retains replacement, proof replacement, request_new_proof and validation', async () => {
    const d = await dossier();
    await pool.query("UPDATE payments SET status='awaiting_proof',invoice_file_url='/uploads/historical.pdf',invoice_uploaded_at=NULL WHERE phase_id=$1", [d.phase]);
    assert.equal((await invoice(d)).status, 200);
    const shared = await import('../../payments/payment-documents.js');
    const service = await import('../site-inspection.service.js');
    for (let i = 0; i < 2; i++) {
      await shared.attachPaymentProof(d.phase, d.request, d.applicant, 'M6', await attachment(d, await asset(d.actor)));
    }
    await service.rejectPayment(d.phase, d.actor, 'request_new_proof', 'More readable proof');
    assert.equal((await one('SELECT status FROM payments WHERE phase_id=$1', [d.phase])).status, 'awaiting_proof');
    await shared.attachPaymentProof(d.phase, d.request, d.applicant, 'M6', await attachment(d, await asset(d.actor)));
    // Invoice replacement invalidates that proof, still without requiring an audit plan.
    assert.equal((await invoice(d)).status, 200);
    assert.equal((await one('SELECT proof_file_url FROM payments WHERE phase_id=$1', [d.phase])).proof_file_url, null);
    await shared.attachPaymentProof(d.phase, d.request, d.applicant, 'M6', await attachment(d, await asset(d.actor)));
    await service.validatePayment(d.phase, d.actor);
    assert.equal((await invoice(d)).status, 409);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_audit_plans WHERE phase_id=$1', [d.phase])).count), 0);
    const rejected = await dossier();
    await pool.query("UPDATE payments SET status='pending_validation',invoice_file_url='/uploads/historical.pdf',invoice_uploaded_at=now(),proof_file_url='/uploads/proof.pdf',proof_uploaded_at=now() WHERE phase_id=$1", [rejected.phase]);
    await service.rejectPayment(rejected.phase, rejected.actor, 'reject_dossier', 'Invalid payment reference');
    assert.equal((await one('SELECT rejection_reason FROM payments WHERE phase_id=$1', [rejected.phase])).rejection_reason, 'Invalid payment reference');
    assert.equal((await invoice(rejected)).status, 409);
  });

  it('inconsistent persisted invoice status cannot bypass the first-issuance guard', async () => {
    for (const state of ['awaiting_invoice', 'awaiting_proof', 'pending_validation']) {
      const d = await dossier('open', state);
      if (state === 'awaiting_invoice') await pool.query("UPDATE payments SET invoice_file_url='/uploads/ghost.pdf' WHERE phase_id=$1", [d.phase]);
      const before = await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]);
      const response = await invoice(d);
      assert.equal(response.status, 409, await response.clone().text());
      assert.deepEqual(await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]), before);
    }
  });

  it('V2 upload and first invoice serialize on the payment root without stale issuance or deadlock', async () => {
    const d = await dossier(), p = await plan(d);
    await confirm(d, p);
    const invoiceAsset = await asset(d.actor), nextAsset = await asset(d.actor);
    const lock = await pool.connect();
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM payments WHERE phase_id=$1 FOR UPDATE', [d.phase]);
    const issuance = invoice(d, invoiceAsset);
    const transmission = upload(d, data(d.inspector, nextAsset, p.planId));
    try {
      const deadline = Date.now() + 10000;
      for (;;) {
        const waiting = await one("SELECT count(*)::integer AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%payments%'");
        if (waiting.n >= 2) break;
        assert.ok(Date.now() < deadline, 'both independent commands must reach their payment lock barrier');
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      await lock.query('COMMIT');
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
    }
    const [issued, uploaded] = await Promise.all([issuance, transmission]);
    assert.deepEqual([issued.status, uploaded.status].sort(), issued.status === 200 ? [200, 409] : [201, 409]);
    const payment = await one('SELECT * FROM payments WHERE phase_id=$1', [d.phase]);
    const current = await one('SELECT * FROM inspection_audit_plans WHERE phase_id=$1 AND superseded_at IS NULL', [d.phase]);
    if (issued.status === 200) {
      assert.equal(current.id, p.planId);
      assert.equal(payment.status, 'awaiting_proof');
    } else {
      assert.notEqual(current.id, p.planId);
      assert.equal(current.applicant_status, 'pending_response');
      assert.equal(payment.status, 'awaiting_invoice');
      assert.equal(payment.invoice_file_url, null);
      assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1', [invoiceAsset])).linked_owner_id, null);
    }
  });
});
