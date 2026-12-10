/** INSPECTION-V2H-H2B / ANO-09 - M7 end of workflow on real PostgreSQL.
 *  Order: documentary approval finalized -> invitation (no courrier) ->
 *  handover (M7 stays open) -> closure courrier -> DG circuit -> signed
 *  return, which closes M7 and completes the dossier. Legacy dossiers (H2B
 *  order, pre-H2) stay readable and finish without synthetic data. Races use
 *  row locks held by a separate session as barriers. Skipped without
 *  DATABASE_URL. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import pg from 'pg';

process.env.JWT_SECRET ??= 'm7-closure-db-test-secret';
process.env.JWT_REFRESH_SECRET ??= 'm7-closure-db-test-refresh-secret';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = DATABASE_URL ? false : 'DATABASE_URL not set (needs a migrated, disposable database)';
const TEST_DIR = 'm7-h2b-test';
const ALWAYS = ['responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance'];

describe('INSPECTION-V2H-H2B M7 closure courrier and invitation gate (real PostgreSQL)', { skip }, () => {
  let pool: pg.Pool;
  let closeAppPool: () => Promise<void>;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let closure: Record<string, any>;
  let cert: Record<string, any>;
  let deliverables: Record<string, any>;
  let trust: Record<string, any>;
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
    closure = await import('../../phase-closure/phase-closure.service.js');
    cert = await import('../certificates.service.js');
    deliverables = await import('../deliverables/m7-deliverables.service.js');
    trust = await import('./m7-closure.trust.js');
    attach = await import('../../uploads/upload-attachment.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
    closeAppPool = () => dbModule.db.$client.end();
    const [{ default: express }, { default: cookieParser }, certificatesRoute, closureRoute, courrierRoute, filesRoute, jwtModule, guards] = await Promise.all([
      import('express'),
      import('cookie-parser'),
      import('../certificates.route.js'),
      import('../../phase-closure/phase-closure.route.js'),
      import('../../courrier-tasks/courrier-tasks.route.js'),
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
    app.use('/api/phase-closures', closureRoute.default);
    app.use('/api/courrier-tasks', courrierRoute.default);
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
    const id = (await one(`INSERT INTO users (employee_code, full_name, email) VALUES ($1, 'Agent H2B', $2) RETURNING id`, [`H2B${k}`, `h2b-${k}@t.local`])).id as number;
    for (const role of roles) await pool.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [id, role]);
    return { userId: id, roles };
  }

  async function pdf(userId: number, content = '%PDF-1.4 h2b') {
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
    return { assetId: id as number, fileUrl: `/api/files/${id}`, full, userId };
  }
  const prepared = (file: { assetId: number; userId: number }) => attach.prepareUploadAttachment(file.assetId, { kind: 'staff', userId: file.userId });

  /** M7 open through openDeliveryPhase (legacy M6), payment validated,
   *  certificate with a valid signed scan at `stage` (default collected:
   *  ready for the closure courrier); `complete` (default true) finalizes
   *  every required letter (Quality Manual and capability list integrated)
   *  before the certificate reaches its stage. */
  async function dossier(o: { complete?: boolean; stage?: 'archived' | 'notified' | 'collected' } = {}) {
    const complete = o.complete ?? true;
    const stage = o.stage ?? 'collected';
    const k = `${tag}${++n}`;
    const dn = await user(['dn_supervisor']);
    const reception = await user(['reception']);
    const assistantDg = await user(['assistant_dg']);
    const org = (await one(`INSERT INTO organisations (name, normalized_name, legal_address) VALUES ($1, $1, 'Libreville') RETURNING id`, [`OMA H2B ${k}`])).id;
    const applicant = (await one(`INSERT INTO applicants (organisation_id, full_name, email, password_hash) VALUES ($1, 'P', $2, 'x') RETURNING id`, [org, `h2bp-${k}@t.local`])).id;
    const request = (await one(`INSERT INTO requests (reference, applicant_id, organisation_id, request_type, status) VALUES ($1, $2, $3, 'issuance', 'in_progress') RETURNING id`, [`DEM-H2B-${k}`, applicant, org])).id;
    for (const code of ['M3', 'M4', 'M5', 'M6']) await pool.query(`INSERT INTO phases (request_id, phase_code, status, closed_at) VALUES ($1, $2, 'closed', now())`, [request, code]);
    const phase = (await cert.openDeliveryPhase(request, dn.userId)).id as number;
    await pool.query(`UPDATE payments SET status = 'validated', validated_at = now() WHERE phase_id = $1`, [phase]);
    const certificate = (await one(`INSERT INTO certificates (request_id, reference, certificate_type, status) VALUES ($1, $2, 'agreement', 'in_preparation') RETURNING id`, [request, `CERT-H2B-${k}`])).id;
    const scan = await pdf(dn.userId);
    await pool.query(`UPDATE upload_assets SET linked_owner_type = 'certificate_document', linked_owner_id = $2, linked_at = now() WHERE id = $1`, [scan.assetId, certificate]);
    await pool.query(`INSERT INTO document_versions (owner_type, owner_id, file_url, mime_type, uploaded_by, is_current) VALUES ('certificate_document', $1, $2, 'application/pdf', $3, true)`, [certificate, scan.fileUrl, dn.userId]);
    await pool.query(`UPDATE certificates SET status = 'archived', signed_file_url = $2, printed_at = now(), signed_at = now(), archived_at = now() WHERE id = $1`, [certificate, scan.fileUrl]);
    const d = { k, dn, reception, assistantDg, applicant, request, phase, certificate, scan, letters: {} as Record<string, Awaited<ReturnType<typeof pdf>>> };
    if (complete) {
      await deliverables.setM7Applicability(request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré au MPM' }, dn);
      await deliverables.setM7Applicability(request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée au MPM' }, dn);
      for (const type of ALWAYS) {
        const letter = await pdf(dn.userId);
        await deliverables.uploadM7Deliverable(request, type, letter.assetId, dn);
        await deliverables.finalizeM7Deliverable(request, type, dn);
        d.letters[type] = letter;
      }
    }
    if (stage !== 'archived') await pool.query(`UPDATE certificates SET status = 'notified', notified_at = clock_timestamp() WHERE id = $1`, [certificate]);
    if (stage === 'collected') await pool.query(`UPDATE certificates SET status = 'collected', collected_at = clock_timestamp() WHERE id = $1`, [certificate]);
    return d;
  }

  /** Legacy H2B order: a trusted DG-signed closure courrier recorded before
   *  any invitation (no longer reachable through the commands). */
  async function legacySignedClosure(d: D) {
    const draft = await pdf(d.dn.userId);
    const signed = await pdf(d.assistantDg.userId);
    for (const file of [draft, signed]) await pool.query(`UPDATE upload_assets SET linked_owner_type = 'phase_closure_document', linked_owner_id = $2, linked_at = now() WHERE id = $1`, [file.assetId, d.phase]);
    await pool.query(`INSERT INTO document_versions (owner_type, owner_id, file_url, mime_type, uploaded_by, is_current, trashed_at) VALUES ('phase_closure_document', $1, $2, 'application/pdf', $3, false, now())`, [d.phase, draft.fileUrl, d.dn.userId]);
    await pool.query(`INSERT INTO document_versions (owner_type, owner_id, file_url, mime_type, uploaded_by, is_current) VALUES ('phase_closure_document', $1, $2, 'application/pdf', $3, true)`, [d.phase, signed.fileUrl, d.assistantDg.userId]);
    const { id } = await one(
      `INSERT INTO phase_closure_circuits (phase_id, request_id, status, draft_document_url, signed_document_url, submitted_at, signature_sent_at, signed_at, created_by)
       VALUES ($1, $2, 'signed_returned', $3, $4, now() - interval '2 hours', now() - interval '2 hours', now() - interval '1 hour', $5) RETURNING id`,
      [d.phase, d.request, draft.fileUrl, signed.fileUrl, d.dn.userId]
    );
    return { id: id as number, draft, signed };
  }
  type D = Awaited<ReturnType<typeof dossier>>;

  async function deposit(d: D, file?: Awaited<ReturnType<typeof pdf>>) {
    const draft = file ?? await pdf(d.dn.userId);
    const view = await closure.startPhaseClosure(d.phase, d.dn.userId, await prepared(draft));
    return { id: view.id as number, draft };
  }
  async function signedFile(d: D) { return pdf(d.assistantDg.userId); }
  async function signedReturn(d: D, id: number, file?: Awaited<ReturnType<typeof pdf>>) {
    const signed = file ?? await signedFile(d);
    await closure.recordPhaseClosureReturn(id, d.assistantDg.userId, await prepared(signed));
    return signed;
  }
  async function fullClosure(d: D) {
    const { id, draft } = await deposit(d);
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    const signed = await signedReturn(d, id);
    return { id, draft, signed };
  }
  const audits = async (request: number, action: string) => (await one(`SELECT count(*)::int AS c FROM audit_logs WHERE request_id = $1 AND action = $2`, [request, action])).c as number;
  const state = async (d: D) => one(
    `SELECT p.status::text AS phase, p.closed_at, r.status::text AS request, c.status::text AS certificate,
            (SELECT status::text FROM phase_closure_circuits WHERE phase_id = p.id AND status <> 'cancelled') AS circuit
       FROM phases p JOIN requests r ON r.id = p.request_id JOIN certificates c ON c.request_id = r.id WHERE p.id = $1`,
    [d.phase]
  );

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
  const phaseLock = (d: D) => barrier('SELECT id FROM phases WHERE id = $1 FOR UPDATE', [d.phase]);

  // ── readiness at deposit ────────────────────────────────────────────────

  it('deposit needs complete H2A readiness and the handover; each missing condition is refused with its code', async () => {
    const cases: Array<[string, (d: D) => Promise<void>, string]> = [
      ['payment', async (d) => { await pool.query(`UPDATE payments SET status = 'pending_validation' WHERE phase_id = $1`, [d.phase]); }, 'M7_PAYMENT_NOT_VALIDATED'],
      ['certificate', async (d) => { await pool.query(`UPDATE certificates SET status = 'signed' WHERE id = $1`, [d.certificate]); }, 'M7_CERTIFICATE_NOT_ARCHIVED'],
      ['scan', async (d) => { fs.rmSync(d.scan.full); }, 'M7_CERTIFICATE_SCAN_INVALID'],
      ['broken letter', async (d) => { fs.writeFileSync(d.letters.mpm_acceptance.full, 'broken'); }, 'M7_DELIVERABLE_FILE_INVALID'],
      // ANO-09 - the closure courrier needs the recorded handover.
      ['archived, not invited', async (d) => { await pool.query(`UPDATE certificates SET status = 'archived', notified_at = NULL, collected_at = NULL WHERE id = $1`, [d.certificate]); }, 'M7_CERTIFICATE_NOT_COLLECTED'],
      ['invited, not handed over', async (d) => { await pool.query(`UPDATE certificates SET status = 'notified', collected_at = NULL WHERE id = $1`, [d.certificate]); }, 'M7_CERTIFICATE_NOT_COLLECTED'],
    ];
    for (const [label, breakIt, code] of cases) {
      const d = await dossier();
      await breakIt(d);
      await assert.rejects(deposit(d), { message: code }, label);
      assert.equal((await state(d)).circuit, null, label);
    }
    const pending = await dossier({ complete: false });
    await assert.rejects(deposit(pending), { message: 'M7_DELIVERABLE_APPLICABILITY_PENDING' });
    await deliverables.setM7Applicability(pending.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré' }, pending.dn);
    await deliverables.setM7Applicability(pending.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée' }, pending.dn);
    await assert.rejects(deposit(pending), { message: 'M7_DELIVERABLE_NOT_FINALIZED' });
    const ready = await dossier();
    const notPdf = await pdf(ready.dn.userId, 'GIF89a not a pdf');
    await assert.rejects(deposit(ready, notPdf), { message: 'M7_CLOSURE_FILE_INVALID' });
    const first = await deposit(ready);
    assert.equal((await deposit(ready, first.draft)).id, first.id, 'same asset: replay');
    assert.equal(await audits(ready.request, 'PHASE_CLOSURE_CREATED'), 1);
    await assert.rejects(deposit(ready), { message: 'PHASE_CLOSURE_ALREADY_EXISTS' });
  });

  // ── closure circuit; the signed return ends M7 ────────────────────────────

  it('ANO-09 deposit, send, signed return after the handover: M7 closed and the dossier completed once; replay writes nothing', async () => {
    const d = await dossier();
    const { id } = await deposit(d);
    assert.equal((await state(d)).circuit, 'submitted');
    await assert.rejects(deliverables.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, d.dn), { message: 'M7_DELIVERABLES_FROZEN' });
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    assert.equal(await audits(d.request, 'PHASE_CLOSURE_SENT_TO_DG'), 1, 'send replay');
    let s = await state(d);
    assert.deepEqual([s.circuit, s.phase, s.request], ['in_signature_circuit', 'open', 'in_progress'], 'not closed while in the DG circuit');
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), false, 'in signature: not trusted');
    const signed = await signedReturn(d, id);
    s = await state(d);
    assert.deepEqual([s.circuit, s.phase, s.request, s.certificate], ['signed_returned', 'closed', 'completed', 'collected']);
    assert.ok(s.closed_at instanceof Date);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSURE_RETURNED'), await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [1, 1, 1]);
    const closedAudit = await one(`SELECT details FROM audit_logs WHERE request_id = $1 AND action = 'PHASE_CLOSED'`, [d.request]);
    assert.equal(closedAudit.details.trigger, 'closure_signed_return');
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), true);
    assert.equal((await one('SELECT closure_document_url FROM phases WHERE id = $1', [d.phase])).closure_document_url, signed.fileUrl);
    const completedAt = (await one('SELECT updated_at FROM requests WHERE id = $1', [d.request])).updated_at;
    assert.equal(completedAt.getTime(), s.closed_at.getTime(), 'one timestamp');
    // exact replay of the signed return on the completed dossier: nothing written
    await signedReturn(d, id, signed);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSURE_RETURNED'), await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [1, 1, 1]);
    await assert.rejects(closure.cancelPhaseClosure(id, d.dn.userId, 'Trop tard'), { message: 'PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED' });
    await assert.rejects(deliverables.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: false }, d.dn), { message: 'DOSSIER_CLOSED' });
    const view = await deliverables.getM7DeliverablesView(d.request);
    assert.deepEqual([view.closure.state, view.closure.canInvite, view.closure.invitationBasis], ['signed_returned', false, 'documentary_approval']);
  });

  // ── trusted predicate ───────────────────────────────────────────────────

  it('hasTrustedM7Closure is true only for a coherent signed return', async () => {
    const none = await dossier();
    assert.equal(await trust.hasTrustedM7Closure(db, none.phase), false, 'no circuit');
    const { id } = await deposit(none);
    assert.equal(await trust.hasTrustedM7Closure(db, none.phase), false, 'submitted');
    await closure.cancelPhaseClosure(id, none.dn.userId, 'Erreur');
    assert.equal(await trust.hasTrustedM7Closure(db, none.phase), false, 'cancelled');

    const d = await dossier();
    const { signed, draft } = await fullClosure(d);
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), true);
    const m6 = (await one(`SELECT id FROM phases WHERE request_id = $1 AND phase_code = 'M6'`, [d.request])).id;
    assert.equal(await trust.hasTrustedM7Closure(db, m6), false, 'wrong phase');
    fs.writeFileSync(signed.full, 'corrupted');
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), false, 'broken PDF');
    fs.rmSync(signed.full);
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), false, 'missing PDF');
    fs.writeFileSync(signed.full, '%PDF-1.4 h2b');
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), true, 'restored');
    await pool.query(`UPDATE document_versions SET is_current = false WHERE owner_type = 'phase_closure_document' AND owner_id = $1 AND file_url = $2`, [d.phase, signed.fileUrl]);
    await pool.query(`UPDATE document_versions SET is_current = true, trashed_at = NULL WHERE owner_type = 'phase_closure_document' AND owner_id = $1 AND file_url = $2`, [d.phase, draft.fileUrl]);
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), false, 'unsigned draft current instead of the signed return');
    const view = await deliverables.getM7DeliverablesView(d.request);
    assert.deepEqual([view.closure.state, view.closure.canInvite], ['anomaly', false]);
  });

  // ── invitation gate, handover, grandfathering ───────────────────────────

  it('ANO-09: invitation without any courrier, once; handover keeps M7 open; the courrier then completes M7 and the dossier', async () => {
    const d = await dossier({ stage: 'archived' });
    assert.deepEqual((await deliverables.getM7DeliverablesView(d.request)).closure.canInvite, true, 'invitable before any courrier');
    const invited = await http('POST', `/api/certificates/${d.certificate}/notify`, { userId: d.dn.userId, roles: ['dn_supervisor'] });
    assert.equal(invited.status, 200, JSON.stringify(invited.json));
    await cert.notifyApplicant(d.certificate, d.dn.userId);
    assert.equal((await one(`SELECT count(*)::int AS c FROM notifications WHERE request_id = $1 AND event_type = 'CERTIFICATE_READY'`, [d.request])).c, 1);
    assert.equal(await audits(d.request, 'CERTIFICATE_STATUS_CHANGED'), 1);
    assert.equal((await state(d)).circuit, null, 'no courrier was needed');
    const invitedView = await deliverables.getM7DeliverablesView(d.request);
    assert.deepEqual([invitedView.closure.invitationBasis, invitedView.closure.state, invitedView.readiness.blockers.map((b: { code: string }) => b.code)], ['documentary_approval', 'not_ready', ['M7_CERTIFICATE_NOT_COLLECTED']]);
    // the closure courrier is refused before the handover (service and API)
    await assert.rejects(deposit(d), { message: 'M7_CERTIFICATE_NOT_COLLECTED' });
    const early = await http('POST', `/api/phase-closures/phases/${d.phase}`, d.dn, { uploadAssetId: (await pdf(d.dn.userId)).assetId });
    assert.deepEqual([early.status, early.json.code], [409, 'M7_CERTIFICATE_NOT_COLLECTED']);
    assert.equal(early.json.message ?? early.json.error, 'Le certificat doit avoir été remis au postulant avant le dépôt du courrier de clôture.');
    await cert.markCollected(d.certificate, d.dn.userId);
    let s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.closed_at, s.request, s.circuit], ['collected', 'open', null, 'in_progress', null]);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [0, 0]);
    assert.equal((await deliverables.getM7DeliverablesView(d.request)).closure.state, 'ready');
    const { id } = await deposit(d);
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    assert.deepEqual([(await state(d)).phase, (await state(d)).request], ['open', 'in_progress'], 'deposit and DG circuit never close M7');
    await signedReturn(d, id);
    s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.request, s.circuit], ['collected', 'closed', 'completed', 'signed_returned']);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [1, 1]);
  });

  it('invitation refused while the documentary approval or the certificate is not ready; nothing written', async () => {
    const pending = await dossier({ complete: false, stage: 'archived' });
    const refused = await http('POST', `/api/certificates/${pending.certificate}/notify`, { userId: pending.dn.userId, roles: ['dn_supervisor'] });
    assert.deepEqual([refused.status, refused.json.code], [409, 'M7_DELIVERABLE_APPLICABILITY_PENDING']);
    await deliverables.setM7Applicability(pending.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré' }, pending.dn);
    await deliverables.setM7Applicability(pending.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée' }, pending.dn);
    await assert.rejects(cert.notifyApplicant(pending.certificate, pending.dn.userId), { message: 'M7_DELIVERABLE_NOT_FINALIZED' });
    assert.equal((await deliverables.getM7DeliverablesView(pending.request)).closure.canInvite, false);
    // an M7 opened before H2A (no rows): missing rows are pending, never done
    const old = await dossier({ complete: false, stage: 'archived' });
    await pool.query('DELETE FROM m7_document_deliverables WHERE phase_id = $1', [old.phase]);
    await assert.rejects(cert.notifyApplicant(old.certificate, old.dn.userId), { message: 'M7_DELIVERABLE_APPLICABILITY_PENDING' });
    // file integrity: a finalized letter or the signed scan broken on disk
    const letter = await dossier({ stage: 'archived' });
    fs.writeFileSync(letter.letters.mpm_acceptance.full, 'broken');
    await assert.rejects(cert.notifyApplicant(letter.certificate, letter.dn.userId), { message: 'M7_DELIVERABLE_FILE_INVALID' });
    const scan = await dossier({ stage: 'archived' });
    fs.rmSync(scan.scan.full);
    await assert.rejects(cert.notifyApplicant(scan.certificate, scan.dn.userId), { message: 'M7_CERTIFICATE_SCAN_INVALID' });
    for (const d of [pending, old, letter, scan]) {
      assert.equal((await state(d)).certificate, 'archived');
      assert.equal((await one(`SELECT count(*)::int AS c FROM notifications WHERE request_id = $1 AND event_type = 'CERTIFICATE_READY'`, [d.request])).c, 0);
    }
  });

  it('grandfathered: a certificate invited before H2 is handed over; M7 stays open; no synthetic courrier or letter', async () => {
    const d = await dossier({ complete: false, stage: 'notified' });
    await pool.query('DELETE FROM m7_document_deliverables WHERE phase_id = $1', [d.phase]); // M7 opened before H2A
    await pool.query(`UPDATE certificates SET notified_at = now() - interval '10 days' WHERE id = $1`, [d.certificate]);
    assert.equal((await deliverables.getM7DeliverablesView(d.request)).closure.invitationBasis, 'pre_h2');
    await cert.markCollected(d.certificate, d.dn.userId);
    const s = await state(d);
    assert.deepEqual([s.phase, s.request, s.certificate, s.circuit], ['open', 'in_progress', 'collected', null]);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [0, 0]);
    assert.equal((await one('SELECT count(*)::int AS c FROM m7_document_deliverables WHERE phase_id = $1', [d.phase])).c, 8, 'rows from the first DN view only, none finalized');
    assert.equal((await one('SELECT count(*)::int AS c FROM m7_document_deliverables WHERE phase_id = $1 AND finalized_at IS NOT NULL', [d.phase])).c, 0);
    assert.equal((await one('SELECT count(*)::int AS c FROM phase_closure_circuits WHERE phase_id = $1', [d.phase])).c, 0);
    // prospective rules: the closure courrier waits for the documentary approval
    await assert.rejects(deposit(d), { message: 'M7_DELIVERABLE_APPLICABILITY_PENDING' });
  });

  it('grandfathered: a historical closed / completed M7 stays as is; replays write nothing; nothing reopened or synthesized', async () => {
    const d = await dossier();
    await pool.query(`UPDATE certificates SET notified_at = now() - interval '40 days', collected_at = now() - interval '30 days' WHERE id = $1`, [d.certificate]);
    await pool.query(`UPDATE phases SET status = 'closed', closed_at = now() - interval '30 days' WHERE id = $1`, [d.phase]);
    await pool.query(`UPDATE requests SET status = 'completed' WHERE id = $1`, [d.request]);
    const before = await one(`SELECT c.notified_at, c.collected_at, p.closed_at, (SELECT count(*)::int FROM audit_logs WHERE request_id = $2) AS audits
      FROM certificates c JOIN phases p ON p.id = $3 WHERE c.id = $1`, [d.certificate, d.request, d.phase]);
    assert.equal((await cert.markCollected(d.certificate, d.dn.userId)).status, 'collected');
    await assert.rejects(cert.notifyApplicant(d.certificate, d.dn.userId), { message: 'DOSSIER_CLOSED' });
    await assert.rejects(deposit(d), { message: 'DOSSIER_CLOSED' });
    const view = await deliverables.getM7DeliverablesView(d.request);
    assert.deepEqual([view.closure.state, view.closure.canInvite], ['not_ready', false]);
    const closureState = await closure.getPhaseClosureState(d.phase);
    assert.deepEqual([closureState.phaseStatus, closureState.closure, closureState.readiness], ['closed', null, null]);
    const afterRow = await one(`SELECT c.notified_at, c.collected_at, p.closed_at, (SELECT count(*)::int FROM audit_logs WHERE request_id = $2) AS audits
      FROM certificates c JOIN phases p ON p.id = $3 WHERE c.id = $1`, [d.certificate, d.request, d.phase]);
    assert.deepEqual(afterRow, before);
    const s = await state(d);
    assert.deepEqual([s.phase, s.request, s.circuit], ['closed', 'completed', null]);
  });

  it('grandfathered H2B order: courrier signed before the invitation; the handover then completes M7 once', async () => {
    const d = await dossier({ stage: 'archived' });
    const legacy = await legacySignedClosure(d);
    await cert.notifyApplicant(d.certificate, d.dn.userId);
    assert.equal((await deliverables.getM7DeliverablesView(d.request)).closure.invitationBasis, 'trusted_closure');
    assert.deepEqual([(await state(d)).phase, (await state(d)).request], ['open', 'in_progress']);
    await cert.markCollected(d.certificate, d.dn.userId);
    await cert.markCollected(d.certificate, d.dn.userId);
    const s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.request, s.circuit], ['collected', 'closed', 'completed', 'signed_returned']);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [1, 1]);
    assert.equal((await one(`SELECT details FROM audit_logs WHERE request_id = $1 AND action = 'PHASE_CLOSED'`, [d.request])).details.trigger, 'handover_after_signed_closure');
    assert.equal((await one('SELECT closure_document_url FROM phases WHERE id = $1', [d.phase])).closure_document_url, legacy.signed.fileUrl);
    assert.equal((await one('SELECT count(*)::int AS c FROM phase_closure_circuits WHERE phase_id = $1', [d.phase])).c, 1, 'no new circuit');
  });

  // ── degradation, cancellation ───────────────────────────────────────────

  it('a letter or the deposited courrier breaking after deposit blocks send and return; M7 stays open and the circuit stays', async () => {
    const d = await dossier();
    const { id, draft } = await deposit(d);
    fs.writeFileSync(d.letters.sms_manager_acceptance.full, 'broken');
    await assert.rejects(closure.markPhaseClosureInCircuit(id, d.reception.userId), { message: 'M7_DELIVERABLE_FILE_INVALID' });
    fs.writeFileSync(d.letters.sms_manager_acceptance.full, '%PDF-1.4 h2b');
    fs.writeFileSync(draft.full, 'broken');
    await assert.rejects(closure.markPhaseClosureInCircuit(id, d.reception.userId), { message: 'M7_CLOSURE_FILE_INVALID' });
    fs.writeFileSync(draft.full, '%PDF-1.4 h2b');
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    fs.rmSync(d.scan.full);
    await assert.rejects(signedReturn(d, id), { message: 'M7_CERTIFICATE_SCAN_INVALID' });
    const s = await state(d);
    assert.deepEqual([s.circuit, s.phase], ['in_signature_circuit', 'open']);
  });

  it('cancelling an unsigned courrier reopens non-finalized changes, keeps letters frozen, keeps M7 open, allows a new attempt', async () => {
    const d = await dossier();
    const { id } = await deposit(d);
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    await closure.cancelPhaseClosure(id, d.dn.userId, 'Erreur de date');
    assert.equal(await audits(d.request, 'PHASE_CLOSURE_CANCELLED'), 1);
    assert.equal((await state(d)).phase, 'open');
    await deliverables.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée au MPM, chapitre 4' }, d.dn);
    await assert.rejects(deliverables.uploadM7Deliverable(d.request, 'mpm_acceptance', (await pdf(d.dn.userId)).assetId, d.dn), { message: 'M7_DELIVERABLE_FINALIZED' });
    assert.deepEqual([(await state(d)).phase, (await state(d)).request], ['open', 'in_progress']);
    const second = await deposit(d);
    assert.notEqual(second.id, id);
  });

  // ── actors and inbox routes ─────────────────────────────────────────────

  it('only DN supervisor / SU deposit; Reception / Assistant DG run the circuit through the inbox; Finance and CI can do neither', async () => {
    const d = await dossier();
    const draftFor = async (as: { userId: number }) => (await pdf(as.userId)).assetId;
    for (const role of ['dn_agent', 's5_agent', 'r3_agent', 'reception', 'assistant_dg']) {
      const as = await user([role]);
      assert.equal((await http('POST', `/api/phase-closures/phases/${d.phase}`, as, { uploadAssetId: await draftFor(as) })).status, 403, role);
    }
    const created = await http('POST', `/api/phase-closures/phases/${d.phase}`, d.dn, { uploadAssetId: await draftFor(d.dn) });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const task = encodeURIComponent(`phase_closure:${created.json.id}`);
    for (const role of ['s5_agent', 'r3_agent', 'dn_agent']) {
      assert.equal((await http('POST', `/api/courrier-tasks/${task}/confirm-printed-for-signature`, await user([role]))).status, 403, role);
    }
    assert.equal((await http('POST', `/api/courrier-tasks/${task}/confirm-printed-for-signature`, d.reception)).status, 200);
    const signed = await signedFile(d);
    const returned = await http('POST', `/api/courrier-tasks/${task}/return-signed`, d.assistantDg, { uploadAssetId: signed.assetId });
    assert.equal(returned.status, 200, JSON.stringify(returned.json));
    const s = await state(d);
    assert.deepEqual([s.circuit, s.phase, s.request], ['signed_returned', 'closed', 'completed']);
  });

  // ── files and applicant projection ──────────────────────────────────────

  it('closure files: draft for DN / courrier roles only; signed return also for its own applicant; never Finance or CI', async () => {
    const d = await dossier();
    const { id, draft } = await deposit(d);
    const read = async (fileUrl: string, as: Parameters<typeof http>[2]) => ({
      direct: (await http('GET', fileUrl, as)).status,
      grant: (await http('POST', `${fileUrl}/access`, as)).status,
    });
    const s5 = await user(['s5_agent']);
    const ci = await user(['r3_agent']);
    const dnAgent = await user(['dn_agent']);
    for (const as of [d.dn, dnAgent, d.reception, d.assistantDg, await user(['SU'])]) assert.deepEqual(await read(draft.fileUrl, as), { direct: 200, grant: 200 }, as.roles[0]);
    for (const as of [s5, ci, { applicantId: d.applicant }]) assert.deepEqual(await read(draft.fileUrl, as), { direct: 404, grant: 404 });
    const mine = await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: d.applicant });
    assert.equal(mine.json.closureDocument, null);
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    const signed = await signedReturn(d, id);
    assert.deepEqual(await read(signed.fileUrl, { applicantId: d.applicant }), { direct: 200, grant: 200 });
    const foreign = await dossier({ complete: false });
    for (const as of [s5, ci, { applicantId: foreign.applicant }]) assert.deepEqual(await read(signed.fileUrl, as), { direct: 404, grant: 404 });
    assert.deepEqual(await read(draft.fileUrl, { applicantId: d.applicant }), { direct: 404, grant: 404 }, 'never the draft');
    const after = await http('GET', `/api/certificates/by-request/${d.request}`, { applicantId: d.applicant });
    assert.deepEqual(Object.keys(after.json.closureDocument).sort(), ['fileUrl', 'label', 'returnedAt']);
    assert.equal(after.json.closureDocument.fileUrl, signed.fileUrl);
    // Live revalidation: a Reception grant stops working when the role goes.
    const grant = await http('POST', `${signed.fileUrl}/access`, d.reception);
    assert.equal((await fetch(`${baseUrl}${grant.json.url}`)).status, 200);
    await pool.query('DELETE FROM user_roles WHERE user_id = $1', [d.reception.userId]);
    assert.equal((await fetch(`${baseUrl}${grant.json.url}`)).status, 403);
  });

  // ── races ───────────────────────────────────────────────────────────────

  for (const first of ['finalize', 'deposit'] as const) {
    it(`last letter finalized against the courrier deposit (${first} first): one coherent order`, async () => {
      const d = await dossier({ complete: false });
      await deliverables.setM7Applicability(d.request, 'quality_manual', { integratedInMpm: true, reason: 'Intégré' }, d.dn);
      await deliverables.setM7Applicability(d.request, 'capability_list', { integratedInMpm: true, reason: 'Intégrée' }, d.dn);
      for (const type of ALWAYS) {
        await deliverables.uploadM7Deliverable(d.request, type, (await pdf(d.dn.userId)).assetId, d.dn);
        if (type !== 'mpm_acceptance') await deliverables.finalizeM7Deliverable(d.request, type, d.dn);
      }
      const draft = await prepared(await pdf(d.dn.userId));
      const finalize = () => settle(deliverables.finalizeM7Deliverable(d.request, 'mpm_acceptance', d.dn));
      const depositIt = () => settle(closure.startPhaseClosure(d.phase, d.dn.userId, draft));
      const gate = await phaseLock(d);
      const a = first === 'finalize' ? finalize() : depositIt();
      await gate.waiters(1);
      const b = first === 'finalize' ? depositIt() : finalize();
      await gate.waiters(2);
      await gate.release();
      const [ra, rb] = await Promise.all([a, b]);
      if (first === 'finalize') {
        assert.deepEqual([ra.error, rb.error], [null, null]);
        assert.equal((await state(d)).circuit, 'submitted');
      } else {
        assert.equal(ra.error?.message, 'M7_DELIVERABLE_NOT_FINALIZED');
        assert.equal(rb.error, null);
        assert.equal((await state(d)).circuit, null);
      }
    });
  }

  it('the courrier send against a deliverable change: the change is frozen, the send goes through', async () => {
    const d = await dossier();
    const { id } = await deposit(d);
    const gate = await phaseLock(d);
    const sending = settle(closure.markPhaseClosureInCircuit(id, d.reception.userId));
    await gate.waiters(1);
    const changing = settle(deliverables.setM7Applicability(d.request, 'capability_list', { integratedInMpm: false }, d.dn));
    await gate.waiters(2);
    await gate.release();
    assert.equal((await sending).error, null);
    assert.equal((await changing).error?.message, 'M7_DELIVERABLES_FROZEN');
    assert.equal((await state(d)).circuit, 'in_signature_circuit');
  });

  for (const first of ['cancel', 'return'] as const) {
    it(`cancellation against the signed return (${first} first): never both`, async () => {
      const d = await dossier();
      const { id } = await deposit(d);
      await closure.markPhaseClosureInCircuit(id, d.reception.userId);
      const signed = await signedFile(d);
      const preparedSigned = await prepared(signed);
      const cancel = () => settle(closure.cancelPhaseClosure(id, d.dn.userId, 'Erreur'));
      const ret = () => settle(closure.recordPhaseClosureReturn(id, d.assistantDg.userId, preparedSigned));
      const gate = await phaseLock(d);
      const a = first === 'cancel' ? cancel() : ret();
      await gate.waiters(1);
      const b = first === 'cancel' ? ret() : cancel();
      await gate.waiters(2);
      await gate.release();
      const [ra, rb] = [await a, await b];
      assert.equal(ra.error, null);
      assert.equal(rb.error?.message, first === 'cancel' ? 'PHASE_CLOSURE_CANCELLED' : 'PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED');
      const statuses = (await pool.query('SELECT status::text FROM phase_closure_circuits WHERE phase_id = $1', [d.phase])).rows.map((r) => r.status);
      assert.deepEqual(statuses, [first === 'cancel' ? 'cancelled' : 'signed_returned']);
      assert.equal(await trust.hasTrustedM7Closure(db, d.phase), first === 'return');
      assert.equal((await state(d)).phase, first === 'return' ? 'closed' : 'open');
    });
  }

  for (const first of ['collect', 'deposit'] as const) {
    it(`ANO-09 handover against the courrier deposit (${first} first): no courrier before the committed handover`, async () => {
      const d = await dossier({ stage: 'notified' });
      const draft = await prepared(await pdf(d.dn.userId));
      const collect = () => settle(cert.markCollected(d.certificate, d.dn.userId));
      const depositIt = () => settle(closure.startPhaseClosure(d.phase, d.dn.userId, draft));
      const gate = await phaseLock(d);
      const a = first === 'collect' ? collect() : depositIt();
      await gate.waiters(1);
      const b = first === 'collect' ? depositIt() : collect();
      await gate.waiters(2);
      await gate.release();
      const [ra, rb] = [await a, await b];
      const s = await state(d);
      if (first === 'collect') {
        assert.deepEqual([ra.error, rb.error], [null, null]);
        assert.deepEqual([s.certificate, s.circuit, s.phase], ['collected', 'submitted', 'open']);
      } else {
        assert.equal(ra.error?.message, 'M7_CERTIFICATE_NOT_COLLECTED');
        assert.equal(rb.error, null);
        assert.deepEqual([s.certificate, s.circuit, s.phase], ['collected', null, 'open']);
      }
    });
  }

  it('two signed returns: the same file is one return and one completion; a different file loses', async () => {
    const d = await dossier();
    const { id } = await deposit(d);
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    const signed = await prepared(await signedFile(d));
    const other = await prepared(await signedFile(d));
    const gate = await phaseLock(d);
    const first = settle(closure.recordPhaseClosureReturn(id, d.assistantDg.userId, signed));
    await gate.waiters(1);
    const replay = settle(closure.recordPhaseClosureReturn(id, d.assistantDg.userId, signed));
    await gate.waiters(2);
    const late = settle(closure.recordPhaseClosureReturn(id, d.assistantDg.userId, other));
    await gate.waiters(3);
    await gate.release();
    // The late file finds the dossier completed by the first return.
    assert.deepEqual([(await first).error, (await replay).error, (await late).error?.message], [null, null, 'DOSSIER_CLOSED']);
    assert.equal(await audits(d.request, 'PHASE_CLOSURE_RETURNED'), 1);
    assert.deepEqual([await audits(d.request, 'PHASE_CLOSED'), await audits(d.request, 'REQUEST_COMPLETED')], [1, 1]);
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), true);
    const s = await state(d);
    assert.deepEqual([s.circuit, s.phase, s.request], ['signed_returned', 'closed', 'completed'], 'never a signed courrier with M7 open');
  });

  it('ANO-09 two invitations on the delivery readiness: one notification, one audit', async () => {
    const d = await dossier({ stage: 'archived' });
    const gate = await phaseLock(d);
    const both = Promise.all([settle(cert.notifyApplicant(d.certificate, d.dn.userId)), settle(cert.notifyApplicant(d.certificate, d.dn.userId))]);
    await gate.waiters(2);
    await gate.release();
    assert.deepEqual((await both).map((r) => r.error), [null, null]);
    assert.equal((await one(`SELECT count(*)::int AS c FROM notifications WHERE request_id = $1 AND event_type = 'CERTIFICATE_READY'`, [d.request])).c, 1);
    assert.equal(await audits(d.request, 'CERTIFICATE_STATUS_CHANGED'), 1);
  });

  // ── review fixes ────────────────────────────────────────────────────────

  it('replays survive later file damage; a closed dossier answers DOSSIER_CLOSED before any file check', async () => {
    const d = await dossier();
    const { id, draft } = await deposit(d);
    fs.writeFileSync(draft.full, 'damaged');
    assert.equal((await deposit(d, draft)).id, id, 'deposit replay');
    fs.writeFileSync(draft.full, '%PDF-1.4 h2b');
    await closure.markPhaseClosureInCircuit(id, d.reception.userId);
    const signed = await signedReturn(d, id);
    fs.writeFileSync(signed.full, 'damaged');
    await signedReturn(d, id, signed);
    assert.equal(await audits(d.request, 'PHASE_CLOSURE_RETURNED'), 1, 'return replay');
    const closed = await dossier();
    await pool.query("UPDATE requests SET status = 'rejected' WHERE id = $1", [closed.request]);
    await assert.rejects(deposit(closed, await pdf(closed.dn.userId, 'GIF89a not a pdf')), { message: 'DOSSIER_CLOSED' });
  });

  it('legacy: an invitation on a signed courrier damaged afterwards reads closure_anomaly; the handover is recorded, M7 is not completed on it', async () => {
    const d = await dossier({ stage: 'archived' });
    const { signed } = await legacySignedClosure(d);
    await cert.notifyApplicant(d.certificate, d.dn.userId);
    fs.writeFileSync(signed.full, 'damaged');
    const view = await deliverables.getM7DeliverablesView(d.request);
    assert.deepEqual([view.closure.state, view.closure.invitationBasis], ['anomaly', 'closure_anomaly']);
    await cert.markCollected(d.certificate, d.dn.userId);
    const s = await state(d);
    assert.deepEqual([s.certificate, s.phase, s.request], ['collected', 'open', 'in_progress'], 'reported, never repaired');
    assert.equal(await audits(d.request, 'PHASE_CLOSED'), 0);
  });

  it('a signed return pointing at the draft itself is never trusted', async () => {
    const d = await dossier();
    const { id, draft } = await fullClosure(d);
    await pool.query('UPDATE phase_closure_circuits SET signed_document_url = draft_document_url WHERE id = $1', [id]);
    await pool.query("UPDATE document_versions SET is_current = false, trashed_at = now() WHERE owner_type = 'phase_closure_document' AND owner_id = $1", [d.phase]);
    await pool.query("UPDATE document_versions SET is_current = true, trashed_at = NULL WHERE owner_type = 'phase_closure_document' AND owner_id = $1 AND file_url = $2", [d.phase, draft.fileUrl]);
    assert.equal(await trust.hasTrustedM7Closure(db, d.phase), false);
  });
});
