import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

describe('D2 result-evidence file and grant access', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let files: typeof import('./files.service.js');
  let uploads: typeof import('../uploads/uploads.service.js');
  let attachment: typeof import('../uploads/upload-attachment.js');
  let dbModule: typeof import('../../shared/db/index.js');
  let uploadsRoot: string;
  const physicalFiles: string[] = [];
  const tag = `D2A${process.pid}`;
  let sequence = 0;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    [files, uploads, attachment, dbModule] = await Promise.all([
      import('./files.service.js'),
      import('../uploads/uploads.service.js'),
      import('../uploads/upload-attachment.js'),
      import('../../shared/db/index.js'),
    ]);
    uploadsRoot = (await import('../../shared/uploads-root.js')).UPLOADS_ROOT;
  });

  after(async () => {
    for (const file of physicalFiles) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  async function user(role?: 'reception' | 'dn_agent' | 'dn_supervisor' | 'r3_agent' | 's5_agent' | 'SU') {
    const key = `${tag}${++sequence}`;
    const id = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'D2 access',$2) RETURNING id", [key, `${key}@test.local`])).id as number;
    if (role) await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id, role]);
    return id;
  }

  async function fixture() {
    const member = await user('reception');
    const dn = await user('dn_agent');
    const supervisor = await user('dn_supervisor');
    const ci = await user('r3_agent');
    const finance = await user('s5_agent');
    const su = await user('SU');
    const key = `${tag}R${++sequence}`;
    const organisation = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash,must_change_password) VALUES($1,'Owner',$2,'x',false) RETURNING id", [organisation, `${key}@test.local`])).id;
    const foreignApplicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash,must_change_password) VALUES($1,'Foreign',$2,'x',false) RETURNING id", [organisation, `foreign-${key}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, organisation])).id;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'D2',$2,now()) RETURNING id", [request, member])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, member]);
    const primary = await user();
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'Hangar','held','not_required') RETURNING id", [phase, primary])).id;
    const planDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',true) RETURNING id", [`plan-${key}`])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,now(),'Hangar','D2',$3,$4,'confirmed',$5,now(),$6) RETURNING id", [phase, planDocument, primary, member, applicant, visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, planDocument]);
    const resultPackage = (await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, member])).id;
    const fnc = (await one('INSERT INTO inspection_fncs(result_package_id,client_creation_id,description,created_by_user_id) VALUES($1,$2,\'FNC access\',$3) RETURNING id', [resultPackage, crypto.randomUUID(), member])).id;
    return { member, dn, supervisor, ci, finance, su, applicant, foreignApplicant, request, resultPackage, fnc };
  }

  async function evidence(
    ownerType: 'inspection_supervision_report' | 'inspection_fnc' | 'inspection_closure_meeting_cr' | 'inspection_closure_meeting_cr_signed',
    ownerId: number,
    uploader: number
  ) {
    const bytes = `%PDF-1.4\n${ownerType}-${sequence}\n%%EOF`;
    const storageKey = `tests/${tag}/${++sequence}.pdf`;
    const physicalPath = path.join(uploadsRoot, storageKey);
    await fs.mkdir(path.dirname(physicalPath), { recursive: true });
    await fs.writeFile(physicalPath, bytes);
    physicalFiles.push(physicalPath);
    const asset = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app,linked_owner_type,linked_owner_id,linked_at) VALUES($1,$2,'evidence.pdf','application/pdf',$3,$4,'admin',$5,$6,now()) RETURNING id", [`pending-${tag}-${sequence}`, storageKey, Buffer.byteLength(bytes), uploader, ownerType, ownerId])).id;
    const fileUrl = `/api/files/${asset}`;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, asset]);
    const documentVersion = (await one('INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES($1,$2,$3,\'application/pdf\',$4,true) RETURNING id', [ownerType, ownerId, fileUrl, uploader])).id;
    if (ownerType === 'inspection_fnc') await pool.query('UPDATE inspection_fncs SET document_version_id=$1 WHERE id=$2', [documentVersion, ownerId]);
    if (ownerType === 'inspection_closure_meeting_cr') await pool.query('UPDATE inspection_result_packages SET closure_prepared_document_version_id=$1 WHERE id=$2', [documentVersion, ownerId]);
    if (ownerType === 'inspection_closure_meeting_cr_signed') await pool.query('UPDATE inspection_result_packages SET closure_signed_document_version_id=$1 WHERE id=$2', [documentVersion, ownerId]);
    return { asset, documentVersion };
  }

  it('allows current evidence to final-team members, DN readers and live Cellule Inspection oversight, but not applicants or Finance', async () => {
    const data = await fixture();
    const supervision = await evidence('inspection_supervision_report', data.resultPackage, data.member);
    const fnc = await evidence('inspection_fnc', data.fnc, data.member);
    for (const asset of [supervision.asset, fnc.asset]) {
      assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.member, roles: ['reception'] }, asset));
      assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.dn, roles: ['dn_agent'] }, asset));
      assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.supervisor, roles: ['dn_supervisor'] }, asset));
      assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.su, roles: ['SU'] }, asset));
      // INSPECTION-V2G (FB-25): read-only oversight, from the live database role.
      assert.ok(await files.authorizeFile({ kind: 'staff', userId: data.ci, roles: ['r3_agent'] }, asset));
      assert.equal(await files.authorizeFile({ kind: 'staff', userId: data.finance, roles: ['s5_agent'] }, asset), null);
      assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, asset), null);
      assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.foreignApplicant }, asset), null);
    }
  });

  it('revalidates native-grant subjects and refuses superseded evidence', async () => {
    const data = await fixture();
    const current = await evidence('inspection_fnc', data.fnc, data.member);
    assert.ok(await files.authorizeProtectedEvidenceGrant({ kind: 'staff', userId: data.member }, current.asset));
    assert.equal(await files.authorizeProtectedEvidenceGrant({ kind: 'applicant', applicantId: data.applicant }, current.asset), null);
    await pool.query('UPDATE document_versions SET is_current=false,trashed_at=now() WHERE id=$1', [current.documentVersion]);
    assert.equal(await files.authorizeProtectedEvidenceGrant({ kind: 'staff', userId: data.member }, current.asset), null);
  });

  it('grants the prepared signature exception, then publishes only the integrity-valid completed dossier', async () => {
    const data = await fixture();
    const supervision = await evidence('inspection_supervision_report', data.resultPackage, data.member);
    const fnc = await evidence('inspection_fnc', data.fnc, data.member);
    const preparedOld = await evidence('inspection_closure_meeting_cr', data.resultPackage, data.member);

    assert.ok(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, preparedOld.asset));
    for (const asset of [supervision.asset, fnc.asset]) {
      assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, asset), null);
    }
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.foreignApplicant }, preparedOld.asset), null);

    await pool.query('UPDATE document_versions SET is_current=false,trashed_at=now() WHERE id=$1', [preparedOld.documentVersion]);
    const preparedCurrent = await evidence('inspection_closure_meeting_cr', data.resultPackage, data.member);
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, preparedOld.asset), null);
    assert.ok(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, preparedCurrent.asset));

    const signed = await evidence('inspection_closure_meeting_cr_signed', data.resultPackage, data.member);
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, signed.asset), null);
    await pool.query('UPDATE inspection_result_packages SET completed_at=now() WHERE id=$1', [data.resultPackage]);
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, preparedCurrent.asset), null);
    for (const asset of [supervision.asset, fnc.asset, signed.asset]) {
      assert.ok(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, asset));
      assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.foreignApplicant }, asset), null);
    }

    const signedStorage = (await one('SELECT storage_key FROM upload_assets WHERE id=$1', [signed.asset])).storage_key;
    await fs.unlink(path.join(uploadsRoot, signedStorage));
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, signed.asset), null);
    assert.equal(await files.authorizeFile({ kind: 'applicant', applicantId: data.applicant }, supervision.asset), null);
    assert.equal(await files.authorizeProtectedEvidenceGrant(
      { kind: 'applicant', applicantId: data.applicant }, supervision.asset
    ), null);
    assert.ok((await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).completed_at);
  });

  it('blocks generic target/source relink and trash operations even for SU', async () => {
    const data = await fixture();
    const linked = await evidence('inspection_supervision_report', data.resultPackage, data.member);
    const unlinked = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES($1,$2,'u.pdf','application/pdf',10,$3,'admin') RETURNING id", [`pending-u-${tag}`, `tests/${tag}/u.pdf`, data.su])).id;
    await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: unlinked, ownerType: 'inspection_fnc', ownerId: data.fnc, actorUserId: data.su }), /INSPECTION_RESULT_EVIDENCE_BUSINESS_OWNED/);
    await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: linked.asset, ownerType: 'payment_proof', ownerId: 1, actorUserId: data.su, allowRelink: true }), /INSPECTION_RESULT_EVIDENCE_BUSINESS_OWNED/);
    await assert.rejects(attachment.trashCurrentVersions(undefined as never, 'inspection_supervision_report', data.resultPackage), /INSPECTION_RESULT_EVIDENCE_BUSINESS_OWNED/);
    await assert.rejects(uploads.linkOrRelinkUploadAsset({ uploadAssetId: unlinked, ownerType: 'inspection_closure_meeting_cr', ownerId: data.resultPackage, actorUserId: data.su }), /INSPECTION_RESULT_EVIDENCE_BUSINESS_OWNED/);
    await assert.rejects(attachment.trashCurrentVersions(undefined as never, 'inspection_closure_meeting_cr_signed', data.resultPackage), /INSPECTION_RESULT_EVIDENCE_BUSINESS_OWNED/);
  });
});
