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
    await pool.query('DELETE FROM notifications WHERE request_id=ANY($1)', [requests]);
    await pool.query('DELETE FROM audit_logs WHERE request_id=ANY($1)', [requests]);
    const phaseIds = 'SELECT id FROM phases WHERE request_id=ANY($1)';
    await pool.query(`DELETE FROM inspection_m6_closures WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query('DELETE FROM phase_closure_circuits WHERE request_id=ANY($1)', [requests]);
    await pool.query(`DELETE FROM inspection_fnc_pac_submissions WHERE fnc_id IN (SELECT f.id FROM inspection_fncs f JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id IN (${phaseIds}))`, [requests]);
    await pool.query(`DELETE FROM inspection_fncs WHERE result_package_id IN (SELECT id FROM inspection_result_packages WHERE phase_id IN (${phaseIds}))`, [requests]);
    await pool.query(`DELETE FROM inspection_result_packages WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query(`DELETE FROM inspection_audit_plans WHERE phase_id IN (${phaseIds})`, [requests]);
    await pool.query(`DELETE FROM document_versions WHERE owner_type='phase_closure_document' AND owner_id IN (${phaseIds})`, [requests]);
    await pool.query('DELETE FROM document_versions WHERE id=ANY($1)', [documents]);
    await pool.query('DELETE FROM m7_document_deliverables WHERE request_id=ANY($1)', [requests]);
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
  /** M6-EXT-07A - notification rows of one dossier, and the active DN supervisors they fan out to. */
  const notes = async (request: number) => (await pool.query('SELECT * FROM notifications WHERE request_id=$1 ORDER BY id',[request])).rows;
  const supervisors = async () => Number((await one("SELECT count(DISTINCT u.id) AS n FROM users u JOIN user_roles r ON r.user_id=u.id WHERE r.role='dn_supervisor' AND u.active")).n);
  const ofType = async (request: number, type: string) => (await notes(request)).filter(n => n.event_type===type);

  it('isolates external payment residue from Finance, applicant actions and the inspection bundle', async () => {
    const external = await dossier(), internal = await dossier(false);
    const finance = await import('../payments/finance-queue.js');
    const applicantActions = await import('../applicant-actions/applicant-actions.rows.js');
    const { getDashboardSummary } = await import('../dashboard/dashboard.service.js');
    const { getAnalyticsOverview, defaultAnalyticsFilters } = await import('../analytics/analytics.service.js');
    const filters = defaultAnalyticsFilters();
    const baseline = (await getDashboardSummary('this_month',['s5_agent'])).metrics.find(metric=>metric.key==='pending_payments')?.value;
    const analyticsBaseline = (await getAnalyticsOverview(filters)).blockingPoints.find(metric=>metric.key==='payment_blockers')?.value;
    assert.equal((await inspection.getBundleForRequest(external.request,'dn',['SU'],su)).payment,null);
    await pool.query("INSERT INTO payments(phase_id,status,invoice_file_url) VALUES($1,'pending_validation','invoice'),($2,'pending_validation','invoice')",[external.phase,internal.phase]);
    const m5 = (await one("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M5','closed',now()) RETURNING id",[external.request])).id;
    const m7 = (await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7') RETURNING id",[internal.request])).id;
    await pool.query("INSERT INTO payments(phase_id,status) VALUES($1,'pending_validation'),($2,'pending_validation')",[m5,m7]);
    const queue = await finance.getFinanceQueue();
    assert.ok(!queue.items.some(row => row.phaseId === external.phase));
    for (const phaseId of [internal.phase,m5,m7]) assert.ok(queue.items.some(row => row.phaseId === phaseId && row.bucket === 'proof_to_validate'));
    assert.equal((await getDashboardSummary('this_month',['s5_agent'])).metrics.find(metric=>metric.key==='pending_payments')?.value,Number(baseline)+3);
    assert.equal((await getAnalyticsOverview(filters)).blockingPoints.find(metric=>metric.key==='payment_blockers')?.value,String(Number(analyticsBaseline)+3));
    const bundle = await inspection.getBundleForRequest(external.request,'dn',['SU'],su);
    assert.equal(bundle.managementMode,'external');
    assert.equal(bundle.payment,null);
    assert.equal(bundle.planningBlocker,undefined);
    assert.equal(bundle.executionBlocker,undefined);
    assert.equal((await inspection.getBundleForRequest(internal.request)).managementMode,'internal');
    for (const status of ['awaiting_invoice','awaiting_proof','validated','rejected']) {
      await pool.query('UPDATE payments SET status=$2 WHERE phase_id=$1',[external.phase,status]);
      assert.ok(!(await finance.getFinanceQueue()).items.some(row=>row.phaseId===external.phase),status);
    }
    await pool.query("UPDATE payments SET status='awaiting_proof' WHERE phase_id=$1",[external.phase]);
    const rows = await applicantActions.loadApplicantActionRows({applicantId:external.applicant});
    assert.ok(!rows.payments.some(row=>row.phaseId===external.phase));
    const cockpit = await (await import('../requests/requests.service.js')).listRequestCockpit(su);
    const item = cockpit.items.find(row=>row.id===external.request);
    assert.equal(item?.nextActionLabel,'Suivi administratif M6');
  });

  it('projects authoritative external confirmation and administrative capabilities without leaking applicant metadata', async () => {
    const d = await dossier();
    const applicant = await import('./applicant-view.js');
    const generic = await import('../phase-closure/phase-closure.service.js');
    const unconfirmed = await inspection.getBundleForRequest(d.request,'dn',['SU'],su);
    assert.equal(unconfirmed.externalTracking?.confirmationId,null);
    assert.equal(unconfirmed.capabilities?.canConfirmExternalCompletion,true);
    assert.equal(unconfirmed.capabilities?.canDeposit,false);
    const confirmation = await confirm(d.phase,su,{externalReference:'EXT-123',confirmationNote:'private observation'});
    const confirmed = await inspection.getBundleForRequest(d.request,'dn',['SU'],su);
    assert.equal(confirmed.externalTracking?.confirmationId,confirmation.confirmationId);
    assert.equal(confirmed.externalTracking?.confirmationNote,'private observation');
    assert.equal(confirmed.capabilities?.canRevokeExternalCompletion,true);
    assert.equal(confirmed.capabilities?.canDeposit,true);
    const draft = await pdf(su);
    const circuit = await generic.startPhaseClosure(d.phase,su,draft);
    const submitted = await inspection.getBundleForRequest(d.request,'dn',['SU'],su);
    assert.equal(submitted.capabilities?.canRevokeExternalCompletion,false);
    assert.equal(submitted.capabilities?.canSendToDg,true);
    await generic.cancelPhaseClosure(circuit.id,su,'Correction');
    const cancelled = await inspection.getBundleForRequest(d.request,'dn',['SU'],su);
    assert.equal(cancelled.capabilities?.canDeposit,true);
    assert.equal(cancelled.capabilities?.canRevokeExternalCompletion,false);
    const secondDraft = await pdf(su);
    const retry = await generic.startPhaseClosure(d.phase,su,secondDraft);
    await generic.markPhaseClosureInCircuit(retry.id,su);
    const scan = await pdf(su);
    await generic.recordPhaseClosureReturn(retry.id,su,scan);
    const closed = await inspection.getBundleForRequest(d.request,'dn',['SU'],su);
    assert.equal(closed.externalTracking?.officialClosureTrusted,true);
    assert.equal(closed.capabilities?.canOpenM7,true);
    const portal = applicant.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(d.request,'applicant'));
    assert.equal(portal.managementMode,'external');
    assert.equal(portal.payment,null);
    assert.equal(portal.closureCourrier?.state,'closed');
    const json = JSON.stringify(portal);
    for (const secret of ['confirmationId','confirmationNote','confirmedByUserId','private observation','EXT-123','capabilities','draftDocumentUrl']) assert.ok(!json.includes(secret),secret);
    const { authorizeFile } = await import('../files/files.service.js');
    const other = await dossier();
    assert.ok(await authorizeFile({kind:'applicant',applicantId:d.applicant},scan.assetId));
    assert.equal(await authorizeFile({kind:'applicant',applicantId:other.applicant},scan.assetId),null);
    assert.equal(await authorizeFile({kind:'applicant',applicantId:d.applicant},secondDraft.assetId),null);
    assert.equal(await authorizeFile({kind:'applicant',applicantId:d.applicant},draft.assetId),null);
  });

  it('enforces external bundle HTTP ownership and live authorization with role-specific capability and metadata views', async () => {
    const d = await dossier(), other = await dossier();
    const agent = await actor('dn_agent'), stranger = await actor('assistant_dn'), reception = await actor('reception'), finance = await actor('s5_agent'), inactive = await actor('SU',false);
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'EXTD',$2,now()) RETURNING id",[d.request,su])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)',[team,agent]);
    const express = (await import('express')).default;
    const cookies = (await import('cookie-parser')).default;
    const route = (await import('./site-inspection.route.js')).default;
    const jwt = await import('../../shared/utils/jwt.js');
    const guards = await import('../../shared/guards/auth.middleware.js');
    const app = express(); app.use(cookies()); app.use(express.json()); app.use(route);
    const server = app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/by-request/`;
    const staffCookie = (id:number,role:string) => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({kind:'staff',userId:id,employeeCode:'EXTD',roles:[role]})}`;
    const applicantCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({kind:'applicant',applicantId:d.applicant,organisationId:1,email:'extd@app.test',authVersion:1})}`;
    const get = (request:number,cookie='')=>fetch(`${base}${request}`,{headers:{cookie}});
    try {
      assert.equal((await get(d.request)).status,401);
      assert.equal((await get(d.request,staffCookie(stranger,'SU'))).status,403);
      assert.equal((await get(d.request,staffCookie(inactive,'SU'))).status,403);
      assert.equal((await get(other.request,applicantCookie)).status,404);
      const assigned = await (await get(d.request,staffCookie(agent,'dn_agent'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      const unassigned = await (await get(other.request,staffCookie(agent,'dn_agent'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      assert.equal(assigned.capabilities?.canConfirmExternalCompletion,true);
      assert.equal(assigned.capabilities?.canDeposit,false);
      assert.equal(unassigned.capabilities?.canConfirmExternalCompletion,false);
      const confirmation = await confirm(d.phase,agent,{confirmationNote:'private admin'});
      const confirmed = await (await get(d.request,staffCookie(agent,'dn_agent'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      assert.equal(confirmed.externalTracking?.confirmationId,confirmation.confirmationId);
      assert.equal(confirmed.externalTracking?.confirmationNote,'private admin');
      await confirm(other.phase,su,{confirmationNote:'other dossier'});
      const foreign = await (await get(other.request,staffCookie(agent,'dn_agent'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      assert.equal(foreign.externalTracking?.confirmationNote,undefined);
      assert.equal(foreign.externalTracking?.confirmedByUserId,undefined);
      assert.equal(foreign.capabilities?.canRevokeExternalCompletion,false);
      const generic = await import('../phase-closure/phase-closure.service.js');
      const draft = await pdf(su);
      const circuit = await generic.startPhaseClosure(d.phase,su,draft);
      await assert.rejects(generic.getPhaseClosureState(d.phase,stranger),/EXTERNAL_CLOSURE_FORBIDDEN/);
      const { authorizeFile } = await import('../files/files.service.js');
      assert.equal(await authorizeFile({kind:'staff',userId:stranger,roles:['SU']},draft.assetId),null);
      assert.equal(await authorizeFile({kind:'staff',userId:finance,roles:['s5_agent']},draft.assetId),null);
      assert.ok(await authorizeFile({kind:'staff',userId:reception,roles:['reception']},draft.assetId));
      const dg = await (await get(d.request,staffCookie(reception,'reception'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      assert.equal(dg.capabilities?.canSendToDg,true);
      assert.equal(dg.capabilities?.canDeposit,false);
      assert.equal(dg.externalTracking?.confirmationNote,undefined);
      await generic.markPhaseClosureInCircuit(circuit.id,reception);
      const sent = await (await get(d.request,staffCookie(reception,'reception'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      assert.equal(sent.capabilities?.canRecordSignedReturn,true);
      const fin = await (await get(d.request,staffCookie(finance,'s5_agent'))).json() as import('./site-inspection.types.js').SiteInspectionBundle;
      assert.equal(fin.payment,null); assert.equal(fin.externalTracking?.confirmationId,undefined); assert.equal(fin.capabilities,undefined);
      const applicantResponse = await get(d.request,applicantCookie);
      assert.equal(applicantResponse.status,200);
      const applicantJson=await applicantResponse.json() as import('./applicant-view.js').ApplicantSiteInspectionBundle;
      assert.equal(applicantJson.managementMode,'external');
      assert.equal(applicantJson.closureCourrier?.state,'in_progress');
      assert.equal(applicantJson.capabilities,undefined);
      assert.ok(!JSON.stringify(applicantJson).includes('private admin'));
    } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
  });

  it('keeps Finance and applicant-action query counts bounded as external dossiers with payment residue grow', async () => {
    const { db } = await import('../../shared/db/index.js');
    const { getFinanceQueue } = await import('../payments/finance-queue.js');
    const { loadApplicantActionRows } = await import('../applicant-actions/applicant-actions.rows.js');
    const client = db.$client;
    async function countQueries(action: () => Promise<unknown>) {
      const original = client.query.bind(client);
      let count = 0;
      client.query = ((...args: unknown[]) => { count++; return Reflect.apply(original,client,args); }) as typeof client.query;
      try { await action(); return count; }
      finally { client.query = original as typeof client.query; }
    }
    const financeBefore = await countQueries(()=>getFinanceQueue());
    const applicantBefore = await countQueries(()=>loadApplicantActionRows({}));
    for (let index=0; index<5; index++) {
      const d = await dossier();
      await pool.query("INSERT INTO payments(phase_id,status,invoice_file_url) VALUES($1,'awaiting_proof','residue')",[d.phase]);
    }
    assert.equal(await countQueries(()=>getFinanceQueue()),financeBefore);
    assert.equal(await countQueries(()=>loadApplicantActionRows({})),applicantBefore);
  });

  async function pdf(user: number, bytes = '%PDF-1.4\n%%EOF\n') {
    const { UPLOADS_ROOT } = await import('../../shared/uploads-root.js');
    const { prepareUploadAttachment } = await import('../uploads/upload-attachment.js');
    const filename = `${tag}-${assets.length}.pdf`;
    const file = path.join(UPLOADS_ROOT,filename);
    await fs.mkdir(UPLOADS_ROOT,{recursive:true}); await fs.writeFile(file,bytes); files.push(file);
    const id = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES($1,$1,$1,'application/pdf',$2,$3,'admin') RETURNING id",[filename,Buffer.byteLength(bytes),user])).id;
    assets.push(id);
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2',[`/api/files/${id}`,id]);
    return prepareUploadAttachment(id,{kind:'staff',userId:user});
  }

  async function raceBehindPhaseLock(phase: number, actions: Array<() => Promise<unknown>>) {
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM phases WHERE id=$1 FOR UPDATE',[phase]);
    const pending: Promise<PromiseSettledResult<unknown>>[] = [];
    try {
      for (const action of actions) {
        pending.push(action().then(value => ({status:'fulfilled',value}), reason => ({status:'rejected',reason})));
        const deadline = Date.now() + 5000;
        for (;;) {
          const { n } = await one("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE '%from \"phases\"%' AND query ILIKE '%for update%'");
          if (n >= pending.length) break;
          assert.ok(Date.now() < deadline, 'commands reached the M6 phase lock barrier');
          await new Promise(resolve => setTimeout(resolve,10));
        }
      }
    } finally {
      await blocker.query('COMMIT'); blocker.release();
    }
    return Promise.all(pending);
  }

  async function failWrite(table: string, operation: string, condition: string, action: () => Promise<unknown>) {
    const name = 'extc_failure';
    await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'extc forced failure'; END $$`);
    try {
      await pool.query(`CREATE TRIGGER ${name} BEFORE ${operation} ON ${table} FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION ${name}()`);
      await assert.rejects(action(), (error: Error) => /extc forced failure/.test(String(error.cause ?? error)));
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
      await pool.query(`DROP FUNCTION ${name}()`);
    }
  }

  it('closes external M6 only through an authorized confirmed official circuit and opens M7 separately', async () => {
    const d = await dossier();
    const generic = await import('../phase-closure/phase-closure.service.js');
    const cert = await import('../certificates/certificates.service.js');
    const courrier = await import('../courrier-tasks/courrier-tasks.service.js');
    const dn = await actor('dn_supervisor'), reception = await actor('reception'), agent = await actor('dn_agent');
    const draft = await pdf(dn), signed = await pdf(reception);
    await assert.rejects(cert.openDeliveryPhase(d.request,dn),/M6_NOT_CLOSED/);
    await assert.rejects(generic.startPhaseClosure(d.phase,dn,draft),/EXTERNAL_COMPLETION_NOT_CONFIRMED/);
    const confirmation = await confirm(d.phase);
    await assert.rejects(generic.startPhaseClosure(d.phase,agent,draft),/EXTERNAL_CLOSURE_FORBIDDEN/);
    await assert.rejects(cert.openDeliveryPhase(d.request,dn),/M6_NOT_CLOSED/);
    const circuit = await generic.startPhaseClosure(d.phase,dn,draft);
    await assert.rejects(cert.openDeliveryPhase(d.request,dn),/M6_NOT_CLOSED/);
    assert.equal((await one('SELECT status FROM phases WHERE id=$1',[d.phase])).status,'open');
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1',[draft.assetId])).linked_owner_id,d.phase);
    assert.equal((await generic.startPhaseClosure(d.phase,dn,draft)).id,circuit.id);
    await assert.rejects(revoke(d.phase,confirmation.confirmationId),/EXTERNAL_COMPLETION_COURRIER_DEPOSITED/);
    await assert.rejects(generic.recordPhaseClosureReturn(circuit.id,reception,signed),/INVALID_PHASE_CLOSURE_TRANSITION/);
    await assert.rejects(generic.markPhaseClosureInCircuit(circuit.id,dn),/EXTERNAL_CLOSURE_FORBIDDEN/);
    await courrier.confirmPrintedForSignature(`phase_closure:${circuit.id}`,reception);
    await assert.rejects(generic.recordPhaseClosureReturn(circuit.id,dn,signed),/EXTERNAL_CLOSURE_FORBIDDEN/);
    await assert.rejects(cert.openDeliveryPhase(d.request,dn),/M6_NOT_CLOSED/);
    await courrier.returnSigned(`phase_closure:${circuit.id}`,signed,reception);
    await generic.recordPhaseClosureReturn(circuit.id,reception,signed);
    const closed = await one('SELECT * FROM phases WHERE id=$1',[d.phase]);
    assert.equal(closed.status,'closed');
    assert.equal(closed.closure_document_url,signed.fileUrl);
    const persisted = await one('SELECT * FROM phase_closure_circuits WHERE id=$1',[circuit.id]);
    assert.equal(persisted.status,'signed_returned');
    assert.equal(closed.closed_at.toISOString(),persisted.signed_at.toISOString());
    assert.equal((await tracking(d.phase)).confirmed_by_user_id,su);
    assert.equal((await one('SELECT count(*)::int n FROM inspection_m6_closures WHERE phase_id=$1',[d.phase])).n,0);
    assert.equal((await one('SELECT count(*)::int n FROM inspection_result_packages WHERE phase_id=$1',[d.phase])).n,0);
    assert.equal((await one('SELECT count(*)::int n FROM inspection_audit_plans WHERE phase_id=$1',[d.phase])).n,0);
    assert.equal((await one('SELECT count(*)::int n FROM meetings WHERE phase_id=$1',[d.phase])).n,0);
    assert.equal((await one("SELECT count(*)::int n FROM phases WHERE request_id=$1 AND phase_code='M7'",[d.request])).n,0);
    assert.equal((await one('SELECT count(*)::int n FROM payments WHERE phase_id=$1',[d.phase])).n,0);
    await pool.query("UPDATE phases SET closure_document_url='bogus' WHERE id=$1",[d.phase]);
    await assert.rejects(cert.openDeliveryPhase(d.request,dn),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query('UPDATE phases SET closure_document_url=$1 WHERE id=$2',[signed.fileUrl,d.phase]);
    await assert.rejects(cert.openDeliveryPhase(d.request,reception),/EXTERNAL_CLOSURE_FORBIDDEN/);
    const m7 = await cert.openDeliveryPhase(d.request,dn);
    assert.equal((await one('SELECT count(*)::int n FROM payments WHERE phase_id=$1',[m7.id])).n,1);
    await assert.rejects(cert.openDeliveryPhase(d.request,dn),/PHASE_ALREADY_OPEN/);
    await generic.recordPhaseClosureReturn(circuit.id,reception,signed);
    for (const action of ['PHASE_CLOSURE_CREATED','PHASE_CLOSURE_SENT_TO_DG','PHASE_CLOSURE_RETURNED','PHASE_CLOSED']) {
      const entries = (await events(d.request)).filter(e=>e.action===action);
      assert.equal(entries.length,1);
      assert.equal(entries[0].details.confirmationId,confirmation.confirmationId);
    }
    // M6-EXT-07A - deposit, DG transmission and signed return reuse the generic
    // courrier circuit and notify nothing; the official closure notifies the
    // applicant once, even after the exact replay of the return above.
    const all = await notes(d.request);
    assert.deepEqual([...new Set(all.map(n => n.event_type))].sort(), ['M6_EXTERNAL_CLOSED','M6_EXTERNAL_COMPLETION_CONFIRMED']);
    const closedNotes = await ofType(d.request,'M6_EXTERNAL_CLOSED');
    assert.equal(closedNotes.length,1);
    assert.equal(closedNotes[0].recipient_type,'applicant');
    assert.equal(closedNotes[0].applicant_id,d.applicant);
    assert.equal(closedNotes[0].user_id,null);
    assert.match(closedNotes[0].message,/officiellement clôturée/);
    assert.doesNotMatch(closedNotes[0].message,new RegExp(`${confirmation.confirmationId}|${circuit.id}|/api/files|${reception}`));
  });

  it('rejects incompatible eligibility, untrusted confirmation and wrong document custody without consuming uploads', async () => {
    const generic = await import('../phase-closure/phase-closure.service.js');
    const cert = await import('../certificates/certificates.service.js');
    const { externalClosureBlocker } = await import('./external-closure.policy.js');
    const { db } = await import('../../shared/db/index.js');
    const d = await dossier(), internal = await dossier(false), other = await dossier();
    const draft = await pdf(su), bad = await pdf(su,'plain text');
    const identity = await confirm(d.phase);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,bad),/EXTERNAL_CLOSURE_FILE_INVALID/);
    assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1',[bad.assetId])).linked_owner_id,null);
    await revoke(d.phase,identity.confirmationId);
    const active = await confirm(d.phase);
    await assert.rejects(generic.startPhaseClosure(internal.phase,su,draft),/PHASE_CLOSURE_NOT_SUPPORTED/);
    assert.equal(await externalClosureBlocker(db,{id:internal.phase,requestId:internal.request}),'EXTERNAL_COMPLETION_MODE_REQUIRED');
    await pool.query("UPDATE inspection_external_tracking SET confirmation_note='tampered' WHERE phase_id=$1",[d.phase]);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,draft),/EXTERNAL_COMPLETION_NOT_CONFIRMED/);
    await pool.query('UPDATE inspection_external_tracking SET confirmation_note=NULL WHERE phase_id=$1',[d.phase]);
    await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1",[d.request]);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,draft),/DOSSIER_CLOSED/);
    await pool.query("UPDATE requests SET status='in_progress' WHERE id=$1",[d.request]);
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1",[d.phase]);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,draft),/PHASE_ALREADY_CLOSED/);
    await assert.rejects(cert.openDeliveryPhase(d.request,su),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query("UPDATE phases SET status='open',closed_at=NULL WHERE id=$1",[d.phase]);
    const fakeM7 = await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M7') RETURNING id",[d.request]);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,draft),/EXTERNAL_COMPLETION_M7_EXISTS/);
    await pool.query('DELETE FROM phases WHERE id=$1',[fakeM7.id]);
    await confirm(other.phase);
    await generic.startPhaseClosure(other.phase,su,draft);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,draft),/UPLOAD_ASSET_ALREADY_LINKED/);
    const stranger = await actor('SU');
    const foreignUpload = await pdf(stranger);
    await assert.rejects(generic.startPhaseClosure(d.phase,su,foreignUpload),/UPLOAD_ASSET_NOT_OWNED/);
    await revoke(d.phase,active.confirmationId);
  });

  it('cancels unsigned external attempts permanently retaining the deposit barrier and rejects stale returns', async () => {
    const generic = await import('../phase-closure/phase-closure.service.js');
    const cert = await import('../certificates/certificates.service.js');
    const d = await dossier();
    const c = await confirm(d.phase);
    const firstFile = await pdf(su), secondFile = await pdf(su), signed = await pdf(su);
    const first = await generic.startPhaseClosure(d.phase,su,firstFile);
    await generic.markPhaseClosureInCircuit(first.id,su);
    const reception = await actor('reception');
    await assert.rejects(generic.cancelPhaseClosure(first.id,reception,'Correction'),/EXTERNAL_CLOSURE_FORBIDDEN/);
    await generic.cancelPhaseClosure(first.id,su,'Correction');
    await generic.cancelPhaseClosure(first.id,su,'Correction');
    assert.equal((await tracking(d.phase)).confirmed_by_user_id,su);
    assert.equal((await one('SELECT status FROM phases WHERE id=$1',[d.phase])).status,'open');
    await assert.rejects(revoke(d.phase,c.confirmationId),/EXTERNAL_COMPLETION_COURRIER_DEPOSITED/);
    await assert.rejects(generic.markPhaseClosureInCircuit(first.id,su),/PHASE_CLOSURE_CANCELLED/);
    await assert.rejects(generic.recordPhaseClosureReturn(first.id,su,signed),/PHASE_CLOSURE_CANCELLED/);
    await assert.rejects(cert.openDeliveryPhase(d.request,su),/M6_NOT_CLOSED/);
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1",[d.phase]);
    await assert.rejects(cert.openDeliveryPhase(d.request,su),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query("UPDATE phases SET status='open',closed_at=NULL WHERE id=$1",[d.phase]);
    const second = await generic.startPhaseClosure(d.phase,su,secondFile);
    assert.notEqual(first.id,second.id);
    await assert.rejects(generic.recordPhaseClosureReturn(first.id,su,signed),/PHASE_CLOSURE_CANCELLED/);
    const view = await generic.getPhaseClosureState(d.phase);
    assert.equal(view.history?.[0].id,first.id);
    assert.equal(view.closure?.id,second.id);
    await generic.markPhaseClosureInCircuit(second.id,su);
    await generic.recordPhaseClosureReturn(second.id,su,signed);
    await cert.openDeliveryPhase(d.request,su);
    assert.equal((await one('SELECT count(*)::int n FROM document_versions WHERE owner_type=\'phase_closure_document\' AND owner_id=$1',[d.phase])).n,3);
  });

  it('requires a valid active confirmation, transmission audit and signed document even in inconsistent persisted states', async () => {
    const generic = await import('../phase-closure/phase-closure.service.js');
    const cert = await import('../certificates/certificates.service.js');
    const d = await dossier(), other = await dossier();
    const confirmation = await confirm(d.phase);
    const draft = await pdf(su), signed = await pdf(su), foreign = await pdf(su);
    await confirm(other.phase);
    await generic.startPhaseClosure(other.phase,su,foreign);
    const circuit = await generic.startPhaseClosure(d.phase,su,draft);
    await pool.query("UPDATE audit_logs SET details=details||'{\"confirmationId\":0}'::jsonb WHERE request_id=$1 AND action='PHASE_CLOSURE_CREATED'",[d.request]);
    await assert.rejects(generic.markPhaseClosureInCircuit(circuit.id,su),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query("UPDATE audit_logs SET details=jsonb_set(details,'{confirmationId}',to_jsonb($2::int)) WHERE request_id=$1 AND action='PHASE_CLOSURE_CREATED'",[d.request,confirmation.confirmationId]);
    await generic.markPhaseClosureInCircuit(circuit.id,su);
    await assert.rejects(generic.recordPhaseClosureReturn(circuit.id,su,foreign),/UPLOAD_ASSET_ALREADY_LINKED/);
    await assert.rejects(generic.recordPhaseClosureReturn(circuit.id,su,draft),/UPLOAD_ASSET_ALREADY_LINKED/);
    await pool.query("UPDATE audit_logs SET details=details||'{\"confirmationId\":0}'::jsonb WHERE request_id=$1 AND action='PHASE_CLOSURE_SENT_TO_DG'",[d.request]);
    await assert.rejects(generic.recordPhaseClosureReturn(circuit.id,su,signed),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query("UPDATE audit_logs SET details=jsonb_set(details,'{confirmationId}',to_jsonb($2::int)) WHERE request_id=$1 AND action='PHASE_CLOSURE_SENT_TO_DG'",[d.request,confirmation.confirmationId]);
    await pool.query("UPDATE inspection_external_tracking SET confirmed_at=NULL, confirmed_by_user_id=NULL WHERE phase_id=$1",[d.phase]);
    await assert.rejects(generic.recordPhaseClosureReturn(circuit.id,su,signed),/EXTERNAL_COMPLETION_NOT_CONFIRMED/);
    await pool.query("UPDATE inspection_external_tracking SET confirmed_at=(SELECT (details->>'confirmedAt')::timestamp FROM audit_logs WHERE id=$2),confirmed_by_user_id=$3 WHERE phase_id=$1",[d.phase,confirmation.confirmationId,su]);
    await generic.recordPhaseClosureReturn(circuit.id,su,signed);
    await pool.query("UPDATE inspection_external_tracking SET confirmed_at=NULL, confirmed_by_user_id=NULL WHERE phase_id=$1",[d.phase]);
    await assert.rejects(cert.openDeliveryPhase(d.request,su),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query("UPDATE inspection_external_tracking SET confirmed_at=(SELECT (details->>'confirmedAt')::timestamp FROM audit_logs WHERE id=$2),confirmed_by_user_id=$3 WHERE phase_id=$1",[d.phase,confirmation.confirmationId,su]);
    await pool.query('UPDATE upload_assets SET linked_owner_id=$2 WHERE id=$1',[signed.assetId,other.phase]);
    await assert.rejects(cert.openDeliveryPhase(d.request,su),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await pool.query('UPDATE upload_assets SET linked_owner_id=$2 WHERE id=$1',[signed.assetId,d.phase]);
    const signedPath = files[assets.indexOf(signed.assetId)];
    const signedBytes = await fs.readFile(signedPath);
    await fs.writeFile(signedPath,'damaged');
    await assert.rejects(cert.openDeliveryPhase(d.request,su),/EXTERNAL_CLOSURE_PROVENANCE_INVALID/);
    await fs.writeFile(signedPath,signedBytes);
    await cert.openDeliveryPhase(d.request,su);
  });

  it('rolls back every external deposit and final return write on database-level failure', async () => {
    const generic = await import('../phase-closure/phase-closure.service.js');
    const d = await dossier();
    const confirmation = await confirm(d.phase);
    const draft = await pdf(su), signed = await pdf(su);
    const depositFailures = [
      ['document_versions','INSERT',`NEW.owner_id=${d.phase} AND NEW.owner_type='phase_closure_document'`],
      ['upload_assets','UPDATE',`NEW.id=${draft.assetId} AND NEW.linked_owner_id=${d.phase}`],
      ['phase_closure_circuits','INSERT',`NEW.phase_id=${d.phase}`],
      ['audit_logs','INSERT',`NEW.request_id=${d.request} AND NEW.action='PHASE_CLOSURE_CREATED'`],
    ];
    for (const [table, operation, condition] of depositFailures) {
      await failWrite(table,operation,condition,()=>generic.startPhaseClosure(d.phase,su,draft));
      assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1',[draft.assetId])).linked_owner_id,null);
      assert.equal((await one('SELECT count(*)::int n FROM phase_closure_circuits WHERE phase_id=$1',[d.phase])).n,0);
      assert.equal((await one('SELECT count(*)::int n FROM document_versions WHERE owner_type=\'phase_closure_document\' AND owner_id=$1',[d.phase])).n,0);
      assert.equal((await events(d.request)).length,1);
    }
    await revoke(d.phase,confirmation.confirmationId);
    await confirm(d.phase);
    const circuit = await generic.startPhaseClosure(d.phase,su,draft);
    await generic.markPhaseClosureInCircuit(circuit.id,su);
    const returnFailures = [
      ['document_versions','INSERT',`NEW.owner_id=${d.phase} AND NEW.owner_type='phase_closure_document'`],
      ['upload_assets','UPDATE',`NEW.id=${signed.assetId} AND NEW.linked_owner_id=${d.phase}`],
      ['phase_closure_circuits','UPDATE',`NEW.id=${circuit.id} AND NEW.status='signed_returned'`],
      ['phases','UPDATE',`NEW.id=${d.phase} AND NEW.status='closed'`],
      ['audit_logs','INSERT',`NEW.request_id=${d.request} AND NEW.action='PHASE_CLOSURE_RETURNED'`],
      ['audit_logs','INSERT',`NEW.request_id=${d.request} AND NEW.action='PHASE_CLOSED'`],
    ];
    for (const [table, operation, condition] of returnFailures) {
      await failWrite(table,operation,condition,()=>generic.recordPhaseClosureReturn(circuit.id,su,signed));
      assert.equal((await one('SELECT linked_owner_id FROM upload_assets WHERE id=$1',[signed.assetId])).linked_owner_id,null);
      assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1',[circuit.id])).status,'in_signature_circuit');
      assert.equal((await one('SELECT status FROM phases WHERE id=$1',[d.phase])).status,'open');
      assert.equal((await one("SELECT file_url FROM document_versions WHERE owner_type='phase_closure_document' AND owner_id=$1 AND is_current",[d.phase])).file_url,draft.fileUrl);
      assert.equal((await events(d.request)).filter(e=>['PHASE_CLOSURE_RETURNED','PHASE_CLOSED'].includes(e.action)).length,0);
    }
    await generic.recordPhaseClosureReturn(circuit.id,su,signed);
  });

  it('serializes revocation/deposit, competing deposits and returns, cancellation and M7 behind the authoritative phase lock', async () => {
    const generic = await import('../phase-closure/phase-closure.service.js');
    const cert = await import('../certificates/certificates.service.js');
    for (const revokeFirst of [true,false]) {
      const d = await dossier(), confirmation = await confirm(d.phase), draft = await pdf(su);
      const actions = [()=>revoke(d.phase,confirmation.confirmationId),()=>generic.startPhaseClosure(d.phase,su,draft)];
      const result = await raceBehindPhaseLock(d.phase,revokeFirst?actions:actions.reverse());
      assert.equal(result[0].status,'fulfilled'); assert.equal(result[1].status,'rejected');
      assert.equal((await one('SELECT count(*)::int n FROM phase_closure_circuits WHERE phase_id=$1',[d.phase])).n,revokeFirst?0:1);
      assert.equal(Boolean((await tracking(d.phase)).confirmed_at),!revokeFirst);
    }
    const d = await dossier(); await confirm(d.phase);
    const a = await pdf(su), b = await pdf(su), signed = await pdf(su), conflicting = await pdf(su);
    const deposits = await raceBehindPhaseLock(d.phase,[()=>generic.startPhaseClosure(d.phase,su,a),()=>generic.startPhaseClosure(d.phase,su,b)]);
    assert.equal(deposits[0].status,'fulfilled'); assert.equal(deposits[1].status,'rejected');
    const circuit = await one('SELECT * FROM phase_closure_circuits WHERE phase_id=$1',[d.phase]);
    await generic.markPhaseClosureInCircuit(circuit.id,su);
    const results = await raceBehindPhaseLock(d.phase,[()=>generic.recordPhaseClosureReturn(circuit.id,su,signed),()=>generic.recordPhaseClosureReturn(circuit.id,su,signed),()=>generic.recordPhaseClosureReturn(circuit.id,su,conflicting)]);
    assert.deepEqual(results.map(r=>r.status),['fulfilled','fulfilled','rejected']);
    assert.equal((await events(d.request)).filter(e=>e.action==='PHASE_CLOSED').length,1);
    for (const cancelFirst of [true,false]) {
      const x=await dossier(); await confirm(x.phase);
      const draft=await pdf(su), scan=await pdf(su);
      const c=await generic.startPhaseClosure(x.phase,su,draft); await generic.markPhaseClosureInCircuit(c.id,su);
      const ops=[()=>generic.cancelPhaseClosure(c.id,su,'Correction'),()=>generic.recordPhaseClosureReturn(c.id,su,scan)];
      const race=await raceBehindPhaseLock(x.phase,cancelFirst?ops:ops.reverse());
      assert.deepEqual(race.map(r=>r.status),['fulfilled','rejected']);
      assert.equal((await one('SELECT status FROM phases WHERE id=$1',[x.phase])).status,cancelFirst?'open':'closed');
    }
    for (const deliveryFirst of [true,false]) {
      const x=await dossier(); await confirm(x.phase);
      const draft=await pdf(su), scan=await pdf(su);
      const c=await generic.startPhaseClosure(x.phase,su,draft); await generic.markPhaseClosureInCircuit(c.id,su);
      const ops=[()=>cert.openDeliveryPhase(x.request,su),()=>generic.recordPhaseClosureReturn(c.id,su,scan)];
      const race=await raceBehindPhaseLock(x.phase,deliveryFirst?ops:ops.reverse());
      assert.deepEqual(race.map(r=>r.status),deliveryFirst?['rejected','fulfilled']:['fulfilled','fulfilled']);
      assert.equal((await one("SELECT count(*)::int n FROM phases WHERE request_id=$1 AND phase_code='M7'",[x.request])).n,deliveryFirst?0:1);
    }
  });

  it('requires live DN assignment or supervisor/SU authority for confirmation and revocation', async () => {
    const d = await dossier();
    const agent = await actor('dn_agent');
    const other = await dossier();
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'EXTB',$2,now()) RETURNING id", [d.request,su])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team,agent]);
    await assert.rejects(confirm(other.phase,agent), /EXTERNAL_COMPLETION_FORBIDDEN/);
    const first = await confirm(d.phase,agent);
    const closureService = await import('../phase-closure/phase-closure.service.js');
    await assert.rejects(closureService.startPhaseClosure(d.phase,agent,await pdf(agent)),/EXTERNAL_CLOSURE_FORBIDDEN/);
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

  it('M6-EXT-07A - lets only SU change the inspection addresses, audited, and refuses unsafe values', async () => {
    const express = (await import('express')).default;
    const cookies = (await import('cookie-parser')).default;
    const route = (await import('../system-parameters/system-parameters.route.js')).default;
    const jwt = await import('../../shared/utils/jwt.js');
    const guards = await import('../../shared/guards/auth.middleware.js');
    const keys = ['inspection_admin_url','inspection_portal_url'];
    const saved = (await pool.query('SELECT key,value FROM system_parameters WHERE key=ANY($1)',[keys])).rows as Array<{key: string; value: string}>;
    await pool.query('DELETE FROM system_parameters WHERE key=ANY($1)',[keys]);
    for (const key of keys) await pool.query("INSERT INTO system_parameters(key,value,type,module) VALUES($1,'','text','M6')",[key]);
    const app = express(); app.use(cookies()); app.use(express.json()); app.use(route);
    const server = app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve => server.once('listening',resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const cookie = (id: number, role: string) => `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({kind:'staff',userId:id,employeeCode:'EXTB',roles:[role]})}`;
    const patch = (key: string, value: string, token = '') => fetch(`${base}/${key}`, {method:'PATCH',headers:{'content-type':'application/json',cookie:token},body:JSON.stringify({value})});
    const stored = async (key: string) => (await one('SELECT value FROM system_parameters WHERE key=$1',[key])).value;
    const audits = async () => (await pool.query("SELECT * FROM audit_logs WHERE action='PARAMETER_UPDATED' AND user_id=$1 ORDER BY id",[su])).rows;
    const VALID = 'https://inspection.example.test/agents';
    try {
      const d = await dossier();
      const applicantCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({kind:'applicant',applicantId:d.applicant,organisationId:1,email:'extb@app.test',authVersion:1})}`;
      for (const key of keys) {
        assert.equal((await patch(key,VALID)).status,401);
        assert.equal((await patch(key,VALID,applicantCookie)).status,401);
        for (const role of ['dn_agent','dn_supervisor','s5_agent','reception','assistant_dg','assistant_dn','r3_agent']) {
          const staff = await actor(role);
          assert.equal((await patch(key,VALID,cookie(staff,role))).status,403,role);
        }
        assert.equal(await stored(key),'');
      }
      const before = (await audits()).length;
      const ok = await patch('inspection_admin_url',` ${VALID} `,cookie(su,'SU'));
      assert.equal(ok.status,200);
      assert.equal(((await ok.json()) as {value: string}).value,VALID);
      const entry = (await audits()).at(-1);
      assert.equal((await audits()).length,before+1);
      assert.deepEqual(entry.details,{ key:'inspection_admin_url', oldValue:'', newValue:VALID });
      for (const bad of ['javascript:alert(1)','http://inspection.example.test','https://inspection-url-not-configured.invalid','data:text/html,x']) {
        assert.equal((await patch('inspection_portal_url',bad,cookie(su,'SU'))).status,400,bad);
      }
      assert.equal(await stored('inspection_portal_url'),'');
      assert.equal((await audits()).length,before+1);
      assert.equal((await patch('inspection_admin_url','',cookie(su,'SU'))).status,200);
      assert.equal(await stored('inspection_admin_url'),'');
      // The protected activation flag stays hidden and unchangeable.
      const listed = await (await fetch(base,{headers:{cookie:cookie(su,'SU')}})).json() as Array<{key: string}>;
      assert.ok(keys.every(key => listed.some(p => p.key===key)));
      assert.ok(!listed.some(p => p.key==='inspection_externalization_enabled'));
      assert.equal((await patch('inspection_externalization_enabled','true',cookie(su,'SU'))).status,404);
    } finally {
      server.close();
      await pool.query("DELETE FROM audit_logs WHERE action='PARAMETER_UPDATED' AND user_id=$1",[su]);
      await pool.query('DELETE FROM system_parameters WHERE key=ANY($1)',[keys]);
      for (const row of saved) await pool.query("INSERT INTO system_parameters(key,value,type,module) VALUES($1,$2,'text','M6')",[row.key,row.value]);
    }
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

  it('notifies DN supervisors once per confirmation and revocation, never on replay, with no internal detail', async () => {
    const d = await dossier();
    await actor('dn_supervisor');
    const inactive = await actor('dn_supervisor', false);
    const fanOut = await supervisors();
    assert.ok(fanOut >= 1);
    const input = { externalReference:'REF-PRIVEE', confirmationNote:'Observation privée' };
    const [first] = await Promise.all([confirm(d.phase,su,input),confirm(d.phase,su,input)]);
    await confirm(d.phase,su,input);
    const confirmed = await ofType(d.request,'M6_EXTERNAL_COMPLETION_CONFIRMED');
    assert.equal(confirmed.length,fanOut);
    assert.equal(new Set(confirmed.map(n => n.user_id)).size,fanOut);
    assert.ok(!confirmed.some(n => n.user_id===inactive));
    for (const note of confirmed) {
      assert.equal(note.recipient_type,'internal');
      assert.equal(note.channel,'in_app');
      assert.equal(note.applicant_id,null);
      assert.doesNotMatch(note.message,/REF-PRIVEE|Observation privée/);
    }
    await Promise.all([revoke(d.phase,first.confirmationId,su,'Motif interne'),revoke(d.phase,first.confirmationId,su,'Motif interne')]);
    await revoke(d.phase,first.confirmationId,su,'Motif interne');
    const revoked = await ofType(d.request,'M6_EXTERNAL_COMPLETION_REVOKED');
    assert.equal(revoked.length,fanOut);
    assert.ok(revoked.every(n => n.recipient_type==='internal' && !/Motif interne/.test(n.message)));
    // Applicants are never told about confirmation or revocation.
    assert.equal((await notes(d.request)).filter(n => n.recipient_type==='applicant').length,0);
    await confirm(d.phase);
    assert.equal((await ofType(d.request,'M6_EXTERNAL_COMPLETION_CONFIRMED')).length,2*fanOut);
    // A refused command writes nothing.
    await assert.rejects(confirm(d.phase,su,{externalReference:'AUTRE'}),/EXTERNAL_COMPLETION_CONFLICT/);
    assert.equal((await notes(d.request)).length,3*fanOut);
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

  it('M6-EXT-07A - rolls back the command when its notification cannot be written, and writes none on rollback', async () => {
    const d = await dossier();
    await actor('dn_supervisor');
    const name = `extb_note_${Date.now()}`;
    async function noteFailure(eventType: string, operation: () => Promise<unknown>) {
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id=${d.request} AND NEW.event_type='${eventType}' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION ${name}()`);
      try { await assert.rejects(operation(), (error: Error & {cause?: Error}) => /injected failure/.test(error.cause?.message ?? error.message)); }
      finally { await pool.query(`DROP TRIGGER ${name} ON notifications`); await pool.query(`DROP FUNCTION ${name}()`); }
    }
    await noteFailure('M6_EXTERNAL_COMPLETION_CONFIRMED', () => confirm(d.phase));
    assert.equal((await tracking(d.phase)).confirmed_at,null);
    assert.equal((await events(d.request)).length,0);
    assert.equal((await notes(d.request)).length,0);
    const first = await confirm(d.phase);
    const afterConfirm = (await notes(d.request)).length;
    await noteFailure('M6_EXTERNAL_COMPLETION_REVOKED', () => revoke(d.phase,first.confirmationId));
    assert.equal((await tracking(d.phase)).confirmed_by_user_id,su);
    assert.equal((await events(d.request)).length,1);
    assert.equal((await notes(d.request)).length,afterConfirm);
  });

  it('M6-EXT-07A - sends each audience its own inspection address only, and none while empty or invalid', async () => {
    const applicantView = await import('./applicant-view.js');
    const keys = ['inspection_admin_url','inspection_portal_url'];
    const saved = (await pool.query('SELECT key,value FROM system_parameters WHERE key=ANY($1)',[keys])).rows as Array<{key: string; value: string}>;
    async function set(admin: string | null, portal: string | null) {
      await pool.query('DELETE FROM system_parameters WHERE key=ANY($1)',[keys]);
      for (const [key,value] of [['inspection_admin_url',admin],['inspection_portal_url',portal]] as const) {
        if (value !== null) await pool.query("INSERT INTO system_parameters(key,value,type,module) VALUES($1,$2,'text','M6')",[key,value]);
      }
    }
    // Reserved test domain (RFC 2606): no real address is used.
    const ADMIN = 'https://inspection.example.test/agents', PORTAL = 'https://inspection.example.test/postulants';
    const d = await dossier(), internal = await dossier(false);
    const urls = async (request = d.request) => ({
      dn: (await inspection.getBundleForRequest(request,'dn',['SU'],su)).externalTracking?.applicationUrl,
      applicant: applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(request,'applicant')).externalTracking?.applicationUrl,
      finance: (await inspection.getBundleForRequest(request,'finance',['s5_agent'],su)).externalTracking?.applicationUrl,
    });
    try {
      await set(null,null);
      assert.deepEqual(await urls(), { dn: null, applicant: null, finance: undefined });
      await set('','');
      assert.deepEqual(await urls(), { dn: null, applicant: null, finance: undefined });
      await set(ADMIN,PORTAL);
      assert.deepEqual(await urls(), { dn: ADMIN, applicant: PORTAL, finance: undefined });
      const applicantJson = JSON.stringify(applicantView.toApplicantSiteInspectionBundle(await inspection.getBundleForRequest(d.request,'applicant')));
      assert.doesNotMatch(applicantJson,/agents/);
      const internalBundle = await inspection.getBundleForRequest(internal.request,'dn',['SU'],su);
      assert.equal(internalBundle.managementMode === 'external',false);
      assert.doesNotMatch(JSON.stringify(internalBundle),/inspection\.example\.test/);
      // Placeholders and unsafe values written directly in the database never reach a page.
      for (const bad of ['https://inspection-url-not-configured.invalid','javascript:alert(1)','http://inspection.example.test']) {
        await set(bad,bad);
        assert.deepEqual(await urls(), { dn: null, applicant: null, finance: undefined });
      }
    } finally {
      await pool.query('DELETE FROM system_parameters WHERE key=ANY($1)',[keys]);
      for (const row of saved) await pool.query("INSERT INTO system_parameters(key,value,type,module) VALUES($1,$2,'text','M6')",[row.key,row.value]);
    }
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

    ];
    for (const operation of operations) await assert.rejects(operation(),/EXTERNAL_INSPECTION_MUTATION_FORBIDDEN/);
    await assert.rejects(closure.startPhaseClosure(d.phase,su,{} as never), /EXTERNAL_COMPLETION_NOT_CONFIRMED/);
    assert.equal((await one('SELECT status FROM payments WHERE phase_id=$1',[d.phase])).status,'pending_validation');
    assert.equal((await one('SELECT status FROM meetings WHERE id=$1',[visit])).status,'scheduled');
    assert.equal((await events(d.request)).length,0);
  });

  it('guards inconsistent operational artifacts and attachment targets through direct and indirect identifiers', async () => {
    const d = await dossier();
    await confirm(d.phase);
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
    const bundle = await inspection.getBundleForRequest(d.request,'dn',['SU'],su);
    assert.equal(bundle.payment,null);
    assert.equal(bundle.siteVisit,null);
    assert.equal(bundle.inspection,null);
    assert.equal(bundle.resultEvidence,undefined);
    assert.equal(bundle.currentAuditPlan,undefined);
    assert.equal(bundle.externalTracking?.closureState,'anomaly');
    assert.equal(bundle.externalTracking?.closure,null);
    const own = await (await import('../applicant-actions/applicant-actions.service.js')).listApplicantActions(d.applicant);
    assert.equal(own.length,0);
    const meetingService = await import('../meetings/meetings.service.js');
    assert.ok(!(await meetingService.listApplicantMeetings(d.applicant)).some(row=>row.id===visit));
    await assert.rejects(meetingService.getMeeting(visit,{applicant:{applicantId:d.applicant}}),/MEETING_NOT_FOUND/);
    const queue = await inspection.getMyQueue({userId:su,roles:['SU']});
    assert.ok(!queue.items.some(row=>row.phaseId===d.phase));
    const oversight = await (await import('./oversight/oversight.service.js')).listInspectionOversight();
    assert.ok(!oversight.items.some(row=>row.requestId===d.request));
    const { getAnalyticsOverview, defaultAnalyticsFilters } = await import('../analytics/analytics.service.js');
    const analytics = await getAnalyticsOverview(defaultAnalyticsFilters());
    assert.ok(!analytics.meetingFollowUps.missingR3Opinions.some(row=>row.meetingId===visit));
    for (const [label,operation] of operations) {
      const expected = label === 'generic return' ? /INVALID_PHASE_CLOSURE_TRANSITION/ : label === 'generic send' || label === 'generic cancel' ? /EXTERNAL_CLOSURE_PROVENANCE_INVALID/ : /EXTERNAL_INSPECTION_MUTATION_FORBIDDEN/;
      await assert.rejects(operation(),expected,label);
    }
    assert.equal((await events(d.request)).length,1);
    assert.equal((await one('SELECT count(*)::int n FROM upload_assets WHERE id=ANY($1) AND linked_owner_type IS NOT NULL',[[staffAsset,applicantAsset]])).n,0);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1',[pkg])).revision,0);
    assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1',[circuit])).status,'submitted');
  });
});
