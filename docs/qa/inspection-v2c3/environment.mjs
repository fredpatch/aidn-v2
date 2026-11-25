import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
const root=process.cwd(), require=createRequire(path.join(root,'apps/api/package.json'));
const pg=require('pg'), dotenv=require('dotenv');
const cfg=dotenv.parse(await fs.readFile(path.join(root,'apps/api/.env')));
const original=new URL(cfg.DATABASE_URL);
if(!['localhost','127.0.0.1','[::1]'].includes(original.hostname))throw new Error('Acceptance requires a loopback PostgreSQL host');
original.pathname='/postgres';
const ctl=new pg.Client({connectionString:original.href});
const dbName='inspection_c3_browser_'+Date.now();
const url=new URL(cfg.DATABASE_URL); url.pathname='/'+dbName;
const env={...process.env,DATABASE_URL:url.href,PORT:'4153',NODE_ENV:'development',JWT_SECRET:randomBytes(32).toString('hex'),JWT_REFRESH_SECRET:randomBytes(32).toString('hex'),FILE_GRANT_SECRET:randomBytes(32).toString('hex'),ADMIN_ORIGIN:'http://127.0.0.1:5183',PORTAL_ORIGIN:'http://127.0.0.1:5184',CORS_ORIGIN:'http://127.0.0.1:5183,http://127.0.0.1:5184',SMTP_HOST:'127.0.0.1',SMTP_PORT:'9',SMTP_USER:'test',SMTP_PASS:'test',SMTP_FROM:'test@example.test',PERSONNEL_ANAC_ENFORCE:'false',PERSONNEL_ANAC_BASE_URL:'http://127.0.0.1:9',PERSONNEL_ANAC_API_KEY:'',GEMINI_API_KEY:'',PGOPTIONS:'-c TimeZone=UTC'};
const children=[],servers=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function launch(args,cwd,log){const out=require('node:fs').openSync(path.join(root,'.superpowers',log),'w');const c=spawn(process.execPath,args,{cwd,env,stdio:['ignore',out,out],windowsHide:true});children.push(c);return c;}
let pool;
try {
 await ctl.connect(); await ctl.query('CREATE DATABASE '+dbName);
 const migration=launch([path.join(root,'node_modules/tsx/dist/cli.mjs'),'src/scripts/migrate.ts'],path.join(root,'apps/api'),'inspection-c3-browser-migrate.log');
 await new Promise((resolve,reject)=>migration.once('exit',c=>c===0?resolve():reject(new Error('migration '+c))));
 pool=new pg.Pool({connectionString:url.href,options:'-c TimeZone=UTC'});
 const bcrypt=require('bcryptjs'), hash=await bcrypt.hash('AcceptanceC3!2026',10), actors={};
 for(const [name,role] of [['dn','dn_agent'],['finance','s5_agent'],['other','reception'],['inspector','r3_agent'],['bootstrap','SU']]){
  const code='C3_'+name; const row=(await pool.query("INSERT INTO users(employee_code,full_name,email,password_hash,first_login) VALUES($1,$2,$3,$4,false) RETURNING id",[code,'TEST ONLY '+name,code.toLowerCase()+'@example.test',hash])).rows[0];
  await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)',[row.id,role]);actors[name]={id:row.id,code,role};
 }
 const dossiers={};
 for(const name of ['A','B','C','foreign','historical','closed','m7','slot']){
  const org=(await pool.query("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST ONLY disposable fixture') RETURNING id",['TEST C3 '+name])).rows[0].id;
  const email='c3_'+name.toLowerCase()+'@example.test';
  const applicant=(await pool.query("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,$2,$3,$4) RETURNING id",[org,'TEST ONLY '+name,email,hash])).rows[0].id;
  const request=(await pool.query("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status,message) VALUES($1,$2,$3,'issuance','in_progress','TEST ONLY: M5 prerequisite mocked; M6 opened via real endpoint') RETURNING id",['C3-TEST-'+name,applicant,org])).rows[0].id;
  await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M5','closed',now())",[request]);dossiers[name]={org,applicant,email,request};
 }
 launch([path.join(root,'node_modules/tsx/dist/cli.mjs'),'src/server.ts'],path.join(root,'apps/api'),'inspection-c3-browser-api.log');
 for(let i=0;i<90;i++){try{if((await fetch('http://127.0.0.1:4153/health')).ok)break;}catch{}if(i===89)throw new Error('API startup timeout');await sleep(1000);}
 for(const [app,port] of [['admin',5183],['portal',5184]]) launch([path.join(root,'.superpowers/inspection-c3-browser-vite.mjs'),app,String(port)],root,'inspection-c3-browser-'+app+'.log');
 await sleep(4000); await fs.writeFile(path.join(root,'.superpowers/inspection-c3-browser-config.json'),JSON.stringify({databaseUrl:url.href,dbName,actors,dossiers,password:'AcceptanceC3!2026',startedAt:new Date().toISOString()},null,2));
 console.log('READY '+dbName+' API4153 admin5183 portal5184');
 while(true){try{await fs.stat(path.join(root,'.superpowers/inspection-c3-browser-stop'));break;}catch{}await sleep(1000);}
}finally{
 for(const s of servers)await s.close();for(const c of children)if(c.exitCode===null)c.kill();await sleep(1000);
 if(pool){const assets=(await pool.query('SELECT storage_key FROM upload_assets')).rows;const storage=path.resolve(root,'apps/api/uploads');for(const {storage_key:key}of assets){const target=path.resolve(storage,key);if(!target.startsWith(storage+path.sep))throw new Error('unsafe cleanup key');await fs.unlink(target).catch(e=>{if(e.code!=='ENOENT')throw e;});}await pool.end();}
 await ctl.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1',[dbName]);await ctl.query('DROP DATABASE IF EXISTS '+dbName);await ctl.end();
 console.log('CLEANED disposable environment');
}
