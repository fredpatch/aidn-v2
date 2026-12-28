import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { pgConnectionConfig } from '../../shared/db/connection.js';

describe('M6 external completion commands (PostgreSQL)', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let command: typeof import('./external-completion.service.js');
  let inspection: typeof import('./site-inspection.service.js');
  let close: () => Promise<void>;
  let su: number;
  const users: number[] = [], requests: number[] = [], organisations: number[] = [], applicants: number[] = [];
  const documents: number[] = [], assets: number[] = [], files: string[] = [];
  const tag = `extb-${Date.now().toString(36)}`;
  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];
  async function actor(role: string, active = true) {
    const key = `${tag}-${users.length}`;
    const id = (await one('INSERT INTO users(employee_code,full_name,email,active) VALUES($1,$1,$2,$3) RETURNING id', [key,`${key}@test.local`,active])).id;
    users.push(id);
    await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [id,role]);
    return id as number;
  }
  async function dossier(external = true) {
    const key = `${tag}-${requests.length}`;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'L') RETURNING id", [key])).id;
    organisations.push(org);
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'P',$2,'x') RETURNING id", [org,`${key}@app.test`])).id;
    applicants.push(applicant);
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key,applicant,org])).id;
    requests.push(request);
    const phase = (await one("INSERT INTO phases(request_id,phase_code,opened_at) VALUES($1,'M6',now()-interval '2 days') RETURNING id", [request])).id;
    if (external) await pool.query('INSERT INTO inspection_external_tracking(phase_id) VALUES($1)', [phase]);
    return {request: Number(request), phase: Number(phase), applicant: Number(applicant)};
  }
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig());
    command = await import('./external-completion.service.js');
    inspection = await import('./site-inspection.service.js');
    close = async () => { await (await import('../../shared/db/index.js')).db.$client.end(); };
    su = await actor('SU');
  });
  after(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM audit_logs WHERE request_id=ANY($1)', [requests]);
    const phaseIds = 'SELECT id FROM phases WHERE request_id=ANY($1)';
    await pool.query(`DELETE FROM inspection_m6_closures WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query('DELETE FROM phase_closure_circuits WHERE request_id=ANY($1)', [requests]);
    await pool.query(`DELETE FROM inspection_fnc_pac_submissions WHERE fnc_id IN (SELECT f.id FROM inspection_fncs f JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id IN (${phaseIds}))`, [requests]);
    await pool.query(`DELETE FROM inspection_fncs WHERE result_package_id IN (SELECT id FROM inspection_result_packages WHERE phase_id IN (${phaseIds}))`, [requests]);
    await pool.query(`DELETE FROM inspection_result_packages WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query(`DELETE FROM inspection_audit_plans WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query('DELETE FROM document_versions WHERE id=ANY($1)', [documents]);
    await pool.query('DELETE FROM upload_assets WHERE id=ANY($1)', [assets]);
    for (const file of files) await fs.unlink(file).catch(() => undefined);
    await pool.query('DELETE FROM inspection_external_tracking WHERE phase_id IN (SELECT id FROM phases WHERE request_id=ANY($1))', [requests]);
    await pool.query('DELETE FROM payments WHERE phase_id IN (SELECT id FROM phases WHERE request_id=ANY($1))', [requests]);
    await pool.query('DELETE FROM meetings WHERE phase_id IN (SELECT id FROM phases WHERE request_id=ANY($1))', [requests]);
    await pool.query('DELETE FROM phases WHERE request_id=ANY($1)', [requests]);
    await pool.query('DELETE FROM requests WHERE id=ANY($1)', [requests]);
    await pool.query('DELETE FROM applicants WHERE id=ANY($1)', [applicants]);
    await pool.query('DELETE FROM organisations WHERE id=ANY($1)', [organisations]);
    await pool.query('DELETE FROM user_roles WHERE user_id=ANY($1)', [users]);
    await pool.query('DELETE FROM users WHERE id=ANY($1)', [users]);
    await pool.end();
    await close?.();
  });
  const confirm = (phase: number, user = su, data: unknown = {}) => command.confirmExternalCompletion(phase,user,data);
  const revoke = (phase: number, id: number, user = su, reason = 'Correction') => command.revokeExternalCompletion(phase,user,{expectedConfirmationId:id,reason});
  const events = async (request: number) => (await pool.query('SELECT * FROM audit_logs WHERE request_id=$1 ORDER BY id',[request])).rows;
  const tracking = (phase: number) => one('SELECT * FROM inspection_external_tracking WHERE phase_id=$1',[phase]);

  it('requires live DN assignment or supervisor/SU authority for confirmation and revocation', async () => {
    const d = await dossier();
    const agent = await actor('dn_agent');
    const other = await dossier();
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'EXTB',$2,now()) RETURNING id", [d.request,su])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team,agent]);
    await assert.rejects(confirm(other.phase,agent), /EXTERNAL_COMPLETION_FORBIDDEN/);
    const first = await confirm(d.phase,agent);
    const roles = ['r3_agent','s5_agent','reception','assistant_dn','assistant_dg','dn_agent'];
    for (const role of roles) {
      const unrelated = await actor(role);
      await assert.rejects(confirm(d.phase,unrelated), /EXTERNAL_COMPLETION_FORBIDDEN/);
      await assert.rejects(revoke(d.phase,first.confirmationId,unrelated), /EXTERNAL_COMPLETION_FORBIDDEN/);
    }
    const inactive = await actor('SU',false);
    await assert.rejects(confirm(d.phase,inactive), /EXTERNAL_COMPLETION_FORBIDDEN/);
    await assert.rejects(revoke(d.phase,first.confirmationId,inactive), /EXTERNAL_COMPLETION_FORBIDDEN/);
    await revoke(d.phase,first.confirmationId,agent);
    const supervisor = await actor('dn_supervisor');
    const second = await confirm(d.phase,supervisor);
    await revoke(d.phase,second.confirmationId,supervisor);
  });

  it('enforces the HTTP authentication boundary and rejects stale role claims and body identity', async () => {
    const d = await dossier();
    const express = (await import('express')).default;
    const cookies = (await import('cookie-parser')).default;
    const route = (await import('./site-inspection.route.js')).default;
    const jwt = await import('../../shared/utils/jwt.js');
    const guards = await import('../../shared/guards/auth.middleware.js');
    const app = express(); app.use(cookies()); app.use(express.json()); app.use(route);
    const server = app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve => server.once('listening',resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/phases/${d.phase}/external-completion`;
    const cookie = (id: number, role: string) => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({kind:'staff',userId:id,employeeCode:'EXTB',roles:[role]})}`;
    const post = (action: string, body: unknown, token = '') => fetch(`${base}/${action}`, {method:'POST',headers:{'content-type':'application/json',cookie:token},body:JSON.stringify(body)});
    try {
      const applicantCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({kind:'applicant',applicantId:d.applicant,organisationId:1,email:'extb@app.test',authVersion:1})}`;
      for (const action of ['confirm','revoke']) {
        assert.equal((await post(action,{})).status,401);
        assert.equal((await post(action,{},applicantCookie)).status,401);
        const ci = await actor('r3_agent');
        assert.equal((await post(action,{},cookie(ci,'r3_agent'))).status,403);
        const unassigned = await actor('dn_agent');
        const input = action === 'confirm' ? {} : {reason:'x',expectedConfirmationId:1};
        assert.equal((await post(action,input,cookie(unassigned,'SU'))).status,403);
      }
      assert.equal((await post('confirm',{confirmedByUserId:su},cookie(su,'SU'))).status,400);
      const result = await post('confirm',{},cookie(su,'SU'));
      assert.equal(result.status,200);
      const view = await result.json() as {confirmationId:number};
      assert.equal((await post('revoke',{reason:'Correction',expectedConfirmationId:view.confirmationId},cookie(su,'SU'))).status,200);
    } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
  });

  it('normalizes, replays, revokes and reconfirms without losing evidence or changing phase', async () => {
    const d = await dossier();
    const input = { externalReference:' REF ', externalCompletedOn: new Date().toISOString().slice(0,10), confirmationNote:' Note ' };
    const [first, retry] = await Promise.all([confirm(d.phase,su,input),confirm(d.phase,su,input)]);
    assert.deepEqual(first,retry);
    assert.equal(first.confirmedByUserId,su);
    assert.equal(first.externalReference,'REF');
    await assert.rejects(confirm(d.phase,su,{}), /EXTERNAL_COMPLETION_CONFLICT/);
    await Promise.all([revoke(d.phase,first.confirmationId),revoke(d.phase,first.confirmationId)]);
    const history = await events(d.request);
    assert.equal(history.length,2);
    assert.equal(history[1].details.previous.externalReference,'REF');
    assert.equal(history[1].details.previous.confirmedByUserId,su);
    const cleared = await tracking(d.phase);
    for (const key of ['confirmed_at','confirmed_by_user_id','external_reference','external_completed_on','confirmation_note']) assert.equal(cleared[key],null);
    const second = await confirm(d.phase);
    assert.notEqual(second.confirmationId,first.confirmationId);
    await assert.rejects(revoke(d.phase,first.confirmationId), /EXTERNAL_COMPLETION_STALE/);
    assert.equal((await tracking(d.phase)).confirmed_by_user_id,su);
    assert.equal((await one('SELECT status FROM phases WHERE id=$1',[d.phase])).status,'open');
    assert.equal((await one('SELECT count(*)::int n FROM phase_closure_circuits WHERE phase_id=$1',[d.phase])).n,0);
    assert.equal((await one('SELECT count(*)::int n FROM payments WHERE phase_id=$1',[d.phase])).n,0);
  });

  it('serializes conflicting confirmation and revocation commands', async () => {
    const d = await dossier();
    const competing = await Promise.allSettled([confirm(d.phase,su,{externalReference:'A'}),confirm(d.phase,su,{externalReference:'B'})]);
    assert.equal(competing.filter(result=>result.status==='fulfilled').length,1);
    const success = competing.find(result=>result.status==='fulfilled');
    assert.ok(success && success.status==='fulfilled');
    const first = success.value;
    const outcomes = await Promise.allSettled([revoke(d.phase,first.confirmationId),confirm(d.phase,su,{externalReference:'C'})]);
    assert.equal(outcomes[0].status,'fulfilled');
    const current = await tracking(d.phase);
    if (outcomes[1].status==='fulfilled') {
      assert.equal(current.external_reference,'C');
      await assert.rejects(revoke(d.phase,first.confirmationId),/EXTERNAL_COMPLETION_STALE/);
    } else assert.equal(current.confirmed_at,null);
  });

  it('rejects invalid lifecycle states including a cancelled prior courrier', async () => {
    await assert.rejects(confirm((await dossier(false)).phase), /EXTERNAL_COMPLETION_MODE_REQUIRED/);
    await assert.rejects(confirm(2147483647), /PHASE_NOT_FOUND/);
    const d = await dossier();
    await assert.rejects(revoke(d.phase,1), /EXTERNAL_COMPLETION_NOT_CONFIRMED/);
    const first = await confirm(d.phase);
    await pool.query("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by) VALUES($1,$2,'cancelled','draft',$3)", [d.phase,d.request,su]);
    await assert.rejects(revoke(d.phase,first.confirmationId), /EXTERNAL_COMPLETION_COURRIER_DEPOSITED/);
    await pool.query("UPDATE phases SET status='closed' WHERE id=$1",[d.phase]);
    await assert.rejects(confirm(d.phase), /PHASE_ALREADY_CLOSED/);
    await pool.query("UPDATE requests SET status='completed' WHERE id=$1",[d.request]);
    await assert.rejects(revoke(d.phase,first.confirmationId), /DOSSIER_CLOSED/);
    const next = await dossier();
    const m7 = (await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7') RETURNING id",[next.request])).id;
    await assert.rejects(confirm(m7), /PHASE_NOT_FOUND/);
    await assert.rejects(confirm(next.phase), /EXTERNAL_COMPLETION_M7_EXISTS/);
  });

  it('rolls back confirmation and revocation on audit failure', async () => {
    const d = await dossier();
    const name = `extb_audit_${Date.now()}`;
    async function failure(action: string, operation: () => Promise<unknown>) {
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id=${d.request} AND NEW.action='${action}' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${name}()`);
      try { await assert.rejects(operation(), (error: Error & {cause?: Error}) => /injected failure/.test(error.cause?.message ?? error.message)); }
      finally { await pool.query(`DROP TRIGGER ${name} ON audit_logs`); await pool.query(`DROP FUNCTION ${name}()`); }
    }
    await failure('M6_EXTERNAL_COMPLETION_CONFIRMED', () => confirm(d.phase));
    assert.equal((await tracking(d.phase)).confirmed_at,null);
    assert.equal((await events(d.request)).length,0);
    const first = await confirm(d.phase);
    await failure('M6_EXTERNAL_COMPLETION_REVOKED', () => revoke(d.phase,first.confirmationId));
    assert.equal((await tracking(d.phase)).confirmed_by_user_id,su);
    assert.equal((await events(d.request)).length,1);
  });

  it('rejects legacy verdict, shared financial decisions, scheduling and generic closure for an external M6', async () => {
    const d = await dossier();
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'pending_validation')",[d.phase]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'scheduled','not_required') RETURNING id", [d.phase,su])).id;
    const closure = await import('../phase-closure/phase-closure.service.js');
    const meetingService = await import('../meetings/meetings.service.js');
    const operations = [
      () => inspection.validatePayment(d.phase,su),
      () => inspection.rejectPayment(d.phase,su,'request_new_proof','x'),
      () => inspection.submitInspectionVerdict(d.phase,su,'compliant','x',['SU']),
      () => inspection.markAssignedSiteVisitHeld(visit,su,undefined,['SU']),
      () => inspection.scheduleSiteVisit({phaseId:d.phase,r3AgentId:su,actorUserId:su,scheduledAt:new Date().toISOString()}),
      () => meetingService.markMeetingStatus(visit,su,'held'),
      () => closure.startPhaseClosure(d.phase,su,{} as never),
    ];
    for (const operation of operations) await assert.rejects(operation(),/EXTERNAL_INSPECTION_MUTATION_FORBIDDEN/);
    assert.equal((await one('SELECT status FROM payments WHERE phase_id=$1',[d.phase])).status,'pending_validation');
    assert.equal((await one('SELECT status FROM meetings WHERE id=$1',[visit])).status,'scheduled');
    assert.equal((await events(d.request)).length,0);
  });

  it('guards inconsistent operational artifacts and attachment targets through direct and indirect identifiers', async () => {
    const d = await dossier();
    const payment = (await one("INSERT INTO payments(phase_id,status) VALUES($1,'pending_validation') RETURNING id",[d.phase])).id;
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'held','not_required') RETURNING id",[d.phase,su])).id;
    async function version(owner: string, ownerId: number) {
      const id = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by) VALUES($1,$2,$3,'application/pdf',$4) RETURNING id",[owner,ownerId,`extb-${tag}-${documents.length}`,su])).id;
      documents.push(id); return Number(id);
    }
    const planDoc = await version('inspection_audit_plan',d.phase);
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,now(),'L','Scope',$3,$3,'confirmed',$4,now(),$5) RETURNING id",[d.phase,planDoc,su,d.applicant,visit])).id;
    const pkg = (await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id',[d.phase,plan,visit,su])).id;
    const fnc = (await one('INSERT INTO inspection_fncs(result_package_id,client_creation_id,description,created_by_user_id) VALUES($1,$2,$3,$4) RETURNING id',[pkg,randomUUID(),'Finding',su])).id;
    const pacDoc = await version('inspection_fnc_pac',fnc);
    const pac = (await one('INSERT INTO inspection_fnc_pac_submissions(fnc_id,revision_number,client_submission_id,document_version_id,submitted_by_applicant_id) VALUES($1,1,$2,$3,$4) RETURNING id',[fnc,randomUUID(),pacDoc,d.applicant])).id;
    const circuit = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,draft_document_url,created_by) VALUES($1,$2,'draft',$3) RETURNING id",[d.phase,d.request,su])).id;
    const official = await version('inspection_m6_closure_courrier',d.phase);
    const closure = (await one('INSERT INTO inspection_m6_closures(phase_id,request_id,result_package_id,closure_circuit_id,official_document_version_id,started_by_user_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[d.phase,d.request,pkg,circuit,official,su])).id;
    const { UPLOADS_ROOT } = await import('../../shared/uploads-root.js');
    async function asset(applicant = false) {
      const filename = `${tag}-${assets.length}.pdf`;
      const file = path.join(UPLOADS_ROOT,filename);
      const bytes = '%PDF-1.4\n%%EOF\n';
      await fs.mkdir(UPLOADS_ROOT,{recursive:true}); await fs.writeFile(file,bytes); files.push(file);
      const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES($1,$1,$1,'application/pdf',$2,$3,$4,$5) RETURNING id",[filename,Buffer.byteLength(bytes),applicant?null:su,applicant?d.applicant:null,applicant?'portal':'admin'])).id;
      assets.push(id); return Number(id);
    }
    const staffAsset = await asset(), applicantAsset = await asset(true);
    const attachments = await import('../uploads/upload-attachment.js');
    const staff = {userId:su};
    const staffAttachment = await attachments.prepareUploadAttachment(staffAsset,{kind:'staff',userId:su});
    const applicantAttachment = await attachments.prepareUploadAttachment(applicantAsset,{kind:'applicant',applicantId:d.applicant});
    const evidence = await import('./result-evidence/result-evidence.service.js');
    const planService = await import('./audit-plan/audit-plan.service.js');
    const response = await import('./audit-plan/audit-plan.response.js');
    const execute = await import('./execution/execution.service.js');
    const pacService = await import('./pac/pac.service.js');
    const review = await import('./pac/pac.review.service.js');
    const closureService = await import('./m6-closure/m6-closure.service.js');
    const generic = await import('../phase-closure/phase-closure.service.js');
    const uploads = await import('../uploads/uploads.service.js');
    const docInput = {uploadAssetId:staffAsset,expectedRevision:0,expectedDocumentVersionId:null};
    const operations: Array<[string, () => Promise<unknown>]> = [
      ['invoice',() => inspection.uploadInvoice(d.phase,staffAttachment,su)],
      ['proof',() => inspection.uploadPaymentProof(d.phase,d.request,d.applicant,applicantAttachment)],
      ['plan upload',() => planService.uploadAuditPlan({phaseId:d.phase,uploadAssetId:staffAsset,expectedCurrentPlanId:plan,assignedInspectorId:su,plannedStartAt:new Date().toISOString(),plannedEndAt:null,location:'L',scope:'S'},su)],
      ['plan confirm',() => response.respondToAuditPlan(plan,{expectedDocumentVersionId:planDoc},'confirm',d.applicant)],
      ['plan revision',() => response.respondToAuditPlan(plan,{expectedDocumentVersionId:planDoc,applicantComment:'Change'},'request_revision',d.applicant)],
      ['execution',() => execute.recordInspectionPerformed(visit,staff,{expectedPlanId:plan,expectedDocumentVersionId:planDoc})],
      ['supervision',() => evidence.recordSupervisionReport(d.phase,staff,docInput)],
      ['FNC create',() => evidence.createInspectionFnc(d.phase,staff,{clientCreationId:randomUUID(),description:'x',expectedRevision:0})],
      ['FNC update',() => evidence.updateInspectionFnc(fnc,staff,{description:'x',expectedRevision:0})],
      ['FNC document',() => evidence.recordInspectionFncDocument(fnc,staff,docInput)],
      ['PAC submit',() => pacService.submitInspectionFncPac(fnc,d.applicant,{uploadAssetId:applicantAsset,clientSubmissionId:randomUUID(),expectedCurrentSubmissionId:pac})],
      ['PAC review',() => review.reviewPacSubmission(pac,staff,{decision:'accepted'})],
      ['prepared CR',() => evidence.recordClosureMeetingPreparedCr(d.phase,staff,docInput)],
      ['signed CR',() => evidence.recordApplicantClosureMeetingSignedReturn(d.phase,d.applicant,{uploadAssetId:applicantAsset,expectedPreparedDocumentVersionId:planDoc})],
      ['FB24 deposit',() => closureService.depositM6ClosureCourrier(d.request,staff,{uploadAssetId:staffAsset})],
      ['FB24 cancel',() => closureService.cancelM6ClosureAttempt(closure,staff,{reason:'x'})],
      ['FB24 recovery',() => closureService.recoverLegacyM6ClosureCircuit(circuit,staff,{reason:'x'})],
      ['FB24 send',() => closureService.sendM6ClosureToDg(circuit,staff)],
      ['FB24 signed return',() => closureService.recordManagedM6SignedReturn(circuit,staff,{uploadAssetId:staffAsset,expectedOfficialDocumentVersionId:official})],
      ['generic send',() => generic.markPhaseClosureInCircuit(circuit,su)],
      ['generic return',() => generic.recordPhaseClosureReturn(circuit,su,staffAttachment)],
      ['generic cancel',() => generic.cancelPhaseClosure(circuit,su,'x')],
      ['generic asset link',() => uploads.linkOrRelinkUploadAsset({uploadAssetId:staffAsset,ownerType:'payment_invoice',ownerId:payment,actorUserId:su})],
    ];
    for (const [label,operation] of operations) await assert.rejects(operation(),/EXTERNAL_INSPECTION_MUTATION_FORBIDDEN/,label);
    assert.equal((await events(d.request)).length,0);
    assert.equal((await one('SELECT count(*)::int n FROM upload_assets WHERE id=ANY($1) AND linked_owner_type IS NOT NULL',[assets])).n,0);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1',[pkg])).revision,0);
    assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1',[circuit])).status,'submitted');
  });
});
