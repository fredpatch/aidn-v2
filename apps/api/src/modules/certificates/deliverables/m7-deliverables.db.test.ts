/** INSPECTION-V2H-H2A - M7 « Approbation documentaire » on real PostgreSQL:
 *  initialization, applicability, upload / replace, finalization, freeze,
 *  readiness, broken files, actors, applicant projection, file access and
 *  grants, races. Skipped without DATABASE_URL. Races use row locks held by
 *  a separate session as barriers (no sleep-based proof). */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';

process.env.JWT_SECRET ??= 'm7-deliverables-db-test-secret';
process.env.JWT_REFRESH_SECRET ??= 'm7-deliverables-db-test-refresh-secret';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = DATABASE_URL ? false : 'DATABASE_URL not set (needs a migrated, disposable database)';
const TEST_DIR = 'm7-h2a-test';
const ALL = ['responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance', 'quality_manual_acceptance', 'quality_manual_approval', 'capability_list_approval'];
const ALWAYS = ALL.slice(0, 5);

describe('INSPECTION-V2H-H2A M7 document deliverables (real PostgreSQL)', { skip }, () => {
  let pool: pg.Pool;
  let closeAppPool: () => Promise<void>;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let svc: Record<string, any>;
  let cert: Record<string, any>;
  let uploads: Record<string, any>;
  let attach: Record<string, any>;
  let jwt: Record<string, any>;
  let db: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let server: Server;
  let baseUrl = '';
  let uploadsRoot = '';
  const cookies = { staff: '', applicant: '' };
  const tag = Date.now().toString(36);
  let n = 0;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    const dbModule = await import('../../../shared/db/index.js');
    db = dbModule.db;
    svc = await import('./m7-deliverables.service.js');
    cert = await import('../certificates.service.js');
    uploads = await import('../../uploads/uploads.service.js');
    attach = await import('../../uploads/upload-attachment.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
    closeAppPool = () => dbModule.db.$client.end();
    const [{ default: express }, { default: cookieParser }, certificatesRoute, filesRoute, jwtModule, guards] = await Promise.all([
      import('express'),
      import('cookie-parser'),
      import('../certificates.route.js'),
      import('../../files/files.route.js'),
      import('../../../shared/utils/jwt.js'),
      import('../../../shared/guards/auth.middleware.js'),
    ]);
    jwt = jwtModule;
    cookies.staff = guards.ACCESS_TOKEN_COOKIE;
    cookies.applicant = guards.APPLICANT_ACCESS_TOKEN_COOKIE;
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/certificates', certificatesRoute.default);
    app.use('/api/files', filesRoute.default);
    server = await new Promise<Server>((resolve) => { const listening = app.listen(0, () => resolve(listening)); });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(path.join(uploadsRoot, TEST_DIR), { recursive: true, force: true });
    await pool.end();
    await closeAppPool();
  });

  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];

  async function user(roles: string[]) {
    const k = `${tag}${++n}`;
    const id = (await one(`INSERT INTO users (employee_code, full_name, email) VALUES ($1, 'Agent H2A', $2) RETURNING id`, [`H2A${k}`, `h2a-${k}@t.local`])).id as number;
    for (const role of roles) await pool.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [id, role]);
    return { userId: id, roles };
  }

  /** A dossier whose M3-M6 are closed (legacy M6). With `m7`, an M7 opened
   *  before H2A (no deliverable rows); certificate at `certificate`. */
  async function dossier(o: { m7?: 'open' | 'closed' | false; requestStatus?: string; certificate?: string } = {}) {
    const k = `${tag}${++n}`;
    const dn = await user(['dn_agent']);
    const org = (await one(`INSERT INTO organisations (name, normalized_name, legal_address) VALUES ($1, $1, 'Libreville') RETURNING id`, [`OMA H2A ${k}`])).id;
    const applicant = (await one(`INSERT INTO applicants (organisation_id, full_name, email, password_hash) VALUES ($1, 'P', $2, 'x') RETURNING id`, [org, `h2ap-${k}@t.local`])).id;
    const request = (await one(
      `INSERT INTO requests (reference, applicant_id, organisation_id, request_type, status) VALUES ($1, $2, $3, 'issuance', $4) RETURNING id`,
      [`DEM-H2A-${k}`, applicant, org, o.requestStatus ?? 'in_progress']
    )).id;
    for (const code of ['M3', 'M4', 'M5', 'M6']) await pool.query(`INSERT INTO phases (request_id, phase_code, status, closed_at) VALUES ($1, $2, 'closed', now())`, [request, code]);
    let phase: number | null = null;
    if (o.m7) {
      phase = (await one(`INSERT INTO phases (request_id, phase_code, status, closed_at) VALUES ($1, 'M7', $2, $3) RETURNING id`, [request, o.m7, o.m7 === 'closed' ? new Date() : null])).id;
      await pool.query(`INSERT INTO payments (phase_id, status, validated_at) VALUES ($1, 'validated', now())`, [phase]);
    }
    let certificate: number | null = null;
    if (o.certificate) {
      certificate = (await one(`INSERT INTO certificates (request_id, reference, certificate_type, status) VALUES ($1, $2, 'agreement', $3) RETURNING id`, [request, `CERT-H2A-${k}`, o.certificate])).id;
    }
    return { k, dn, applicant, request, phase, certificate };
  }

  /** A real PDF upload by `userId`, on disk. */
  async function pdf(userId: number, content = '%PDF-1.4 h2a') {
    const storageKey = `${TEST_DIR}/${tag}-${++n}.pdf`;
    const full = path.join(uploadsRoot, storageKey);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
    const { id } = await one(
      `INSERT INTO upload_assets (file_url, storage_key, original_name, mime_type, size_bytes, uploaded_by_user_id, uploaded_from_app)
       VALUES ('pending', $1, 'courrier.pdf', 'application/pdf', $2, $3, 'admin') RETURNING id`,
      [storageKey, Buffer.byteLength(content), userId]
    );
    await pool.query('UPDATE upload_assets SET file_url = $1 WHERE id = $2', [`/api/files/${id}`, id]);
    return { assetId: id as number, fileUrl: `/api/files/${id}`, full };
  }

  /** Archived certificate with a current, valid signed scan. */
  async function archivedCertificate(d: Awaited<ReturnType<typeof dossier>>) {
    const scan = await pdf(d.dn.userId);
    await pool.query(`UPDATE upload_assets SET linked_owner_type = 'certificate_document', linked_owner_id = $2, linked_at = now() WHERE id = $1`, [scan.assetId, d.certificate]);
    await pool.query(`INSERT INTO document_versions (owner_type, owner_id, file_url, mime_type, uploaded_by, is_current) VALUES ('certificate_document', $1, $2, 'application/pdf', $3, true)`, [d.certificate, scan.fileUrl, d.dn.userId]);
    await pool.query(`UPDATE certificates SET status = 'archived', signed_file_url = $2, signed_at = now(), printed_at = now(), archived_at = now() WHERE id = $1`, [d.certificate, scan.fileUrl]);
    return scan;
  }

  const rows = async (request: number) => (await pool.query(
    `SELECT deliverable_type::text AS type, applicability::text AS applicability, applicability_reason AS reason, current_document_version_id AS doc, finalized_at FROM m7_document_deliverables WHERE request_id = $1 ORDER BY deliverable_type`,
    [request]
  )).rows;
  const row = async (request: number, type: string) => (await rows(request)).find((r) => r.type === type);
  const audits = async (request: number, action: string) => (await one(`SELECT count(*)::int AS c FROM audit_logs WHERE request_id = $1 AND action = $2`, [request, action])).c as number;
  const actor = (d: { dn: { userId: number } }) => ({ userId: d.dn.userId });

  async function upload(d: Awaited<ReturnType<typeof dossier>>, type: string) {
    const file = await pdf(d.dn.userId);
    await svc.uploadM7Deliverable(d.request, type, file.assetId, actor(d));
    return file;
  }
  async function finalizeAll(d: Awaited<ReturnType<typeof dossier>>) {
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, actor(d));
    await svc.setM7Applicability(d.request, 'capability_list', { integratedInMpm: false }, actor(d));
    const files: Record<string, Awaited<ReturnType<typeof pdf>>> = {};
    for (const type of ALL) { files[type] = await upload(d, type); await svc.finalizeM7Deliverable(d.request, type, actor(d)); }
    return files;
  }

  async function http(method: 'GET' | 'POST' | 'PATCH', url: string, as: { userId: number; roles: string[] } | { applicantId: number }, body?: unknown) {
    const cookie = 'roles' in as
      ? `${cookies.staff}=${jwt.signAccessToken({ kind: 'staff', userId: as.userId, employeeCode: `E${as.userId}`, roles: as.roles })}`
      : `${cookies.applicant}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: as.applicantId, organisationId: 1, email: 'x@test.local' })}`;
    const response = await fetch(`${baseUrl}${url}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body === undefined ? (method === 'GET' ? undefined : '{}') : JSON.stringify(body) });
    const text = await response.text();
    let json: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { json = JSON.parse(text); } catch { json = null; }
    return { status: response.status, json };
  }

  /** Holds `lockSql` in its own session; `waiters` counts only sessions in this barrier's lock chain. */
  async function barrier(lockSql: string, params: unknown[]) {
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query(lockSql, params);
    const barrierPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    let open = true;
    const end = async (commit: boolean) => { if (!open) return; open = false; await client.query(commit ? 'COMMIT' : 'ROLLBACK'); client.release(); };
    return {
      async waiters(count: number) {
        const deadline = Date.now() + 5000;
        for (;;) {
          const { c } = await one(`WITH RECURSIVE chain(pid) AS (SELECT $1::int UNION SELECT a.pid FROM pg_stat_activity a JOIN chain ON chain.pid = ANY(pg_blocking_pids(a.pid))) SELECT (count(*) - 1)::int AS c FROM chain`, [barrierPid]);
          if (c >= count) return;
          if (Date.now() > deadline) { await end(false); throw new Error(`expected ${count} blocked session(s), saw ${c}`); }
          await new Promise((resolve) => setImmediate(resolve));
        }
      },
      release: (commit = true) => end(commit),
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const settle = (promise: Promise<any>) => promise.then((value) => ({ value, error: null as Error | null }), (error: Error) => ({ value: null, error }));

  // ── initialization ──────────────────────────────────────────────────────

  it('a new M7 opens with its eight rows: five required, three pending', async () => {
    const d = await dossier();
    await cert.openDeliveryPhase(d.request, d.dn.userId);
    const created = await rows(d.request);
    assert.equal(created.length, 8);
    assert.deepEqual(created.filter((r) => r.applicability === 'required').map((r) => r.type).sort(), [...ALWAYS].sort());
    assert.deepEqual(created.filter((r) => r.applicability === null).map((r) => r.type).sort(), ['capability_list_approval', 'quality_manual_acceptance', 'quality_manual_approval']);
    assert.equal((await one(`SELECT count(*)::int AS c FROM payments p JOIN phases ph ON ph.id = p.phase_id WHERE ph.request_id = $1 AND ph.phase_code = 'M7'`, [d.request])).c, 1, 'payment row still created');
  });

  it('an M7 opened before H2A gets its rows once on first access, also under concurrent first accesses', async () => {
    const d = await dossier({ m7: 'open' });
    assert.equal((await rows(d.request)).length, 0);
    await Promise.all([1, 2, 3].map(() => svc.getM7DeliverablesView(d.request)));
    assert.equal((await rows(d.request)).length, 8);
    await svc.getM7DeliverablesView(d.request);
    assert.equal((await rows(d.request)).length, 8);
    const other = await dossier({ m7: 'open' });
    const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [other.phase]);
    const both = Promise.all([settle(svc.getM7DeliverablesView(other.request)), settle(svc.setM7Applicability(other.request, 'capability_list', { integratedInMpm: false }, actor(other)))]);
    await gate.waiters(2);
    await gate.release();
    assert.deepEqual((await both).map((r) => r.error), [null, null]);
    assert.equal((await rows(other.request)).length, 8);
  });

  it('a closed M7 or a completed dossier gets no rows, no audit and no mutation', async () => {
    const closed = await dossier({ m7: 'closed' });
    const completed = await dossier({ m7: 'closed', requestStatus: 'completed' });
    const rejectedOpen = await dossier({ m7: 'open', requestStatus: 'rejected' });
    for (const d of [closed, completed, rejectedOpen]) {
      const view = await svc.getM7DeliverablesView(d.request);
      assert.deepEqual([view.available, view.deliverables.length], [false, 0]);
      await assert.rejects(svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, actor(d)), /M7_DELIVERABLES_NOT_AVAILABLE|DOSSIER_CLOSED|M7_PHASE_NOT_OPEN/);
      await assert.rejects(svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d)), /DOSSIER_CLOSED|M7_PHASE_NOT_OPEN/);
      assert.equal((await rows(d.request)).length, 0);
      assert.equal((await one(`SELECT count(*)::int AS c FROM audit_logs WHERE request_id = $1 AND action LIKE 'M7_DELIVERABLE%'`, [d.request])).c, 0);
    }
    const noM7 = await dossier();
    await assert.rejects(svc.getM7DeliverablesView(noM7.request), { message: 'M7_PHASE_NOT_FOUND' });
  });

  // ── applicability ───────────────────────────────────────────────────────

  it('the five unconditional letters can never be not applicable (database check)', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    for (const type of ALWAYS) {
      await assert.rejects(pool.query(
        `UPDATE m7_document_deliverables SET applicability = 'not_applicable', applicability_reason = 'x', applicability_decided_by_user_id = $2, applicability_decided_at = now() WHERE request_id = $1 AND deliverable_type = $3`,
        [d.request, d.dn.userId, type]
      ), (error: { constraint?: string }) => error.constraint === 'm7_document_deliverables_always_required_chk', type);
    }
    await assert.rejects(svc.setM7Applicability(d.request, 'mpm', { integratedInMpm: true, reason: 'x' }, actor(d)), { message: 'M7_APPLICABILITY_SUBJECT_INVALID' });
  });

  it('Quality Manual: one decision sets both letters, integrated or separate, never split; replay writes nothing', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: '  Intégré au MPM, partie 2  ' }, actor(d));
    const integrated = (await rows(d.request)).filter((r) => r.type.startsWith('quality_manual_'));
    assert.deepEqual(integrated.map((r) => [r.applicability, r.reason]), [['not_applicable', 'Intégré au MPM, partie 2'], ['not_applicable', 'Intégré au MPM, partie 2']]);
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré au MPM, partie 2' }, actor(d));
    assert.equal(await audits(d.request, 'M7_DELIVERABLE_APPLICABILITY_SET'), 1, 'exact replay');
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, actor(d));
    const separate = (await rows(d.request)).filter((r) => r.type.startsWith('quality_manual_'));
    assert.deepEqual(separate.map((r) => [r.applicability, r.reason]), [['required', null], ['required', null]]);
    await assert.rejects(svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: ' ' }, actor(d)), { message: 'M7_APPLICABILITY_REASON_REQUIRED' });
    assert.equal(await audits(d.request, 'M7_DELIVERABLE_APPLICABILITY_SET'), 2);
  });

  it('capability list: integrated is not applicable, separate is required; the Quality Manual rows are untouched', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Liste intégrée au MPM' }, actor(d));
    assert.equal((await row(d.request, 'capability_list_approval')).applicability, 'not_applicable');
    assert.equal((await row(d.request, 'quality_manual_acceptance')).applicability, null);
    await svc.setM7Applicability(d.request, 'capability_list', { integratedInMpm: false }, actor(d));
    assert.equal((await row(d.request, 'capability_list_approval')).applicability, 'required');
  });

  // ── upload, finalization, freeze ────────────────────────────────────────

  it('upload: pending or not-applicable refused; same asset replays; replacement keeps history; an old version cannot come back', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    await assert.rejects(upload(d, 'quality_manual_acceptance'), { message: 'M7_DELIVERABLE_APPLICABILITY_PENDING' });
    await svc.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée' }, actor(d));
    await assert.rejects(upload(d, 'capability_list_approval'), { message: 'M7_DELIVERABLE_NOT_APPLICABLE' });
    const first = await upload(d, 'mpm_acceptance');
    await svc.uploadM7Deliverable(d.request, 'mpm_acceptance', first.assetId, actor(d));
    assert.equal(await audits(d.request, 'M7_DELIVERABLE_UPLOADED'), 1, 'replay of the same asset');
    const second = await upload(d, 'mpm_acceptance');
    const versions = (await pool.query(`SELECT file_url, is_current, trashed_at IS NOT NULL AS trashed FROM document_versions WHERE owner_type = 'm7_document_deliverable' AND owner_id = (SELECT id FROM m7_document_deliverables WHERE request_id = $1 AND deliverable_type = 'mpm_acceptance') ORDER BY id`, [d.request])).rows;
    assert.deepEqual(versions, [{ file_url: first.fileUrl, is_current: false, trashed: true }, { file_url: second.fileUrl, is_current: true, trashed: false }]);
    await assert.rejects(svc.uploadM7Deliverable(d.request, 'mpm_acceptance', first.assetId, actor(d)), { message: 'M7_DELIVERABLE_DOCUMENT_CONFLICT' });
    const notPdf = await pdf(d.dn.userId, 'GIF89a not a pdf');
    await assert.rejects(svc.uploadM7Deliverable(d.request, 'mpm_acceptance', notPdf.assetId, actor(d)), { message: 'M7_DELIVERABLE_FILE_INVALID' });
    const someoneElse = await user(['dn_agent']);
    await assert.rejects(svc.uploadM7Deliverable(d.request, 'mpm_acceptance', notPdf.assetId, someoneElse), { message: 'UPLOAD_ASSET_NOT_OWNED' });
  });

  it('finalization: needs a document and a required letter; replay writes nothing; then everything about the letter is frozen', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    await assert.rejects(svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d)), { message: 'M7_DELIVERABLE_DOCUMENT_REQUIRED' });
    await svc.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée' }, actor(d));
    await assert.rejects(svc.finalizeM7Deliverable(d.request, 'capability_list_approval', actor(d)), { message: 'M7_DELIVERABLE_NOT_APPLICABLE' });
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, actor(d));
    const letter = await upload(d, 'quality_manual_acceptance');
    await svc.finalizeM7Deliverable(d.request, 'quality_manual_acceptance', actor(d));
    const finalizedAt = (await row(d.request, 'quality_manual_acceptance')).finalized_at;
    await svc.finalizeM7Deliverable(d.request, 'quality_manual_acceptance', actor(d));
    assert.equal(await audits(d.request, 'M7_DELIVERABLE_FINALIZED'), 1);
    assert.equal((await row(d.request, 'quality_manual_acceptance')).finalized_at.getTime(), finalizedAt.getTime());
    // frozen: replace, applicability of its subject, generic trash, relink
    await assert.rejects(upload(d, 'quality_manual_acceptance'), { message: 'M7_DELIVERABLE_FINALIZED' });
    await assert.rejects(svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré' }, actor(d)), { message: 'M7_DELIVERABLE_FINALIZED' });
    const ownerId = (await one(`SELECT id FROM m7_document_deliverables WHERE request_id = $1 AND deliverable_type = 'quality_manual_acceptance'`, [d.request])).id;
    await assert.rejects(db.transaction((tx: unknown) => attach.trashCurrentVersions(tx, 'm7_document_deliverable', ownerId)), { message: 'M7_DELIVERABLE_BUSINESS_OWNED' });
    const stray = await pdf(d.dn.userId);
    await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: stray.assetId, ownerType: 'm7_document_deliverable', ownerId, actorUserId: d.dn.userId }), { message: 'M7_DELIVERABLE_BUSINESS_OWNED' });
    await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: letter.assetId, ownerType: 'phase_closure_document', ownerId: d.phase, actorUserId: d.dn.userId, allowRelink: true }), { message: 'M7_DELIVERABLE_BUSINESS_OWNED' });
    const current = (await pool.query(`SELECT file_url FROM document_versions WHERE owner_type = 'm7_document_deliverable' AND owner_id = $1 AND is_current`, [ownerId])).rows;
    assert.deepEqual(current, [{ file_url: letter.fileUrl }]);
  });

  // ── readiness and integrity ─────────────────────────────────────────────

  it('delivery readiness: payment, archived certificate with a valid scan, every decision, every required letter finalized and valid', async () => {
    const d = await dossier({ m7: 'open', certificate: 'signed' });
    const codes = async () => (await svc.getM7DeliveryReadiness(db, d.request)).blockers.map((b: { code: string }) => b.code);
    assert.deepEqual(await codes(), ['M7_CERTIFICATE_NOT_ARCHIVED', 'M7_DELIVERABLE_APPLICABILITY_PENDING', 'M7_DELIVERABLE_NOT_FINALIZED']);
    const scan = await archivedCertificate(d);
    await finalizeAll(d);
    assert.deepEqual(await svc.getM7DeliveryReadiness(db, d.request), { ready: true, blockers: [] });
    // ANO-09 - the closure courrier additionally waits for the handover.
    assert.deepEqual(await svc.getM7ClosureReadiness(db, d.request), { ready: false, blockers: [{ code: 'M7_CERTIFICATE_NOT_COLLECTED' }] });
    await pool.query(`UPDATE payments SET status = 'pending_validation' WHERE phase_id = $1`, [d.phase]);
    assert.deepEqual(await codes(), ['M7_PAYMENT_NOT_VALIDATED']);
    await pool.query(`UPDATE payments SET status = 'validated' WHERE phase_id = $1`, [d.phase]);
    fs.rmSync(scan.full);
    assert.deepEqual(await codes(), ['M7_CERTIFICATE_SCAN_INVALID']);
  });

  it('readiness with the conditional letters not applicable; a missing required letter blocks', async () => {
    const d = await dossier({ m7: 'open', certificate: 'signed' });
    await archivedCertificate(d);
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré' }, actor(d));
    await svc.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée' }, actor(d));
    for (const type of ALWAYS.slice(0, 4)) { await upload(d, type); await svc.finalizeM7Deliverable(d.request, type, actor(d)); }
    const missing = await svc.getM7DeliveryReadiness(db, d.request);
    assert.deepEqual(missing.blockers, [{ code: 'M7_DELIVERABLE_NOT_FINALIZED', deliverableTypes: ['mpm_acceptance'] }]);
    await upload(d, 'mpm_acceptance');
    assert.equal((await svc.getM7DeliveryReadiness(db, d.request)).ready, false, 'uploaded is not finalized');
    await svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d));
    assert.equal((await svc.getM7DeliveryReadiness(db, d.request)).ready, true);
  });

  it('a broken finalized letter: record and history stay, readiness fails, the applicant download is refused', async () => {
    const d = await dossier({ m7: 'open', certificate: 'signed' });
    await archivedCertificate(d);
    const files = await finalizeAll(d);
    const owner = { applicantId: d.applicant };
    assert.equal((await http('GET', files.mpm_acceptance.fileUrl, owner)).status, 200);
    fs.writeFileSync(files.mpm_acceptance.full, 'corrupted');
    const readiness = await svc.getM7DeliveryReadiness(db, d.request);
    assert.deepEqual(readiness.blockers, [{ code: 'M7_DELIVERABLE_FILE_INVALID', deliverableTypes: ['mpm_acceptance'] }]);
    assert.ok((await row(d.request, 'mpm_acceptance')).finalized_at, 'finalization kept');
    assert.equal((await http('GET', files.mpm_acceptance.fileUrl, owner)).status, 404);
    assert.equal((await http('POST', `${files.mpm_acceptance.fileUrl}/access`, owner)).status, 404);
  });

  // ── actors, applicant projection, files, grants ─────────────────────────

  it('DN agent, DN supervisor and SU may act; Finance, CI, Reception, Assistant DG and applicants may not', async () => {
    const d = await dossier({ m7: 'open' });
    const base = `/api/certificates/requests/${d.request}/deliverables`;
    for (const roles of [['dn_agent'], ['dn_supervisor'], ['SU']]) {
      const as = await user(roles);
      assert.equal((await http('GET', base, as)).status, 200, roles[0]);
      assert.equal((await http('PATCH', `${base}/applicability/capability_list`, as, { integratedInMpm: false })).status, 200, roles[0]);
      const file = await pdf(as.userId);
      const uploaded = await http('POST', `${base}/mpm_acceptance/document`, as, { uploadAssetId: file.assetId });
      assert.equal(uploaded.status, 200, `${roles[0]} ${JSON.stringify(uploaded.json)}`);
    }
    const as = await user(['dn_supervisor']);
    const finalized = await http('POST', `${base}/mpm_acceptance/finalize`, as);
    assert.equal(finalized.status, 200);
    assert.ok(finalized.json.deliverables.find((x: { type: string }) => x.type === 'mpm_acceptance').finalizedAt);
    const before = await audits(d.request, 'M7_DELIVERABLE_UPLOADED');
    for (const role of ['s5_agent', 'r3_agent', 'reception', 'assistant_dg']) {
      const denied = await user([role]);
      const file = await pdf(denied.userId);
      for (const [method, url, body] of [['GET', base, undefined], ['PATCH', `${base}/applicability/quality_manual`, { integratedInMpm: false }], ['POST', `${base}/sms_manager_acceptance/document`, { uploadAssetId: file.assetId }], ['POST', `${base}/mpm_acceptance/finalize`, undefined]] as const) {
        assert.equal((await http(method, url, denied, body)).status, 403, `${role} ${method} ${url}`);
      }
    }
    assert.equal((await http('GET', base, { applicantId: d.applicant })).status, 401);
    assert.equal(await audits(d.request, 'M7_DELIVERABLE_UPLOADED'), before);
    assert.equal((await http('POST', `${base}/unknown_letter/finalize`, as)).status, 400);
  });

  it('the applicant receives returned letters only, with safe fields; a foreign applicant gets 404', async () => {
    const d = await dossier({ m7: 'open', certificate: 'archived' });
    await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Motif interne' }, actor(d));
    await upload(d, 'sms_manager_acceptance');
    const returned = await upload(d, 'mpm_acceptance');
    await svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d));
    const mine = await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: d.applicant });
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.json.approvalDocuments.map((doc: Record<string, unknown>) => Object.keys(doc).sort()), [['fileUrl', 'finalizedAt', 'label', 'type']]);
    assert.deepEqual(mine.json.approvalDocuments.map((doc: { type: string; label: string; fileUrl: string }) => [doc.type, doc.label, doc.fileUrl]), [['mpm_acceptance', 'Courrier d’acceptation du MPM', returned.fileUrl]]);
    const body = JSON.stringify(mine.json.approvalDocuments);
    for (const leak of ['Motif interne', 'not_applicable', 'sms_manager', 'm7-h2a-test', 'documentVersionId', 'assetId', 'finalizedBy']) assert.equal(body.includes(leak), false, leak);
    const staffView = await http('GET', `/api/certificates/by-request/${d.request}`, d.dn);
    assert.equal('approvalDocuments' in staffView.json, false, 'staff use the deliverables view');
    const foreign = await dossier();
    assert.equal((await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: foreign.applicant })).status, 404);
  });

  it('file access: uploaded letters are DN only; a returned letter adds its own applicant; Finance, CI, courrier roles and others never', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    const letter = await upload(d, 'responsible_manager_acceptance');
    const read = async (as: Parameters<typeof http>[2]) => (await http('GET', letter.fileUrl, as)).status;
    const others = await Promise.all(['s5_agent', 'r3_agent', 'reception', 'assistant_dg'].map((role) => user([role])));
    const foreign = await dossier();
    assert.equal(await read(d.dn), 200);
    assert.equal(await read(await user(['dn_supervisor'])), 200);
    assert.equal(await read(await user(['SU'])), 200);
    assert.equal(await read({ applicantId: d.applicant }), 404, 'not returned yet');
    for (const other of others) assert.equal(await read(other), 404, other.roles[0]);
    await svc.finalizeM7Deliverable(d.request, 'responsible_manager_acceptance', actor(d));
    assert.equal(await read({ applicantId: d.applicant }), 200, 'returned');
    assert.equal(await read({ applicantId: foreign.applicant }), 404);
    for (const other of others) assert.equal(await read(other), 404, other.roles[0]);
  });

  it('grants are revalidated on use: a replaced version or a removed role opens nothing', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    const first = await upload(d, 'quality_manager_acceptance');
    const grant = await http('POST', `${first.fileUrl}/access`, d.dn);
    assert.equal(grant.status, 200);
    assert.equal((await fetch(`${baseUrl}${grant.json.url}`)).status, 200);
    await upload(d, 'quality_manager_acceptance');
    assert.equal((await fetch(`${baseUrl}${grant.json.url}`)).status, 403, 'version replaced');
    const current = (await one(`SELECT d.file_url FROM document_versions d JOIN m7_document_deliverables m ON m.current_document_version_id = d.id WHERE m.request_id = $1 AND m.deliverable_type = 'quality_manager_acceptance'`, [d.request])).file_url;
    const second = await http('POST', `${current}/access`, d.dn);
    assert.equal((await fetch(`${baseUrl}${second.json.url}`)).status, 200);
    await pool.query('DELETE FROM user_roles WHERE user_id = $1', [d.dn.userId]);
    assert.equal((await fetch(`${baseUrl}${second.json.url}`)).status, 403, 'role removed');
  });

  // ── races ───────────────────────────────────────────────────────────────

  it('replace queued before finalize: the replacement is what gets finalized', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    await upload(d, 'mpm_acceptance');
    const replacement = await pdf(d.dn.userId);
    const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
    const replacing = settle(svc.uploadM7Deliverable(d.request, 'mpm_acceptance', replacement.assetId, actor(d)));
    await gate.waiters(1);
    const finalizing = settle(svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d)));
    await gate.waiters(2);
    await gate.release();
    assert.deepEqual([(await replacing).error, (await finalizing).error], [null, null]);
    const finalized = await one(`SELECT d.file_url, m.finalized_at FROM m7_document_deliverables m JOIN document_versions d ON d.id = m.current_document_version_id WHERE m.request_id = $1 AND m.deliverable_type = 'mpm_acceptance'`, [d.request]);
    assert.equal(finalized.file_url, replacement.fileUrl);
    assert.ok(finalized.finalized_at);
  });

  it('finalize queued before replace: the replacement is refused and the finalized version stays current', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    const original = await upload(d, 'mpm_acceptance');
    const replacement = await pdf(d.dn.userId);
    const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
    const finalizing = settle(svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d)));
    await gate.waiters(1);
    const replacing = settle(svc.uploadM7Deliverable(d.request, 'mpm_acceptance', replacement.assetId, actor(d)));
    await gate.waiters(2);
    await gate.release();
    assert.equal((await finalizing).error, null);
    assert.equal((await replacing).error?.message, 'M7_DELIVERABLE_FINALIZED');
    const current = await one(`SELECT d.file_url FROM m7_document_deliverables m JOIN document_versions d ON d.id = m.current_document_version_id WHERE m.request_id = $1 AND m.deliverable_type = 'mpm_acceptance'`, [d.request]);
    assert.equal(current.file_url, original.fileUrl);
    assert.equal((await one(`SELECT linked_owner_type FROM upload_assets WHERE id = $1`, [replacement.assetId])).linked_owner_type, null);
  });

  for (const first of ['finalize', 'applicability'] as const) {
    it(`Quality Manual finalize against « integrated » decision (${first} first): one coherent winner`, async () => {
      const d = await dossier({ m7: 'open' });
      await svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, actor(d));
      await upload(d, 'quality_manual_approval');
      const finalize = () => settle(svc.finalizeM7Deliverable(d.request, 'quality_manual_approval', actor(d)));
      const decide = () => settle(svc.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré' }, actor(d)));
      const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
      const a = first === 'finalize' ? finalize() : decide();
      await gate.waiters(1);
      const b = first === 'finalize' ? decide() : finalize();
      await gate.waiters(2);
      await gate.release();
      const [ra, rb] = [await a, await b];
      assert.equal(ra.error, null);
      assert.equal(rb.error?.message, first === 'finalize' ? 'M7_DELIVERABLE_FINALIZED' : 'M7_DELIVERABLE_NOT_APPLICABLE');
      const qm = (await rows(d.request)).filter((r) => r.type.startsWith('quality_manual_'));
      assert.equal(new Set(qm.map((r) => r.applicability)).size, 1, 'never split');
      assert.equal(qm.some((r) => r.applicability === 'not_applicable' && r.finalized_at), false);
    });
  }

  // ── review fixes ────────────────────────────────────────────────────────

  it('an image scan of the signed certificate counts when intact (markSigned accepts images)', async () => {
    const d = await dossier({ m7: 'open', certificate: 'signed' });
    const scan = await archivedCertificate(d);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('h2a-scan')]);
    fs.writeFileSync(scan.full, png);
    await pool.query(`UPDATE upload_assets SET mime_type = 'image/png', original_name = 'scan.png', size_bytes = $2 WHERE id = $1`, [scan.assetId, png.length]);
    await pool.query(`UPDATE document_versions SET mime_type = 'image/png' WHERE file_url = $1`, [scan.fileUrl]);
    await finalizeAll(d);
    assert.deepEqual(await svc.getM7DeliveryReadiness(db, d.request), { ready: true, blockers: [] });
    fs.writeFileSync(scan.full, Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(png.length - 6)]));
    assert.deepEqual((await svc.getM7DeliveryReadiness(db, d.request)).blockers.map((b: { code: string }) => b.code), ['M7_CERTIFICATE_SCAN_INVALID']);
  });

  it('an SU link racing a DN upload never moves the letter away from its M7 owner', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    const ownerId = (await one(`SELECT id FROM m7_document_deliverables WHERE request_id = $1 AND deliverable_type = 'mpm_acceptance'`, [d.request])).id;
    const file = await pdf(d.dn.userId);
    const su = await user(['SU']);
    // The DN claim is in flight (uncommitted): the SU preflight still reads « unlinked ».
    const gate = await barrier(`UPDATE upload_assets SET linked_owner_type = 'm7_document_deliverable', linked_owner_id = $2, linked_at = now() WHERE id = $1`, [file.assetId, ownerId]);
    const linking = settle(uploads.linkOrRelinkUploadAsset({ uploadAssetId: file.assetId, ownerType: 'phase_closure_document', ownerId: d.phase, actorUserId: su.userId }));
    await gate.waiters(1);
    await gate.release();
    assert.equal((await linking).error?.message, 'UPLOAD_ASSET_ALREADY_LINKED');
    assert.deepEqual(await one('SELECT linked_owner_type, linked_owner_id FROM upload_assets WHERE id = $1', [file.assetId]), { linked_owner_type: 'm7_document_deliverable', linked_owner_id: ownerId });
  });

  it('the DN view of an initialized M7 is a plain read: it does not wait for a command holding the M7 lock', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    const gate = await barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);
    try {
      const view = await Promise.race([svc.getM7DeliverablesView(d.request), new Promise((_, reject) => setTimeout(() => reject(new Error('view blocked')), 3000))]);
      assert.equal((view as { deliverables: unknown[] }).deliverables.length, 8);
    } finally {
      await gate.release(false);
    }
  });

  it('finalize on a closed dossier answers DOSSIER_CLOSED, even for an already finalized letter', async () => {
    const d = await dossier({ m7: 'open' });
    await svc.getM7DeliverablesView(d.request);
    await upload(d, 'mpm_acceptance');
    await svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d));
    await pool.query(`UPDATE requests SET status = 'rejected' WHERE id = $1`, [d.request]);
    await assert.rejects(svc.finalizeM7Deliverable(d.request, 'mpm_acceptance', actor(d)), { message: 'DOSSIER_CLOSED' });
    assert.equal(await audits(d.request, 'M7_DELIVERABLE_FINALIZED'), 1);
  });
});
