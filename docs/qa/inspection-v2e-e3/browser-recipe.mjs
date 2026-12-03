import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2E-E3 browser acceptance: aggregate PAC readiness is shown from
 *  the server, never closes M6 and never unlocks M7. Disposable database only. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-e3');
const output = path.join(root, 'docs/qa/inspection-v2e-e3');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_e3_browser_\d+$/);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const result = { startedAt: new Date().toISOString(), database: config.database, checks: [] };
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 30000, args: ['--no-sandbox'] });
const contexts = [];
const pages = {};

async function http(page, url, body, method = body === undefined ? 'GET' : 'POST') {
  return page.evaluate(async (url, body, method) => {
    const response = await fetch(url, { method, credentials: 'include', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json().catch(() => null) };
  }, url, body, method);
}
async function uploadViaApi(page, file) {
  const base64 = (await fs.readFile(file)).toString('base64');
  return page.evaluate(async (base64, name) => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const form = new FormData(); form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
    const response = await fetch('/api/uploads', { method: 'POST', credentials: 'include', body: form });
    return { status: response.status, data: await response.json().catch(() => null) };
  }, base64, path.basename(file));
}
async function go(page, url) { await page.goto(url, { waitUntil: 'networkidle0' }); }
async function visible(page, text) { await page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 20000 }, text); }
async function absent(page, pattern) {
  const found = await page.evaluate(source => {
    const regex = new RegExp(source);
    return Array.from(document.querySelectorAll('button,a,label')).map(element => element.textContent.trim()).filter(text => regex.test(text));
  }, pattern.source);
  assert.deepEqual(found, [], `unexpected actions: ${found.join(', ')}`);
}
async function click(page, text) {
  await page.waitForFunction(value => Array.from(document.querySelectorAll('button,a')).some(element => element.textContent.trim() === value && !element.disabled), { timeout: 20000 }, text);
  const handle = await page.evaluateHandle(value => Array.from(document.querySelectorAll('button,a')).find(element => element.textContent.trim() === value && !element.disabled), text);
  await handle.asElement().click();
}
async function clickIn(page, label, text) {
  await page.waitForFunction((label, text) => {
    const scope = Array.from(document.querySelectorAll('article')).find(element => element.getAttribute('aria-label') === label);
    return !!scope && Array.from(scope.querySelectorAll('button')).some(element => element.textContent.trim() === text && !element.disabled);
  }, { timeout: 20000 }, label, text);
  await page.evaluate((label, text) => {
    const scope = Array.from(document.querySelectorAll('article')).find(element => element.getAttribute('aria-label') === label);
    Array.from(scope.querySelectorAll('button')).find(element => element.textContent.trim() === text && !element.disabled).click();
  }, label, text);
}
async function field(page, selector, value) {
  await page.$eval(selector, (element, value) => {
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function session(app, identity, key) {
  const context = await browser.createBrowserContext(); contexts.push(context);
  const page = await context.newPage(); await page.setViewport({ width: 1440, height: 1200 });
  await go(page, `http://127.0.0.1:${app === 'admin' ? 5283 : 5284}`);
  const login = app === 'admin'
    ? await http(page, '/api/auth/login', { employeeCode: config.actors[identity].code, password: config.password })
    : await http(page, '/api/applicant-auth/login', { email: identity, password: config.password });
  assert.equal(login.status, 200); pages[key] = page; return page;
}
async function check(name, action) {
  try { const detail = await action(); result.checks.push({ name, status: 'PASS', detail }); console.log(`PASS ${name}`); }
  catch (error) { result.checks.push({ name, status: 'FAIL', error: error.stack }); throw error; }
  finally { await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`); }
}
async function uploadInput(page, selector, file, endpoint) {
  const response = page.waitForResponse(response => response.url().includes(endpoint) && response.request().method() === 'POST');
  await (await page.$(selector)).uploadFile(file);
  const received = await response; assert.ok(received.ok(), `${received.status()} ${await received.text()}`); return received;
}
const adminUrl = dossier => `http://127.0.0.1:5283/demandes/${dossier.request}/demonstration-inspection`;
const portalUrl = dossier => `http://127.0.0.1:5284/dossiers/${dossier.request}`;
async function addFnc(page, dossier, index, pdf) {
  await click(page, 'Ajouter une FNC');
  await field(page, '[name="reference"]', `E3-FNC-${index + 1}`);
  await field(page, '[name="description"]', `Écart E3 ${index + 1}`);
  await (await page.$('[name="pdf"]')).uploadFile(pdf);
  const response = page.waitForResponse(item => item.url().endsWith(`/phases/${dossier.phase}/fncs`) && item.request().method() === 'POST');
  await click(page, 'Créer la FNC'); assert.equal((await response).status(), 201); await visible(page, `Écart E3 ${index + 1}`);
}
async function complete(dossier, count, pdfs) {
  const page = pages.memberA; await go(page, adminUrl(dossier)); await visible(page, 'Preuves de résultat');
  await uploadInput(page, 'input[aria-label="PDF du rapport de supervision"]', pdfs.supervision, '/supervision-report');
  for (let index = 0; index < count; index++) await addFnc(page, dossier, index, pdfs.fncs[index]);
  await uploadInput(page, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs.prepared, '/closure-meeting-cr/report');
  await uploadInput(page, 'input[aria-label="PDF du retour signé du CR de clôture"]', pdfs.signed, '/closure-meeting-cr/signed-report');
  await visible(page, 'Dossier de résultat complet : phase en cours');
}
async function submitNextPac(page, file, label = 'PDF du PAC') {
  await uploadInput(page, `input[aria-label="${label}"]`, file, '/pac-submissions');
}
async function review(page, articleLabel, decision, reason) {
  const open = decision === 'accepted' ? 'Accepter le PAC' : 'Demander une révision';
  const confirm = decision === 'accepted' ? 'Confirmer l’acceptation' : 'Envoyer la demande de révision';
  await clickIn(page, articleLabel, open);
  if (reason) await field(page, 'textarea[aria-label="Motif de révision du PAC"]', reason);
  const response = page.waitForResponse(item => item.url().includes('/pac-submissions/') && item.url().endsWith('/review') && item.request().method() === 'POST');
  await click(page, confirm); const received = await response; assert.equal(received.status(), 200); return received;
}
const readinessOf = async (page, dossier) => (await http(page, `/api/site-inspection/by-request/${dossier.request}`)).data?.resultEvidence?.pacReadiness;
async function m6Open(dossier) {
  assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1', [dossier.phase]), { status: 'open', closed_at: null });
}
async function m7Unavailable(dossier, expectedCode) {
  const attempt = await http(pages.su, `/api/certificates/requests/${dossier.request}/start-delivery`, {});
  assert.equal(attempt.status, 409); assert.equal(attempt.data?.code, expectedCode);
  assert.equal((await one("SELECT count(*)::int count FROM phases WHERE request_id=$1 AND phase_code='M7'", [dossier.request])).count, 0);
  return attempt.data.code;
}
const NO_CLOSURE_ACTIONS = /Clôturer|Ouvrir M7|Ouvrir la délivrance|Démarrer la délivrance|courrier de clôture/;
async function noClosureUi(page) { await absent(page, NO_CLOSURE_ACTIONS); }

try {
  await session('admin', 'memberA', 'memberA');
  await session('admin', 'su', 'su');
  for (const key of ['A', 'B', 'C', 'D', 'E', 'F']) await session('portal', config.dossiers[key].applicantEmail, `owner${key}`);

  const pdfs = {};
  for (const name of ['supervision', 'fnc-1', 'fnc-2', 'prepared', 'signed', 'pac-1', 'pac-2', 'pac-3', 'closure-draft', 'closure-signed']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION E3 TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }
  pdfs.fncs = [pdfs.fnc_1, pdfs.fnc_2]; pdfs.pacs = [pdfs.pac_1, pdfs.pac_2, pdfs.pac_3];

  // The internal bundle path is confirmed before relying on it.
  const probe = await http(pages.memberA, `/api/site-inspection/by-request/${config.dossiers.A.request}`);
  assert.equal(probe.status, 200, `bundle route: ${probe.status}`);

  await check('A - zero FNC: ready for the closure workflow, M6 open, M7 unavailable', async () => {
    const dossier = config.dossiers.A; await complete(dossier, 0, pdfs);
    const member = pages.memberA; await go(member, adminUrl(dossier));
    await visible(member, 'Aucun PAC requis'); await visible(member, 'Prêt pour le circuit de clôture'); await noClosureUi(member);
    const readiness = await readinessOf(member, dossier);
    assert.deepEqual(readiness, { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true });
    const owner = pages.ownerA; await go(owner, portalUrl(dossier)); await visible(owner, 'Aucune');
    const portalText = await owner.evaluate(() => document.body.innerText);
    assert.equal(/PAC requis|PDF du PAC/.test(portalText), false, 'no PAC UI for zero FNC');
    assert.equal(await owner.$$('input[aria-label="PDF du PAC"]').then(rows => rows.length), 0);
    await m6Open(dossier); const code = await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    await member.screenshot({ path: path.join(output, 'A-zero-fnc-ready.png'), fullPage: true });
    return { readiness, m6: 'open', m7: code };
  });

  await check('B - incomplete PAC set: 1/2 accepted, not ready', async () => {
    const dossier = config.dossiers.B; await complete(dossier, 2, pdfs);
    const owner = pages.ownerB; await go(owner, portalUrl(dossier));
    await submitNextPac(owner, pdfs.pacs[0]); await submitNextPac(owner, pdfs.pacs[1]);
    const member = pages.memberA; await go(member, adminUrl(dossier)); await review(member, 'FNC 1', 'accepted');
    await visible(member, 'PAC acceptés : 1 / 2'); await visible(member, 'PAC en attente d’examen : FNC E3-FNC-2');
    const readiness = await readinessOf(member, dossier);
    const fnc2 = await one('SELECT id FROM inspection_fncs WHERE result_package_id=$1 ORDER BY id OFFSET 1', [dossier.resultPackage]);
    assert.deepEqual(readiness, { fncCount: 2, acceptedCount: 1, allRequiredPacsAccepted: false, blockers: [`pac_awaiting_review:${fnc2.id}`], readyForClosureWorkflow: false });
    assert.equal(await member.evaluate(() => document.body.innerText.includes('Prêt pour le circuit de clôture')), false);
    await noClosureUi(member); await m6Open(dossier); const code = await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    await member.screenshot({ path: path.join(output, 'B-incomplete-pac-set.png'), fullPage: true });
    return { readiness, m6: 'open', m7: code };
  });

  await check('C - all PACs accepted: ready, yet M6 stays open, no FB-24 action, M7 unavailable', async () => {
    const dossier = config.dossiers.C; await complete(dossier, 2, pdfs);
    const owner = pages.ownerC; await go(owner, portalUrl(dossier));
    await submitNextPac(owner, pdfs.pacs[0]); await submitNextPac(owner, pdfs.pacs[1]);
    const member = pages.memberA; await go(member, adminUrl(dossier));
    await review(member, 'FNC 1', 'accepted'); await review(member, 'FNC 2', 'accepted');
    await visible(member, 'Tous les PAC sont acceptés'); await visible(member, 'Prêt pour le circuit de clôture');
    const readiness = await readinessOf(member, dossier);
    assert.deepEqual(readiness, { fncCount: 2, acceptedCount: 2, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true });
    await noClosureUi(member);
    const closureState = await http(pages.su, `/api/phase-closures/phases/${dossier.phase}`);
    assert.equal(closureState.status, 200); assert.equal(closureState.data.closure, null); assert.equal(closureState.data.readiness?.ready, false);
    await m6Open(dossier); const code = await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    await go(owner, portalUrl(dossier)); await visible(owner, 'PAC accepté');
    await member.screenshot({ path: path.join(output, 'C-all-pacs-accepted-m6-open.png'), fullPage: true });
    return { readiness, m6: 'open', m7: code, closureCircuit: null };
  });

  await check('D - generic and historical closure paths cannot close managed M6, even when all PACs are accepted', async () => {
    const ready = config.dossiers.C;
    const draft = await uploadViaApi(pages.su, pdfs.closure_draft); assert.equal(draft.status, 201, JSON.stringify(draft.data));
    const start = await http(pages.su, `/api/phase-closures/phases/${ready.phase}`, { uploadAssetId: draft.data.uploadAssetId });
    assert.equal(start.status, 409); assert.equal(start.data.code, 'INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED');
    assert.equal((await one('SELECT count(*)::int count FROM phase_closure_circuits WHERE phase_id=$1', [ready.phase])).count, 0);
    // Historical/manual residue on dossier D (zero FNC, ready): a circuit already in signature.
    const dossier = config.dossiers.D; await complete(dossier, 0, pdfs);
    const circuit = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by,signature_sent_at) VALUES($1,$2,'in_signature_circuit','historical-test-only',$3,now()) RETURNING id", [dossier.phase, dossier.request, config.actors.su.id])).id;
    const signed = await uploadViaApi(pages.su, pdfs.closure_signed); assert.equal(signed.status, 201);
    const back = await http(pages.su, `/api/phase-closures/${circuit}/return`, { uploadAssetId: signed.data.uploadAssetId });
    assert.equal(back.status, 409); assert.equal(back.data.code, 'INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED');
    assert.deepEqual(await one('SELECT status,signed_at FROM phase_closure_circuits WHERE id=$1', [circuit]), { status: 'in_signature_circuit', signed_at: null });
    await m6Open(ready); await m6Open(dossier);
    return { start: start.data.code, historicalReturn: back.data.code, m6: 'open' };
  });

  await check('E - anomalous closed managed M6 cannot open M7; legacy dossier still can', async () => {
    const dossier = config.dossiers.E; await complete(dossier, 0, pdfs);
    // Fixture anomaly only in this disposable database.
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [dossier.phase]);
    const managedCode = await m7Unavailable(dossier, 'INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED');
    const legacyOrg = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES('TEST E3 LEGACY','TEST E3 LEGACY','DISPOSABLE') RETURNING id")).id;
    const legacyApplicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'TEST ONLY legacy','e3_legacy@example.test','x') RETURNING id", [legacyOrg])).id;
    const legacyRequest = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES('E3-LEGACY-TEST-ONLY',$1,$2,'issuance','in_progress') RETURNING id", [legacyApplicant, legacyOrg])).id;
    for (const code of ['M3', 'M4', 'M5', 'M6']) await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,$2,'closed',now())", [legacyRequest, code]);
    const legacy = await http(pages.su, `/api/certificates/requests/${legacyRequest}/start-delivery`, {});
    assert.equal(legacy.status, 201, JSON.stringify(legacy.data));
    return { managed: managedCode, legacy: legacy.status };
  });

  await check('F - broken accepted PAC evidence blocks readiness without falling back to an older accepted revision', async () => {
    const dossier = config.dossiers.F; await complete(dossier, 1, pdfs);
    const owner = pages.ownerF; await go(owner, portalUrl(dossier)); await submitNextPac(owner, pdfs.pacs[0]);
    const member = pages.memberA; await go(member, adminUrl(dossier)); await review(member, 'FNC 1', 'revision_requested', 'Compléter E3');
    await go(owner, portalUrl(dossier)); await submitNextPac(owner, pdfs.pacs[1], 'Nouvelle version du PAC');
    await go(member, adminUrl(dossier)); await review(member, 'FNC 1', 'accepted');
    await visible(member, 'Prêt pour le circuit de clôture');
    const rows = (await pool.query('SELECT s.id, s.revision_number, ua.storage_key FROM inspection_fnc_pac_submissions s JOIN document_versions d ON d.id=s.document_version_id JOIN upload_assets ua ON ua.file_url=d.file_url WHERE s.fnc_id=(SELECT id FROM inspection_fncs WHERE result_package_id=$1) ORDER BY s.revision_number', [dossier.resultPackage])).rows;
    // Fixture: make v1 look accepted, then break the latest (v2) owned PDF.
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='accepted',review_reason=NULL WHERE id=$1", [rows[0].id]);
    await fs.unlink(path.join(root, 'apps/api/uploads', rows[1].storage_key));
    await go(member, adminUrl(dossier)); await visible(member, 'PDF du PAC à vérifier : FNC E3-FNC-1');
    const readiness = await readinessOf(member, dossier);
    const fnc = await one('SELECT id FROM inspection_fncs WHERE result_package_id=$1', [dossier.resultPackage]);
    assert.deepEqual(readiness, { fncCount: 1, acceptedCount: 0, allRequiredPacsAccepted: false, blockers: [`pac_document_invalid:${fnc.id}`], readyForClosureWorkflow: false });
    assert.equal(await member.evaluate(() => document.body.innerText.includes('Prêt pour le circuit de clôture')), false);
    await m6Open(dossier);
    await member.screenshot({ path: path.join(output, 'F-broken-accepted-pac.png'), fullPage: true });
    return { readiness };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
