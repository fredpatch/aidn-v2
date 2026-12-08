import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2H-H2C browser acceptance (built on the H2B recipe helpers): the M7 delivery interface.
 *  Real sessions on a disposable database: the team, Reception and Assistant
 *  DG close M6 through the FB-24 circuit; the DN works M7 in Admin; Finance
 *  issues and validates the payment; the applicant uses the Portal. The
 *  documentary approval, closure courrier, invitation and handover run in the UI. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-h2c');
const output = path.join(root, 'docs/qa/inspection-v2h-h2c');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_h2c_browser_\d+$/);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const previous = process.env.H2C_ONLY ? JSON.parse(await fs.readFile(path.join(output, 'browser-results.json'), 'utf8')) : null;
const result = { startedAt: new Date().toISOString(), database: config.database, checks: previous ? previous.checks.filter(item => item.status === 'PASS') : [], ...(previous ? { rerun: process.env.H2C_ONLY } : {}) };
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 60000, args: ['--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage'] });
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
async function go(page, url) {
  // One retry: a navigation can race the previous page's in-flight refetches (frame detached).
  try { await page.goto(url, { waitUntil: 'networkidle0' }); }
  catch (error) { if (!/detached|disposed|timeout/i.test(String(error))) throw error; await page.goto(url, { waitUntil: 'networkidle2' }); }
}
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
  const page = await context.newPage(); await page.setViewport({ width: 1440, height: 1200 }); page.setDefaultNavigationTimeout(90000);
  await go(page, `http://127.0.0.1:${app === 'admin' ? 5283 : 5284}`);
  const login = app === 'admin'
    ? await http(page, '/api/auth/login', { employeeCode: config.actors[identity].code, password: config.password })
    : await http(page, '/api/applicant-auth/login', { email: identity, password: config.password });
  assert.equal(login.status, 200); pages[key] = page; return page;
}
// H2C_ONLY=F,G reruns some scenarios on the same live database (A..E data kept).
const ONLY = process.env.H2C_ONLY ? process.env.H2C_ONLY.split(',') : null;
let freshSessions = async () => undefined;
async function check(name, action) {
  if (ONLY && !ONLY.includes(name.split(' ')[0])) return;
  await freshSessions(name.split(' ')[0]);
  try { const detail = await action(); result.checks.push({ name, status: 'PASS', database: config.database, at: new Date().toISOString(), detail }); console.log(`PASS ${name}`); }
  catch (error) { result.checks.push({ name, status: 'FAIL', database: config.database, at: new Date().toISOString(), error: error.stack }); throw error; }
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


// ── INSPECTION-V2H-H2C scenarios ────────────────────────────────────────────
const m7Closure = async (dossier) => one("SELECT c.* FROM phase_closure_circuits c JOIN phases p ON p.id = c.phase_id WHERE p.request_id = $1 AND p.phase_code = 'M7' AND c.status <> 'cancelled'", [dossier.request]);
const statusOf = async (dossier) => one("SELECT p.status AS phase, p.closed_at, r.status AS request, c.status AS certificate FROM phases p JOIN requests r ON r.id = p.request_id LEFT JOIN certificates c ON c.request_id = r.id WHERE p.request_id = $1 AND p.phase_code = 'M7'", [dossier.request]);
const LABELS = {
  responsible_manager_acceptance: 'Courrier d’acceptation du Dirigeant responsable',
  maintenance_manager_acceptance: 'Courrier d’acceptation du Responsable entretien',
  sms_manager_acceptance: 'Courrier d’acceptation du Responsable SGS',
  quality_manager_acceptance: 'Courrier d’acceptation du Responsable qualité',
  mpm_acceptance: 'Courrier d’acceptation du MPM',
  quality_manual_acceptance: 'Courrier d’acceptation du Manuel Qualité',
  quality_manual_approval: 'Courrier d’approbation du Manuel Qualité',
  capability_list_approval: 'Courrier d’approbation de la liste des capacités',
};
const ALWAYS = Object.keys(LABELS).slice(0, 5);
const QM = ['quality_manual_acceptance', 'quality_manual_approval'];
const QM_QUESTION = 'Le Manuel Qualité est-il intégré au MPM ?';
const CAP_QUESTION = 'La liste des capacités est-elle intégrée au MPM ?';
const CLOSURE_CARD = 'Courrier de clôture de la phase de délivrance';

async function apiOk(page, url, body, method) {
  const response = await http(page, url, body, method);
  assert.ok(response.status >= 200 && response.status < 300, `${method ?? 'POST'} ${url}: ${response.status} ${JSON.stringify(response.data)}`);
  return response.data;
}
async function upload(page, file) { return (await uploadViaApi(page, file)).data.uploadAssetId; }
const text = page => page.evaluate(() => document.body.innerText);
async function scopeText(page, tag, label) {
  return page.evaluate((tag, label) => Array.from(document.querySelectorAll(tag)).find(element => element.getAttribute('aria-label') === label)?.innerText ?? null, tag, label);
}
async function clickScoped(page, tag, label, buttonText) {
  await page.waitForFunction((tag, label, buttonText) => {
    const scope = Array.from(document.querySelectorAll(tag)).find(element => element.getAttribute('aria-label') === label);
    return !!scope && Array.from(scope.querySelectorAll('button')).some(element => element.textContent.trim() === buttonText && !element.disabled);
  }, { timeout: 20000 }, tag, label, buttonText);
  await page.evaluate((tag, label, buttonText) => {
    const scope = Array.from(document.querySelectorAll(tag)).find(element => element.getAttribute('aria-label') === label);
    Array.from(scope.querySelectorAll('button')).find(element => element.textContent.trim() === buttonText && !element.disabled).click();
  }, tag, label, buttonText);
}
const sendM7ViaInbox = async (page, circuitId) => {
  await go(page, inboxUrl(circuitId)); await visible(page, 'Courrier de clôture - Phase de délivrance'); await click(page, 'Ouvrir / imprimer');
  const response = page.waitForResponse(item => item.url().includes('/confirm-printed-for-signature') && item.request().method() === 'POST');
  await click(page, 'Envoyer au circuit DG'); return (await response).status();
};
const returnM7ViaInbox = async (page, circuitId, file) => {
  await go(page, inboxUrl(circuitId)); await click(page, 'Enregistrer le retour signé');
  await page.waitForSelector('input[type="file"]');
  assert.equal(await page.$eval('input[type="file"]', element => element.getAttribute('accept')), '.pdf');
  await (await page.$('input[type="file"]')).uploadFile(file);
  const response = page.waitForResponse(item => item.url().includes('/return-signed') && item.request().method() === 'POST');
  await click(page, 'Enregistrer le retour'); return (await response).status();
};

/** M6 closed through FB-24; M7 opened; invoice (Finance), proof (Portal),
 *  validation (Finance), certificate generated / printed / signed / archived. */
async function prepareCertificate(dossier, owner, pdfs) {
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
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/fields`, { approvalReferenceNumber: `H2C-${dossier.reference}`, scopeDetails: { aeronefs: nil, moteurs: nil, composants: nil, specialisee: nil } }, 'PATCH');
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/generate`, {});
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/printed`, {});
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/signed`, { uploadAssetId: await upload(pages.dn, pdfs.certificate_signed) });
  await apiOk(pages.dn, `/api/certificates/${certificate.id}/archived`, {});
  return { m7: m7.id, certificate: certificate.id };
}

/** « Le … est-il intégré au MPM ? » answered in the Approbation documentaire card. */
async function decide(page, question, integrated, reason) {
  await page.waitForFunction(question => Array.from(document.querySelectorAll('fieldset legend')).some(legend => legend.textContent.trim() === question), { timeout: 20000 }, question);
  const radios = await page.evaluate(question => {
    const fieldset = Array.from(document.querySelectorAll('fieldset')).find(element => element.querySelector('legend')?.textContent.trim() === question);
    return fieldset.querySelectorAll('input[type=radio]').length;
  }, question);
  assert.equal(radios, 2, `one Oui/Non decision for ${question}`);
  await page.evaluate((question, answer) => {
    const fieldset = Array.from(document.querySelectorAll('fieldset')).find(element => element.querySelector('legend')?.textContent.trim() === question);
    Array.from(fieldset.querySelectorAll('label')).find(label => label.textContent.trim() === answer).querySelector('input').click();
  }, question, integrated ? 'Oui' : 'Non');
  if (integrated) {
    const reasonSelector = await page.evaluate(question => {
      const fieldset = Array.from(document.querySelectorAll('fieldset')).find(element => element.querySelector('legend')?.textContent.trim() === question);
      return `#${CSS.escape(fieldset.querySelector('textarea').id)}`;
    }, question);
    await field(page, reasonSelector, reason);
  }
  const response = page.waitForResponse(item => item.url().includes('/deliverables/applicability/') && item.request().method() === 'PATCH');
  await page.waitForFunction(question => {
    const fieldset = Array.from(document.querySelectorAll('fieldset')).find(element => element.querySelector('legend')?.textContent.trim() === question);
    return Array.from(fieldset.querySelectorAll('button')).some(button => button.textContent.trim() === 'Enregistrer la décision' && !button.disabled);
  }, { timeout: 20000 }, question);
  await page.evaluate(question => {
    const fieldset = Array.from(document.querySelectorAll('fieldset')).find(element => element.querySelector('legend')?.textContent.trim() === question);
    Array.from(fieldset.querySelectorAll('button')).find(button => button.textContent.trim() === 'Enregistrer la décision').click();
  }, question);
  assert.equal((await response).status(), 200);
}
async function uploadLetter(page, type, file) {
  const selector = `input[aria-label="Déposer le courrier - ${LABELS[type]}"]`;
  await page.waitForSelector(selector, { timeout: 20000 });
  await uploadInput(page, selector, file, `/deliverables/${type}/document`);
  await page.waitForFunction(label => Array.from(document.querySelectorAll('li')).find(li => li.getAttribute('aria-label') === label)?.innerText.includes('Document déposé'), { timeout: 20000 }, LABELS[type]);
}
async function finalizeLetter(page, type) {
  await clickScoped(page, 'li', LABELS[type], 'Valider et retourner au postulant');
  await visible(page, 'Ce courrier sera considéré comme définitif et sera mis à disposition du postulant. Il ne pourra plus être remplacé.');
  const response = page.waitForResponse(item => item.url().includes(`/deliverables/${type}/finalize`) && item.request().method() === 'POST');
  await click(page, 'Confirmer et retourner'); assert.equal((await response).status(), 200);
  await page.waitForFunction(label => Array.from(document.querySelectorAll('li')).find(li => li.getAttribute('aria-label') === label)?.innerText.includes('Retourné au postulant'), { timeout: 20000 }, LABELS[type]);
}
/** The Approbation documentaire card, driven as the DN agent. */
async function lettersViaUi(dossier, pdfs, { qmIntegrated, capIntegrated, leaveUnfinalized = [] }) {
  const page = pages.dn; await go(page, deliveryUrl(dossier)); await visible(page, 'Approbation documentaire');
  await decide(page, QM_QUESTION, qmIntegrated, 'Manuel Qualité intégré au MPM (test)');
  await decide(page, CAP_QUESTION, capIntegrated, 'Liste des capacités intégrée au MPM (test)');
  const required = [...ALWAYS, ...(qmIntegrated ? [] : QM), ...(capIntegrated ? [] : ['capability_list_approval'])];
  for (const type of Object.keys(LABELS).filter(type => !required.includes(type))) {
    const row = await scopeText(page, 'li', LABELS[type]);
    assert.match(row, /Non applicable/, `${type} not applicable`);
    assert.equal(await page.$(`input[aria-label$="${LABELS[type]}"]`), null, `${type}: no upload`);
  }
  for (const type of required) {
    await uploadLetter(page, type, pdfs.letter);
    if (!leaveUnfinalized.includes(type)) await finalizeLetter(page, type);
  }
  return required;
}
async function portalLetters(owner, dossier) {
  await go(owner, portalUrl(dossier));
  await visible(owner, 'Documents d’acceptation et d’approbation');
  return owner.evaluate(() => Array.from(document.querySelectorAll('#documents-delivrance li[aria-label]')).map(li => li.getAttribute('aria-label')));
}
async function closureCard(page) { return scopeText(page, 'section', CLOSURE_CARD); }

try {
  const owners = {};
  let foreign;
  // Fresh sessions for every scenario: on this machine a Chrome tab idle
  // through a long scenario can lose its frame (infrastructure, not product).
  // Only the sessions a scenario uses (memory-constrained machine).
  const M7_FLOW = ['memberA', 'dn', 'supervisor', 'finance', 'reception', 'assistantDg'];
  const NEEDS = { F: ['dn', 'finance', 'r3', 'reception'], G: ['dn'] };
  freshSessions = async (letter) => {
    for (const context of contexts.splice(0)) await context.close().catch(() => undefined);
    for (const key of NEEDS[letter] ?? M7_FLOW) await session('admin', key, key);
    if (['A', 'B', 'C', 'D', 'E'].includes(letter)) owners[letter] = await session('portal', config.dossiers[letter].applicantEmail, `owner${letter}`);
    if (letter === 'F') foreign = await session('portal', config.foreignEmail, 'foreign');
  };
  const pdfs = {};
  for (const name of ['supervision', 'prepared', 'signed', 'courrier', 'dg-signed', 'invoice', 'proof', 'certificate-signed', 'letter', 'closure', 'closure-dg-signed']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION H2C TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }

  await check('A - full modern M7 in the UI: letters, DN closure courrier, Reception send, Assistant DG return, M7 open, invitation, handover, dossier completed', async () => {
    const A = config.dossiers.A;
    const { certificate } = await prepareCertificate(A, owners.A, pdfs);
    const required = await lettersViaUi(A, pdfs, { qmIntegrated: false, capIntegrated: false });
    assert.equal(required.length, 8);
    await pages.dn.screenshot({ path: path.join(output, 'A-dn-letters-returned.png'), fullPage: true });
    const portal = await portalLetters(owners.A, A);
    assert.deepEqual(portal, Object.values(LABELS));
    await owners.A.screenshot({ path: path.join(output, 'A-portal-letters.png'), fullPage: true });
    // Invitation gated before the trusted closure.
    assert.match(await scopeText(pages.dn, 'section', 'Invitation au retrait'), /L’invitation au retrait sera disponible après réception du courrier de clôture signé\./);
    await absent(pages.dn, /^Inviter le postulant/);
    // Deposit by the DN supervisor in the closure card.
    await go(pages.supervisor, deliveryUrl(A)); await visible(pages.supervisor, 'Prêt pour le courrier de clôture');
    assert.match(await closureCard(pages.supervisor), /signé par la DN et préparé hors AIDN/);
    await (await pages.supervisor.$('#phase-closure-file')).uploadFile(pdfs.closure);
    assert.equal(await clickAndWait(pages.supervisor, 'Déposer le courrier de clôture', '/phase-closures/phases/'), 201);
    await visible(pages.supervisor, 'Courrier déposé');
    const circuit = await m7Closure(A);
    assert.equal(await sendM7ViaInbox(pages.reception, circuit.id), 200);
    await pages.reception.screenshot({ path: path.join(output, 'A-inbox-m7-send.png'), fullPage: true });
    await go(pages.dn, deliveryUrl(A)); await visible(pages.dn, 'En signature DG');
    assert.equal(await returnM7ViaInbox(pages.assistantDg, circuit.id, pdfs.closure_dg_signed), 200);
    await go(pages.assistantDg, inboxUrl(circuit.id)); await visible(pages.assistantDg, 'Courrier de clôture signé enregistré');
    const pane = await pages.assistantDg.evaluate(() => document.querySelector('article')?.innerText ?? '');
    assert.match(pane, /Courrier de clôture - Phase de délivrance/);
    assert.doesNotMatch(pane, /Phase clôturée|la phase est clôturée/);
    const afterReturn = await statusOf(A);
    assert.deepEqual([afterReturn.phase, afterReturn.closed_at, afterReturn.request, afterReturn.certificate], ['open', null, 'in_progress', 'archived']);
    await go(owners.A, portalUrl(A)); await visible(owners.A, 'Courrier de clôture signé');
    assert.doesNotMatch(await text(owners.A), /Télécharger le certificat|circuit DG/);
    await go(pages.dn, deliveryUrl(A)); await visible(pages.dn, 'Courrier signé reçu');
    assert.match(await closureCard(pages.dn), /La phase reste ouverte jusqu’à la remise physique du certificat\./);
    assert.doesNotMatch(await closureCard(pages.dn), /Phase clôturée/);
    await pages.dn.screenshot({ path: path.join(output, 'A-dn-signed-return.png'), fullPage: true });
    assert.equal(await clickAndWait(pages.dn, 'Inviter le postulant à retirer le certificat', '/notify'), 200);
    await visible(pages.dn, 'Postulant invité au retrait');
    await go(owners.A, portalUrl(A)); await visible(owners.A, 'Certificat prêt au retrait');
    assert.equal(await clickAndWait(pages.dn, 'Enregistrer la remise du certificat', '/collected'), 200);
    await visible(pages.dn, 'Dossier terminé');
    const done = await statusOf(A);
    assert.deepEqual([done.phase, done.request, done.certificate], ['closed', 'completed', 'collected']);
    await go(pages.dn, deliveryUrl(A)); await visible(pages.dn, 'Phase de délivrance clôturée');
    await pages.dn.screenshot({ path: path.join(output, 'A-dn-completed.png'), fullPage: true });
    await go(owners.A, portalUrl(A)); await visible(owners.A, 'Certificat retiré le');
    assert.doesNotMatch(await text(owners.A), /Télécharger le certificat/);
    await owners.A.evaluate(() => document.querySelectorAll('details').forEach(element => { element.open = true; }));
    await owners.A.waitForSelector('#documents-delivrance', { timeout: 20000 });
    assert.doesNotMatch(await text(owners.A), /Télécharger le certificat/);
    const downloads = await owners.A.evaluate(() => Array.from(document.querySelectorAll('#documents-delivrance button')).filter(button => button.textContent.trim() === 'Télécharger').length);
    assert.equal(downloads, 9, '8 letters + the signed closure courrier');
    await owners.A.screenshot({ path: path.join(output, 'A-portal-collected.png'), fullPage: true });
    const bundle = await http(owners.A, `/api/certificates/by-request/${A.request}`);
    assert.deepEqual(Object.keys(bundle.data.certificate).sort(), ['collectedAt', 'notifiedAt', 'status']);
    const labels = await one("SELECT count(*) FILTER (WHERE action='CERTIFICATE_STATUS_CHANGED' AND details->>'status'='notified')::int notified, count(*) FILTER (WHERE action='PHASE_CLOSED')::int closed FROM audit_logs WHERE request_id=$1 AND module='M7'", [A.request]);
    assert.deepEqual(labels, { notified: 1, closed: 1 });
    return { certificate, circuit: circuit.id, afterReturn, done, portal };
  });

  await check('B - Quality Manual integrated: both QM letters not applicable, closure available, applicant never sees them', async () => {
    const B = config.dossiers.B;
    await prepareCertificate(B, owners.B, pdfs);
    const required = await lettersViaUi(B, pdfs, { qmIntegrated: true, capIntegrated: false });
    assert.equal(required.length, 6);
    assert.match(await scopeText(pages.dn, 'li', LABELS.quality_manual_acceptance), /Non applicable/);
    assert.match(await scopeText(pages.dn, 'li', LABELS.quality_manual_approval), /Non applicable/);
    assert.match(await text(pages.dn), /Motif enregistré : Manuel Qualité intégré au MPM \(test\)/);
    await go(pages.supervisor, deliveryUrl(B)); await visible(pages.supervisor, 'Prêt pour le courrier de clôture');
    const portal = await portalLetters(owners.B, B);
    assert.equal(portal.length, 6);
    assert.doesNotMatch(await text(owners.B), /Manuel Qualité|Non applicable|Motif/);
    return { portal };
  });

  await check('C - Quality Manual separate: both letters required; one missing blocks the closure, both finalized make it available', async () => {
    const C = config.dossiers.C;
    await prepareCertificate(C, owners.C, pdfs);
    const required = await lettersViaUi(C, pdfs, { qmIntegrated: false, capIntegrated: true, leaveUnfinalized: ['quality_manual_approval'] });
    assert.ok(required.includes('quality_manual_acceptance') && required.includes('quality_manual_approval'));
    await go(pages.supervisor, deliveryUrl(C)); await visible(pages.supervisor, 'Le courrier de clôture ne peut pas encore être engagé.');
    assert.match(await closureCard(pages.supervisor), /Des courriers d’acceptation ou d’approbation restent à finaliser/);
    assert.doesNotMatch(await closureCard(pages.supervisor), /M7_/);
    await absent(pages.supervisor, /^Déposer le courrier de clôture$/);
    await finalizeLetter(pages.dn, 'quality_manual_approval');
    await go(pages.supervisor, deliveryUrl(C)); await visible(pages.supervisor, 'Prêt pour le courrier de clôture');
    return { required };
  });

  await check('D - capability list integrated: its approval letter is not required and never reaches the applicant', async () => {
    const D = config.dossiers.D;
    await prepareCertificate(D, owners.D, pdfs);
    await lettersViaUi(D, pdfs, { qmIntegrated: false, capIntegrated: true });
    assert.match(await scopeText(pages.dn, 'li', LABELS.capability_list_approval), /Non applicable/);
    await go(pages.supervisor, deliveryUrl(D)); await visible(pages.supervisor, 'Prêt pour le courrier de clôture');
    const portal = await portalLetters(owners.D, D);
    assert.equal(portal.length, 7);
    assert.ok(!portal.includes(LABELS.capability_list_approval));
    return { portal };
  });

  await check('E - one required letter left unfinalized: safe blocker shown, no deposit action, deposit refused, no circuit', async () => {
    const E = config.dossiers.E;
    const { m7 } = await prepareCertificate(E, owners.E, pdfs);
    await lettersViaUi(E, pdfs, { qmIntegrated: true, capIntegrated: true, leaveUnfinalized: ['mpm_acceptance'] });
    await go(pages.supervisor, deliveryUrl(E)); await visible(pages.supervisor, 'Le courrier de clôture ne peut pas encore être engagé.');
    assert.match(await closureCard(pages.supervisor), /Des courriers d’acceptation ou d’approbation restent à finaliser/);
    await absent(pages.supervisor, /^Déposer le courrier de clôture$/);
    const refused = await http(pages.supervisor, `/api/phase-closures/phases/${m7}`, { uploadAssetId: await upload(pages.supervisor, pdfs.closure) });
    assert.deepEqual([refused.status, refused.data.code], [409, 'M7_DELIVERABLE_NOT_FINALIZED']);
    assert.equal(await m7Closure(E), undefined);
    const portal = await portalLetters(owners.E, E);
    assert.ok(!portal.includes(LABELS.mpm_acceptance), 'the unfinalized letter is not published');
    return { status: refused.status, code: refused.data.code, portal };
  });

  await check('F - access boundaries: Finance payment only, CI no M7 documents, Reception the closure courrier task only, foreign applicant nothing', async () => {
    const A = config.dossiers.A;
    const letter = await one("SELECT v.file_url FROM m7_document_deliverables d JOIN document_versions v ON v.id = d.current_document_version_id WHERE d.request_id=$1 AND d.deliverable_type='mpm_acceptance'", [A.request]);
    const circuit = await one("SELECT c.id FROM phase_closure_circuits c JOIN phases p ON p.id=c.phase_id WHERE p.request_id=$1 AND p.phase_code='M7' AND c.status='signed_returned'", [A.request]);
    const closureState = await apiOk(pages.dn, `/api/phase-closures/phases/${(await m7Of(A)).id}`);
    assert.equal(closureState.closure.id, circuit.id);
    const signed = { file_url: closureState.closure.signedDocumentUrl };
    assert.ok(signed.file_url);
    const certificateDocument = (await certificateOf(A)).signed_file_url;
    // File refusals answer 404 (authorizeFile: an unreadable file is not revealed); the DN control proves the addresses are real.
    const access = {
      dnControl: {
        letter: (await http(pages.dn, letter.file_url)).status,
        closure: (await http(pages.dn, signed.file_url)).status,
        certificate: (await http(pages.dn, certificateDocument)).status,
      },
    };
    assert.deepEqual(access.dnControl, { letter: 200, closure: 200, certificate: 200 });
    // Finance: the payment view only.
    await go(pages.finance, deliveryUrl(A)); await visible(pages.finance, 'Paiement - Délivrance');
    assert.doesNotMatch(await text(pages.finance), /Approbation documentaire|Courrier de clôture|Invitation au retrait|Remise du certificat/);
    access.finance = {
      deliverables: (await http(pages.finance, `/api/certificates/requests/${A.request}/deliverables`)).status,
      letter: (await http(pages.finance, letter.file_url)).status,
      closure: (await http(pages.finance, signed.file_url)).status,
      certificate: (await http(pages.finance, certificateDocument)).status,
    };
    assert.deepEqual(access.finance, { deliverables: 403, letter: 404, closure: 404, certificate: 404 });
    // Cellule Inspection (r3): no M7 content.
    await go(pages.r3, deliveryUrl(A));
    assert.doesNotMatch(await text(pages.r3), /Approbation documentaire|Courrier de clôture de la phase de délivrance/);
    access.ci = {
      deliverables: (await http(pages.r3, `/api/certificates/requests/${A.request}/deliverables`)).status,
      letter: (await http(pages.r3, letter.file_url)).status,
      closure: (await http(pages.r3, signed.file_url)).status,
      certificate: (await http(pages.r3, certificateDocument)).status,
    };
    assert.deepEqual(access.ci, { deliverables: 403, letter: 404, closure: 404, certificate: 404 });
    // Reception: the closure courrier task in Courriers, nothing else of M7.
    await go(pages.reception, inboxUrl(circuit.id)); await visible(pages.reception, 'Courrier de clôture - Phase de délivrance');
    access.reception = {
      deliverables: (await http(pages.reception, `/api/certificates/requests/${A.request}/deliverables`)).status,
      letter: (await http(pages.reception, letter.file_url)).status,
      closure: (await http(pages.reception, signed.file_url)).status,
      certificate: (await http(pages.reception, certificateDocument)).status,
    };
    assert.deepEqual(access.reception, { deliverables: 403, letter: 404, closure: 200, certificate: 404 });
    // Foreign applicant: nothing.
    access.foreign = {
      bundle: (await http(foreign, `/api/certificates/by-request/${A.request}`)).status,
      letter: (await http(foreign, letter.file_url)).status,
      closure: (await http(foreign, signed.file_url)).status,
    };
    assert.deepEqual(access.foreign, { bundle: 404, letter: 404, closure: 404 });
    await go(foreign, portalUrl(A));
    assert.doesNotMatch(await text(foreign), /Documents d’acceptation et d’approbation|Courrier de clôture signé/);
    return access;
  });

  await check('G - grandfathered pre-H2 invitation: historical notices, handover available, no synthetic document, completion', async () => {
    const G = config.dossiers.G;
    await pool.query("UPDATE phases SET status='closed', closed_at=now() WHERE id=$1", [G.phase]);
    const m7 = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M7','open') RETURNING id", [G.request])).id;
    await pool.query("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now())", [m7]);
    await pool.query("INSERT INTO certificates(request_id,reference,certificate_type,status,printed_at,signed_at,archived_at,notified_at) VALUES($1,'CERT-H2C-PRE','agreement','notified',now()-interval '20 days',now()-interval '19 days',now()-interval '18 days',now()-interval '15 days')", [G.request]);
    await go(pages.dn, deliveryUrl(G)); await visible(pages.dn, 'Invitation enregistrée selon le circuit antérieur.');
    assert.match(await closureCard(pages.dn), /aucun courrier de clôture n’est attendu/);
    assert.doesNotMatch(await text(pages.dn), /ne peut pas encore être engagé|restent à finaliser|Certificat non finalisé/);
    await absent(pages.dn, /^(Déposer le courrier|Valider et retourner au postulant|Enregistrer la décision)$/);
    await pages.dn.screenshot({ path: path.join(output, 'G-dn-grandfathered.png'), fullPage: true });
    assert.equal(await clickAndWait(pages.dn, 'Enregistrer la remise du certificat', '/collected'), 200);
    await visible(pages.dn, 'Dossier terminé');
    const done = await statusOf(G);
    assert.deepEqual([done.phase, done.request, done.certificate], ['closed', 'completed', 'collected']);
    const synthetic = await one("SELECT (SELECT count(*) FROM phase_closure_circuits WHERE phase_id=$1)::int circuits, (SELECT count(*) FROM m7_document_deliverables WHERE phase_id=$1)::int letter_rows, (SELECT count(*) FROM m7_document_deliverables WHERE phase_id=$1 AND (current_document_version_id IS NOT NULL OR finalized_at IS NOT NULL OR applicability_decided_at IS NOT NULL))::int letter_documents", [m7]);
    assert.equal(synthetic.circuits, 0); assert.equal(synthetic.letter_documents, 0);
    // A session opened now: an applicant tab idle since startup can lose its frame.
    owners.G = await session('portal', G.applicantEmail, 'ownerG-final');
    await go(owners.G, portalUrl(G)); await visible(owners.G, 'Certificat retiré le');
    await owners.G.evaluate(() => document.querySelectorAll('details').forEach(element => { element.open = true; }));
    await visible(owners.G, 'Statut du certificat');
    assert.doesNotMatch(await text(owners.G), /Documents d’acceptation et d’approbation|Courrier de clôture signé/);
    return synthetic;
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
