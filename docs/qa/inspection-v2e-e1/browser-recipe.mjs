import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-e1');
const output = path.join(root, 'docs/qa/inspection-v2e-e1');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_e1_browser_\d+$/);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const result = { startedAt: new Date().toISOString(), database: config.database, checks: [] };
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 30000, args: ['--no-sandbox'] });
const contexts = [];
const pages = {};

async function http(page, url, body, method = body === undefined ? 'GET' : 'POST') {
  return page.evaluate(async (url, body, method) => { const response = await fetch(url, { method, credentials: 'include', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, data: await response.json().catch(() => null) }; }, url, body, method);
}
async function go(page, url) { await page.goto(url, { waitUntil: 'networkidle0' }); }
async function visible(page, text) { await page.waitForFunction(text => document.body.innerText.includes(text), { timeout: 20000 }, text); }
async function click(page, text) { await page.waitForFunction(text => Array.from(document.querySelectorAll('button,a')).some(e => e.textContent.trim() === text && !e.disabled), { timeout: 20000 }, text); const handle = await page.evaluateHandle(text => Array.from(document.querySelectorAll('button,a')).find(e => e.textContent.trim() === text && !e.disabled), text); await handle.asElement().click(); }
async function field(page, selector, value) { await page.$eval(selector, (element, value) => { const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })); }, value); }
async function session(app, identity, key) { const context = await browser.createBrowserContext(); contexts.push(context); const page = await context.newPage(); await page.setViewport({ width: 1440, height: 1200 }); await go(page, `http://127.0.0.1:${app === 'admin' ? 5283 : 5284}`); const login = app === 'admin' ? await http(page, '/api/auth/login', { employeeCode: config.actors[identity].code, password: config.password }) : await http(page, '/api/applicant-auth/login', { email: identity, password: config.password }); assert.equal(login.status, 200); pages[key] = page; return page; }
async function check(name, action) { try { const detail = await action(); result.checks.push({ name, status: 'PASS', detail }); console.log(`PASS ${name}`); } catch (error) { result.checks.push({ name, status: 'FAIL', error: error.stack }); throw error; } finally { await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`); } }
async function uploadInput(page, selector, file, endpoint) { const response = page.waitForResponse(r => r.url().includes(endpoint) && r.request().method() === 'POST'); await (await page.$(selector)).uploadFile(file); const received = await response; assert.ok(received.ok(), `${received.status()} ${await received.text()}`); return received; }
const adminUrl = d => `http://127.0.0.1:5283/demandes/${d.request}/demonstration-inspection`;
const portalUrl = d => `http://127.0.0.1:5284/dossiers/${d.request}`;
async function addFnc(page, d, reference, description, pdf) { await click(page, 'Ajouter une FNC'); await field(page, '[name="reference"]', reference); await field(page, '[name="description"]', description); await (await page.$('[name="pdf"]')).uploadFile(pdf); const response = page.waitForResponse(r => r.url().endsWith(`/phases/${d.phase}/fncs`) && r.request().method() === 'POST'); await click(page, 'Créer la FNC'); assert.equal((await response).status(), 201); await visible(page, description); }
async function complete(d, fncs, pdfs) { const page = pages.member; await go(page, adminUrl(d)); await visible(page, 'Preuves de résultat'); await uploadInput(page, 'input[aria-label="PDF du rapport de supervision"]', pdfs.supervision, '/supervision-report'); for (let i = 0; i < fncs; i++) await addFnc(page, d, `PAC-FNC-${i + 1}`, `Écart PAC ${i + 1}`, pdfs.fnc[i]); await uploadInput(page, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs.prepared, '/closure-meeting-cr/report'); await uploadInput(page, 'input[aria-label="PDF du retour signé du CR de clôture"]', pdfs.signed, '/closure-meeting-cr/signed-report'); await visible(page, 'Dossier de résultat complet : phase en cours'); }
async function browserUpload(page, label) { return page.evaluate(async label => { const form = new FormData(); form.append('file', new File([`%PDF-1.4\n${label}\n%%EOF`], `${label}.pdf`, { type: 'application/pdf' })); const response = await fetch('/api/uploads', { method: 'POST', credentials: 'include', body: form }); return { status: response.status, data: await response.json() }; }, label); }

try {
  await session('admin', 'memberA', 'member'); await session('admin', 'finance', 'finance'); await session('admin', 'r3', 'r3'); await session('admin', 'su', 'su');
  await session('portal', config.dossiers.A.applicantEmail, 'ownerA'); await session('portal', config.dossiers.B.applicantEmail, 'ownerB'); await session('portal', config.foreignEmail, 'foreign');
  const pdfs = { fnc: [] };
  for (const name of ['supervision','fnc-a','fnc-b','prepared','signed','pac-v1','pac-v2','pac-b']) { const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION E1 TEST ONLY</h1><p>${name}</p>`); const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-','_')] = path.resolve(file); }
  pdfs.supervision = pdfs.supervision; pdfs.prepared = pdfs.prepared; pdfs.signed = pdfs.signed; pdfs.fnc = [pdfs.fnc_a, pdfs.fnc_b];

  await check('A/C - one FNC v1, seeded revision request, and v2 history', async () => {
    const d = config.dossiers.A; const owner = pages.ownerA;
    let fnc = await one('SELECT id FROM inspection_fncs WHERE result_package_id=$1', [d.resultPackage]);
    if (!fnc) {
      await complete(d, 1, pdfs); await go(owner, portalUrl(d)); await visible(owner, 'PAC requis');
      await uploadInput(owner, 'input[aria-label="PDF du PAC"]', pdfs.pac_v1, '/pac-submissions'); await visible(owner, 'PAC soumis, en attente d’examen');
      fnc = await one('SELECT id FROM inspection_fncs WHERE result_package_id=$1', [d.resultPackage]); const v1 = await one('SELECT * FROM inspection_fnc_pac_submissions WHERE fnc_id=$1', [fnc.id]);
      await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='revision_requested',review_reason='Préciser les délais',reviewed_by_user_id=$1,reviewed_at=now() WHERE id=$2", [config.actors.memberA.id, v1.id]);
      await go(owner, portalUrl(d)); await visible(owner, 'Révision demandée'); await visible(owner, 'Motif: Préciser les délais');
      await uploadInput(owner, 'input[aria-label="Nouvelle version du PAC"]', pdfs.pac_v2, '/pac-submissions');
    } else await go(owner, portalUrl(d));
    await visible(owner, 'PAC soumis, en attente d’examen');
    const rows = (await pool.query('SELECT id,revision_number,document_version_id FROM inspection_fnc_pac_submissions WHERE fnc_id=$1 ORDER BY revision_number', [fnc.id])).rows; assert.deepEqual(rows.map(r => r.revision_number), [1,2]);
    const bundle = await http(owner, `/api/site-inspection/by-request/${d.request}`); for (const submission of bundle.data.resultDossier.fncs[0].pac.submissionHistory) assert.equal((await http(owner, `${submission.file.fileUrl}/access`, { disposition: 'attachment' })).status, 200);
    const phase = await one('SELECT status,closed_at FROM phases WHERE id=$1', [d.phase]); assert.deepEqual(phase, { status: 'open', closed_at: null });
    await owner.screenshot({ path: path.join(output, 'A-C-pac-v2-history.png'), fullPage: true }); return { rows, phase };
  });

  await check('B - two FNC chains stay independent', async () => {
    const d = config.dossiers.B; await complete(d, 2, pdfs); const owner = pages.ownerB; await go(owner, portalUrl(d)); await visible(owner, 'PAC-FNC-1');
    const inputs = await owner.$$('input[aria-label="PDF du PAC"]'); assert.equal(inputs.length, 2); const response = owner.waitForResponse(r => r.url().includes('/pac-submissions')); await inputs[0].uploadFile(pdfs.pac_b); assert.ok((await response).ok());
    const bundle = await http(owner, `/api/site-inspection/by-request/${d.request}`); assert.deepEqual(bundle.data.resultDossier.fncs.map(f => f.pac.pacState), ['submitted','awaiting_submission']);
    await owner.screenshot({ path: path.join(output, 'B-independent-pac-chains.png'), fullPage: true }); return bundle.data.resultDossier.fncs.map(f => ({ id: f.id, state: f.pac.pacState }));
  });

  await check('D/E - replay, stale pins and audience security fail closed', async () => {
    const d = config.dossiers.A; const row = await one("SELECT s.*,a.id asset_id FROM inspection_fnc_pac_submissions s JOIN document_versions v ON v.id=s.document_version_id JOIN upload_assets a ON a.file_url=v.file_url WHERE s.fnc_id=(SELECT id FROM inspection_fncs WHERE result_package_id=$1) ORDER BY s.revision_number DESC LIMIT 1", [d.resultPackage]);
    const prior = row.revision_number === 1 ? null : (await one('SELECT id FROM inspection_fnc_pac_submissions WHERE fnc_id=$1 AND revision_number=1',[row.fnc_id])).id;
    const replay = await http(pages.ownerA, `/api/site-inspection/fncs/${row.fnc_id}/pac-submissions`, { uploadAssetId: row.asset_id, clientSubmissionId: row.client_submission_id, expectedCurrentSubmissionId: prior }); assert.equal(replay.status, 201);
    const sameAssetDifferentKey = await http(pages.ownerA, `/api/site-inspection/fncs/${row.fnc_id}/pac-submissions`, { uploadAssetId: row.asset_id, clientSubmissionId: randomUUID(), expectedCurrentSubmissionId: row.id }); assert.equal(sameAssetDifferentKey.status, 409);
    const staleUpload = await browserUpload(pages.ownerA, 'stale-pac'); const stale = await http(pages.ownerA, `/api/site-inspection/fncs/${row.fnc_id}/pac-submissions`, { uploadAssetId: staleUpload.data.uploadAssetId, clientSubmissionId: randomUUID(), expectedCurrentSubmissionId: prior }); assert.equal(stale.status, 409);
    const foreignUpload = await browserUpload(pages.foreign, 'foreign-pac'); const foreign = await http(pages.foreign, `/api/site-inspection/fncs/${row.fnc_id}/pac-submissions`, { uploadAssetId: foreignUpload.data.uploadAssetId, clientSubmissionId: randomUUID(), expectedCurrentSubmissionId: row.id }); assert.equal(foreign.status, 404);
    for (const name of ['finance','r3']) assert.ok([403,404].includes((await http(pages[name], `/api/files/${row.asset_id}/access`, { disposition: 'attachment' })).status));
    const suUpload = await browserUpload(pages.su, 'su-pac'); const generic = await http(pages.su, '/api/uploads/link', { uploadAssetId: suUpload.data.uploadAssetId, ownerType: 'inspection_fnc_pac', ownerId: row.id }); assert.equal(generic.status, 409);
    assert.equal((await one('SELECT count(*) FROM inspection_fnc_pac_submissions WHERE fnc_id=$1',[row.fnc_id])).count, '2'); return { replay: replay.status, sameAssetDifferentKey: sameAssetDifferentKey.status, stale: stale.status, foreign: foreign.status, generic: generic.status };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally { result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`); for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end(); }
