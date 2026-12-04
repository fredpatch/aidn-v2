import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2H-H2B browser acceptance (built on the H1 recipe helpers): hardened M7 certificate lifecycle.
 *  Real sessions on a disposable database: the team, Reception and Assistant
 *  DG close M6 through the FB-24 circuit; the DN works M7 in Admin; Finance
 *  issues and validates the payment; the applicant uses the Portal. Order of
 *  the M7 business sequence is unchanged by H1. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-h2b');
const output = path.join(root, 'docs/qa/inspection-v2h-h2b');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_h2b_browser_\d+$/);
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

// ── INSPECTION-V2H-H2B scenarios ────────────────────────────────────────────
const m7Closure = async (dossier) => one("SELECT c.* FROM phase_closure_circuits c JOIN phases p ON p.id = c.phase_id WHERE p.request_id = $1 AND p.phase_code = 'M7' AND c.status <> 'cancelled'", [dossier.request]);
const statusOf = async (dossier) => one("SELECT p.status AS phase, p.closed_at, r.status AS request, c.status AS certificate FROM phases p JOIN requests r ON r.id = p.request_id LEFT JOIN certificates c ON c.request_id = r.id WHERE p.request_id = $1 AND p.phase_code = 'M7'", [dossier.request]);
const LETTERS = ['responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance'];

async function apiOk(page, url, body, method) {
  const response = await http(page, url, body, method);
  assert.ok(response.status >= 200 && response.status < 300, `${method ?? 'POST'} ${url}: ${response.status} ${JSON.stringify(response.data)}`);
  return response.data;
}
async function upload(page, file) { return (await uploadViaApi(page, file)).data.uploadAssetId; }

/** M6 closed through FB-24, then M7 up to an archived certificate; the
 *  « Approbation documentaire » letters finalized (all, or all but the MPM). */
async function prepareM7(dossier, owner, pdfs, { lettersComplete = true } = {}) {
  await trustedM6(dossier, pdfs);
  await apiOk(pages.dn, `/api/certificates/requests/${dossier.request}/start-delivery`, {});
  const m7 = await m7Of(dossier);
  await apiOk(pages.finance, `/api/certificates/phases/${m7.id}/invoice`, { uploadAssetId: await upload(pages.finance, pdfs.invoice) });
  await go(owner, portalUrl(dossier)); await visible(owner, 'Paiement final');
  const input = (await owner.$('#paiement-M7 input[type=file]')) ?? (await owner.$('input[type=file]'));
  await input.uploadFile(pdfs.proof);
  const proofResponse = owner.waitForResponse(item => item.url().includes(`/phases/${m7.id}/requests/${dossier.request}/proof`));
  await click(owner, 'Soumettre ma quittance'); assert.ok((await proofResponse).ok());
  await apiOk(pages.finance, `/api/certificates/phases/${m7.id}/payment/validate`, {});
  const certificate = await certificateOf(dossier);
  const nil = { qualification: 'Nil', qualificationEn: 'Nil', limitations: 'Nil' };
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/fields`, { approvalReferenceNumber: `H2B-${dossier.reference}`, scopeDetails: { aeronefs: nil, moteurs: nil, composants: nil, specialisee: nil } }, 'PATCH');
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/generate`, {});
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/printed`, {});
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/signed`, { uploadAssetId: await upload(pages.dn, pdfs.certificate_signed) });
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/archived`, {});
  const base = `/api/certificates/requests/${dossier.request}/deliverables`;
  await apiOk(pages.dn, `${base}/applicability/quality_manual`, { integratedInMpm: true, reason: 'Manuel Qualité intégré au MPM' }, 'PATCH');
  await apiOk(pages.dn, `${base}/applicability/capability_list`, { integratedInMpm: true, reason: 'Liste des capacités intégrée au MPM' }, 'PATCH');
  for (const type of LETTERS) {
    await apiOk(pages.dn, `${base}/${type}/document`, { uploadAssetId: await upload(pages.dn, pdfs.letter) });
    if (lettersComplete || type !== 'mpm_acceptance') await apiOk(pages.supervisor, `${base}/${type}/finalize`, {});
  }
  return { m7: m7.id, certificate: certificate.id };
}
async function depositM7(dossier, m7, pdfs) {
  return http(pages.supervisor, `/api/phase-closures/phases/${m7}`, { uploadAssetId: await upload(pages.supervisor, pdfs.closure) });
}
async function invite(certificate) { return http(pages.dn, `/api/certificates/${certificate}/notify`, {}); }

try {
  for (const key of ['memberA', 'dn', 'supervisor', 'finance', 'reception', 'assistantDg', 'su']) await session('admin', key, key);
  const owners = {};
  for (const key of ['A', 'B', 'C', 'D']) owners[key] = await session('portal', config.dossiers[key].applicantEmail, `owner${key}`);
  const pdfs = {};
  for (const name of ['supervision', 'prepared', 'signed', 'courrier', 'dg-signed', 'invoice', 'proof', 'certificate-signed', 'letter', 'closure', 'closure-dg-signed']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION H2B TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }

  await check('A - complete flow: letters finalized, DN-signed courrier deposited, Reception sends, Assistant DG returns, M7 stays open, invitation, handover closes M7 and the dossier', async () => {
    const A = config.dossiers.A;
    const { m7, certificate } = await prepareM7(A, owners.A, pdfs);
    const deposited = await depositM7(A, m7, pdfs);
    assert.equal(deposited.status, 201, JSON.stringify(deposited.data));
    const circuit = await m7Closure(A);
    assert.equal(await sendViaInbox(pages.reception, circuit.id), 200);
    assert.equal(await returnViaInbox(pages.assistantDg, circuit.id, pdfs.closure_dg_signed), 200);
    const afterReturn = await statusOf(A);
    assert.deepEqual([afterReturn.phase, afterReturn.closed_at, afterReturn.request, afterReturn.certificate], ['open', null, 'in_progress', 'archived']);
    assert.equal((await one("SELECT count(*)::int c FROM audit_logs WHERE request_id=$1 AND action='PHASE_CLOSED' AND module='M7'", [A.request])).c, 0);
    const bundle = await http(owners.A, `/api/certificates/by-request/${A.request}`);
    assert.deepEqual(Object.keys(bundle.data.closureDocument).sort(), ['fileUrl', 'label', 'returnedAt']);
    assert.equal((await http(owners.A, bundle.data.closureDocument.fileUrl)).status, 200);
    assert.equal(bundle.data.approvalDocuments.length, 5);
    await go(pages.dn, deliveryUrl(A));
    await clickAndWait(pages.dn, 'Notifier le postulant (prêt pour retrait)', '/notify');
    await clickAndWait(pages.dn, 'Marquer comme retire', '/collected');
    const done = await statusOf(A);
    assert.deepEqual([done.phase, done.request, done.certificate], ['closed', 'completed', 'collected']);
    await go(pages.dn, deliveryUrl(A)); await visible(pages.dn, 'Dossier terminé le');
    await pages.dn.screenshot({ path: path.join(output, 'A-dn-completed.png'), fullPage: true });
    return { m7, circuit: circuit.id, afterReturn };
  });

  await check('B - missing letter: the closure courrier is refused', async () => {
    const B = config.dossiers.B;
    const { m7 } = await prepareM7(B, owners.B, pdfs, { lettersComplete: false });
    const refused = await depositM7(B, m7, pdfs);
    assert.equal(refused.status, 409);
    assert.equal(refused.data.code, 'M7_DELIVERABLE_NOT_FINALIZED');
    assert.equal(await m7Closure(B), undefined);
    return { status: refused.status, code: refused.data.code, message: refused.data.message };
  });

  await check('C - invitation refused before the signed return, allowed after', async () => {
    const C = config.dossiers.C;
    const { m7, certificate } = await prepareM7(C, owners.C, pdfs);
    assert.equal((await depositM7(C, m7, pdfs)).status, 201);
    const before = await invite(certificate);
    assert.deepEqual([before.status, before.data.code], [409, 'M7_CLOSURE_NOT_TRUSTED']);
    const circuit = await m7Closure(C);
    assert.equal(await sendViaInbox(pages.reception, circuit.id), 200);
    const inSignature = await invite(certificate);
    assert.equal(inSignature.status, 409);
    assert.equal(await returnViaInbox(pages.assistantDg, circuit.id, pdfs.closure_dg_signed), 200);
    const after = await invite(certificate);
    assert.equal(after.status, 200);
    assert.equal((await certificateOf(C)).status, 'notified');
    return { before: before.status, inSignature: inSignature.status, after: after.status };
  });

  await check('D - cancelled unsigned courrier: invitation stays blocked, a new attempt is possible', async () => {
    const D = config.dossiers.D;
    const { m7, certificate } = await prepareM7(D, owners.D, pdfs);
    const first = await depositM7(D, m7, pdfs);
    assert.equal(first.status, 201);
    const cancelled = await http(pages.supervisor, `/api/phase-closures/${first.data.id}/cancel`, { reason: 'Erreur de date sur le courrier' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal((await statusOf(D)).phase, 'open');
    assert.equal((await invite(certificate)).status, 409);
    const second = await depositM7(D, m7, pdfs);
    assert.equal(second.status, 201);
    assert.notEqual(second.data.id, first.data.id);
    return { first: first.data.id, second: second.data.id };
  });

  await check('E - grandfathered: a certificate invited before H2 is handed over without any synthetic courrier or letter', async () => {
    const E = config.dossiers.E;
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [E.phase]);
    const m7 = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M7','open') RETURNING id", [E.request])).id;
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [m7]);
    await pool.query("INSERT INTO certificates(request_id,reference,certificate_type,status,printed_at,signed_at,archived_at,notified_at) VALUES($1,'CERT-H2B-PRE','agreement','notified',now()-interval '20 days',now()-interval '19 days',now()-interval '18 days',now()-interval '15 days')", [E.request]);
    await go(pages.dn, deliveryUrl(E));
    await clickAndWait(pages.dn, 'Marquer comme retire', '/collected');
    const done = await statusOf(E);
    assert.deepEqual([done.phase, done.request, done.certificate], ['closed', 'completed', 'collected']);
    const synthetic = await one("SELECT (SELECT count(*) FROM phase_closure_circuits WHERE phase_id=$1)::int circuits, (SELECT count(*) FROM m7_document_deliverables WHERE phase_id=$1)::int letters", [m7]);
    assert.deepEqual(synthetic, { circuits: 0, letters: 0 });
    return synthetic;
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
