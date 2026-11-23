import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';

describe('FORMAL-RECON-3 exact Form010 source file authorization', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let server: Server;
  let base: string;
  let root: string;
  let closeDatabase: () => Promise<void>;
  let source: number;
  let support: number;
  let slot: number;
  let version: number;
  let audit: number;
  let proof: unknown;
  let sourceKey: string;
  let ownerCookie: string;
  let foreignCookie: string;
  let staffCookies: string[];
  const keys: string[] = [];
  const bytes = '%PDF-1.4 source';
  const tag = `gf${Date.now().toString(36)}${process.pid}`;
  const one = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0];

  before(async () => {
    pool = new pg.Pool(pgConnectionConfig());
    const [{ default: express }, { default: cookieParser }, { default: filesRoute }, service, database, jwt, guards, uploads] = await Promise.all([
      import('express'), import('cookie-parser'), import('./files.route.js'), import('../formal-request/formal-request.service.js'),
      import('../../shared/db/index.js'), import('../../shared/utils/jwt.js'), import('../../shared/guards/auth.middleware.js'),
      import('../../shared/uploads-root.js'),
    ]);
    root = uploads.UPLOADS_ROOT;
    closeDatabase = () => database.db.$client.end();
    const user = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Gate files',$2) RETURNING id", [tag, `${tag}@test.local`])).id;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [tag])).id;
    const addApplicant = async (suffix: string) => (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Applicant',$2,'x') RETURNING id", [org, `${tag}-${suffix}@test.local`])).id;
    const applicant = await addApplicant('owner');
    const foreign = await addApplicant('foreign');
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [tag, applicant, org])).id;
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M3','closed')", [request]);
    const phase = await service.openFormalPhase(request, user);
    const addAsset = async (name: string) => {
      const key = `tests/${tag}/${name}.pdf`;
      keys.push(key);
      await fs.mkdir(path.dirname(path.join(root, key)), { recursive: true });
      await fs.writeFile(path.join(root, key), bytes);
      const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_applicant_id,uploaded_from_app) VALUES('pending',$1,$2,'application/pdf',$3,$4,'portal') RETURNING id", [key, `${name}.pdf`, Buffer.byteLength(bytes), applicant])).id;
      const fileUrl = `/api/files/${id}`;
      await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, id]);
      return { assetId: id, fileUrl, originalName: `${name}.pdf`, mimeType: 'application/pdf', sizeBytes: Buffer.byteLength(bytes), uploadedByUserId: null, actor: { kind: 'applicant' as const, applicantId: applicant } };
    };
    const form = await addAsset('form010');
    const manual = await addAsset('support');
    source = form.assetId;
    support = manual.assetId;
    sourceKey = keys[0];
    await service.submitDocument(request, 'form_dn_air_r2_3_f_e_010', form);
    await service.submitDocument(request, 'quality_manual', manual);
    slot = (await one("SELECT id FROM formal_request_documents WHERE phase_id=$1 AND slot='form_dn_air_r2_3_f_e_010'", [phase.id])).id;
    version = (await one("SELECT id FROM document_versions WHERE owner_type='formal_request_document' AND owner_id=$1 AND is_current", [slot])).id;
    const row = await one("SELECT id,details FROM audit_logs WHERE request_id=$1 AND action='FORMAL_GATE_SUBMITTED'", [request]);
    audit = row.id;
    proof = row.details;
    const applicantCookie = (id: number) => `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: id, organisationId: org, email: 'test@test.local' })}`;
    ownerCookie = applicantCookie(applicant);
    foreignCookie = applicantCookie(foreign);
    staffCookies = ['reception', 'assistant_dg'].map(role => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: user, employeeCode: tag, roles: [role] })}`);
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/files', filesRoute);
    server = await new Promise<Server>(resolve => { const listener = app.listen(0, () => resolve(listener)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    for (const key of keys) await fs.rm(path.join(root, key), { force: true });
    await pool?.end();
    await closeDatabase?.();
  });

  const direct = (id: number, cookie: string) => fetch(`${base}/api/files/${id}`, { headers: { Cookie: cookie } });
  const grant = (id: number, cookie: string, disposition = 'inline') => fetch(`${base}/api/files/${id}/access`, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ disposition }),
  });
  async function denied() {
    for (const cookie of staffCookies) {
      assert.equal((await direct(source, cookie)).status, 404);
      assert.equal((await grant(source, cookie)).status, 404);
    }
  }

  it('reception and assistant DG read and download the exact slot-owned source', async () => {
    for (const cookie of staffCookies) {
      const response = await direct(source, cookie);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), bytes);
      for (const disposition of ['inline', 'attachment']) {
        const access = await grant(source, cookie, disposition);
        assert.equal(access.status, 200);
        const { url } = await access.json() as { url: string };
        const content = await fetch(`${base}${url}`);
        assert.equal(content.status, 200);
        assert.ok(content.headers.get('content-disposition')?.startsWith(`${disposition};`));
        assert.equal(await content.text(), bytes);
      }
      assert.equal((await direct(support, cookie)).status, 404);
      assert.equal((await grant(support, cookie)).status, 404);
    }
    assert.equal((await direct(source, ownerCookie)).status, 200);
    assert.equal((await grant(source, ownerCookie)).status, 200);
    assert.equal((await direct(source, foreignCookie)).status, 404);
    assert.equal((await grant(source, foreignCookie)).status, 404);
    assert.deepEqual(await one('SELECT linked_owner_type,linked_owner_id FROM upload_assets WHERE id=$1', [source]), {
      linked_owner_type: 'formal_request_document', linked_owner_id: slot,
    });
  });

  for (const [name, mutate, restore] of [
    ['non-current slot version', "UPDATE document_versions SET is_current=false WHERE id=$1", "UPDATE document_versions SET is_current=true WHERE id=$1"],
    ['trashed slot version', 'UPDATE document_versions SET trashed_at=now() WHERE id=$1', 'UPDATE document_versions SET trashed_at=null WHERE id=$1'],
    ['foreign version owner', 'UPDATE document_versions SET owner_id=-1 WHERE id=$1', 'UPDATE document_versions SET owner_id=$2 WHERE id=$1'],
  ]) it(`denies the source with ${name}`, async () => {
    await pool.query(mutate, [version]);
    try { await denied(); } finally { await pool.query(restore, name === 'foreign version owner' ? [version, slot] : [version]); }
  });

  for (const [name, mutate, restore] of [
    ['wrong slot URL', "UPDATE formal_request_documents SET file_url='/api/files/999999999' WHERE id=$1", 'UPDATE formal_request_documents SET file_url=$2 WHERE id=$1'],
    ['missing submission', "UPDATE formal_request_documents SET status='missing' WHERE id=$1", "UPDATE formal_request_documents SET status='submitted' WHERE id=$1"],
  ]) it(`denies the source with ${name}`, async () => {
    await pool.query(mutate, [slot]);
    try { await denied(); } finally { await pool.query(restore, name === 'wrong slot URL' ? [slot, `/api/files/${source}`] : [slot]); }
  });

  for (const [name, mutate, restore] of [
    ['foreign asset owner', 'UPDATE upload_assets SET linked_owner_id=-1 WHERE id=$1', 'UPDATE upload_assets SET linked_owner_id=$2 WHERE id=$1'],
    ['orphaned asset', 'UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', 'UPDATE upload_assets SET orphaned_at=null WHERE id=$1'],
    ['unstable asset URL', "UPDATE upload_assets SET file_url='/uploads/legacy.pdf' WHERE id=$1", 'UPDATE upload_assets SET file_url=$2 WHERE id=$1'],
  ]) it(`denies the source with ${name}`, async () => {
    await pool.query(mutate, [source]);
    try { await denied(); } finally {
      await pool.query(restore, name === 'foreign asset owner' ? [source, slot] : name === 'unstable asset URL' ? [source, `/api/files/${source}`] : [source]);
    }
  });

  it('denies a missing physical source', async () => {
    await fs.rm(path.join(root, sourceKey));
    try { await denied(); } finally { await fs.writeFile(path.join(root, sourceKey), bytes); }
  });

  for (const field of ['slotId', 'slotVersionId', 'circuitSourceVersionId']) it(`denies an incorrect circuit ${field} reference`, async () => {
    await pool.query('UPDATE audit_logs SET details=details || $2::jsonb WHERE id=$1', [audit, JSON.stringify({ [field]: -1 })]);
    try { await denied(); } finally { await pool.query('UPDATE audit_logs SET details=$2 WHERE id=$1', [audit, proof]); }
  });
});
