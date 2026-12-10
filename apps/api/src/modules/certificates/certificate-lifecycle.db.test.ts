/** INSPECTION-V2H-H1 - M7 certificate lifecycle hardening on real PostgreSQL:
 *  lock order, generation freeze, field/print serialisation, exact replay,
 *  one notification, atomic collection, applicant projection and the
 *  DN-only certificate files. Skipped without DATABASE_URL. Races use row
 *  locks held by a separate session as barriers (no sleep-based proof). */
import { after, before, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

process.env.JWT_SECRET ??= 'certificate-h1-db-test-secret';
process.env.JWT_REFRESH_SECRET ??= 'certificate-h1-db-test-refresh-secret';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = DATABASE_URL ? false : 'DATABASE_URL not set (needs a migrated, disposable database)';

const STAFF_ONLY_KEYS = ['id', 'reference', 'certificateType', 'typeOverriddenBy', 'createdAt', 'printedAt', 'signedAt', 'signedFileUrl', 'currentDocumentUrl', 'archivedAt', 'approvalReferenceNumber', 'authoritativeApprovalNumber', 'effectiveApprovalNumber', 'approvalNumberMismatch', 'expiresAt', 'initialIssueDate', 'currentIssueDate', 'dgFullNameOverride', 'scopeDetails', 'daysToDeliver', 'daysToCollect'];

describe('INSPECTION-V2H-H1 M7 certificate lifecycle (real PostgreSQL)', { skip }, () => {
  let pool: pg.Pool;
  let closeAppPool: () => Promise<void>;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let cert: Record<string, any>;
  let fileGrant: Record<string, any>;
  let jwt: Record<string, any>;
  let puppeteer: any;
  let deliverables: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let server: Server;
  let baseUrl = '';
  let uploadsRoot = '';
  const cookies = { staff: '', applicant: '' };
  const tag = Date.now().toString(36);
  let n = 0;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    const dbModule = await import('../../shared/db/index.js');
    cert = await import('./certificates.service.js');
    deliverables = await import('./deliverables/m7-deliverables.service.js');
    fileGrant = await import('../files/file-grant.js');
    puppeteer = (await import('puppeteer')).default;
    uploadsRoot = (await import('../../shared/uploads-root.js')).UPLOADS_ROOT;
    closeAppPool = () => dbModule.db.$client.end();
    await pool.query(`CREATE OR REPLACE FUNCTION h1_forced_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'H1 forced failure'; END $$`);

    const [{ default: express }, { default: cookieParser }, certificatesRoute, filesRoute, jwtModule, guards] = await Promise.all([
      import('express'),
      import('cookie-parser'),
      import('./certificates.route.js'),
      import('../files/files.route.js'),
      import('../../shared/utils/jwt.js'),
      import('../../shared/guards/auth.middleware.js'),
    ]);
    jwt = jwtModule;
    cookies.staff = guards.ACCESS_TOKEN_COOKIE;
    cookies.applicant = guards.APPLICANT_ACCESS_TOKEN_COOKIE;
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/certificates', certificatesRoute.default);
    app.use('/api/files', filesRoute.default);
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(path.join(uploadsRoot, 'certificate-h1-test'), { recursive: true, force: true });
    await pool.query('DROP FUNCTION IF EXISTS h1_forced_failure() CASCADE');
    await pool.end();
    await closeAppPool();
  });

  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];

  /** An open dossier at M7, payment validated, certificate at `status`. */
  async function dossier(status = 'in_preparation', roles: string[] = ['dn_agent']) {
    const k = `${tag}${++n}`;
    const user = (await one(`INSERT INTO users (employee_code, full_name, email) VALUES ($1, 'Agent H1', $2) RETURNING id`, [`H1${k}`, `h1-${k}@t.local`])).id;
    for (const role of roles) await pool.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [user, role]);
    const org = (await one(`INSERT INTO organisations (name, normalized_name, legal_address) VALUES ($1, $1, 'Libreville') RETURNING id`, [`OMA H1 ${k}`])).id;
    const applicant = (await one(`INSERT INTO applicants (organisation_id, full_name, email, password_hash) VALUES ($1, 'P', $2, 'x') RETURNING id`, [org, `h1p-${k}@t.local`])).id;
    const request = (await one(
      `INSERT INTO requests (reference, applicant_id, organisation_id, request_type, status) VALUES ($1, $2, $3, 'issuance', 'in_progress') RETURNING id`,
      [`DEM-H1-${k}`, applicant, org]
    )).id;
    const phase = (await one(`INSERT INTO phases (request_id, phase_code) VALUES ($1, 'M7') RETURNING id`, [request])).id;
    const payment = (await one(`INSERT INTO payments (phase_id, status, invoice_file_url, proof_file_url, validated_at) VALUES ($1, 'validated', 'i', 'p', now()) RETURNING id`, [phase])).id;
    const certificate = (await one(
      `INSERT INTO certificates (request_id, reference, certificate_type, status, approval_reference_number) VALUES ($1, $2, 'agreement', $3, 'APP-OLD') RETURNING id`,
      [request, `CERT-H1-${k}`, status]
    )).id;
    return { k, user, applicant, org, request, phase, payment, certificate };
  }

  /** A real upload asset, optionally written to disk. */
  async function asset(userId: number, onDisk = false): Promise<PreparedAttachment> {
    const storageKey = `certificate-h1-test/${tag}-${++n}.pdf`;
    if (onDisk) {
      const full = path.join(uploadsRoot, storageKey);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '%PDF-1.4 h1');
    }
    const { id } = await one(
      `INSERT INTO upload_assets (file_url, storage_key, original_name, mime_type, size_bytes, uploaded_by_user_id, uploaded_from_app)
       VALUES ('pending', $1, 'certificat-signe.pdf', 'application/pdf', 11, $2, 'admin') RETURNING id`,
      [storageKey, userId]
    );
    const fileUrl = `/api/files/${id}`;
    await pool.query('UPDATE upload_assets SET file_url = $1 WHERE id = $2', [fileUrl, id]);
    return { assetId: id, fileUrl, mimeType: 'application/pdf', originalName: 'certificat-signe.pdf', sizeBytes: 11, uploadedByUserId: userId, actor: { kind: 'staff', userId } } as PreparedAttachment;
  }

  const audits = async (action: string, entityId: number, status?: string) =>
    (await one(
      `SELECT count(*)::int AS c FROM audit_logs WHERE action = $1 AND entity_id = $2 AND module = 'M7' ${status ? `AND details->>'status' = '${status}'` : ''}`,
      [action, entityId]
    )).c as number;
  const readyRows = async (request: number) =>
    (await one(`SELECT count(*)::int AS c FROM notifications WHERE request_id = $1 AND event_type = 'CERTIFICATE_READY'`, [request])).c as number;
  const state = async (d: { certificate: number; phase: number; request: number }) => one(
    `SELECT c.status::text AS certificate, c.collected_at, p.status::text AS phase, p.closed_at, r.status::text AS request
       FROM certificates c JOIN phases p ON p.id = $2 JOIN requests r ON r.id = $3 WHERE c.id = $1`,
    [d.certificate, d.phase, d.request]
  );

  /** Holds `lockSql` in its own session; `waiters` resolves once `count`
   *  sessions wait in this barrier's own lock chain (blocked by it, or by a
   *  session already queued behind it) - never sessions of other tests. */
  async function barrier(lockSql: string, params: unknown[]) {
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query(lockSql, params);
    const barrierPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    let open = true;
    const end = async (commit: boolean) => {
      if (!open) return;
      open = false;
      await client.query(commit ? 'COMMIT' : 'ROLLBACK');
      client.release();
    };
    return {
      async waiters(count: number) {
        const deadline = Date.now() + 5000;
        for (;;) {
          const { c } = await one(`WITH RECURSIVE chain(pid) AS (SELECT $1::int UNION SELECT a.pid FROM pg_stat_activity a JOIN chain ON chain.pid = ANY(pg_blocking_pids(a.pid))) SELECT (count(*) - 1)::int AS c FROM chain`, [barrierPid]);
          if (c >= count) return;
          if (Date.now() > deadline) {
            // Fail fast without leaving the barrier's lock behind.
            await end(false);
            throw new Error(`expected ${count} blocked session(s), saw ${c}`);
          }
          await new Promise((resolve) => setImmediate(resolve));
        }
      },
      release: (commit = true) => end(commit),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const settle = (promise: Promise<any>) => promise.then((value) => ({ value, error: null as Error | null }), (error: Error) => ({ value: null, error }));

  async function http(method: 'GET' | 'POST', url: string, as: { userId: number; roles: string[] } | { applicantId: number }) {
    const cookie = 'roles' in as
      ? `${cookies.staff}=${jwt.signAccessToken({ kind: 'staff', userId: as.userId, employeeCode: `E${as.userId}`, roles: as.roles })}`
      : `${cookies.applicant}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: as.applicantId, organisationId: 1, email: 'x@test.local' })}`;
    const response = await fetch(`${baseUrl}${url}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
    const text = await response.text();
    let json: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { json = JSON.parse(text); } catch { json = null; }
    return { status: response.status, json };
  }

  function mockPuppeteer(t: TestContext, onPdf: () => Promise<void> = async () => undefined) {
    let launches = 0;
    t.mock.method(puppeteer, 'launch', async () => {
      launches += 1;
      return {
        newPage: async () => ({ setContent: async () => undefined, evaluate: async () => undefined, pdf: async () => { await onPdf(); return Buffer.from('%PDF-1.4\nh1'); } }),
        close: async () => undefined,
      } as never;
    });
    return { launches: () => launches };
  }

  /** ANO-09 - the invitation needs the pre-closure delivery readiness: the
   *  signed scan current and intact, every required letter finalized (no
   *  closure courrier). Quality Manual and capability list integrated. */
  async function deliveryReady(d: { user: number; request: number; phase: number; certificate: number }) {
    const dn = { userId: d.user, roles: ['dn_supervisor'] };
    const scan = await asset(d.user, true);
    await pool.query(`UPDATE upload_assets SET linked_owner_type = 'certificate_document', linked_owner_id = $2, linked_at = now() WHERE id = $1`, [scan.assetId, d.certificate]);
    await pool.query(`INSERT INTO document_versions (owner_type, owner_id, file_url, mime_type, uploaded_by, is_current) VALUES ('certificate_document', $1, $2, 'application/pdf', $3, true)`, [d.certificate, scan.fileUrl, d.user]);
    await pool.query('UPDATE certificates SET signed_file_url = $2 WHERE id = $1', [d.certificate, scan.fileUrl]);
    await deliverables.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré au MPM' }, dn);
    await deliverables.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée au MPM' }, dn);
    for (const type of ['responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance']) {
      await deliverables.uploadM7Deliverable(d.request, type, (await asset(d.user, true)).assetId, dn);
      await deliverables.finalizeM7Deliverable(d.request, type, dn);
    }
  }

  const currentDocument = async (certificate: number) =>
    (await one(`SELECT file_url FROM document_versions WHERE owner_type = 'certificate_document' AND owner_id = $1 AND is_current`, [certificate]))?.file_url ?? null;

  async function removeGenerated(certificate: number) {
    const { rows } = await pool.query(`SELECT storage_key FROM upload_assets WHERE linked_owner_type = 'certificate_document' AND linked_owner_id = $1 AND storage_key LIKE 'generated/%'`, [certificate]);
    for (const row of rows) fs.rmSync(path.join(uploadsRoot, row.storage_key), { force: true });
  }

  // ── generation freeze ─────────────────────────────────────────────────

  it('generation is allowed (and repeatable) in preparation, refused from printed onwards without rendering', async (t) => {
    const mock = mockPuppeteer(t);
    const d = await dossier();
    try {
      const first = await cert.generateCertificateDocument(d.certificate, d.user);
      const second = await cert.generateCertificateDocument(d.certificate, d.user);
      assert.notEqual(first.fileUrl, second.fileUrl);
      assert.equal(await currentDocument(d.certificate), second.fileUrl);
      assert.equal(mock.launches(), 2);
      for (const status of ['printed', 'signed', 'archived', 'notified', 'collected']) {
        await pool.query(`UPDATE certificates SET status = $2 WHERE id = $1`, [d.certificate, status]);
        await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'CERTIFICATE_GENERATION_FROZEN' }, status);
      }
      assert.equal(mock.launches(), 2, 'no render once frozen');
      assert.equal(await currentDocument(d.certificate), second.fileUrl);
    } finally {
      await removeGenerated(d.certificate);
    }
  });

  it('after the signed scan, generation is refused and the scan stays the current document', async (t) => {
    mockPuppeteer(t);
    const d = await dossier('printed');
    const scan = await asset(d.user);
    await cert.markSigned(d.certificate, d.user, scan);
    await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'CERTIFICATE_GENERATION_FROZEN' });
    assert.equal(await currentDocument(d.certificate), scan.fileUrl);
    assert.equal((await one('SELECT signed_file_url FROM certificates WHERE id = $1', [d.certificate])).signed_file_url, scan.fileUrl);
  });

  it('a print committed while the PDF renders: the PDF is not committed and its file is removed', async (t) => {
    const d = await dossier();
    mockPuppeteer(t, async () => { await cert.markPrinted(d.certificate, d.user); });
    const filesBefore = fs.existsSync(path.join(uploadsRoot, 'generated', 'certificates')) ? fs.readdirSync(path.join(uploadsRoot, 'generated', 'certificates')).length : 0;
    await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'CERTIFICATE_GENERATION_FROZEN' });
    assert.equal(await currentDocument(d.certificate), null);
    assert.equal((await one(`SELECT count(*)::int AS c FROM upload_assets WHERE linked_owner_type = 'certificate_document' AND linked_owner_id = $1`, [d.certificate])).c, 0);
    const filesAfter = fs.existsSync(path.join(uploadsRoot, 'generated', 'certificates')) ? fs.readdirSync(path.join(uploadsRoot, 'generated', 'certificates')).length : 0;
    assert.equal(filesAfter, filesBefore, 'rendered file cleaned up');
  });

  it('fields changed while the PDF renders: the stale PDF is not committed', async (t) => {
    const d = await dossier();
    mockPuppeteer(t, async () => { await cert.updateCertificateFields(d.certificate, d.user, { approvalReferenceNumber: 'APP-NEW' }); });
    await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'CERTIFICATE_CHANGED_DURING_GENERATION' });
    assert.equal(await currentDocument(d.certificate), null);
  });

  it('organisation identity changed while the PDF renders: the stale PDF is not committed', async (t) => {
    const d = await dossier();
    mockPuppeteer(t, async () => { await pool.query("UPDATE organisations SET legal_address = 'Port-Gentil' WHERE id = $1", [d.org]); });
    await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'CERTIFICATE_CHANGED_DURING_GENERATION' });
    assert.equal(await currentDocument(d.certificate), null);
  });

  // ── field / type freeze against markPrinted (barrier on the M7 row) ───

  for (const [label, edit, check] of [
    ['fields', (d: { certificate: number; user: number }) => cert.updateCertificateFields(d.certificate, d.user, { approvalReferenceNumber: 'APP-NEW' }), 'approval_reference_number'],
    ['type', (d: { certificate: number; user: number }) => cert.overrideCertificateType(d.certificate, d.user, 'recognition'), 'certificate_type'],
  ] as const) {
    it(`${label} edit queued before print: edit applies, print sees it`, async () => {
      const d = await dossier();
      const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
      const editing = settle(edit(d));
      await gate.waiters(1);
      const printing = settle(cert.markPrinted(d.certificate, d.user));
      await gate.waiters(2);
      await gate.release();
      const [e, p] = await Promise.all([editing, printing]);
      assert.equal(e.error, null);
      assert.equal(p.error, null);
      const row = await one(`SELECT status::text, ${check}::text AS v FROM certificates WHERE id = $1`, [d.certificate]);
      assert.deepEqual([row.status, row.v], ['printed', label === 'fields' ? 'APP-NEW' : 'recognition']);
    });

    it(`print queued before ${label} edit: edit refused, nothing changed after print`, async () => {
      const d = await dossier();
      const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
      const printing = settle(cert.markPrinted(d.certificate, d.user));
      await gate.waiters(1);
      const editing = settle(edit(d));
      await gate.waiters(2);
      await gate.release();
      const [p, e] = await Promise.all([printing, editing]);
      assert.equal(p.error, null);
      assert.equal(e.error?.message, 'CERTIFICATE_NOT_EDITABLE');
      const row = await one(`SELECT status::text, ${check}::text AS v FROM certificates WHERE id = $1`, [d.certificate]);
      assert.deepEqual([row.status, row.v], ['printed', label === 'fields' ? 'APP-OLD' : 'agreement']);
    });
  }

  // ── transitions and exact replay ──────────────────────────────────────

  it('one step at a time; exact replay writes nothing; jumps and steps back are refused', async () => {
    const d = await dossier();
    await assert.rejects(cert.markArchived(d.certificate, d.user), { message: 'INVALID_STATUS_TRANSITION' });
    await assert.rejects(cert.notifyApplicant(d.certificate, d.user), { message: 'INVALID_STATUS_TRANSITION' });
    await assert.rejects(cert.markCollected(d.certificate, d.user), { message: 'INVALID_STATUS_TRANSITION' });
    const printed = await cert.markPrinted(d.certificate, d.user);
    const again = await cert.markPrinted(d.certificate, d.user);
    assert.equal(again.printedAt.getTime(), printed.printedAt.getTime());
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'printed'), 1);
    const scan = await asset(d.user);
    await cert.markSigned(d.certificate, d.user, scan);
    await cert.markSigned(d.certificate, d.user, scan);
    assert.equal(await audits('CERTIFICATE_SIGNED_RETURN_REGISTERED', d.certificate), 1);
    await assert.rejects(cert.markSigned(d.certificate, d.user, await asset(d.user)), { message: 'INVALID_STATUS_TRANSITION' });
    await assert.rejects(cert.markPrinted(d.certificate, d.user), { message: 'INVALID_STATUS_TRANSITION' });
    const [a1, a2] = await Promise.all([cert.markArchived(d.certificate, d.user), cert.markArchived(d.certificate, d.user)]);
    assert.equal(a1.archivedAt.getTime(), a2.archivedAt.getTime());
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'archived'), 1);
  });

  it('two concurrent notifications: one transition, one CERTIFICATE_READY row, one audit', async () => {
    const d = await dossier('archived');
    // ANO-09 - refused on the delivery readiness (no signed scan yet), not on a courrier.
    await assert.rejects(cert.notifyApplicant(d.certificate, d.user), { message: 'M7_CERTIFICATE_SCAN_INVALID' });
    await deliveryReady(d);
    assert.equal((await one('SELECT count(*)::int AS c FROM phase_closure_circuits WHERE phase_id = $1', [d.phase])).c, 0, 'no courrier involved');
    const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
    const both = Promise.all([settle(cert.notifyApplicant(d.certificate, d.user)), settle(cert.notifyApplicant(d.certificate, d.user))]);
    await gate.waiters(2);
    await gate.release();
    const results = await both;
    assert.deepEqual(results.map((r) => r.error), [null, null]);
    assert.equal(results[0].value.notifiedAt.getTime(), results[1].value.notifiedAt.getTime());
    await cert.notifyApplicant(d.certificate, d.user);
    assert.equal(await readyRows(d.request), 1);
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'notified'), 1);
  });

  // ── collection ────────────────────────────────────────────────────────

  it('ANO-09 collection: the certificate is collected, M7 stays open and the dossier active; one audit; exact replay', async () => {
    const d = await dossier('notified');
    const view = await cert.markCollected(d.certificate, d.user);
    assert.equal(view.status, 'collected');
    const s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.closed_at, s.request], ['collected', 'open', null, 'in_progress']);
    assert.ok(s.collected_at instanceof Date);
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'collected'), 1);
    assert.equal(await audits('PHASE_CLOSED', d.phase), 0, 'the handover never closes M7');
    assert.equal(await audits('REQUEST_COMPLETED', d.request), 0, 'nor completes the dossier');
    const replay = await cert.markCollected(d.certificate, d.user);
    assert.equal(replay.collectedAt.getTime(), view.collectedAt.getTime());
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'collected'), 1);
    const again = await state(d);
    assert.deepEqual([again.phase, again.closed_at, again.request], ['open', null, 'in_progress']);
  });

  it('two concurrent collections: one collection audit, no completion', async () => {
    const d = await dossier('notified');
    const gate = await barrier('SELECT id FROM requests WHERE id = $1 FOR UPDATE', [d.request]);
    const both = Promise.all([settle(cert.markCollected(d.certificate, d.user)), settle(cert.markCollected(d.certificate, d.user))]);
    await gate.waiters(2);
    await gate.release();
    const results = await both;
    assert.deepEqual(results.map((r) => r.error), [null, null]);
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'collected'), 1);
    assert.equal(await audits('PHASE_CLOSED', d.phase), 0);
    assert.equal(await audits('REQUEST_COMPLETED', d.request), 0);
    assert.deepEqual([(await state(d)).phase, (await state(d)).request], ['open', 'in_progress']);
  });

  for (const [where, trigger] of [
    ['certificate update', (d: Awaited<ReturnType<typeof dossier>>) => `AFTER UPDATE ON certificates FOR EACH ROW WHEN (NEW.id = ${d.certificate} AND NEW.status = 'collected')`],
    ['collection audit', (d: Awaited<ReturnType<typeof dossier>>) => `AFTER INSERT ON audit_logs FOR EACH ROW WHEN (NEW.action = 'CERTIFICATE_STATUS_CHANGED' AND NEW.entity_id = ${d.certificate})`],
  ] as const) {
    it(`a failure at the ${where} rolls the whole collection back`, async () => {
      const d = await dossier('notified');
      const name = `h1_fail_${d.k}`;
      const table = /ON (\w+)/.exec(trigger(d))![1];
      await pool.query(`CREATE TRIGGER ${name} ${trigger(d)} EXECUTE FUNCTION h1_forced_failure()`);
      try {
        await assert.rejects(cert.markCollected(d.certificate, d.user), (error: Error & { cause?: Error }) => /H1 forced failure/.test(`${error.message} ${error.cause?.message ?? ''}`));
      } finally {
        await pool.query(`DROP TRIGGER ${name} ON ${table}`);
      }
      const s = await state(d);
      assert.deepEqual([s.certificate, s.collected_at, s.phase, s.closed_at, s.request], ['notified', null, 'open', null, 'in_progress']);
      assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', d.certificate, 'collected'), 0);
      assert.equal(await audits('PHASE_CLOSED', d.phase), 0);
      assert.equal(await audits('REQUEST_COMPLETED', d.request), 0);
      await cert.markCollected(d.certificate, d.user);
      const retried = await state(d);
      assert.deepEqual([retried.certificate, retried.phase, retried.request], ['collected', 'open', 'in_progress']);
    });
  }

  it('an incoherent collected certificate is reported, never repaired', async () => {
    const noDate = await dossier('collected');
    await assert.rejects(cert.markCollected(noDate.certificate, noDate.user), { message: 'CERTIFICATE_COLLECTION_INCONSISTENT' }, 'no collectedAt');
    const d = await dossier('collected');
    await pool.query('UPDATE certificates SET collected_at = now() WHERE id = $1', [d.certificate]);
    await pool.query(`UPDATE requests SET status = 'completed' WHERE id = $1`, [d.request]);
    await assert.rejects(cert.markCollected(d.certificate, d.user), { message: 'CERTIFICATE_COLLECTION_INCONSISTENT' }, 'completed dossier with M7 open');
    const s = await state(d);
    assert.deepEqual([s.phase, s.closed_at, s.request], ['open', null, 'completed']);
    assert.equal(await audits('PHASE_CLOSED', d.phase), 0);
  });

  it('a historical completed M7 is returned as is, with no new audit', async () => {
    const d = await dossier('collected');
    await pool.query(`UPDATE certificates SET collected_at = now() - interval '30 days' WHERE id = $1`, [d.certificate]);
    await pool.query(`UPDATE phases SET status = 'closed', closed_at = now() - interval '30 days' WHERE id = $1`, [d.phase]);
    await pool.query(`UPDATE requests SET status = 'completed' WHERE id = $1`, [d.request]);
    const before = await one('SELECT count(*)::int AS c FROM audit_logs WHERE request_id = $1', [d.request]);
    assert.equal((await cert.markCollected(d.certificate, d.user)).status, 'collected');
    assert.equal((await one('SELECT count(*)::int AS c FROM audit_logs WHERE request_id = $1', [d.request])).c, before.c);
  });

  it('collection against a dossier rejection committed first: refused, nothing written', async () => {
    const d = await dossier('notified');
    const gate = await barrier(`UPDATE requests SET status = 'rejected' WHERE id = $1`, [d.request]);
    const collecting = settle(cert.markCollected(d.certificate, d.user));
    await gate.waiters(1);
    await gate.release();
    assert.equal((await collecting).error?.message, 'DOSSIER_CLOSED');
    const s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.request], ['notified', 'open', 'rejected']);
  });

  it('collection first, then a Finance dossier rejection: serialized after the handover, which is kept', async () => {
    const d = await dossier('notified');
    // Not reachable in the product (the certificate exists only once the
    // payment is validated); forced here to exercise the lock order.
    await pool.query(`UPDATE payments SET status = 'pending_validation' WHERE id = $1`, [d.payment]);
    const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
    const collecting = settle(cert.markCollected(d.certificate, d.user));
    await gate.waiters(1);
    const rejecting = settle(cert.rejectPayment(d.phase, d.user, 'reject_dossier', 'Motif'));
    await gate.waiters(2);
    await gate.release();
    assert.equal((await collecting).error, null);
    // ANO-09 - the dossier is no longer completed on the handover: the
    // rejection runs after the committed collection and never undoes it.
    assert.equal((await rejecting).error, null);
    const s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.request], ['collected', 'open', 'rejected']);
    assert.ok(s.collected_at instanceof Date, 'the committed handover is kept');
    assert.equal(await audits('REQUEST_COMPLETED', d.request), 0);
  });

  it('M7 payment of a dossier with its certificate cannot be rejected (validated)', async () => {
    const d = await dossier('archived');
    await assert.rejects(cert.rejectPayment(d.phase, d.user, 'reject_dossier', 'Motif'), { message: 'PAYMENT_NOT_PENDING' });
    assert.equal((await state(d)).request, 'in_progress');
  });

  // ── applicant projection and certificate files ────────────────────────

  it('the applicant bundle carries only the Portal fields; staff keep the full view; a foreign applicant gets 404', async () => {
    const d = await dossier('printed');
    await cert.markSigned(d.certificate, d.user, await asset(d.user, true));
    const mine = await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: d.applicant });
    assert.equal(mine.status, 200);
    assert.deepEqual(Object.keys(mine.json.certificate).sort(), ['collectedAt', 'notifiedAt', 'status']);
    assert.equal(mine.json.certificate.status, 'signed');
    for (const key of STAFF_ONLY_KEYS) assert.equal(key in mine.json.certificate, false, key);
    const body = JSON.stringify(mine.json.certificate);
    for (const leak of ['/api/files/', 'CERT-H1', 'APP-OLD', String(d.user)]) assert.equal(body.includes(leak), false, leak);
    assert.equal(mine.json.payment.status, 'validated');
    const staff = await http('GET', `/api/certificates/by-request/${d.request}`, { userId: d.user, roles: ['dn_agent'] });
    assert.equal(staff.json.certificate.reference, `CERT-H1-${d.k}`);
    assert.ok(staff.json.certificate.signedFileUrl);
    const other = await dossier();
    assert.equal((await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: other.applicant })).status, 404);
  });

  it('certificate files: DN and SU read; S5, CI, Reception, Assistant DG and applicants do not; invoice stays readable by S5', async () => {
    const d = await dossier('printed');
    const scan = await asset(d.user, true);
    await cert.markSigned(d.certificate, d.user, scan);
    const invoice = await asset(d.user, true);
    await pool.query(`UPDATE upload_assets SET linked_owner_type = 'payment_invoice', linked_owner_id = $2, linked_at = now() WHERE id = $1`, [invoice.assetId, d.payment]);
    const staff = async (roles: string[]) => {
      const id = (await one(`INSERT INTO users (employee_code, full_name, email) VALUES ($1, 'Role', $2) RETURNING id`, [`H1R${tag}${++n}`, `h1r-${tag}${n}@t.local`])).id;
      for (const role of roles) await pool.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [id, role]);
      return { userId: id, roles };
    };
    const read = async (asId: number, as: Parameters<typeof http>[2]) => (await http('GET', `/api/files/${asId}`, as)).status;
    assert.equal(await read(scan.assetId, await staff(['dn_agent'])), 200);
    assert.equal(await read(scan.assetId, await staff(['dn_supervisor'])), 200);
    assert.equal(await read(scan.assetId, await staff(['SU'])), 200);
    for (const role of ['s5_agent', 'r3_agent', 'reception', 'assistant_dg']) {
      assert.equal(await read(scan.assetId, await staff([role])), 404, role);
    }
    assert.equal(await read(scan.assetId, { applicantId: d.applicant }), 404);
    assert.equal(await read(scan.assetId, { applicantId: (await dossier()).applicant }), 404);
    const s5 = await staff(['s5_agent']);
    assert.equal((await http('POST', `/api/files/${scan.assetId}/access`, s5)).status, 404);
    assert.equal(await read(invoice.assetId, s5), 200, 'Finance keeps the M7 invoice');
  });

  it('a certificate grant is revalidated on use: S5-held or role-removed grants open nothing', async () => {
    const d = await dossier('printed');
    const scan = await asset(d.user, true);
    await cert.markSigned(d.certificate, d.user, scan);
    const dn = { userId: d.user, roles: ['dn_agent'] };
    const access = await http('POST', `/api/files/${scan.assetId}/access`, dn);
    assert.equal(access.status, 200);
    assert.equal((await fetch(`${baseUrl}${access.json.url}`)).status, 200);
    await pool.query('DELETE FROM user_roles WHERE user_id = $1', [d.user]);
    assert.equal((await fetch(`${baseUrl}${access.json.url}`)).status, 403, 'role removed after issuance');
    const s5 = (await one(`INSERT INTO users (employee_code, full_name, email) VALUES ($1, 'S5', $2) RETURNING id`, [`H1S${tag}${++n}`, `h1s-${tag}${n}@t.local`])).id;
    await pool.query(`INSERT INTO user_roles (user_id, role) VALUES ($1, 's5_agent')`, [s5]);
    const { token } = fileGrant.createFileGrant({ assetId: scan.assetId, actor: { kind: 'staff', userId: s5, roles: ['s5_agent'] }, disposition: 'inline', secret: fileGrant.fileGrantSecret() });
    assert.equal((await fetch(`${baseUrl}/api/files/${scan.assetId}/content?grant=${encodeURIComponent(token)}`)).status, 403, 'grant issued under the old rule');
  });

  // ── ANO-05 - authoritative dossier approval number ───────────────────────

  /** The dossier's final team with its validated number; `stored` replaces
   *  the fixture's legacy certificate value (null = never entered). */
  async function withFinalTeam(d: { request: number; certificate: number; user: number }, approvalNumber: string, stored: string | null) {
    await pool.query(`INSERT INTO dossier_teams (request_id, approval_number, finalized_by, finalized_at) VALUES ($1, $2, $3, now())`, [d.request, approvalNumber, d.user]);
    await pool.query('UPDATE certificates SET approval_reference_number = $2 WHERE id = $1', [d.certificate, stored]);
  }
  const storedNumber = async (certificate: number) =>
    (await one('SELECT approval_reference_number AS v FROM certificates WHERE id = $1', [certificate])).v as string | null;
  async function patchFields(d: { certificate: number; user: number }, body: unknown) {
    const cookie = `${cookies.staff}=${jwt.signAccessToken({ kind: 'staff', userId: d.user, employeeCode: `E${d.user}`, roles: ['dn_agent'] })}`;
    const response = await fetch(`${baseUrl}/api/certificates/${d.certificate}/fields`, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, json: (await response.json()) as { message?: string; effectiveApprovalNumber?: string | null } };
  }
  /** Puppeteer stub capturing the data handed to renderCertificate. */
  function capturePuppeteer(t: TestContext) {
    const rendered: Array<{ approvalReferenceNumber: string }> = [];
    t.mock.method(puppeteer, 'launch', async () => ({
      newPage: async () => ({
        setContent: async () => undefined,
        evaluate: async (_fn: unknown, data: { approvalReferenceNumber: string }) => { rendered.push(data); },
        pdf: async () => Buffer.from('%PDF-1.4\nano05'),
      }),
      close: async () => undefined,
    }) as never);
    return rendered;
  }

  it('ANO-05: the finalized team number is exposed, effective and used exactly by the PDF', async (t) => {
    const rendered = capturePuppeteer(t);
    const d = await dossier();
    await withFinalTeam(d, 'GA.5.3-01-2026', null);
    try {
      const staff = await http('GET', `/api/certificates/by-request/${d.request}`, { userId: d.user, roles: ['dn_agent'] });
      assert.equal(staff.status, 200);
      assert.equal(staff.json.certificate.authoritativeApprovalNumber, 'GA.5.3-01-2026');
      assert.equal(staff.json.certificate.effectiveApprovalNumber, 'GA.5.3-01-2026');
      assert.equal(staff.json.certificate.approvalNumberMismatch, null);
      assert.equal(staff.json.certificate.approvalReferenceNumber, null, 'stored legacy value is not silently filled');
      await cert.generateCertificateDocument(d.certificate, d.user);
      assert.equal(rendered.length, 1);
      assert.equal(rendered[0].approvalReferenceNumber, 'GA.5.3-01-2026');
      assert.equal(await storedNumber(d.certificate), null, 'generation writes nothing to the stored number');
      const applicant = await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: d.applicant });
      assert.equal(JSON.stringify(applicant.json.certificate).includes('GA.5.3'), false, 'applicant projection unchanged');
    } finally {
      await removeGenerated(d.certificate);
    }
  });

  it('ANO-05: a client value diverging from the authoritative number is refused, through the service and the API', async () => {
    const d = await dossier();
    await withFinalTeam(d, 'GA-1', null);
    await assert.rejects(cert.updateCertificateFields(d.certificate, d.user, { approvalReferenceNumber: 'GA-2' }), { message: 'APPROVAL_NUMBER_AUTHORITATIVE' });
    const response = await patchFields(d, { approvalReferenceNumber: 'GA-2', expiresAt: '2029-01-01' });
    assert.equal(response.status, 409);
    assert.match(response.json.message ?? "", /numéro d’agrément validé/);
    const row = await one('SELECT approval_reference_number AS v, expires_at FROM certificates WHERE id = $1', [d.certificate]);
    assert.deepEqual([row.v, row.expires_at], [null, null], 'nothing written, other fields included');
    // Other fields stay editable without the number; the authoritative value itself is accepted.
    const ok = await patchFields(d, { expiresAt: '2029-01-01' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.effectiveApprovalNumber, 'GA-1');
    assert.equal((await patchFields(d, { approvalReferenceNumber: ' GA-1 ' })).status, 200);
    assert.equal(await storedNumber(d.certificate), 'GA-1');
  });

  it('ANO-05: a matching stored value is accepted and generation proceeds', async (t) => {
    const rendered = capturePuppeteer(t);
    const d = await dossier();
    await withFinalTeam(d, 'GA-1', 'GA-1');
    try {
      const staff = await http('GET', `/api/certificates/by-request/${d.request}`, { userId: d.user, roles: ['dn_agent'] });
      assert.equal(staff.json.certificate.approvalNumberMismatch, null);
      await cert.generateCertificateDocument(d.certificate, d.user);
      assert.equal(rendered[0].approvalReferenceNumber, 'GA-1');
    } finally {
      await removeGenerated(d.certificate);
    }
  });

  it('ANO-05: a mismatching stored value is reported, never overwritten, and blocks generation and printing until aligned', async (t) => {
    const rendered = capturePuppeteer(t);
    const d = await dossier();
    await withFinalTeam(d, 'GA-1', 'APP-OLD');
    try {
      const staff = await http('GET', `/api/certificates/by-request/${d.request}`, { userId: d.user, roles: ['dn_agent'] });
      assert.deepEqual(staff.json.certificate.approvalNumberMismatch, { storedApprovalReferenceNumber: 'APP-OLD', authoritativeApprovalNumber: 'GA-1' });
      assert.equal(staff.json.certificate.effectiveApprovalNumber, 'GA-1');
      await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'APPROVAL_NUMBER_MISMATCH' });
      assert.equal(rendered.length, 0, 'refused before rendering');
      const generate = await http('POST', `/api/certificates/${d.certificate}/generate`, { userId: d.user, roles: ['dn_agent'] });
      assert.equal(generate.status, 409);
      assert.match(generate.json.message, /diffère du numéro d’agrément validé/);
      await assert.rejects(cert.markPrinted(d.certificate, d.user), { message: 'APPROVAL_NUMBER_MISMATCH' });
      assert.deepEqual([await storedNumber(d.certificate), (await one('SELECT status::text AS s FROM certificates WHERE id = $1', [d.certificate])).s], ['APP-OLD', 'in_preparation']);
      assert.equal(await currentDocument(d.certificate), null);
      // Explicit, audited alignment resolves it.
      const aligned = await cert.updateCertificateFields(d.certificate, d.user, { approvalReferenceNumber: 'GA-1' });
      assert.equal(aligned.approvalNumberMismatch, null);
      await cert.generateCertificateDocument(d.certificate, d.user);
      assert.equal(rendered[0].approvalReferenceNumber, 'GA-1');
    } finally {
      await removeGenerated(d.certificate);
    }
  });

  it('ANO-05: an already printed certificate with a mismatch is reported and left unchanged', async () => {
    const d = await dossier('printed');
    await withFinalTeam(d, 'GA-1', 'APP-OLD');
    const staff = await http('GET', `/api/certificates/by-request/${d.request}`, { userId: d.user, roles: ['dn_agent'] });
    assert.deepEqual(staff.json.certificate.approvalNumberMismatch, { storedApprovalReferenceNumber: 'APP-OLD', authoritativeApprovalNumber: 'GA-1' });
    await assert.rejects(cert.updateCertificateFields(d.certificate, d.user, { approvalReferenceNumber: 'GA-1' }), { message: 'CERTIFICATE_NOT_EDITABLE' });
    assert.deepEqual([await storedNumber(d.certificate), (await one('SELECT status::text AS s FROM certificates WHERE id = $1', [d.certificate])).s], ['APP-OLD', 'printed']);
  });

  it('ANO-05: a legacy dossier without a final team keeps the manual number, trimmed, and the PDF uses it', async (t) => {
    const rendered = capturePuppeteer(t);
    const d = await dossier();
    try {
      const staff = await http('GET', `/api/certificates/by-request/${d.request}`, { userId: d.user, roles: ['dn_agent'] });
      assert.deepEqual([staff.json.certificate.authoritativeApprovalNumber, staff.json.certificate.effectiveApprovalNumber, staff.json.certificate.approvalNumberMismatch], [null, 'APP-OLD', null]);
      const saved = await patchFields(d, { approvalReferenceNumber: '  MANUEL-7  ' });
      assert.equal(saved.status, 200);
      assert.equal(await storedNumber(d.certificate), 'MANUEL-7');
      await cert.generateCertificateDocument(d.certificate, d.user);
      assert.equal(rendered[0].approvalReferenceNumber, 'MANUEL-7');
    } finally {
      await removeGenerated(d.certificate);
    }
  });

  it('ANO-05: invalid manual values are controlled 400 errors and write nothing', async () => {
    const d = await dossier();
    for (const value of ['', '   ', 'x'.repeat(101), 42, null, ['A'], { a: 1 }]) {
      const response = await patchFields(d, { approvalReferenceNumber: value });
      assert.equal(response.status, 400, JSON.stringify(value));
      assert.match(response.json.message ?? "", /1 à 100 caractères/);
    }
    assert.equal(await storedNumber(d.certificate), 'APP-OLD');
  });

  it('ANO-05: a final team recorded while the PDF renders makes it stale; it is not committed', async (t) => {
    const d = await dossier();
    await pool.query('UPDATE certificates SET approval_reference_number = NULL WHERE id = $1', [d.certificate]);
    mockPuppeteer(t, async () => {
      await pool.query(`INSERT INTO dossier_teams (request_id, approval_number, finalized_by, finalized_at) VALUES ($1, 'GA-LATE', $2, now())`, [d.request, d.user]);
    });
    await assert.rejects(cert.generateCertificateDocument(d.certificate, d.user), { message: 'CERTIFICATE_CHANGED_DURING_GENERATION' });
    assert.equal(await currentDocument(d.certificate), null);
  });
});
