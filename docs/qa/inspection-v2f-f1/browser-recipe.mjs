import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2F-F1 browser acceptance: FB-24 official closure courrier deposit,
 *  cancellation and legacy recovery; M6 stays open, M7 stays unavailable. Disposable DB only. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-f1');
const output = path.join(root, 'docs/qa/inspection-v2f-f1');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_f1_browser_\d+$/);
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
  await field(page, '[name="reference"]', `F1-FNC-${index + 1}`);
  await field(page, '[name="description"]', `Écart F1 ${index + 1}`);
  await (await page.$('[name="pdf"]')).uploadFile(pdf);
  const response = page.waitForResponse(item => item.url().endsWith(`/phases/${dossier.phase}/fncs`) && item.request().method() === 'POST');
  await click(page, 'Créer la FNC'); assert.equal((await response).status(), 201); await visible(page, `Écart F1 ${index + 1}`);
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
async function m6Open(dossier) {
  assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1', [dossier.phase]), { status: 'open', closed_at: null });
}
async function m7Unavailable(dossier, expectedCode) {
  const attempt = await http(pages.su, `/api/certificates/requests/${dossier.request}/start-delivery`, {});
  assert.equal(attempt.status, 409); assert.equal(attempt.data?.code, expectedCode);
  assert.equal((await one("SELECT count(*)::int count FROM phases WHERE request_id=$1 AND phase_code='M7'", [dossier.request])).count, 0);
  return attempt.data.code;
}
async function attemptsOf(dossier) {
  return (await pool.query('SELECT c.*, p.status AS circuit_status FROM inspection_m6_closures c JOIN phase_closure_circuits p ON p.id=c.closure_circuit_id WHERE c.phase_id=$1 ORDER BY c.id', [dossier.phase])).rows;
}
async function depositViaUi(page, dossier, file) {
  await go(page, adminUrl(dossier)); await visible(page, 'Prêt pour le courrier de clôture');
  const response = await uploadInput(page, 'input[aria-label="PDF du courrier de clôture M6"]', file, '/m6-closure/courrier');
  assert.equal(response.status(), 201);
  await visible(page, 'Courrier déposé - en attente du circuit DG');
  await absent(page, /Ouvrir M7|Démarrer la délivrance|Clôturer M6|Enregistrer le retour signé du courrier/);
}
async function cancelViaUi(page, buttonText, reason, endpoint) {
  await click(page, buttonText);
  await field(page, 'textarea[aria-label="Motif de l’annulation"]', reason);
  const response = page.waitForResponse(item => item.url().includes(endpoint) && item.request().method() === 'POST');
  await click(page, 'Confirmer l’annulation'); assert.equal((await response).status(), 200);
}
async function applicantCannotRead(dossier, owner, assetId) {
  const read = await http(owner, `/api/files/${assetId}`);
  assert.notEqual(read.status, 200, 'applicant must not read the unsigned official courrier');
  await go(owner, portalUrl(dossier));
  assert.equal(await owner.evaluate(id => document.body.innerHTML.includes(`/api/files/${id}`), assetId), false);
  return read.status;
}

try {
  await session('admin', 'memberA', 'memberA');
  await session('admin', 'memberB', 'memberB');
  await session('admin', 'su', 'su');
  for (const key of ['A', 'B', 'C', 'D', 'E']) await session('portal', config.dossiers[key].applicantEmail, `owner${key}`);

  const pdfs = {};
  for (const name of ['supervision', 'fnc-1', 'fnc-2', 'prepared', 'signed', 'pac-1', 'pac-2', 'courrier-1', 'courrier-2', 'courrier-3']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION F1 TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }
  pdfs.fncs = [pdfs.fnc_1, pdfs.fnc_2]; pdfs.pacs = [pdfs.pac_1, pdfs.pac_2];

  await check('A - zero FNC: team deposits; one trusted attempt + submitted circuit; M6 open; M7 denied; applicant blind', async () => {
    const dossier = config.dossiers.A; await complete(dossier, 0, pdfs);
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const [attempt, ...extra] = await attemptsOf(dossier);
    assert.equal(extra.length, 0); assert.equal(attempt.circuit_status, 'submitted'); assert.equal(attempt.completed_at, null);
    const asset = await one('SELECT ua.id FROM document_versions d JOIN upload_assets ua ON ua.file_url=d.file_url WHERE d.id=$1', [attempt.official_document_version_id]);
    const inbox = await http(pages.su, '/api/courrier-tasks?source=phase_closure');
    assert.equal(inbox.status, 200, `inbox route: ${inbox.status}`);
    assert.ok(inbox.data.items.some(item => item.id === `phase_closure:${attempt.closure_circuit_id}` && item.phaseCode === 'M6'), 'DG inbox lists the circuit');
    await m6Open(dossier); const m7 = await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    const applicantRead = await applicantCannotRead(dossier, pages.ownerA, asset.id);
    const applicantPost = await http(pages.ownerA, `/api/site-inspection/requests/${dossier.request}/m6-closure/courrier`, { uploadAssetId: asset.id });
    assert.equal(applicantPost.status, 401);
    await go(pages.memberA, adminUrl(dossier));
    await pages.memberA.screenshot({ path: path.join(output, 'A-zero-fnc-deposited.png'), fullPage: true });
    return { attempt: attempt.id, circuit: attempt.circuit_status, m6: 'open', m7, applicantRead, applicantPost: applicantPost.status };
  });

  await check('B - two accepted PACs: a non-primary team member deposits', async () => {
    const dossier = config.dossiers.B; await complete(dossier, 2, pdfs);
    const owner = pages.ownerB; await go(owner, portalUrl(dossier));
    await submitNextPac(owner, pdfs.pacs[0]); await submitNextPac(owner, pdfs.pacs[1]);
    await go(pages.memberA, adminUrl(dossier)); await review(pages.memberA, 'FNC 1', 'accepted'); await review(pages.memberA, 'FNC 2', 'accepted');
    await depositViaUi(pages.memberB, dossier, pdfs.courrier_1);
    const attempts = await attemptsOf(dossier);
    assert.equal(attempts.length, 1); assert.equal(attempts[0].started_by_user_id, config.actors.memberB.id);
    await m6Open(dossier); await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    return { attempt: attempts[0].id, depositedBy: 'memberB' };
  });

  await check('C - PAC not accepted: no deposit control, direct HTTP refused, nothing written', async () => {
    const dossier = config.dossiers.C; await complete(dossier, 1, pdfs);
    await go(pages.ownerC, portalUrl(dossier)); await submitNextPac(pages.ownerC, pdfs.pacs[0]);
    const member = pages.memberA; await go(member, adminUrl(dossier)); await visible(member, 'Circuit de clôture non disponible');
    assert.equal(await member.$$('input[aria-label="PDF du courrier de clôture M6"]').then(rows => rows.length), 0);
    const asset = await uploadViaApi(member, pdfs.courrier_2); assert.equal(asset.status, 201);
    const direct = await http(member, `/api/site-inspection/requests/${dossier.request}/m6-closure/courrier`, { uploadAssetId: asset.data.uploadAssetId });
    assert.equal(direct.status, 409); assert.equal(direct.data.code, 'INSPECTION_M6_CLOSURE_NOT_READY');
    assert.equal((await attemptsOf(dossier)).length, 0);
    assert.equal((await one('SELECT count(*)::int count FROM phase_closure_circuits WHERE phase_id=$1', [dossier.phase])).count, 0);
    await member.screenshot({ path: path.join(output, 'C-not-ready.png'), fullPage: true });
    return { direct: direct.data.code };
  });

  await check('D - cancel with reason, then redeposit: v1 kept internally, one active attempt', async () => {
    const dossier = config.dossiers.D; await complete(dossier, 0, pdfs);
    const member = pages.memberA;
    await depositViaUi(member, dossier, pdfs.courrier_1);
    await cancelViaUi(member, 'Annuler la tentative', 'Date du courrier erronée', '/cancel');
    await visible(member, 'Motif : Date du courrier erronée');
    await depositViaUi(member, dossier, pdfs.courrier_2);
    const attempts = await attemptsOf(dossier);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].cancel_reason, 'Date du courrier erronée'); assert.equal(attempts[0].circuit_status, 'cancelled');
    assert.equal(attempts[1].cancelled_at, null); assert.equal(attempts[1].circuit_status, 'submitted');
    assert.equal((await one('SELECT count(*)::int count FROM document_versions WHERE id=$1 AND is_current AND trashed_at IS NULL', [attempts[0].official_document_version_id])).count, 1);
    await m6Open(dossier);
    await member.screenshot({ path: path.join(output, 'D-cancel-redeposit.png'), fullPage: true });
    return { cancelled: attempts[0].id, active: attempts[1].id };
  });

  await check('E - pre-E3 generic circuit: deposit blocked, audited recovery, then deposit', async () => {
    const dossier = config.dossiers.E; await complete(dossier, 0, pdfs);
    // Fixture: pre-E3 generic residue, disposable database only.
    const legacy = (await one("INSERT INTO phase_closure_circuits(phase_id,request_id,status,draft_document_url,created_by,signature_sent_at) VALUES($1,$2,'in_signature_circuit','historical-test-only',$3,now()) RETURNING id", [dossier.phase, dossier.request, config.actors.su.id])).id;
    const member = pages.memberA; await go(member, adminUrl(dossier));
    await visible(member, 'Un ancien circuit de clôture est encore ouvert.');
    assert.equal(await member.$$('input[aria-label="PDF du courrier de clôture M6"]').then(rows => rows.length), 0);
    await cancelViaUi(member, 'Annuler l’ancien circuit', 'Circuit antérieur à FB-24', `/legacy-circuits/${legacy}/cancel`);
    await depositViaUi(member, dossier, pdfs.courrier_3);
    const audit = await one("SELECT details FROM audit_logs WHERE action='INSPECTION_M6_LEGACY_CLOSURE_CIRCUIT_CANCELLED' AND entity_id=$1", [legacy]);
    assert.equal(audit.details.managedRecovery, true);
    const attempts = await attemptsOf(dossier);
    assert.equal(attempts.length, 1); assert.notEqual(attempts[0].closure_circuit_id, legacy);
    await m6Open(dossier);
    return { legacyCancelled: legacy, newAttempt: attempts[0].id };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
