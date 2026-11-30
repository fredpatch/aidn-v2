import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
const root=process.cwd(), require=createRequire(path.join(root,'apps/api/package.json')), pg=require('pg');
const cfg=require('dotenv').parse(await fs.readFile(path.join(root,'apps/api/.env'))),original=new URL(cfg.DATABASE_URL);
if(!['localhost','127.0.0.1','[::1]'].includes(original.hostname))throw new Error('Loopback DB required');
original.pathname='/postgres';const ctl=new pg.Client({connectionString:original.href});
const dbName='inspection_d1_browser_'+Date.now(),url=new URL(cfg.DATABASE_URL);url.pathname='/'+dbName;
const env={...process.env,DATABASE_URL:url.href,PORT:'4153',NODE_ENV:'development',JWT_SECRET:randomBytes(32).toString('hex'),JWT_REFRESH_SECRET:randomBytes(32).toString('hex'),FILE_GRANT_SECRET:randomBytes(32).toString('hex'),ADMIN_ORIGIN:'http://127.0.0.1:5183',PORTAL_ORIGIN:'http://127.0.0.1:5184',CORS_ORIGIN:'http://127.0.0.1:5183,http://127.0.0.1:5184',SMTP_HOST:'127.0.0.1',SMTP_PORT:'9',SMTP_USER:'test',SMTP_PASS:'test',SMTP_FROM:'test@example.test',PERSONNEL_ANAC_ENFORCE:'false',PERSONNEL_ANAC_BASE_URL:'http://127.0.0.1:9',PERSONNEL_ANAC_API_KEY:'',GEMINI_API_KEY:'',PGOPTIONS:'-c TimeZone=UTC'};
const children=[],sleep=ms=>new Promise(r=>setTimeout(r,ms)),dir=path.join(root,'.superpowers/inspection-d1');
await fs.unlink(path.join(dir,'browser-stop')).catch(error=>{if(error.code!=='ENOENT')throw error;});
function launch(args,cwd,name){const fd=require('node:fs').openSync(path.join(dir,'browser-'+name+'.log'),'w');const c=spawn(process.execPath,args,{cwd,env,stdio:['ignore',fd,fd],windowsHide:true});children.push(c);return c;}
let pool;
try{
 await ctl.connect();await ctl.query('CREATE DATABASE '+dbName);
 const migration=launch([path.join(root,'node_modules/tsx/dist/cli.mjs'),'src/scripts/migrate.ts'],path.join(root,'apps/api'),'migrate');await new Promise((res,rej)=>migration.once('exit',c=>c===0?res():rej(Error('migration '+c))));
 pool=new pg.Pool({connectionString:url.href,options:'-c TimeZone=UTC'});
 const password='AcceptanceD1!2026',hash=await require('bcryptjs').hash(password,10),actors={};
 for(const[name,role]of [['memberA','reception'],['memberB','dn_agent'],['dn','dn_agent'],['r3','r3_agent'],['su','SU'],['finance','s5_agent']]){const code='D1_'+name;const row=(await pool.query("INSERT INTO users(employee_code,full_name,email,password_hash,first_login) VALUES($1,$2,$3,$4,false) RETURNING id",[code,'TEST ONLY '+name,code.toLowerCase()+'@example.test',hash])).rows[0];await pool.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2)',[row.id,role]);actors[name]={id:row.id,code,role};}
 const org=(await pool.query("INSERT INTO organisations(name,normalized_name,legal_address) VALUES('TEST D1','TEST D1','TEST ONLY disposable fixture') RETURNING id")).rows[0].id;
 const email='d1_owner@example.test',applicant=(await pool.query("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'TEST ONLY owner',$2,$3) RETURNING id",[org,email,hash])).rows[0].id;
 const request=(await pool.query("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status,message) VALUES('D1-TEST-ONLY',$1,$2,'issuance','in_progress','TEST ONLY: prior workflow seeded, real M6 opening/plan/owner confirmation') RETURNING id",[applicant,org])).rows[0].id;
 await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M5','closed',now())",[request]);
 const team=(await pool.query("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'TEST D1 ONLY',$2,now()) RETURNING id",[request,actors.su.id])).rows[0].id;
 for(const name of ['memberA','memberB'])await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)',[team,actors[name].id]);
 launch([path.join(root,'node_modules/tsx/dist/cli.mjs'),'src/server.ts'],path.join(root,'apps/api'),'api');
 for(let i=0;i<90;i++){try{if((await fetch('http://127.0.0.1:4153/health')).ok)break;}catch{}if(i===89)throw Error('API timeout');await sleep(1000);}
 for(const[app,port]of [['admin',5183],['portal',5184]])launch([path.join(dir,'browser-vite.mjs'),app,String(port)],root,app);
 await fs.writeFile(path.join(dir,'browser-private-config.json'),JSON.stringify({databaseUrl:url.href,dbName,password,actors,dossier:{org,applicant,email,request,team},startedAt:new Date().toISOString()},null,2));
 console.log('READY '+dbName+' ports4153/5183/5184');
 while(true){try{await fs.stat(path.join(dir,'browser-stop'));break;}catch{}await sleep(1000);}
}finally{
 for(const c of children)if(c.exitCode===null)c.kill();await sleep(1000);
 const cleanup={database:dbName,ports:[4153,5183,5184],uploadKeysRemoved:[],processes:children.map(c=>({pid:c.pid,exitCode:c.exitCode,killed:c.killed})),at:new Date().toISOString()};
 if(pool){const storage=path.resolve(root,'apps/api/uploads');for(const{storage_key:key}of(await pool.query('SELECT storage_key FROM upload_assets')).rows){const target=path.resolve(storage,key);if(!target.startsWith(storage+path.sep))throw Error('Unsafe key');await fs.unlink(target).catch(e=>{if(e.code!=='ENOENT')throw e;});cleanup.uploadKeysRemoved.push(key);}await pool.end();}
 await ctl.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1',[dbName]);await ctl.query('DROP DATABASE IF EXISTS '+dbName);cleanup.databaseDropped=true;await ctl.end();
 await fs.unlink(path.join(dir,'browser-private-config.json')).catch(()=>{});cleanup.privateConfigurationRemoved=true;await fs.mkdir(path.join(root,'docs/qa/inspection-v2d-d1'),{recursive:true});await fs.writeFile(path.join(root,'docs/qa/inspection-v2d-d1/cleanup.json'),JSON.stringify(cleanup,null,2));console.log('CLEANED');
}
