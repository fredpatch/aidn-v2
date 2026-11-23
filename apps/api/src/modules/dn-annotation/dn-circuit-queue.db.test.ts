/** SESSION1-COCKPIT-1 - Circuit Directeur DN queue read model: bucket / state /
 *  owner / actionKey / blockReason / urgency computed server-side. Real
 *  PostgreSQL, skipped without DATABASE_URL (needs a migrated, disposable database). */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { OPERATIONAL_OWNERS } from '@aidn/shared';
import { seedOrientationFinal } from '../../shared/testing/preliminary-fixtures.js';
import { seedVerifiedFormalReturn } from '../../shared/testing/formal-fixtures.js';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = DATABASE_URL ? false : 'DATABASE_URL not set (needs a migrated, disposable database)';
const here = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_ROOT = path.resolve(here, '../../../uploads');

describe('SESSION1-COCKPIT-1 Directeur DN circuit queue (real PostgreSQL)', { skip }, () => {
  let pool: pg.Pool;
  let appPool: pg.Pool;
  let closeAppPool: () => Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let m: Record<string, any>;
  const tag = Date.now().toString(36);
  const createdAssetIds: number[] = [];
  const startedAt = new Date(Date.now() - 1000);
  let n = 0;
  let formalRecoverySeeded = false;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    const [dn, requests, uploads, attach, dbModule] = await Promise.all([
      import('./dn-annotation.service.js'),
      import('../requests/requests.service.js'),
      import('../uploads/asset-registration.js'),
      import('../uploads/upload-attachment.js'),
      import('../../shared/db/index.js'),
    ]);
    m = { dn, requests, uploads, attach, db: dbModule.db };
    appPool = dbModule.db.$client as pg.Pool;
    closeAppPool = () => dbModule.db.$client.end();
  });

  after(async () => {
    const { rows } = await pool.query('SELECT storage_key FROM upload_assets WHERE id = ANY($1)', [createdAssetIds]);
    for (const row of rows) fs.rmSync(path.join(UPLOADS_ROOT, row.storage_key), { force: true });
    const copies = await pool.query(`SELECT storage_key FROM upload_assets WHERE module_hint = 'dn-annotation' AND created_at >= $1`, [startedAt]);
    for (const row of copies.rows) fs.rmSync(path.join(UPLOADS_ROOT, row.storage_key), { force: true });
    await pool.end();
    await closeAppPool();
  });

  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];

  async function countQueries<T>(run: () => Promise<T>): Promise<{ count: number; value: T }> {
    const original = appPool.query.bind(appPool);
    let count = 0;
    (appPool as unknown as { query: unknown }).query = (...args: unknown[]) => {
      count += 1;
      return (original as (...a: unknown[]) => unknown)(...args);
    };
    try {
      const value = await run();
      return { count, value };
    } finally {
      (appPool as unknown as { query: unknown }).query = original;
    }
  }

  async function upload(userId: number, label: string) {
    const key = `staging/cq-${tag}-${++n}-${label}.pdf`;
    const full = path.join(UPLOADS_ROOT, key);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `%PDF-1.4 ${label}`);
    const { id } = await m.uploads.insertAssetWithAddress(m.db, {
      storageKey: key,
      originalName: `${label}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: 20,
      uploadedFromApp: 'admin',
      uploadedByUserId: userId,
    });
    createdAssetIds.push(id);
    return m.attach.prepareUploadAttachment(id, { kind: 'staff', userId });
  }

  /** An intake dossier whose DG circuit is in signature, with its deposit document. */
  async function dossierInDgCircuit() {
    const k = `${tag}${++n}`;
    const user = (await one(`INSERT INTO users (employee_code, full_name, email) VALUES ($1, 'Assistante CQ', $2) RETURNING id`, [`CQ${k}`, `cq-${k}@t.local`])).id;
    const org = (await one(`INSERT INTO organisations (name, normalized_name, legal_address) VALUES ($1, $1, 'Libreville') RETURNING id`, [`OMA CQ ${k}`])).id;
    const applicant = (await one(`INSERT INTO applicants (organisation_id, full_name, email, password_hash) VALUES ($1, 'P', $2, 'x') RETURNING id`, [org, `p-${k}@t.local`])).id;
    const request = (await one(
      `INSERT INTO requests (reference, applicant_id, organisation_id, request_type, status)
       VALUES ($1, $2, $3, 'issuance', 'submitted') RETURNING id`,
      [`DEM-CQ-${k}`, applicant, org]
    )).id;
    const circuit = (await one(
      `INSERT INTO dg_circuit_documents (entity_type, request_id, status, signature_sent_at)
       VALUES ('intake_request', $1, 'in_signature_circuit', now()) RETURNING id`,
      [request]
    )).id;
    const deposit = await upload(user, 'depot');
    await pool.query(
      `INSERT INTO document_versions (owner_type, owner_id, file_url, mime_type, is_current) VALUES ('dg_circuit_document', $1, $2, 'application/pdf', true)`,
      [circuit, deposit.fileUrl]
    );
    return { user, request, circuit, taskId: `dn_director_annotation:${request}` };
  }

  async function ensureFormalRecoveryCandidate() {
    if (formalRecoverySeeded) return;
    const d = await dossierInDgCircuit();
    await pool.query("UPDATE requests SET status='in_progress' WHERE id=$1", [d.request]);
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M4','open')", [d.request]);
    await seedVerifiedFormalReturn(pool, d.request, d.user);
    formalRecoverySeeded = true;
  }

  /** The DG return creates the DN circuit (status submitted). */
  async function dossierAtDnToSend() {
    const d = await dossierInDgCircuit();
    await m.requests.returnSignedFromDg(d.request, await upload(d.user, 'annote-dg'), d.user);
    return d;
  }

  const itemOf = async (requestId: number) =>
    (await m.dn.listDnAnnotationTasks({})).items.find((i: { requestId: number }) => i.requestId === requestId);

  it('T059: second-DG transmission is discoverable only after CI and disappears after the existing send command', async () => {
    await ensureFormalRecoveryCandidate();
    const d = await dossierInDgCircuit();
    const phase = await one(
      "INSERT INTO phases(request_id,phase_code,status) VALUES ($1,'M3','open') RETURNING id",
      [d.request]
    );
    await seedOrientationFinal(pool, phase.id, d.user);
    await pool.query(
      `INSERT INTO dg_circuit_documents(request_id,entity_type,status)
      VALUES ($1,'pre_evaluation','pending_review'),($1,'pre_evaluation_dn_annotation','pending_review')`,
      [d.request]
    );
    const proposal = await one(
      `INSERT INTO dossier_team_proposals(request_id,proposed_approval_number,proposed_by)
      VALUES ($1,'TEST-T059',$2) RETURNING id`,
      [d.request, d.user]
    );
    await pool.query(
      'INSERT INTO dossier_team_proposal_members(proposal_id,user_id) VALUES ($1,$2)',
      [proposal.id, d.user]
    );
    const doc = await upload(d.user, 'proposal-t059');
    await pool.query('UPDATE dossier_team_proposals SET proposal_document_url=$1 WHERE id=$2', [
      doc.fileUrl,
      proposal.id,
    ]);
    await pool.query(
      "UPDATE upload_assets SET linked_owner_type='dossier_team_proposal',linked_owner_id=$1 WHERE id=$2",
      [proposal.id, doc.assetId]
    );
    await pool.query(
      "INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,is_current) VALUES ('dossier_team_proposal',$1,$2,'application/pdf',true)",
      [proposal.id, doc.fileUrl]
    );
    const taskId = `pre_evaluation_proposal:${d.request}`;
    const task = async () =>
      (await m.dn.listDnAnnotationTasks({ bucket: 'to_send' })).items.find(
        (i: { id: string }) => i.id === taskId
      );
    assert.equal(await task(), undefined, 'no task before CI validation');
    await pool.query(
      'UPDATE dossier_team_proposals SET ci_validated_at=now(),ci_validated_by=$1 WHERE id=$2',
      [d.user, proposal.id]
    );
    const pending = await task();
    assert.ok(pending, 'validated proposal must appear on Assistante DN normal home');
    assert.equal(pending.requestReference.startsWith('DEM-CQ-'), true);
    assert.deepEqual(
      [pending.bucket, pending.state, pending.owner, pending.actionKey],
      ['to_send', 'action_required', OPERATIONAL_OWNERS.assistantDn, 'send_proposal_to_dg']
    );
    assert.equal(pending.phaseHref, `/demandes/${d.request}/phase-preliminaire`);
    assert.deepEqual(
      pending.availableActions,
      [],
      'never expose Directeur DN mutation for this task'
    );
    const oneCandidate = await countQueries(() => m.dn.listDnAnnotationTasks({}));
    const another = await dossierInDgCircuit();
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES ($1,'M3','open')", [
      another.request,
    ]);
    const incomplete = await one(
      `INSERT INTO dossier_team_proposals(request_id,proposed_approval_number,proposed_by,ci_validated_at,ci_validated_by)
      VALUES ($1,'LEGACY-INCOMPLETE',$2,now(),$2) RETURNING id`,
      [another.request, another.user]
    );
    const twoCandidates = await countQueries(() => m.dn.listDnAnnotationTasks({}));
    assert.equal(oneCandidate.count, 24);
    assert.equal(twoCandidates.count, 24, 'bulk policy reads including verified Formal recovery must not grow per candidate');
    assert.equal(
      (twoCandidates.value as { items: Array<{ id: string }> }).items.some(
        (i: { id: string }) => i.id === `pre_evaluation_proposal:${another.request}`
      ),
      false,
      'CI marker alone does not bypass capability'
    );
    await pool.query(
      'UPDATE dossier_team_proposals SET ci_validated_at=null,ci_validated_by=null WHERE id=$1',
      [incomplete.id]
    );
    const all = await m.dn.listDnAnnotationTasks({});
    assert.equal(all.items.filter((i: { id: string }) => i.id === taskId).length, 1);
    await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [doc.assetId]);
    assert.equal(await task(), undefined, 'same capability hides unavailable document');
    await pool.query('UPDATE upload_assets SET orphaned_at=null WHERE id=$1', [doc.assetId]);
    await pool.query("UPDATE phases SET status='closed' WHERE id=$1", [phase.id]);
    assert.equal(await task(), undefined, 'closed M3 has no transmission task');
    await pool.query("UPDATE phases SET status='open' WHERE id=$1", [phase.id]);
    const workflow = await import('../preliminary-workflow/preliminary-workflow.service.js');
    await workflow.sendValidatedProposalToDg(d.request, d.user);
    assert.equal(await task(), undefined, 'transmitted proposal leaves active queue');
    assert.equal(
      (await m.dn.listDnAnnotationTasks({})).items.some((i: { id: string }) => i.id === taskId),
      false
    );
  });

  it('submitted: to_send / action_required / Assistante DN / send_to_director, urgency normal', async () => {
    const d = await dossierAtDnToSend();
    const item = await itemOf(d.request);
    assert.deepEqual(
      [item.bucket, item.state, item.owner, item.actionKey, item.urgency],
      ['to_send', 'action_required', OPERATIONAL_OWNERS.assistantDn, 'send_to_director', 'normal']
    );
    assert.equal(item.blockReason, null);
    assert.equal('statusLabel' in item, false);
  });

  it('sent: with_director / waiting / Assistante DN / record_director_annotation; urgency normal however long (D10)', async () => {
    const d = await dossierAtDnToSend();
    await m.dn.sendToDirector(d.taskId, d.user);
    await pool.query(
      `UPDATE dg_circuit_documents SET signature_sent_at = now() - interval '30 days' WHERE request_id = $1 AND entity_type = 'dn_director_annotation'`,
      [d.request]
    );
    const item = await itemOf(d.request);
    assert.deepEqual(
      [item.bucket, item.state, item.owner, item.actionKey, item.urgency],
      ['with_director', 'waiting', OPERATIONAL_OWNERS.assistantDn, 'record_director_annotation', 'normal']
    );
    assert.ok(item.directorWorkingDays >= 15, 'the wait stays informational');
  });

  it('returned: returned / done / owner null / handed_to_dn', async () => {
    const d = await dossierAtDnToSend();
    await m.dn.sendToDirector(d.taskId, d.user);
    await m.dn.returnAnnotated(d.taskId, await upload(d.user, 'annote-directeur'), d.user);
    const item = await itemOf(d.request);
    assert.deepEqual(
      [item.bucket, item.state, item.owner, item.actionKey, item.urgency],
      ['returned', 'done', null, 'handed_to_dn', 'normal']
    );
  });

  it('B1: pending on a closed dossier is inactive in items and outside to_send / with_director counts', async () => {
    const d = await dossierAtDnToSend();
    const before = (await m.dn.listDnAnnotationTasks({})).counts;
    await pool.query(`UPDATE requests SET status = 'cancelled' WHERE id = $1`, [d.request]);
    const list = await m.dn.listDnAnnotationTasks({});
    const item = list.items.find((i: { requestId: number }) => i.requestId === d.request);
    assert.deepEqual(
      [item.bucket, item.state, item.owner, item.actionKey, item.blockReason, item.dossierClosed],
      ['inactive', 'done', null, 'none', 'dossier_closed', true]
    );
    assert.deepEqual(item.availableActions, []);
    assert.equal(list.counts.to_send, before.to_send - 1);
    assert.equal(list.counts.inactive, before.inactive + 1);
    const toSend = await m.dn.listDnAnnotationTasks({ bucket: 'to_send' });
    assert.ok(!toSend.items.some((i: { requestId: number }) => i.requestId === d.request));
  });

  it('issues exactly 12 queries with real Formal recovery evidence regardless of circuit count without pending CI proposals', async () => {
    await ensureFormalRecoveryCandidate();
    await dossierAtDnToSend();
    const first = await countQueries(() => m.dn.listDnAnnotationTasks({}));
    for (let i = 0; i < 3; i += 1) await dossierAtDnToSend();
    const second = await countQueries(() => m.dn.listDnAnnotationTasks({}));
    assert.equal(first.count, 12);
    assert.equal(second.count, 12);
  });
});
