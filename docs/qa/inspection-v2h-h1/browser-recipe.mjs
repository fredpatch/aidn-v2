import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2H-H1 browser acceptance: hardened M7 certificate lifecycle.
 *  Real sessions on a disposable database: the team, Reception and Assistant
 *  DG close M6 through the FB-24 circuit; the DN works M7 in Admin; Finance
 *  issues and validates the payment; the applicant uses the Portal. Order of
 *  the M7 business sequence is unchanged by H1. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-h1');
const output = path.join(root, 'docs/qa/inspection-v2h-h1');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_h1_browser_\d+$/);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const result = { startedAt: new Date().toISOString(), database: config.database, checks: [] };
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 60000, args: ['--no-sandbox'] });
const contexts = [];
const pages = {};
const ADMIN = 'http://127.0.0.1:5283';
const FORBIDDEN = /^$/;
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
async function readOnly(page) {
  await absent(page, FORBIDDEN);
  assert.equal(await page.evaluate(() => document.querySelectorAll('input[type=file], textarea, form').length), 0, 'no upload input or form');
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
const adminUrl = dossier => `${ADMIN}/demandes/${dossier.request}/demonstration-inspection`;
const portalUrl = dossier => `http://127.0.0.1:5284/dossiers/${dossier.request}`;
const pilotUrl = (dossier, tab = 'all') => `${ADMIN}/mes-inspections?tab=${tab}&id=${encodeURIComponent(`m6:${dossier.request}`)}`;
async function addFnc(page, dossier, index, pdf) {
  await click(page, 'Ajouter une FNC');
  await field(page, '[name="reference"]', `G2-FNC-${index + 1}`);
  await field(page, '[name="description"]', `Écart G2 ${index + 1}`);
  await (await page.$('[name="pdf"]')).uploadFile(pdf);
  const response = page.waitForResponse(item => item.url().endsWith(`/phases/${dossier.phase}/fncs`) && item.request().method() === 'POST');
  await click(page, 'Créer la FNC'); assert.equal((await response).status(), 201); await visible(page, `Écart G2 ${index + 1}`);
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
  await page.waitForSelector(`input[aria-label="${label}"]`, { timeout: 20000 });
  await uploadInput(page, `input[aria-label="${label}"]`, file, '/pac-submissions');
}
const deliveryUrl = dossier => `${ADMIN}/demandes/${dossier.request}/delivrance`;
async function depositViaUi(page, dossier, file) {
  await go(page, adminUrl(dossier)); await visible(page, 'Prêt pour le courrier de clôture');
  const response = await uploadInput(page, 'input[aria-label="PDF du courrier de clôture M6"]', file, '/m6-closure/courrier');
  assert.equal(response.status(), 201); await visible(page, 'Courrier déposé - en attente du circuit DG');
}
async function cancelViaUi(page, reason) {
  await click(page, 'Annuler la tentative');
  await field(page, 'textarea[aria-label="Motif de l’annulation"]', reason);
  const response = page.waitForResponse(item => item.url().includes('/cancel') && item.request().method() === 'POST');
  await click(page, 'Confirmer l’annulation'); assert.equal((await response).status(), 200);
}
const inboxUrl = circuitId => `${ADMIN}/courriers?tab=all&id=${encodeURIComponent(`phase_closure:${circuitId}`)}`;
async function activeAttempt(dossier) {
  return one('SELECT c.*, p.status AS circuit_status FROM inspection_m6_closures c JOIN phase_closure_circuits p ON p.id=c.closure_circuit_id WHERE c.phase_id=$1 AND c.cancelled_at IS NULL', [dossier.phase]);
}
async function sendViaInbox(page, circuitId) {
  await go(page, inboxUrl(circuitId)); await click(page, 'Ouvrir / imprimer');
  const response = page.waitForResponse(item => item.url().includes('/confirm-printed-for-signature') && item.request().method() === 'POST');
  await click(page, 'Impression OK - mettre en circuit DG'); return (await response).status();
}
async function returnViaInbox(page, circuitId, file) {
  await go(page, inboxUrl(circuitId)); await click(page, 'Scanner le retour annoté');
  await page.waitForSelector('input[type="file"]'); await (await page.$('input[type="file"]')).uploadFile(file);
  const response = page.waitForResponse(item => item.url().includes('/return-signed') && item.request().method() === 'POST');
  await click(page, 'Enregistrer le retour'); return (await response).status();
}
const audits = async (action, entityId, status) => (await one(
  `SELECT count(*)::int AS c FROM audit_logs WHERE action=$1 AND entity_id=$2 AND module='M7' ${status ? "AND details->>'status'=$3" : ''}`,
  status ? [action, entityId, status] : [action, entityId])).c;
const certificateOf = async dossier => one('SELECT * FROM certificates WHERE request_id=$1', [dossier.request]);
const m7Of = async dossier => one("SELECT * FROM phases WHERE request_id=$1 AND phase_code='M7'", [dossier.request]);
async function trustedM6(dossier, pdfs) {
  await complete(dossier, 0, pdfs);
  await depositViaUi(pages.memberA, dossier, pdfs.courrier);
  const attempt = await activeAttempt(dossier);
  assert.equal(await sendViaInbox(pages.reception, attempt.closure_circuit_id), 200);
  assert.equal(await returnViaInbox(pages.assistantDg, attempt.closure_circuit_id, pdfs.dg_signed), 200);
  assert.equal((await one("SELECT status FROM phases WHERE id=$1", [dossier.phase])).status, 'closed');
}
async function clickAndWait(page, text, urlPart) {
  const response = page.waitForResponse(item => item.url().includes(urlPart) && item.request().method() !== 'GET');
  await click(page, text); const received = await response;
  assert.ok(received.ok(), `${text}: ${received.status()} ${await received.text().catch(() => '')}`); return received.status();
}

try {
  for (const key of ['memberA', 'dn', 'finance', 'reception', 'assistantDg', 'su']) await session('admin', key, key);
  await session('admin', 'r3', 'ci');
  // H1_DOSSIER selects a fresh fixture when a run is repeated (each run consumes its dossier).
  const A = config.dossiers[process.env.H1_DOSSIER ?? 'A'];
  await session('portal', A.applicantEmail, 'ownerA');
  await session('portal', config.foreignEmail, 'foreign');
  const pdfs = {};
  for (const name of ['supervision', 'prepared', 'signed', 'courrier', 'dg-signed', 'invoice', 'proof', 'certificate-signed']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION H1 TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }
  const ids = {};

  await check('A - normal cycle: trusted M6, M7 open, invoice, proof, validation, certificate, generate, printed, signed, archived, notify, collect', async () => {
    await trustedM6(A, pdfs);
    // DN opens M7 from the delivery page.
    await go(pages.dn, deliveryUrl(A));
    await clickAndWait(pages.dn, 'Démarrer la Phase - Délivrance', '/start-delivery');
    const m7 = await m7Of(A); ids.m7 = m7.id;
    // Finance issues the invoice (available immediately after opening).
    const invoice = (await uploadViaApi(pages.finance, pdfs.invoice)).data.uploadAssetId; ids.invoice = invoice;
    assert.equal((await http(pages.finance, `/api/certificates/phases/${m7.id}/invoice`, { uploadAssetId: invoice })).status, 200);
    // Applicant uploads the proof in the Portal.
    await go(pages.ownerA, portalUrl(A)); await visible(pages.ownerA, 'Paiement final'); await visible(pages.ownerA, 'Quittance attendue');
    const input = (await pages.ownerA.$('#paiement-M7 input[type=file]')) ?? (await pages.ownerA.$('input[type=file]'));
    await input.uploadFile(pdfs.proof);
    const proofResponse = pages.ownerA.waitForResponse(item => item.url().includes(`/phases/${m7.id}/requests/${A.request}/proof`));
    await click(pages.ownerA, 'Soumettre ma quittance'); assert.ok((await proofResponse).ok());
    await visible(pages.ownerA, 'Quittance soumise, en attente de validation.');
    ids.proof = Number(/\/api\/files\/(\d+)/.exec((await one('SELECT proof_file_url FROM payments WHERE phase_id=$1', [m7.id])).proof_file_url)[1]);
    // Finance validates: the certificate is created once.
    const validated = await http(pages.finance, `/api/certificates/phases/${m7.id}/payment/validate`, {});
    assert.equal(validated.status, 200);
    assert.equal((await one('SELECT count(*)::int c FROM certificates WHERE request_id=$1', [A.request])).c, 1);
    const certificate = await certificateOf(A); ids.certificate = certificate.id;
    // DN fills the fields (API), then works the lifecycle in the Admin UI.
    const nil = { qualification: 'Nil', qualificationEn: 'Nil', limitations: 'Nil' };
    const fields = await http(pages.dn, `/api/certificates/${certificate.id}/fields`, { approvalReferenceNumber: 'H1-TEST-001', scopeDetails: { aeronefs: { qualification: 'A1', qualificationEn: 'A1', limitations: 'Nil' }, moteurs: nil, composants: nil, specialisee: nil } }, 'PATCH');
    assert.equal(fields.status, 200);
    await go(pages.dn, deliveryUrl(A));
    await clickAndWait(pages.dn, 'Générer le certificat', '/generate');
    await clickAndWait(pages.dn, 'Marquer comme imprimé', '/printed');
    await pages.dn.waitForSelector('input[type="file"]', { timeout: 20000 });
    await (await pages.dn.$('input[type="file"]')).uploadFile(pdfs.certificate_signed);
    await clickAndWait(pages.dn, 'Enregistrer le certificat signé retourné', '/signed');
    const signed = await certificateOf(A); ids.signedScan = Number(/\/api\/files\/(\d+)/.exec(signed.signed_file_url)[1]);
    await pages.dn.screenshot({ path: path.join(output, 'A-dn-signed.png'), fullPage: true });
    return { m7: m7.id, certificate: certificate.id, reference: certificate.reference };
  });

  await check('B - regeneration freeze: generate after the signed scan is refused; the scan stays current', async () => {
    const response = await http(pages.dn, `/api/certificates/${ids.certificate}/generate`, {});
    assert.equal(response.status, 409); assert.equal(response.data?.code ?? 'CERTIFICATE_GENERATION_FROZEN', 'CERTIFICATE_GENERATION_FROZEN');
    const current = await one("SELECT file_url FROM document_versions WHERE owner_type='certificate_document' AND owner_id=$1 AND is_current", [ids.certificate]);
    assert.equal(current.file_url, `/api/files/${ids.signedScan}`);
    const fieldsAfter = await http(pages.dn, `/api/certificates/${ids.certificate}/fields`, { approvalReferenceNumber: 'LATE' }, 'PATCH');
    assert.equal(fieldsAfter.status, 409);
    await go(pages.dn, deliveryUrl(A));
    await clickAndWait(pages.dn, 'Marquer comme archive', '/archived');
    return { generate: response.status, message: response.data?.message, fieldsAfterPrint: fieldsAfter.status };
  });

  await check('C - duplicate notify: two simultaneous invitations, one notification row, one audit', async () => {
    const results = await pages.dn.evaluate(async id => Promise.all([1, 2].map(() =>
      fetch(`/api/certificates/${id}/notify`, { method: 'POST', credentials: 'include' }).then(r => r.status))), ids.certificate);
    assert.deepEqual(results, [200, 200]);
    const notifications = (await one("SELECT count(*)::int c FROM notifications WHERE request_id=$1 AND event_type='CERTIFICATE_READY'", [A.request])).c;
    assert.equal(notifications, 1);
    assert.equal(await audits('CERTIFICATE_STATUS_CHANGED', ids.certificate, 'notified'), 1);
    await go(pages.ownerA, portalUrl(A)); await visible(pages.ownerA, 'Prêt au retrait');
    return { responses: results, notifications };
  });

  await check('D - duplicate collect: one completion, one M7 close, one dossier completion', async () => {
    const results = await pages.dn.evaluate(async id => Promise.all([1, 2].map(() =>
      fetch(`/api/certificates/${id}/collected`, { method: 'POST', credentials: 'include' }).then(r => r.status))), ids.certificate);
    assert.deepEqual(results, [200, 200]);
    const certificate = await certificateOf(A); const m7 = await m7Of(A);
    const request = await one('SELECT status FROM requests WHERE id=$1', [A.request]);
    assert.deepEqual([certificate.status, m7.status, request.status], ['collected', 'closed', 'completed']);
    assert.equal(certificate.collected_at.getTime(), m7.closed_at.getTime());
    const counts = { collected: await audits('CERTIFICATE_STATUS_CHANGED', ids.certificate, 'collected'), phaseClosed: await audits('PHASE_CLOSED', ids.m7), completed: await audits('REQUEST_COMPLETED', A.request) };
    assert.deepEqual(counts, { collected: 1, phaseClosed: 1, completed: 1 });
    await go(pages.dn, deliveryUrl(A)); await visible(pages.dn, "Dossier terminé le"); await visible(pages.dn, "Retiré par le postulant (phase clôturée)");
    await pages.dn.screenshot({ path: path.join(output, 'D-dn-collected.png'), fullPage: true });
    await go(pages.ownerA, portalUrl(A)); await visible(pages.ownerA, 'Certificat retiré');
    const html = await pages.ownerA.evaluate(() => document.body.innerHTML);
    assert.equal(html.includes(`/api/files/${ids.signedScan}`), false, 'no certificate download in the Portal');
    await pages.ownerA.screenshot({ path: path.join(output, 'D-portal-collected.png'), fullPage: true });
    return { responses: results, counts };
  });

  await check('E - S5 file boundary: invoice and proof readable, certificate PDF refused (CI refused too)', async () => {
    const read = async (page, id) => ({ direct: (await http(page, `/api/files/${id}`)).status, grant: (await http(page, `/api/files/${id}/access`, {})).status });
    const reads = {
      financeInvoice: await read(pages.finance, ids.invoice),
      financeProof: await read(pages.finance, ids.proof),
      financeCertificate: await read(pages.finance, ids.signedScan),
      ciCertificate: await read(pages.ci, ids.signedScan),
      receptionCertificate: await read(pages.reception, ids.signedScan),
      dnCertificate: await read(pages.dn, ids.signedScan),
      ownerCertificate: await read(pages.ownerA, ids.signedScan),
    };
    assert.deepEqual(reads.financeInvoice, { direct: 200, grant: 200 });
    assert.deepEqual(reads.financeProof, { direct: 200, grant: 200 });
    assert.deepEqual(reads.dnCertificate, { direct: 200, grant: 200 });
    for (const key of ['financeCertificate', 'ciCertificate', 'receptionCertificate', 'ownerCertificate']) assert.deepEqual(reads[key], { direct: 404, grant: 404 }, key);
    return reads;
  });

  await check('F - applicant projection: Portal statuses intact, bundle carries status and milestones only; foreign applicant 404', async () => {
    const mine = await http(pages.ownerA, `/api/certificates/by-request/${A.request}`);
    assert.equal(mine.status, 200);
    assert.deepEqual(Object.keys(mine.data.certificate).sort(), ['collectedAt', 'notifiedAt', 'status']);
    const body = JSON.stringify(mine.data.certificate);
    for (const leak of ['/api/files/', 'CERT-', 'H1-TEST-001']) assert.equal(body.includes(leak), false, leak);
    const staff = await http(pages.dn, `/api/certificates/by-request/${A.request}`);
    assert.ok(staff.data.certificate.reference && staff.data.certificate.signedFileUrl, 'staff keep the full view');
    const foreign = await http(pages.foreign, `/api/certificates/by-request/${A.request}`);
    assert.equal(foreign.status, 404);
    return { applicantKeys: Object.keys(mine.data.certificate), foreign: foreign.status };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
