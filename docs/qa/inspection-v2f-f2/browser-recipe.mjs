import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2F-F2 browser acceptance: FB-24 DG circuit, signed return, atomic
 *  M6 closure, applicant publication and trusted M7. Disposable DB only. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-f2');
const output = path.join(root, 'docs/qa/inspection-v2f-f2');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_f2_browser_\d+$/);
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
  await field(page, '[name="reference"]', `F2-FNC-${index + 1}`);
  await field(page, '[name="description"]', `Écart F2 ${index + 1}`);
  await (await page.$('[name="pdf"]')).uploadFile(pdf);
  const response = page.waitForResponse(item => item.url().endsWith(`/phases/${dossier.phase}/fncs`) && item.request().method() === 'POST');
  await click(page, 'Créer la FNC'); assert.equal((await response).status(), 201); await visible(page, `Écart F2 ${index + 1}`);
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

const inboxUrl = circuitId => `http://127.0.0.1:5283/courriers?tab=all&id=${encodeURIComponent(`phase_closure:${circuitId}`)}`;
async function activeAttempt(dossier) {
  return one('SELECT c.*, p.status AS circuit_status FROM inspection_m6_closures c JOIN phase_closure_circuits p ON p.id=c.closure_circuit_id WHERE c.phase_id=$1 AND c.cancelled_at IS NULL', [dossier.phase]);
}
async function sendViaInbox(page, circuitId) {
  await go(page, inboxUrl(circuitId)); await click(page, 'Ouvrir / imprimer');
  const response = page.waitForResponse(item => item.url().includes('/confirm-printed-for-signature') && item.request().method() === 'POST');
  await click(page, 'Impression OK - mettre en circuit DG'); return (await response).status();
}
async function returnViaInbox(page, circuitId, file, navigate = true) {
  if (navigate) await go(page, inboxUrl(circuitId));
  await click(page, 'Scanner le retour annoté');
  await page.waitForSelector('input[type="file"]'); await (await page.$('input[type="file"]')).uploadFile(file);
  const response = page.waitForResponse(item => item.url().includes('/return-signed') && item.request().method() === 'POST');
  await click(page, 'Enregistrer le retour'); const received = await response;
  return { status: received.status(), body: await received.json().catch(() => null) };
}
async function closedTrusted(dossier, attempt) {
  const row = await one('SELECT * FROM inspection_m6_closures WHERE id=$1', [attempt.id]);
  const phase = await one('SELECT status, closed_at, closure_document_url FROM phases WHERE id=$1', [dossier.phase]);
  assert.equal(phase.status, 'closed'); assert.equal(phase.closed_at.getTime(), row.completed_at.getTime());
  assert.equal((await one('SELECT status FROM phase_closure_circuits WHERE id=$1', [attempt.closure_circuit_id])).status, 'signed_returned');
  const signed = await one('SELECT ua.id, ua.file_url FROM document_versions d JOIN upload_assets ua ON ua.file_url=d.file_url WHERE d.id=$1', [row.signed_document_version_id]);
  assert.equal(phase.closure_document_url, signed.file_url);
  const official = await one('SELECT ua.id FROM document_versions d JOIN upload_assets ua ON ua.file_url=d.file_url WHERE d.id=$1', [row.official_document_version_id]);
  return { signed: signed.id, official: official.id };
}
async function applicantSeesSigned(owner, dossier, files) {
  // A closed phase is a collapsed "Étapes clôturées" row in the portal: expand it.
  await go(owner, portalUrl(dossier));
  await owner.waitForSelector('details'); await owner.evaluate(() => document.querySelectorAll('details').forEach(row => { row.open = true; }));
  await visible(owner, 'Courrier de clôture signé'); await visible(owner, 'Phase clôturée');
  assert.equal((await http(owner, `/api/files/${files.signed}`)).status, 200);
  assert.notEqual((await http(owner, `/api/files/${files.official}`)).status, 200);
  assert.equal(await owner.evaluate(id => document.body.innerHTML.includes(`/api/files/${id}`), files.official), false);
}
async function m7Count(dossier) { return (await one("SELECT count(*)::int count FROM phases WHERE request_id=$1 AND phase_code='M7'", [dossier.request])).count; }
async function openM7(dossier) {
  const opened = await http(pages.su, `/api/certificates/requests/${dossier.request}/start-delivery`, {});
  assert.ok([200, 201].includes(opened.status), `M7 open ${opened.status} ${JSON.stringify(opened.data)}`); assert.equal(await m7Count(dossier), 1);
}

try {
  for (const key of ['memberA', 'memberB', 'su', 'reception', 'assistantDg']) await session('admin', key, key);
  for (const key of ['A', 'B', 'C', 'D', 'E', 'F']) await session('portal', config.dossiers[key].applicantEmail, `owner${key}`);
  const pdfs = {};
  for (const name of ['supervision', 'fnc-1', 'fnc-2', 'prepared', 'signed', 'pac-1', 'pac-2', 'courrier-1', 'courrier-2', 'dg-signed-1', 'dg-signed-2']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION F2 TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }
  pdfs.fncs = [pdfs.fnc_1, pdfs.fnc_2]; pdfs.pacs = [pdfs.pac_1, pdfs.pac_2];

  await check('A - zero FNC: deposit, Reception sends to DG, Assistant DG records the signed return; M6 closes; applicant sees the signed courrier; explicit M7', async () => {
    const dossier = config.dossiers.A; await complete(dossier, 0, pdfs);
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const attempt = await activeAttempt(dossier);
    await go(pages.ownerA, portalUrl(dossier)); await visible(pages.ownerA, 'Clôture en cours');
    assert.equal(await sendViaInbox(pages.reception, attempt.closure_circuit_id), 200);
    assert.equal((await activeAttempt(dossier)).circuit_status, 'in_signature_circuit'); await m6Open(dossier);
    await pages.reception.screenshot({ path: path.join(output, 'A-inbox-in-signature.png'), fullPage: true });
    const returned = await returnViaInbox(pages.assistantDg, attempt.closure_circuit_id, pdfs.dg_signed_1);
    assert.equal(returned.status, 200, JSON.stringify(returned.body));
    const files = await closedTrusted(dossier, attempt);
    assert.equal(await m7Count(dossier), 0, 'no automatic M7');
    await applicantSeesSigned(pages.ownerA, dossier, files);
    await pages.ownerA.screenshot({ path: path.join(output, 'A-portal-signed-courrier.png'), fullPage: true });
    await go(pages.memberA, adminUrl(dossier)); await visible(pages.memberA, 'Courrier signé reçu - Phase M6 clôturée');
    await absent(pages.memberA, /Annuler la tentative|Déposer le courrier de clôture/);
    await pages.memberA.screenshot({ path: path.join(output, 'A-admin-closed.png'), fullPage: true });
    await openM7(dossier);
    return { attempt: attempt.id, signedAsset: files.signed, m7: 'opened explicitly' };
  });

  await check('B - two accepted PACs: M6 closes only at the signed return; M7 absent until explicit command', async () => {
    const dossier = config.dossiers.B; await complete(dossier, 2, pdfs);
    await go(pages.ownerB, portalUrl(dossier)); await submitNextPac(pages.ownerB, pdfs.pacs[0]); await submitNextPac(pages.ownerB, pdfs.pacs[1]);
    await go(pages.memberA, adminUrl(dossier)); await review(pages.memberA, 'FNC 1', 'accepted'); await review(pages.memberA, 'FNC 2', 'accepted');
    await depositViaUi(pages.memberB, dossier, pdfs.courrier_1);
    const attempt = await activeAttempt(dossier);
    assert.equal(await sendViaInbox(pages.assistantDg, attempt.closure_circuit_id), 200); await m6Open(dossier);
    await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    assert.equal((await returnViaInbox(pages.reception, attempt.closure_circuit_id, pdfs.dg_signed_1)).status, 200);
    const files = await closedTrusted(dossier, attempt);
    assert.equal(await m7Count(dossier), 0); await applicantSeesSigned(pages.ownerB, dossier, files); await openM7(dossier);
    return { attempt: attempt.id };
  });

  await check('C - readiness breaks after deposit: send refused, M6 open, attempt retained, M7 denied', async () => {
    const dossier = config.dossiers.C; await complete(dossier, 1, pdfs);
    await go(pages.ownerC, portalUrl(dossier)); await submitNextPac(pages.ownerC, pdfs.pacs[0]);
    await go(pages.memberA, adminUrl(dossier)); await review(pages.memberA, 'FNC 1', 'accepted');
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const attempt = await activeAttempt(dossier);
    // Fixture: the accepted PAC file disappears (disposable uploads only).
    const pac = await one('SELECT ua.storage_key FROM inspection_fnc_pac_submissions s JOIN inspection_fncs f ON f.id=s.fnc_id JOIN inspection_result_packages r ON r.id=f.result_package_id JOIN document_versions d ON d.id=s.document_version_id JOIN upload_assets ua ON ua.file_url=d.file_url WHERE r.phase_id=$1', [dossier.phase]);
    await fs.unlink(path.resolve(root, 'apps/api/uploads', pac.storage_key));
    const send = await http(pages.reception, `/api/courrier-tasks/${encodeURIComponent(`phase_closure:${attempt.closure_circuit_id}`)}/confirm-printed-for-signature`, {});
    assert.equal(send.status, 409); assert.equal(send.data.code, 'INSPECTION_M6_CLOSURE_NOT_READY');
    const after = await activeAttempt(dossier); assert.equal(after.id, attempt.id); assert.equal(after.circuit_status, 'submitted'); assert.equal(after.completed_at, null);
    await m6Open(dossier); await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    return { send: send.data.code };
  });

  await check('D - cancel + redeposit: a signed return for v1 is stale; v2 stays active; M6 open', async () => {
    const dossier = config.dossiers.D; await complete(dossier, 0, pdfs);
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const v1 = await activeAttempt(dossier);
    assert.equal(await sendViaInbox(pages.reception, v1.closure_circuit_id), 200);
    await go(pages.memberA, adminUrl(dossier)); await cancelViaUi(pages.memberA, 'Annuler la tentative', 'Courrier erroné', '/cancel');
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_2);
    const v2 = await activeAttempt(dossier); assert.notEqual(v2.id, v1.id);
    const asset = await uploadViaApi(pages.reception, pdfs.dg_signed_1); assert.equal(asset.status, 201);
    const stale = await http(pages.reception, `/api/courrier-tasks/${encodeURIComponent(`phase_closure:${v1.closure_circuit_id}`)}/return-signed`, { uploadAssetId: asset.data.uploadAssetId, expectedOfficialDocumentVersionId: v1.official_document_version_id });
    assert.equal(stale.status, 409); assert.equal(stale.data.code, 'INSPECTION_M6_CLOSURE_STALE');
    const now = await activeAttempt(dossier); assert.equal(now.id, v2.id); assert.equal(now.completed_at, null); assert.equal(now.circuit_status, 'submitted');
    await m6Open(dossier);
    return { stale: stale.data.code, active: v2.id };
  });

  await check('E - competing returns: one completion, the other session gets 409 and refreshes to the closed state', async () => {
    const dossier = config.dossiers.E; await complete(dossier, 0, pdfs);
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const attempt = await activeAttempt(dossier);
    assert.equal(await sendViaInbox(pages.reception, attempt.closure_circuit_id), 200);
    await go(pages.reception, inboxUrl(attempt.closure_circuit_id)); await go(pages.assistantDg, inboxUrl(attempt.closure_circuit_id));
    assert.equal((await returnViaInbox(pages.reception, attempt.closure_circuit_id, pdfs.dg_signed_1, false)).status, 200);
    const loser = await returnViaInbox(pages.assistantDg, attempt.closure_circuit_id, pdfs.dg_signed_2, false);
    assert.equal(loser.status, 409); assert.equal(loser.body.code, 'INSPECTION_M6_CLOSURE_ALREADY_COMPLETED');
    await visible(pages.assistantDg, 'Le retour signé de ce courrier est déjà enregistré');
    await pages.assistantDg.waitForFunction(() => !Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === 'Scanner le retour annoté'), { timeout: 20000 });
    await pages.assistantDg.screenshot({ path: path.join(output, 'E-competing-return-refreshed.png'), fullPage: true });
    assert.equal((await one("SELECT count(*)::int count FROM document_versions WHERE owner_type='inspection_m6_closure_courrier_signed' AND owner_id=$1", [attempt.id])).count, 1);
    assert.equal((await one("SELECT count(*)::int count FROM audit_logs WHERE action='PHASE_CLOSED' AND request_id=$1", [dossier.request])).count, 1);
    await closedTrusted(dossier, attempt);
    return { loser: loser.body.code };
  });

  await check('F - M7 trust: denied before the signed return, explicit open succeeds after, never automatic', async () => {
    const dossier = config.dossiers.F; await complete(dossier, 0, pdfs);
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const attempt = await activeAttempt(dossier);
    await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    assert.equal(await sendViaInbox(pages.assistantDg, attempt.closure_circuit_id), 200);
    await m7Unavailable(dossier, 'M6_NOT_CLOSED');
    assert.equal((await returnViaInbox(pages.assistantDg, attempt.closure_circuit_id, pdfs.dg_signed_1)).status, 200);
    assert.equal(await m7Count(dossier), 0);
    await openM7(dossier);
    return { m7: 'explicit only' };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
