import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),puppeteer=require('puppeteer'),cfg=JSON.parse(await fs.readFile('.superpowers/inspection-d1/browser-private-config.json','utf8')),file='docs/qa/inspection-v2d-d1/browser-results.json',result=JSON.parse(await fs.readFile(file,'utf8'));
const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']}),context=await browser.createBrowserContext(),p=await context.newPage();await p.setViewport({width:1440,height:1000});
try{
 await p.goto('http://127.0.0.1:5183',{waitUntil:'networkidle0'});
 const login=await p.evaluate(async actor=>{const r=await fetch('/api/auth/login',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(actor)});return r.status;},{employeeCode:cfg.actors.memberA.code,password:cfg.password});if(login!==200)throw Error('Password login '+login);
 const detail=[];
 for(const [route,name]of [[`/demandes/${cfg.dossier.request}/demonstration-inspection`,'A-reception-M6-after-held'],['/mes-inspections?tab=result_incomplete','A-reception-team-queue-after-held']]){
  await p.goto('http://127.0.0.1:5183'+route,{waitUntil:'networkidle0'});if(route.startsWith('/mes-inspections')){await p.waitForFunction(()=>Array.from(document.querySelectorAll('[role=option]')).some(e=>e.textContent.includes('D1-TEST-ONLY')));const row=await p.evaluateHandle(()=>Array.from(document.querySelectorAll('[role=option]')).find(e=>e.textContent.includes('D1-TEST-ONLY')));await row.asElement().click();}await p.waitForFunction(()=>document.body.innerText.includes('Inspection r\u00e9alis\u00e9e le'),{timeout:20000});
  const body=await p.evaluate(()=>document.body.innerText);if(/Acc\u00e8s non autoris\u00e9|Acc\u00e8s refus\u00e9/.test(body))throw Error('Route denied '+route);if(body.includes('Enregistrer l\u2019inspection r\u00e9alis\u00e9e'))throw Error('Held member still has execution action');
  await p.screenshot({path:'docs/qa/inspection-v2d-d1/'+name+'.png',fullPage:true});detail.push({route,actualUrl:p.url(),performedStatusVisible:true,executionActionAbsent:true});
 }
 result.checks.push({name:'Final frontend reception member A reaches M6 and team queue after nonprimary B execution',status:'PASS',detail:{actor:cfg.actors.memberA,checks:detail}});console.log('PASS reception finalteam member M6 + queue');
}finally{result.finishedAt=new Date().toISOString();await fs.writeFile(file,JSON.stringify(result,null,2));await context.close();await browser.close();}
