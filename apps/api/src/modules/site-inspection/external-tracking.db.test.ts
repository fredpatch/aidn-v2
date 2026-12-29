import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgConnectionConfig } from '../../shared/db/connection.js';

describe('M6 external tracking foundation', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let service: typeof import('./site-inspection.service.js');
  let mode: typeof import('./external-tracking.js');
  let parameters: typeof import('../system-parameters/system-parameters.service.js');
  let close: () => Promise<void>;
  let user: number;
  const organisations: number[] = [], applicants: number[] = [];
  let originalFlag: Record<string, unknown> | undefined;
  const ids: number[] = [];
  const key = 'inspection_externalization_enabled';
  const tag = Date.now().toString(36);
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];
  async function flag(value: string | null) {
    await pool.query('DELETE FROM system_parameters WHERE key=$1', [key]);
    if (value !== null) await pool.query("INSERT INTO system_parameters(key,value,type,module) VALUES($1,$2,'boolean','M6')", [key,value]);
  }
  before(async () => {
    pool = new pg.Pool(pgConnectionConfig());
    service = await import('./site-inspection.service.js');
    mode = await import('./external-tracking.js');
    parameters = await import('../system-parameters/system-parameters.service.js');
    close = async () => { await (await import('../../shared/db/index.js')).db.$client.end(); };
    user = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'DN',$2) RETURNING id", [tag,`${tag}@test.local`])).id;
    originalFlag = await one('SELECT * FROM system_parameters WHERE key=$1',[key]);
  });
  after(async () => {
    if (!pool) return;
    await flag(null);
    if (originalFlag) await pool.query('INSERT INTO system_parameters(id,key,value,type,module,description,updated_by,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [originalFlag.id,originalFlag.key,originalFlag.value,originalFlag.type,originalFlag.module,originalFlag.description,originalFlag.updated_by,originalFlag.created_at,originalFlag.updated_at]);
    await pool.query('DELETE FROM notifications WHERE request_id=ANY($1)', [ids]);
    await pool.query('DELETE FROM audit_logs WHERE request_id=ANY($1)', [ids]);
    await pool.query('DELETE FROM inspection_external_tracking WHERE phase_id IN (SELECT id FROM phases WHERE request_id=ANY($1))', [ids]);
    await pool.query('DELETE FROM payments WHERE phase_id IN (SELECT id FROM phases WHERE request_id=ANY($1))', [ids]);
    await pool.query('DELETE FROM phases WHERE request_id=ANY($1)', [ids]);
    await pool.query('DELETE FROM requests WHERE id=ANY($1)', [ids]);
    await pool.query('DELETE FROM applicants WHERE id=ANY($1)', [applicants]);
    await pool.query('DELETE FROM organisations WHERE id=ANY($1)', [organisations]);
    await pool.query('DELETE FROM users WHERE id=$1', [user]);
    await pool.end();
    await close?.();
  });
  async function dossier(status = 'in_progress', predecessor = 'closed') {
    const suffix = `${tag}-${ids.length}`;
    const organisation = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'Test') RETURNING id", [suffix])).id;
    organisations.push(organisation);
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Owner',$2,'x') RETURNING id", [organisation,`${suffix}@app.test`])).id;
    applicants.push(applicant);
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance',$4) RETURNING id", [`EXT-${tag}-${ids.length}`,applicant,organisation,status])).id;
    ids.push(request);
    const m5 = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M5',$2) RETURNING id", [request,predecessor])).id;
    return { request,m5 };
  }
  const count = async (table: string, phase: number) => Number((await one(`SELECT count(*) AS n FROM ${table} WHERE phase_id=$1`, [phase])).n);
  it('missing and false flag create internal phases; true creates external phases; modes persist', async () => {
    for (const value of [null,'false','true']) {
      await flag(value);
      const {request,m5} = await dossier();
      const {id} = await service.openSiteInspectionPhase(request,user);
      const external = value === 'true';
      assert.equal(await count('payments',id), external ? 0 : 1);
      assert.equal(await count('inspection_external_tracking',id), external ? 1 : 0);
      for (const table of ['meetings','site_inspections','inspection_audit_plans','inspection_result_packages','inspection_m6_closures']) assert.equal(await count(table,id),0);
      await flag(external ? 'false' : 'true');
      assert.equal(await mode.resolveInspectionManagementMode(id), external ? 'external' : 'internal');
      await assert.rejects(mode.resolveInspectionManagementMode(m5), /PHASE_NOT_FOUND/);
      const audits = (await pool.query('SELECT action FROM audit_logs WHERE request_id=$1 ORDER BY id',[request])).rows.map(r => r.action);
      assert.deepEqual(audits, external ? ['PHASE_OPENED','M6_EXTERNAL_TRACKING_CREATED'] : ['PHASE_OPENED']);
      // M6-EXT-07A - only an external opening notifies, the dossier owner only.
      const notes = (await pool.query('SELECT * FROM notifications WHERE request_id=$1',[request])).rows;
      const owner = (await one('SELECT applicant_id, reference FROM requests WHERE id=$1',[request]));
      if (external) {
        assert.equal(notes.length,1);
        assert.equal(notes[0].event_type,'M6_EXTERNAL_OPENED');
        assert.equal(notes[0].recipient_type,'applicant');
        assert.equal(notes[0].applicant_id,owner.applicant_id);
        assert.equal(notes[0].user_id,null);
        assert.ok(notes[0].message.includes(owner.reference));
        assert.doesNotMatch(notes[0].message,new RegExp(`${id}|${user}|https?:`));
      } else assert.equal(notes.length,0);
    }
    const {request} = await dossier();
    const historical = (await one("INSERT INTO phases(request_id,phase_code) VALUES($1,'M6') RETURNING id",[request])).id;
    assert.equal(await mode.resolveInspectionManagementMode(historical),'internal');
  });
  it('protects configuration and preserves duplicate and prerequisite errors', async () => {
    await flag('true');
    assert.equal((await parameters.listParameters()).some(p => p.key === key), false);
    await assert.rejects(parameters.updateParameter(key,'true',user), /PARAMETER_NOT_FOUND/);
    for (const value of ['false','true']) {
      await flag(value);
      const {request} = await dossier();
      const results = await Promise.allSettled([service.openSiteInspectionPhase(request,user),service.openSiteInspectionPhase(request,user)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length,1);
      assert.match(String(results.find(r => r.status === 'rejected')?.reason), /PHASE_ALREADY_OPEN/);
      const phase = await one("SELECT id FROM phases WHERE request_id=$1 AND phase_code='M6'",[request]);
      assert.equal(await count('payments',phase.id),value === 'false' ? 1 : 0);
      assert.equal(await count('inspection_external_tracking',phase.id),value === 'true' ? 1 : 0);
      // M6-EXT-07A - the refused duplicate opening adds no notification.
      assert.equal(Number((await one('SELECT count(*) AS n FROM notifications WHERE request_id=$1',[request])).n),value === 'true' ? 1 : 0);
    }
    await assert.rejects(service.openSiteInspectionPhase((await dossier('completed')).request,user), /DOSSIER_CLOSED/);
    await assert.rejects(service.openSiteInspectionPhase((await dossier('in_progress','open')).request,user), /M5_NOT_CLOSED/);
  });
  it('enforces ownership and confirmation integrity', async () => {
    await flag('true');
    const {request,m5} = await dossier();
    const {id} = await service.openSiteInspectionPhase(request,user);
    const row = await one('SELECT * FROM inspection_external_tracking WHERE phase_id=$1',[id]);
    for (const field of ['external_reference','external_completed_on','confirmed_at','confirmed_by_user_id','confirmation_note']) assert.equal(row[field],null);
    await assert.rejects(pool.query('INSERT INTO inspection_external_tracking(phase_id) VALUES($1)',[id]), {code:'23505'});
    await assert.rejects(pool.query('INSERT INTO inspection_external_tracking(phase_id) VALUES($1)',[m5]), {code:'23503'});
    await assert.rejects(pool.query('INSERT INTO inspection_external_tracking(phase_id) VALUES(2147483647)'), {code:'23503'});
    await assert.rejects(pool.query('UPDATE inspection_external_tracking SET confirmed_at=now() WHERE phase_id=$1',[id]), {code:'23514'});
    await assert.rejects(pool.query('UPDATE inspection_external_tracking SET confirmed_by_user_id=$2 WHERE phase_id=$1',[id,user]), {code:'23514'});
    await assert.rejects(pool.query("UPDATE inspection_external_tracking SET confirmation_note='x' WHERE phase_id=$1",[id]), {code:'23514'});
  });
  it('rolls back opening when payment, tracking or audit insertion fails', async () => {
    for (const [value,table] of [['false','payments'],['true','inspection_external_tracking'],['true','audit_logs'],['true','notifications']]) {
      await flag(value);
      const {request} = await dossier();
      const name = `ext_fail_${tag}`;
      const condition = table === 'audit_logs' ? `NEW.request_id = ${request} AND NEW.action = 'M6_EXTERNAL_TRACKING_CREATED'`
        : table === 'notifications' ? `NEW.request_id = ${request}`
        : `EXISTS (SELECT 1 FROM phases WHERE id=NEW.phase_id AND request_id=${request})`;
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${condition} THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`);
      try {
        await assert.rejects(service.openSiteInspectionPhase(request,user), (error: Error & {cause?: Error}) => /injected failure/.test(error.cause?.message ?? error.message));
        assert.equal(Number((await one("SELECT count(*) AS n FROM phases WHERE request_id=$1 AND phase_code='M6'",[request])).n),0);
        assert.equal(Number((await one('SELECT count(*) AS n FROM audit_logs WHERE request_id=$1',[request])).n),0);
        assert.equal(Number((await one('SELECT count(*) AS n FROM notifications WHERE request_id=$1',[request])).n),0);
      } finally {
        await pool.query(`DROP TRIGGER ${name} ON ${table}`);
        await pool.query(`DROP FUNCTION ${name}()`);
      }
    }
  });
});
