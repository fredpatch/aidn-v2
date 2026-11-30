import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { loadInspectionResultFacts, toInspectionResultEvidenceView } from './result-evidence.facts.js';

describe('D2 shared result-evidence facts', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let dbModule: typeof import('../../../shared/db/index.js');
  let uploadsRoot: string;
  const files: string[] = [];
  const tag = `d2facts${Date.now().toString(36)}${process.pid}`;
  let sequence = 0;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    dbModule = await import('../../../shared/db/index.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
  });

  after(async () => {
    for (const file of files) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  async function user(active = true) {
    const key = `D2F${process.pid}${++sequence}`;
    return (await one(
      "INSERT INTO users(employee_code,full_name,email,active) VALUES($1,'D2 facts',$2,$3) RETURNING id",
      [key, `${key}@test.local`, active]
    )).id as number;
  }

  async function fixture() {
    const actor = await user();
    const primary = await user();
    const key = `${tag}-r-${++sequence}`;
    const organisation = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Owner',$2,'x') RETURNING id", [organisation, `${key}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, organisation])).id;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'D2',$2,now()) RETURNING id", [request, actor])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, actor]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,'2026-11-25T08:00:00','Hangar','held','not_required') RETURNING id", [phase, primary])).id;
    const placeholder = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`placeholder-${key}`, actor])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,'2026-11-25T08:00:00','Hangar','D2',$3,$4,'confirmed',$5,now(),$6) RETURNING id", [phase, placeholder, primary, actor, applicant, visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, placeholder]);
    const resultPackage = (await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, actor])).id;
    return { actor, primary, applicant, request, phase, team, visit, plan, resultPackage };
  }

  async function evidence(ownerType: 'inspection_supervision_report' | 'inspection_fnc', ownerId: number, actor: number, label: string) {
    const bytes = `%PDF-1.4\n${label}\n%%EOF`;
    const storageKey = `tests/${tag}/${++sequence}-${label}.pdf`;
    const fullPath = path.join(uploadsRoot, storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, bytes);
    files.push(fullPath);
    const asset = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app,linked_owner_type,linked_owner_id,linked_at) VALUES($1,$2,$3,'application/pdf',$4,$5,'admin',$6,$7,now()) RETURNING id", [`pending-${tag}-${sequence}`, storageKey, `${label}.pdf`, Buffer.byteLength(bytes), actor, ownerType, ownerId])).id;
    const fileUrl = `/api/files/${asset}`;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, asset]);
    const documentVersion = (await one('INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES($1,$2,$3,\'application/pdf\',$4,true) RETURNING id', [ownerType, ownerId, fileUrl, actor])).id;
    return { asset, documentVersion, fileUrl };
  }

  async function createFnc(resultPackage: number, actor: number, suffix: string, withDocument: boolean) {
    const fnc = (await one('INSERT INTO inspection_fncs(result_package_id,client_creation_id,business_reference,description,created_by_user_id) VALUES($1,$2,$3,$4,$5) RETURNING id', [resultPackage, crypto.randomUUID(), `FNC-${suffix}`, `Description ${suffix}`, actor])).id;
    const document = withDocument ? await evidence('inspection_fnc', fnc, actor, `fnc-${suffix}`) : null;
    if (document) await pool.query('UPDATE inspection_fncs SET document_version_id=$1 WHERE id=$2', [document.documentVersion, fnc]);
    return { fnc, document };
  }

  it('treats valid supervision plus zero FNC as ready without synthetic rows or completion', async () => {
    const data = await fixture();
    await evidence('inspection_supervision_report', data.resultPackage, data.actor, 'supervision-zero');
    const facts = await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor });
    const view = toInspectionResultEvidenceView(facts);
    assert.equal(view?.fncCount, 0);
    assert.equal(view?.fncIncompleteCount, 0);
    assert.equal(view?.evidenceStage, 'result_evidence_ready_for_closure_cr');
    assert.equal(Number((await one('SELECT count(*) FROM inspection_fncs WHERE result_package_id=$1', [data.resultPackage])).count), 0);
    assert.equal((await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).completed_at, null);
  });

  it('keeps each FNC and its authoritative PDF independent', async () => {
    const data = await fixture();
    await evidence('inspection_supervision_report', data.resultPackage, data.actor, 'supervision-two');
    const a = await createFnc(data.resultPackage, data.actor, 'A', true);
    const b = await createFnc(data.resultPackage, data.actor, 'B', true);
    const view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor }));
    assert.equal(view?.fncCount, 2);
    assert.equal(view?.fncIncompleteCount, 0);
    assert.equal(view?.evidenceStage, 'result_evidence_ready_for_closure_cr');
    assert.notEqual(a.fnc, b.fnc);
    assert.notEqual(a.document?.asset, b.document?.asset);
    assert.notEqual(a.document?.documentVersion, b.document?.documentVersion);
    assert.deepEqual(view?.fncs.map(fnc => fnc.document?.assetId), [a.document?.asset, b.document?.asset]);
  });

  it('names the exact incomplete FNC until its own valid PDF exists', async () => {
    const data = await fixture();
    await evidence('inspection_supervision_report', data.resultPackage, data.actor, 'supervision-incomplete');
    const incomplete = await createFnc(data.resultPackage, data.actor, 'OPEN', false);
    let view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor }));
    assert.equal(view?.evidenceStage, 'result_evidence_in_progress');
    assert.deepEqual(view?.incompleteFncIds, [incomplete.fnc]);
    const own = await evidence('inspection_fnc', incomplete.fnc, data.actor, 'fnc-open');
    await pool.query('UPDATE inspection_fncs SET document_version_id=$1 WHERE id=$2', [own.documentVersion, incomplete.fnc]);
    view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor }));
    assert.equal(view?.evidenceStage, 'result_evidence_ready_for_closure_cr');
    assert.deepEqual(view?.incompleteFncIds, []);
  });

  it('removes mutation capabilities for inactive, foreign, passed, or completed contexts', async () => {
    const data = await fixture();
    const foreign = await user();
    let view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: foreign }));
    assert.equal(view?.capabilities.canCreateFnc, false);
    await pool.query('UPDATE users SET active=false WHERE id=$1', [data.actor]);
    view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor }));
    assert.equal(view?.capabilities.canUploadSupervisionReport, false);
    await pool.query('UPDATE users SET active=true WHERE id=$1', [data.actor]);
    await pool.query('UPDATE inspection_result_packages SET completed_at=now() WHERE id=$1', [data.resultPackage]);
    view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor }));
    assert.equal(view?.capabilities.canEditFnc, false);
  });

  it('rejects mismatched, orphaned, superseded, non-PDF, and physically missing evidence as incomplete', async () => {
    for (const variant of ['owner', 'orphaned', 'superseded', 'mime', 'missing']) {
      const data = await fixture();
      const report = await evidence('inspection_supervision_report', data.resultPackage, data.actor, `bad-${variant}`);
      if (variant === 'owner') await pool.query('UPDATE document_versions SET owner_id=owner_id+1000000 WHERE id=$1', [report.documentVersion]);
      if (variant === 'orphaned') await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [report.asset]);
      if (variant === 'superseded') await pool.query('UPDATE document_versions SET is_current=false WHERE id=$1', [report.documentVersion]);
      if (variant === 'mime') await pool.query("UPDATE upload_assets SET mime_type='text/plain' WHERE id=$1", [report.asset]);
      if (variant === 'missing') await fs.unlink(files.pop()!);
      const view = toInspectionResultEvidenceView(await loadInspectionResultFacts(dbModule.db, data.phase, { userId: data.actor }));
      assert.equal(view?.supervisionReport.present, false, variant);
      assert.notEqual(view?.evidenceStage, 'result_evidence_ready_for_closure_cr', variant);
    }
  });
});
