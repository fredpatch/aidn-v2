import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pgConnectionConfig } from '../../shared/db/connection.js';

describe('inspection audit-plan file security (disposable PostgreSQL)', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let server: Server;
  let base: string;
  let root: string;
  let closeDatabase: () => Promise<void>;
  let relink: typeof import('../uploads/uploads.service.js').linkOrRelinkUploadAsset;
  let plan1: number;
  let asset1: number;
  let version1: number;
  let user: number;
  let applicant: number;
  let phase: number;
  let ownerCookie: string;
  let foreignCookie: string;
  const staffCookies = new Map<string, string>();
  const keys: string[] = [];
  const tag = `ipf${Date.now().toString(36)}${process.pid}`;
  const one = async (text: string, args: unknown[] = []) => (await pool.query(text, args)).rows[0];
  const addAsset = async (name: string) => {
    const key = `tests/${tag}/${name}.pdf`;
    keys.push(key);
    await fs.mkdir(path.dirname(path.join(root, key)), { recursive: true });
    await fs.writeFile(path.join(root, key), '%PDF-1.4 plan');
    const asset = await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES('pending',$1,$2,'application/pdf',13,$3,'admin') RETURNING id", [key, `${name}.pdf`, user]);
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${asset.id}`, asset.id]);
    return asset.id as number;
  };
  const addPlan = async (asset: number, version: number) => {
    const plan = (await one("SELECT nextval(pg_get_serial_sequence('inspection_audit_plans','id')) AS id")).id;
    const document = await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,is_current) VALUES('inspection_audit_plan',$1,$2,'application/pdf',true) RETURNING id", [plan, `/api/files/${asset}`]);
    await pool.query("INSERT INTO inspection_audit_plans(id,phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by) VALUES($1,$2,$3,$4,now(),'Libreville','Audit',$5,$5)", [plan, phase, version, document.id, user]);
    await pool.query("UPDATE upload_assets SET linked_owner_type='inspection_audit_plan',linked_owner_id=$1 WHERE id=$2", [plan, asset]);
    return { plan: Number(plan), document: Number(document.id) };
  };
  const grant = async (asset: number, cookie: string) => {
    const res = await fetch(`${base}/api/files/${asset}/access`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 200);
    return (await res.json() as { url: string }).url;
  };
  const status = async (url: string, cookie?: string) => (await fetch(`${base}${url}`, { headers: cookie ? { Cookie: cookie } : {} })).status;
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig());
    const [{ default: express }, { default: cookieParser }, { default: filesRoute }, jwt, guards, database, uploads, service] = await Promise.all([
      import('express'), import('cookie-parser'), import('./files.route.js'), import('../../shared/utils/jwt.js'),
      import('../../shared/guards/auth.middleware.js'), import('../../shared/db/index.js'), import('../../shared/uploads-root.js'), import('../uploads/uploads.service.js'),
    ]);
    closeDatabase = () => database.db.$client.end();
    relink = service.linkOrRelinkUploadAsset;
    root = uploads.UPLOADS_ROOT;
    user = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Plan files',$2) RETURNING id", [tag, `${tag}@test.local`])).id;
    await pool.query("INSERT INTO user_roles(user_id,role) VALUES($1,'dn_agent')", [user]);
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [tag])).id;
    const addApplicant = async (suffix: string) => (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash,must_change_password) VALUES($1,'Applicant',$2,'x',false) RETURNING id", [org, `${tag}-${suffix}@test.local`])).id;
    applicant = await addApplicant('owner');
    const foreign = await addApplicant('foreign');
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [tag, applicant, org])).id;
    phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id;
    asset1 = await addAsset('v1');
    ({ plan: plan1, document: version1 } = await addPlan(asset1, 1));
    ownerCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', email: 'files@test.local', applicantId: applicant, organisationId: org })}`;
    foreignCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', email: 'files@test.local', applicantId: foreign, organisationId: org })}`;
    for (const role of ['dn_agent', 'dn_supervisor', 'SU', 's5_agent', 'r3_agent']) {
      staffCookies.set(role, `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: user, employeeCode: tag, roles: [role] })}`);
    }
    const app = express(); app.use(express.json(), cookieParser()); app.use('/api/files', filesRoute);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (root) for (const key of keys) await fs.rm(path.join(root, key), { force: true });
    if (pool) await pool.end();
    if (closeDatabase) await closeDatabase();
  });
  it('owner reads current; foreign applicant, Finance and R3 cannot read or issue grants', async () => {
    assert.equal(await status(`/api/files/${asset1}`, ownerCookie), 200);
    for (const cookie of [foreignCookie, staffCookies.get('s5_agent')!, staffCookies.get('r3_agent')!]) {
      assert.equal(await status(`/api/files/${asset1}`, cookie), 404);
      const res = await fetch(`${base}/api/files/${asset1}/access`, { method: 'POST', headers: { Cookie: cookie } });
      assert.equal(res.status, 404);
    }
  });
  it('a previously issued owner grant is revoked by V2; DN history grant and direct history remain authorized', async () => {
    const ownerGrant = await grant(asset1, ownerCookie);
    const dnGrant = await grant(asset1, staffCookies.get('dn_agent')!);
    assert.equal(await status(ownerGrant), 200);
    await pool.query('UPDATE inspection_audit_plans SET superseded_at=now() WHERE id=$1', [plan1]);
    const asset2 = await addAsset('v2'); await addPlan(asset2, 2);
    assert.equal(await status(`/api/files/${asset1}`, ownerCookie), 404);
    assert.equal(await status(`/api/files/${asset2}`, ownerCookie), 200);
    // Ambient staff cookies cannot upgrade the signed applicant grant.
    assert.equal(await status(ownerGrant, staffCookies.get('SU')), 403);
    assert.equal(await status(dnGrant, `${ownerCookie}; ${staffCookies.get('dn_agent')}`), 200);
    for (const role of ['dn_agent', 'dn_supervisor', 'SU']) assert.equal(await status(`/api/files/${asset1}`, staffCookies.get(role)), 200);
  });
  it('checks the exact pinned version, owner, current-document state and asset orphan state', async () => {
    for (const change of ["owner_id=owner_id+100000", 'is_current=false', 'trashed_at=now()']) {
      await pool.query(`UPDATE document_versions SET ${change} WHERE id=$1`, [version1]);
      assert.equal(await status(`/api/files/${asset1}`, staffCookies.get('dn_agent')), 404);
      assert.equal(await status(`/api/files/${asset1}`, staffCookies.get('SU')), 404);
      await pool.query("UPDATE document_versions SET owner_id=$1,is_current=true,trashed_at=null WHERE id=$2", [plan1, version1]);
    }
    await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [asset1]);
    assert.equal(await status(`/api/files/${asset1}`, staffCookies.get('dn_agent')), 404);
    await pool.query('UPDATE upload_assets SET orphaned_at=null WHERE id=$1', [asset1]);
  });
  it('generic relink denies both a plan-owned source and a plan target', async () => {
    await assert.rejects(relink({ uploadAssetId: asset1, ownerType: 'payment_proof', ownerId: 123, actorUserId: user, allowRelink: true }), /INSPECTION_AUDIT_PLAN_IMMUTABLE/);
    const unlinked = await addAsset('target');
    await assert.rejects(relink({ uploadAssetId: unlinked, ownerType: 'inspection_audit_plan', ownerId: plan1, actorUserId: user }), /INSPECTION_AUDIT_PLAN_IMMUTABLE/);
  });
  it('a stale SU preflight cannot steal an asset concurrently linked to a plan', async () => {
    const asset = await addAsset('race');
    const locker = await pool.connect();
    await locker.query('BEGIN');
    await locker.query('SELECT id FROM upload_assets WHERE id=$1 FOR UPDATE', [asset]);
    const pending = relink({ uploadAssetId: asset, ownerType: 'payment_proof', ownerId: 123, actorUserId: user, allowRelink: true });
    // Install rejection handling now; it is inspected after releasing the lock.
    const outcome = pending.then(() => null, error => error as Error);
    try {
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        const row = await one("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%update%upload_assets%'");
        if (row.n > 0) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(waiting, true, 'SU conditional update must be waiting behind the workflow asset lock');
      await locker.query("UPDATE upload_assets SET linked_owner_type='inspection_audit_plan',linked_owner_id=$1 WHERE id=$2", [plan1, asset]);
      await locker.query('COMMIT');
      const result = await outcome;
      assert.match(result?.message ?? '', /UPLOAD_ASSET_ALREADY_LINKED|INSPECTION_AUDIT_PLAN_IMMUTABLE/);
      assert.deepEqual(await one('SELECT linked_owner_type, linked_owner_id FROM upload_assets WHERE id=$1', [asset]), { linked_owner_type: 'inspection_audit_plan', linked_owner_id: plan1 });
      assert.equal((await one("SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND action='UPLOAD_ASSET_RELINKED'", [asset])).n, 0);
    } finally { await locker.query('ROLLBACK'); locker.release(); }
  });
});
