import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { InternalRole } from '@aidn/shared';
import type { SiteInspectionBundle, InspectionQueueResponse } from '../site-inspection.types.js';
type PerformedResult = Awaited<ReturnType<typeof import('./execution.service.js')['recordInspectionPerformed']>>;

describe('D1 real execution transaction', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool, service: typeof import('../site-inspection.service.js'), db: typeof import('../../../shared/db/index.js'), root: string;
  const tag = `d1${Date.now().toString(36)}${process.pid}`; let n = 0; const files: string[] = [];
  const one = async (q: string, args: unknown[] = []) => (await pool.query(q,args)).rows[0];
  before(async () => { pool = new pg.Pool({ connectionString: process.env.DATABASE_URL }); service = await import('../site-inspection.service.js'); db = await import('../../../shared/db/index.js'); root = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT; });
  after(async () => { for (const file of files) await fs.unlink(file).catch(() => {}); if(root) await fs.rmdir(path.join(root,'tests',tag)).catch(() => {}); await pool?.end(); await db?.db.$client.end(); });
  async function user() { const k = `${tag}${++n}`; return (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'D1 actor',$2) RETURNING id",[k,`${k}@test.local`])).id as number; }
  async function fixture() {
    const actor = await user(), primary = await user(), foreign = await user(), k = `${tag}${++n}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id",[k])).id;
    const owner = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Owner',$2,'x') RETURNING id",[org,`${k}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id",[k,owner,org])).id;
    const phase = (await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M6') RETURNING id",[request])).id;
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'validated')",[phase]);
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'D1',$2,now()) RETURNING id",[request,actor])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)',[team,actor]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,confirmation_status) VALUES($1,'site_visit',$2,'2026-11-25T08:00:00','Hangar','not_required') RETURNING id",[phase,primary])).id;
    const key = `tests/${tag}/${++n}.pdf`, full = path.join(root,key), bytes = '%PDF-1.4 D1 execution test';
    await fs.mkdir(path.dirname(full),{recursive:true}); await fs.writeFile(full,bytes); files.push(full);
    const asset = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES($1,$2,'plan.pdf','application/pdf',$3,$4,'admin') RETURNING id",[`pending-${k}`,key,Buffer.byteLength(bytes),actor])).id;
    const url = `/api/files/${asset}`; await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2',[url,asset]);
    const doc = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id",[url,actor])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,'2026-11-25T08:00:00','Hangar','D1',$3,$4,'confirmed',$5,now(),$6) RETURNING id",[phase,doc,primary,actor,owner,visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2',[plan,doc]); await pool.query("UPDATE upload_assets SET linked_owner_type='inspection_audit_plan',linked_owner_id=$1 WHERE id=$2",[plan,asset]);
    return { actor,primary,foreign,request,phase,team,visit,doc,plan, asset, body: {expectedPlanId:plan,expectedDocumentVersionId:doc} };
  }
  const state = async (d: Awaited<ReturnType<typeof fixture>>) => ({ visit: await one('SELECT status FROM meetings WHERE id=$1',[d.visit]), packages:Number((await one('SELECT count(*) FROM inspection_result_packages WHERE phase_id=$1',[d.phase])).count), audits:Number((await one("SELECT count(*) FROM audit_logs WHERE action='SITE_VISIT_HELD' AND entity_id=$1",[d.visit])).count) });
  it('allows non-primary final member, returns original replay, never closes M6', async () => {
    const d = await fixture();
    const first = await service.markAssignedSiteVisitHeld(d.visit,d.actor,{...d.body,performedAt:'2026-11-25T09:30:00+01:00'},['dn_agent']) as PerformedResult;
    assert.equal(first.performedAt.toISOString(),'2026-11-25T08:30:00.000Z'); assert.equal(first.performedBy,d.actor); assert.ok(first.recordedAt > first.performedAt);
    const retry = await service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body,['dn_agent']) as PerformedResult; assert.equal(retry.resultPackageId,first.resultPackageId); assert.equal(retry.performedAt.getTime(),first.performedAt.getTime());
    await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,{...d.body,performedAt:'2026-11-24T09:30:00Z'},['dn_agent']),/INSPECTION_EXECUTION_CONFLICT/);
    assert.deepEqual(await state(d),{visit:{status:'held'},packages:1,audits:1});
    assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1',[d.phase]),{status:'open',closed_at:null});
    assert.equal(Number((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'",[d.request])).count),0);
    const certificates = await import('../../certificates/certificates.service.js');
    await assert.rejects(certificates.openDeliveryPhase(d.request,d.actor),/M6_NOT_CLOSED/);
  });
  it('refuses every nonmember role and inactive members without writing', async () => {
    const d = await fixture();
    for(const roles of [['dn_agent'],['r3_agent'],['ci_agent'],['SU']]) await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.primary,d.body,roles),/INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    await pool.query('UPDATE users SET active=false WHERE id=$1',[d.actor]);
    await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body,['SU']),/INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    assert.deepEqual(await state(d),{visit:{status:'scheduled'},packages:0,audits:0});
  });
  it('rejects pinned stale documents, broken evidence and unpinned managed command', async () => {
    const d = await fixture();
    await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,{}),/INSPECTION_EXECUTION_INPUT_INVALID/);
    await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,{...d.body,expectedDocumentVersionId:d.doc+1}),/AUDIT_PLAN_STALE/);
    await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1',[d.asset]);
    await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body),/AUDIT_PLAN_EVIDENCE_REQUIRED/);
    assert.deepEqual(await state(d),{visit:{status:'scheduled'},packages:0,audits:0});
  });
  it('managed scalar verdict is forbidden before and after performed, including broken plans', async () => {
    const d = await fixture();
    await assert.rejects(service.submitInspectionVerdict(d.phase,d.primary,'compliant','legacy'),/INSPECTION_LEGACY_VERDICT_NOT_ALLOWED/);
    await service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body);
    await assert.rejects(service.submitInspectionVerdict(d.phase,d.primary,'compliant','legacy'),/INSPECTION_LEGACY_VERDICT_NOT_ALLOWED/);
    await pool.query('UPDATE document_versions SET is_current=false WHERE id=$1',[d.doc]);
    await assert.rejects(service.submitInspectionVerdict(d.phase,d.primary,'compliant','legacy'),/INSPECTION_LEGACY_VERDICT_NOT_ALLOWED/);
    assert.equal(Number((await one('SELECT count(*) FROM site_inspections WHERE phase_id=$1',[d.phase])).count),0);
  });
  it('audit insertion failure rolls visit and package back', async () => {
    const d = await fixture(); const trigger=`d1_fail_${process.pid}`;
    await pool.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='SITE_VISIT_HELD' AND NEW.entity_id=${d.visit} THEN RAISE EXCEPTION 'D1 injected audit failure'; END IF; RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
    try { await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body),(error: unknown) => error instanceof Error && String(error.cause).includes('D1 injected audit failure'));  assert.deepEqual(await state(d),{visit:{status:'scheduled'},packages:0,audits:0}); }
    finally { await pool.query(`DROP TRIGGER ${trigger} ON audit_logs`); await pool.query(`DROP FUNCTION ${trigger}()`); }
  });
  it('serializes exact concurrent retries at the payment barrier into one package and event', async () => {
    const d = await fixture(), locker = await pool.connect();
    await locker.query('BEGIN'); await locker.query('SELECT id FROM payments WHERE phase_id=$1 FOR UPDATE',[d.phase]);
    const jobs = [service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body),service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body)];
    try {
      let blocked=0; const deadline=Date.now()+10000;
      while(Date.now()<deadline) { blocked=Number((await one("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%payments%' ")).n); if(blocked>=2) break; }
      assert.ok(blocked>=2,'both commands reached payment lock'); await locker.query('COMMIT');
      const [a,b] = await Promise.all(jobs) as PerformedResult[]; assert.equal(a.resultPackageId,b.resultPackageId);
      assert.deepEqual(await state(d),{visit:{status:'held'},packages:1,audits:1});
    } finally { await locker.query('ROLLBACK'); locker.release(); await Promise.allSettled(jobs); }
  });
  it('rejects each independent readiness failure without partial state', async () => {
    // Each mutation isolates one authoritative execution prerequisite.
    for(const variant of ['payment','pending','owner','superseded','visit_phase','visit_type','rescheduled','no_show','old_held','phase','M7','dossier','team']) {
      const d = await fixture();
      if(variant==='payment') await pool.query("UPDATE payments SET status='pending_validation' WHERE phase_id=$1",[d.phase]);
      if(variant==='pending') await pool.query("UPDATE inspection_audit_plans SET applicant_status='pending_response',responded_by_applicant_id=null,responded_at=null,site_visit_id=null WHERE id=$1",[d.plan]);
      if(variant==='owner') { const foreign=await fixture(); await pool.query('UPDATE inspection_audit_plans SET responded_by_applicant_id=(SELECT applicant_id FROM requests WHERE id=$1) WHERE id=$2',[foreign.request,d.plan]); }
      if(variant==='superseded') await pool.query('UPDATE inspection_audit_plans SET superseded_at=now() WHERE id=$1',[d.plan]);
      if(variant==='visit_phase') { const foreign=await fixture(); await pool.query('UPDATE meetings SET phase_id=$1 WHERE id=$2',[foreign.phase,d.visit]); }
      if(variant==='visit_type') await pool.query("UPDATE meetings SET meeting_type='formal',confirmation_status='confirmed',confirmed_at=now() WHERE id=$1",[d.visit]);
      if(['rescheduled','no_show','old_held'].includes(variant)) await pool.query('UPDATE meetings SET status=$1 WHERE id=$2',[variant==='old_held'?'held':variant,d.visit]);
      if(variant==='phase') await pool.query("UPDATE phases SET status='closed' WHERE id=$1",[d.phase]);
      if(variant==='M7') await pool.query("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7')",[d.request]);
      if(variant==='dossier') await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1",[d.request]);
      if(variant==='team') await pool.query('DELETE FROM dossier_team_members WHERE team_id=$1',[d.team]);
      await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body),variant);
      const after=await state(d); assert.equal(after.packages,0,variant); assert.equal(after.audits,0,variant);
      assert.equal(after.visit.status,variant==='old_held'?'held':variant==='rescheduled'?'rescheduled':variant==='no_show'?'no_show':'scheduled',variant);
    }
  });
  it('serializes different final-team members: one execution wins and the other cannot replay its identity', async () => {
    const d = await fixture(), second = await fixture(), locker = await pool.connect();
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [d.team, second.actor]);
    await locker.query('BEGIN');
    await locker.query('SELECT id FROM payments WHERE phase_id=$1 FOR UPDATE', [d.phase]);
    const jobs = [d.actor, second.actor].map(actor => service.markAssignedSiteVisitHeld(d.visit, actor, d.body));
    // Install rejection handlers immediately while holding the deterministic barrier.
    const settled = Promise.allSettled(jobs);
    try {
      const deadline = Date.now() + 10000;
      let blocked = 0;
      while (Date.now() < deadline) {
        blocked = Number((await one("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%payments%' ")).n);
        if (blocked >= 2) break;
      }
      assert.ok(blocked >= 2, 'both distinct members reached the payment-row barrier');
      await locker.query('COMMIT');
      const results = await settled;
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      const rejected = results.find(result => result.status === 'rejected');
      assert.ok(rejected?.status === 'rejected');
      assert.match(String(rejected.reason), /INSPECTION_EXECUTION_CONFLICT/);
      const winner = results.find(result => result.status === 'fulfilled');
      assert.ok(winner?.status === 'fulfilled');
      const result = winner.value as PerformedResult;
      assert.ok([d.actor, second.actor].includes(result.performedBy));
      assert.deepEqual(await state(d), { visit: { status: 'held' }, packages: 1, audits: 1 });
      assert.equal((await one('SELECT created_by_user_id FROM inspection_result_packages WHERE phase_id=$1', [d.phase])).created_by_user_id, result.performedBy);
    } finally {
      await locker.query('ROLLBACK'); locker.release(); await settled;
    }
  });
  it('package insert failure rolls back held and audit', async () => {
    const d=await fixture(), trigger='d1_package_fail_'+process.pid;
    await pool.query('CREATE FUNCTION '+trigger+'() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.phase_id='+d.phase+" THEN RAISE EXCEPTION 'D1 injected package failure'; END IF; RETURN NEW; END $$");
    await pool.query('CREATE TRIGGER '+trigger+' BEFORE INSERT ON inspection_result_packages FOR EACH ROW EXECUTE FUNCTION '+trigger+'()');
    try { await assert.rejects(service.markAssignedSiteVisitHeld(d.visit,d.actor,d.body),(error: unknown)=>error instanceof Error && String(error.cause).includes('D1 injected package failure')); assert.deepEqual(await state(d),{visit:{status:'scheduled'},packages:0,audits:0}); }
    finally { await pool.query('DROP TRIGGER '+trigger+' ON inspection_result_packages'); await pool.query('DROP FUNCTION '+trigger+'()'); }
  });
  it('rejects package binding across dossiers with relational constraints', async () => {
    const d=await fixture(), foreign=await fixture();
    await assert.rejects(pool.query('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4)',[d.phase,foreign.plan,foreign.visit,d.actor]),(e: unknown)=>e instanceof Error && 'code' in e && e.code==='23503');
    assert.deepEqual(await state(d),{visit:{status:'scheduled'},packages:0,audits:0});
  });

  it('HTTP permits a non-primary reception member and derives capabilities, read scope, queue and private projection on server', async () => {
    const d=await fixture();
    const [express,cookies,route,jwt,auth] = await Promise.all([import('express'),import('cookie-parser'),import('../site-inspection.route.js'),import('../../../shared/utils/jwt.js'),import('../../../shared/guards/auth.middleware.js')]);
    const app=express.default(); app.use(cookies.default()); app.use(express.default.json()); app.use('/api/site-inspection',route.default);
    const server=await new Promise<import('node:http').Server>(resolve=>{const listener=app.listen(0,()=>resolve(listener));});
    const base='http://127.0.0.1:'+(server.address() as import('node:net').AddressInfo).port;
    const cookie=(id:number,roles:InternalRole[])=>auth.ACCESS_TOKEN_COOKIE+'='+jwt.signAccessToken({kind:'staff',userId:id,employeeCode:'D1HTTP',roles});
    const request=(url:string,id:number,roles:InternalRole[],method='GET',body?:unknown)=>fetch(base+'/api/site-inspection'+url,{method,headers:{Cookie:cookie(id,roles),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    try {
      const bundleResponse=await request('/by-request/'+d.request,d.actor,['reception']); assert.equal(bundleResponse.status,200);
      const bundle=await bundleResponse.json() as SiteInspectionBundle; assert.equal(bundle.capabilities?.canMarkInspectionPerformed,true); assert.equal(bundle.capabilities?.canUploadPlan,false);
      const queue=await (await request('/my-queue',d.actor,['reception'])).json() as InspectionQueueResponse;
      assert.equal(queue.items.find(item=>item.phaseId===d.phase)?.capabilities?.canMarkInspectionPerformed,true);
      const blocked=await request('/site-visits/'+d.visit+'/held',d.primary,['SU'],'PATCH',d.body); assert.equal(blocked.status,403); assert.equal((await blocked.json() as {code:string}).code,'INSPECTION_TEAM_MEMBERSHIP_REQUIRED');
      assert.equal((await request('/site-visits/'+d.visit+'/held',d.actor,['reception'],'PATCH',{...d.body,recordedAt:new Date().toISOString()})).status,400);
      const result=await request('/site-visits/'+d.visit+'/held',d.actor,['reception'],'PATCH',d.body); assert.equal(result.status,200,await result.clone().text()); const held=await result.json() as PerformedResult; assert.equal(held.executionStage,'result_incomplete'); assert.equal(held.performedBy,d.actor);
      const afterQueue=await (await request('/my-queue',d.actor,['reception'])).json() as InspectionQueueResponse;
      const item=afterQueue.items.find(item=>item.phaseId===d.phase); assert.ok(item); assert.equal(item.actionKey,'none'); assert.equal(item.bucket,'result_incomplete'); assert.equal(item.resultPackageId,held.resultPackageId);
      assert.equal((await request('/by-request/'+d.request,d.foreign,['reception'])).status,403);
      const rawOwner=await one('SELECT applicant_id FROM requests WHERE id=$1',[d.request]);
      const ownerCookie=auth.APPLICANT_ACCESS_TOKEN_COOKIE+'='+jwt.signApplicantAccessToken({kind:'applicant',applicantId:rawOwner.applicant_id,organisationId:1,email:'d1@test.local',authVersion:1});
      const applicant=await (await fetch(base+'/api/site-inspection/by-request/'+d.request,{headers:{Cookie:ownerCookie}})).json();
      assert.doesNotMatch(JSON.stringify(applicant),/performedBy|resultPackageId|executionPlanId|executionDocumentVersionId|r3AgentId/);
      const legacy=await fixture(); await pool.query('DELETE FROM inspection_audit_plans WHERE id=$1',[legacy.plan]);
      const legacyDnQueue=await (await request('/my-queue',legacy.primary,['dn_agent'])).json() as InspectionQueueResponse;
      assert.equal(legacyDnQueue.items.find(item=>item.phaseId===legacy.phase),undefined,'a newly reachable queue must not grant the old R3 assignment scope to a DN-only viewer');
      const deniedLegacy=await request('/site-visits/'+legacy.visit+'/held',legacy.primary,['dn_agent'],'PATCH',{}); assert.equal(deniedLegacy.status,403);
      assert.equal((await one('SELECT status FROM meetings WHERE id=$1',[legacy.visit])).status,'scheduled');
      // ANO-07 - the assigned r3_agent outside the final team is the read-only Cellule Inspection.
      const ciLegacy=await request('/site-visits/'+legacy.visit+'/held',legacy.primary,['r3_agent'],'PATCH',{}); assert.equal(ciLegacy.status,403); assert.equal((await ciLegacy.json() as {code:string}).code,'INSPECTION_OVERSIGHT_READ_ONLY');
      assert.equal((await one('SELECT status FROM meetings WHERE id=$1',[legacy.visit])).status,'scheduled');
      await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)',[legacy.team,legacy.primary]);
      assert.equal((await request('/site-visits/'+legacy.visit+'/held',legacy.primary,['r3_agent'],'PATCH',{})).status,200);
    } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
  });

});
