import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';

process.env.JWT_SECRET ??= 'preliminary-closure-access-test';
process.env.JWT_REFRESH_SECRET ??= 'preliminary-closure-access-refresh';
const databaseUrl = process.env.DATABASE_URL;

describe('FIX-C signed preliminary closure access (real PostgreSQL)', { skip: !databaseUrl && 'requires disposable DATABASE_URL' }, () => {
  let pool: pg.Pool;
  let server: Server;
  let baseUrl: string;
  let closeAppPool: () => Promise<void>;
  let getBundle: typeof import('../preliminary-evaluation/preliminary-evaluation.service.js').getBundleForRequest;
  let ownerCookie: string;
  let otherCookie: string;
  let staffCookies: string[];
  let user: number;
  let organisation: number;
  let applicant: number;
  let otherApplicant: number;
  let request: number;
  let phase: number;
  let draft: number;
  let signed: number;
  let uploadsRoot: string;
  const storageKeys: string[] = [];
  const tag = `CA${Date.now().toString(36)}${process.pid}`;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];

  before(async () => {
    pool = new pg.Pool(pgConnectionConfig(databaseUrl));
    const [{ default: express }, { default: cookieParser }, { default: filesRoute }, jwt, guards, dbModule, preliminary, uploads] = await Promise.all([
      import('express'), import('cookie-parser'), import('./files.route.js'), import('../../shared/utils/jwt.js'),
      import('../../shared/guards/auth.middleware.js'), import('../../shared/db/index.js'),
      import('../preliminary-evaluation/preliminary-evaluation.service.js'), import('../../shared/uploads-root.js'),
    ]);
    closeAppPool = () => dbModule.db.$client.end();
    getBundle = preliminary.getBundleForRequest;
    uploadsRoot = uploads.UPLOADS_ROOT;
    user = (await one(`INSERT INTO users(employee_code,full_name,email) VALUES($1,'DN',$2) RETURNING id`, [tag, `${tag}@test.local`])).id;
    organisation = (await one(`INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'Libreville') RETURNING id`, [tag])).id;
    const addApplicant = async (suffix: string) => (await one(`INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Applicant',$2,'x') RETURNING id`, [organisation, `${tag}-${suffix}@test.local`])).id as number;
    applicant = await addApplicant('owner');
    otherApplicant = await addApplicant('other');
    request = (await one(`INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id`, [tag, applicant, organisation])).id;
    phase = (await one(`INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M3','closed',now()) RETURNING id`, [request])).id;
    const addAsset = async (name: string) => {
      const key = `tests/${tag}/${name}.pdf`;
      storageKeys.push(key);
      await fs.mkdir(path.dirname(path.join(uploadsRoot, key)), { recursive: true });
      await fs.writeFile(path.join(uploadsRoot, key), '%PDF-test');
      const id = (await one(`INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,linked_owner_type,linked_owner_id,linked_at) VALUES('pending',$1,$2,'application/pdf',9,$3,'phase_closure_document',$4,now()) RETURNING id`, [key, `${name}.pdf`, user, phase])).id as number;
      await pool.query(`UPDATE upload_assets SET file_url=$2 WHERE id=$1`, [id, `/api/files/${id}`]);
      return id;
    };
    draft = await addAsset('draft');
    signed = await addAsset('signed');
    await pool.query(`INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,is_current,trashed_at) VALUES('phase_closure_document',$1,$2,'application/pdf',false,now()),('phase_closure_document',$1,$3,'application/pdf',true,null)`, [phase, `/api/files/${draft}`, `/api/files/${signed}`]);
    await pool.query(`UPDATE phases SET closure_document_url=$2 WHERE id=$1`, [phase, `/api/files/${signed}`]);
    await pool.query(`INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,signature_sent_at,signed_at,signed_document_url,created_by) VALUES($1,$2,'signed_returned',$3,now(),now(),$4,$5)`, [phase, request, `/api/files/${draft}`, `/api/files/${signed}`, user]);
    const applicantCookie = (id: number) => `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: id, organisationId: organisation, email: 'test@test.local' })}`;
    ownerCookie = applicantCookie(applicant);
    otherCookie = applicantCookie(otherApplicant);
    staffCookies = ['dn_supervisor', 'SU', 'reception', 'assistant_dg'].map(role => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: user, employeeCode: tag, roles: [role] })}`);
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/files', filesRoute);
    server = await new Promise<Server>(resolve => { const listening = app.listen(0, () => resolve(listening)); });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (pool) {
      await pool.query(`DELETE FROM document_versions WHERE owner_type='phase_closure_document' AND owner_id=$1`, [phase]);
      await pool.query(`DELETE FROM phase_closure_circuits WHERE phase_id=$1`, [phase]);
      await pool.query(`DELETE FROM upload_assets WHERE linked_owner_type='phase_closure_document' AND linked_owner_id=$1`, [phase]);
      await pool.query(`DELETE FROM phases WHERE id=$1`, [phase]);
      await pool.query(`DELETE FROM requests WHERE id=$1`, [request]);
      await pool.query(`DELETE FROM applicants WHERE id=ANY($1)`, [[applicant, otherApplicant]]);
      await pool.query(`DELETE FROM organisations WHERE id=$1`, [organisation]);
      await pool.query(`DELETE FROM users WHERE id=$1`, [user]);
      await pool.end();
    }
    for (const key of storageKeys) await fs.rm(path.join(uploadsRoot, key), { force: true });
    if (closeAppPool) await closeAppPool();
  });

  const direct = (id: number, cookie = ownerCookie) => fetch(`${baseUrl}/api/files/${id}`, { headers: { Cookie: cookie } });
  const grant = (id: number, cookie = ownerCookie, disposition = 'inline') => fetch(`${baseUrl}/api/files/${id}/access`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ disposition }) });

  it('owner reads the final signed asset and obtains protected inline and download grants', async () => {
    assert.equal((await direct(signed)).status, 200);
    for (const disposition of ['inline', 'attachment']) {
      const access = await grant(signed, ownerCookie, disposition);
      assert.equal(access.status, 200);
      const document = await access.json() as { url: string };
      assert.match(document.url, new RegExp(`^/api/files/${signed}/content\\?grant=`));
      const content = await fetch(`${baseUrl}${document.url}`);
      assert.equal(content.status, 200);
      assert.ok(content.headers.get('content-disposition')?.startsWith(`${disposition};`));
    }
  });

  it('other applicants and unsigned drafts receive 404 from both file paths', async () => {
    for (const [id, cookie] of [[signed, otherCookie], [draft, ownerCookie]] as const) {
      assert.equal((await direct(id, cookie)).status, 404);
      assert.equal((await grant(id, cookie)).status, 404);
    }
    for (const cookie of staffCookies) {
      assert.equal((await direct(signed, cookie)).status, 200);
      assert.equal((await direct(draft, cookie)).status, 200);
    }
  });

  it('projects only a safe stable signed document and omits staff circuit metadata', async () => {
    const bundle = await getBundle(request, 'applicant');
    assert.deepEqual((bundle as unknown as { signedClosureDocument: unknown }).signedClosureDocument, { fileUrl: `/api/files/${signed}` });
    assert.equal('circuit' in bundle, false);
    assert.equal('workflow' in bundle, false);
  });

  it('fails closed for open phases, in-progress closure, stale versions, mismatched URLs and foreign assets', async () => {
    const mutations: Array<[string, string]> = [
      [`UPDATE phases SET status='open',closed_at=null WHERE id=$1`, `UPDATE phases SET status='closed',closed_at=now() WHERE id=$1`],
      [`UPDATE phase_closure_circuits SET status='in_signature_circuit',signed_at=null,signed_document_url=null WHERE phase_id=$1`, `UPDATE phase_closure_circuits SET status='signed_returned',signed_at=now(),signed_document_url='/api/files/${signed}' WHERE phase_id=$1`],
      [`UPDATE document_versions SET is_current=false WHERE owner_type='phase_closure_document' AND owner_id=$1`, `UPDATE document_versions SET is_current=true WHERE owner_type='phase_closure_document' AND owner_id=$1 AND file_url='/api/files/${signed}'`],
      [`UPDATE document_versions SET trashed_at=now() WHERE owner_type='phase_closure_document' AND owner_id=$1 AND is_current`, `UPDATE document_versions SET trashed_at=null WHERE owner_type='phase_closure_document' AND owner_id=$1 AND is_current`],
      [`UPDATE phases SET closure_document_url='/api/files/${draft}' WHERE id=$1`, `UPDATE phases SET closure_document_url='/api/files/${signed}' WHERE id=$1`],
      [`UPDATE upload_assets SET linked_owner_id=$1+1000000 WHERE id=${signed}`, `UPDATE upload_assets SET linked_owner_id=$1 WHERE id=${signed}`],
    ];
    for (const [mutate, restore] of mutations) {
      await pool.query(mutate, [phase]);
      try {
        assert.equal((await direct(signed)).status, 404, mutate);
        assert.equal((await grant(signed)).status, 404, mutate);
        assert.equal((await getBundle(request, 'applicant') as unknown as { signedClosureDocument: unknown }).signedClosureDocument, null, mutate);
      } finally { await pool.query(restore, [phase]); }
    }
  });

  it('preserves applicant denial of M4 and M5 signed closure documents', async () => {
    for (const code of ['M4', 'M5']) {
      await pool.query(`UPDATE phases SET phase_code=$2 WHERE id=$1`, [phase, code]);
      try {
        assert.equal((await direct(signed)).status, 404);
        assert.equal((await grant(signed)).status, 404);
      } finally { await pool.query(`UPDATE phases SET phase_code='M3' WHERE id=$1`, [phase]); }
    }
  });
});
