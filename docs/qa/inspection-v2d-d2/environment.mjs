import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';

const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const sourceEnv = dotenv.parse(await fs.readFile(path.join(root, 'apps/api/.env')));
const source = new URL(sourceEnv.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(source.hostname)) throw new Error('Loopback PostgreSQL required');
const database = `inspection_d2_browser_${Date.now()}`;
if (!/^inspection_d2_browser_\d+$/.test(database)) throw new Error('Unsafe database name');
const target = new URL(source.href); target.pathname = `/${database}`;
const controlUrl = new URL(source.href); controlUrl.pathname = '/postgres';
const control = new pg.Client({ connectionString: controlUrl.href });
const secrets = () => randomBytes(32).toString('hex');
const env = {
  ...sourceEnv, ...process.env, DATABASE_URL: target.href, PORT: '4153', NODE_ENV: 'development',
  JWT_SECRET: secrets(), JWT_REFRESH_SECRET: secrets(), FILE_GRANT_SECRET: secrets(),
  ADMIN_ORIGIN: 'http://127.0.0.1:5183', PORTAL_ORIGIN: 'http://127.0.0.1:5184',
  CORS_ORIGIN: 'http://127.0.0.1:5183,http://127.0.0.1:5184', PERSONNEL_ANAC_ENFORCE: 'false',
  SMTP_HOST: '127.0.0.1', SMTP_PORT: '9', SMTP_USER: 'test', SMTP_PASS: 'test', SMTP_FROM: 'test@example.test',
  PGOPTIONS: '-c TimeZone=UTC',
};
const runtime = path.join(root, '.superpowers', 'inspection-d2');
await fs.mkdir(runtime, { recursive: true });
await fs.unlink(path.join(runtime, 'browser-stop')).catch(error => { if (error.code !== 'ENOENT') throw error; });
const children = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function launch(args, cwd, name) {
  const fd = require('node:fs').openSync(path.join(runtime, `${name}.log`), 'w');
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true });
  children.push(child); return child;
}
let pool;
try {
  await control.connect();
  await control.query(`CREATE DATABASE "${database}"`);
  const migration = launch([path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'src/scripts/migrate.ts'], path.join(root, 'apps/api'), 'migrate');
  await new Promise((resolve, reject) => migration.once('exit', code => code === 0 ? resolve() : reject(new Error(`migration ${code}`))));
  pool = new pg.Pool({ connectionString: target.href, options: '-c TimeZone=UTC' });
  const password = 'AcceptanceD2!2026';
  const hash = await bcrypt.hash(password, 10);
  const actors = {};
  for (const [name, role] of [['memberA', 'reception'], ['memberB', 'dn_agent'], ['dn', 'dn_agent'], ['r3', 'r3_agent'], ['su', 'SU'], ['finance', 's5_agent']]) {
    const code = `D2_${name}`;
    const user = (await pool.query("INSERT INTO users(employee_code,full_name,email,password_hash,first_login) VALUES($1,$2,$3,$4,false) RETURNING id", [code, `TEST ONLY ${name}`, `${code.toLowerCase()}@example.test`, hash])).rows[0];
    await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)', [user.id, role]);
    actors[name] = { id: user.id, code, role };
  }
  const organisation = (await pool.query("INSERT INTO organisations(name,normalized_name,legal_address) VALUES('TEST D2','TEST D2','DISPOSABLE') RETURNING id")).rows[0].id;
  const applicantEmail = 'd2_owner@example.test';
  const applicant = (await pool.query("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'TEST ONLY owner',$2,$3) RETURNING id", [organisation, applicantEmail, hash])).rows[0].id;
  const request = (await pool.query("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status,message) VALUES('D2-TEST-ONLY',$1,$2,'issuance','in_progress','Disposable D2 browser fixture') RETURNING id", [applicant, organisation])).rows[0].id;
  await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M5','closed',now())", [request]);
  const phase = (await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).rows[0].id;
  const team = (await pool.query("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'D2 TEST ONLY',$2,now()) RETURNING id", [request, actors.su.id])).rows[0].id;
  for (const name of ['memberA', 'memberB']) await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, actors[name].id]);
  const visit = (await pool.query("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,'2026-11-25T08:00:00Z','TEST ONLY Hangar','held','not_required') RETURNING id", [phase, actors.memberA.id])).rows[0].id;
  const planVersion = (await pool.query("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,'/api/files/999999','application/pdf',$1,true) RETURNING id", [actors.memberA.id])).rows[0].id;
  const plan = (await pool.query("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,'2026-11-25T08:00:00Z','TEST ONLY Hangar','D2 acceptance',$3,$4,'confirmed',$5,now(),$6) RETURNING id", [phase, planVersion, actors.memberA.id, actors.memberA.id, applicant, visit])).rows[0].id;
  await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, planVersion]);
  const resultPackage = (await pool.query('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, actors.memberA.id])).rows[0].id;
  await pool.query("INSERT INTO payments(phase_id,status,validated_at,validated_by) VALUES($1,'validated',now(),$2)", [phase, actors.finance.id]);
  launch([path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'src/server.ts'], path.join(root, 'apps/api'), 'api');
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:4153/health')).ok) break; } catch {} if (i === 59) throw new Error('API timeout'); await sleep(1000); }
  for (const [app, port] of [['admin', 5183], ['portal', 5184]]) launch([path.join(root, 'docs/qa/inspection-v2d-d1/vite-server.mjs'), app, String(port)], root, app);
  const config = { database, databaseUrl: target.href, password, actors, dossier: { organisation, applicant, applicantEmail, request, phase, team, visit, plan, resultPackage } };
  await fs.writeFile(path.join(runtime, 'browser-private-config.json'), JSON.stringify(config, null, 2));
  console.log(`READY ${database}`);
  while (true) { try { await fs.stat(path.join(runtime, 'browser-stop')); break; } catch {} await sleep(1000); }
} finally {
  for (const child of children) if (child.exitCode === null) child.kill();
  await sleep(1000);
  const cleanup = { database, ports: [4153, 5183, 5184], processes: children.map(child => ({ pid: child.pid, killed: child.killed, exitCode: child.exitCode })), uploadKeysRemoved: [], at: new Date().toISOString() };
  if (pool) {
    const uploadsRoot = path.resolve(root, 'apps/api/uploads');
    for (const { storage_key: key } of (await pool.query('SELECT storage_key FROM upload_assets')).rows) {
      const file = path.resolve(uploadsRoot, key);
      if (!file.startsWith(`${uploadsRoot}${path.sep}`)) throw new Error('Unsafe upload key');
      await fs.unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
      cleanup.uploadKeysRemoved.push(key);
    }
    await pool.end();
  }
  await control.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1', [database]);
  await control.query(`DROP DATABASE IF EXISTS "${database}"`); cleanup.databaseDropped = true;
  await control.end();
  await fs.unlink(path.join(runtime, 'browser-private-config.json')).catch(() => undefined); cleanup.privateConfigurationRemoved = true;
  await fs.writeFile(path.join(root, 'docs/qa/inspection-v2d-d2/cleanup.json'), `${JSON.stringify(cleanup, null, 2)}\n`);
  console.log('CLEANED');
}
