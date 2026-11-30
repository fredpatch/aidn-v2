import fs from 'node:fs/promises';
import pg from 'pg';
const dir='.superpowers/inspection-d1',out='docs/qa/inspection-v2d-d1';
const cfg=JSON.parse(await fs.readFile(dir+'/browser-private-config.json','utf8'));
const url=new URL(cfg.databaseUrl);
if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!/^inspection_d1_browser_\d+$/.test(cfg.dbName)||url.pathname!=='/'+cfg.dbName)throw Error('Unexpected disposable database');
url.pathname='/postgres';const control=new pg.Client({connectionString:url.href});await control.connect();
await fs.writeFile(dir+'/browser-stop','stop');
try{
 for(let i=0;i<40;i++){
  const exists=(await control.query('SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname=$1) present',[cfg.dbName])).rows[0].present;
  if(!exists){console.log('Disposable database removal verified: '+cfg.dbName);break;}
  if(i===39)throw Error('Disposable environment cleanup timeout');
  await new Promise(resolve=>setTimeout(resolve,500));
 }
 const cleanup=JSON.parse(await fs.readFile(out+'/cleanup.json','utf8'));
 if(cleanup.database!==cfg.dbName||!cleanup.databaseDropped)throw Error('Cleanup evidence mismatch');
 await fs.access(dir+'/browser-private-config.json').then(()=>{throw Error('Private configuration remains');},error=>{if(error.code!=='ENOENT')throw error;});
 cleanup.verificationAt=new Date().toISOString();cleanup.ownDatabaseAbsenceVerified=true;
 await fs.writeFile(out+'/cleanup.json',JSON.stringify(cleanup,null,2)+'\n');
 console.log('Environment cleanup verified');
}finally{await control.end();}
