import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

/** INSPECTION-V2G-G2 browser acceptance: FB-25 Cellule Inspection read-only
 *  pilotage. The CI actor (`r3`) is a pure r3_agent on no final team. Team,
 *  applicant, Reception and Assistant DG sessions drive the workflow; the CI
 *  session only observes, downloads and is refused. Disposable DB only. */
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-g2');
const output = path.join(root, 'docs/qa/inspection-v2g-g2');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_g2_browser_\d+$/);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const result = { startedAt: new Date().toISOString(), database: config.database, checks: [] };
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 30000, args: ['--no-sandbox'] });
const contexts = [];
const pages = {};
const ADMIN = 'http://127.0.0.1:5283';
const FORBIDDEN = /Marquer comme|Enregistrer|Créer|Modifier|Accepter|Demander une révision|Annuler la tentative|Déposer|Envoyer au|Ouvrir M7|Téléverser|Remplacer|Ajouter|Importer|Scanner/;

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
async function review(page, articleLabel, decision, reason) {
  const open = decision === 'accepted' ? 'Accepter le PAC' : 'Demander une révision';
  const confirm = decision === 'accepted' ? 'Confirmer l’acceptation' : 'Envoyer la demande de révision';
  await clickIn(page, articleLabel, open);
  if (reason) await field(page, 'textarea[aria-label="Motif de révision du PAC"]', reason);
  const response = page.waitForResponse(item => item.url().includes('/pac-submissions/') && item.url().endsWith('/review') && item.request().method() === 'POST');
  await click(page, confirm); assert.equal((await response).status(), 200);
}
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
const assetOfVersion = async versionId => (await one('SELECT ua.id FROM document_versions d JOIN upload_assets ua ON ua.file_url=d.file_url WHERE d.id=$1', [versionId])).id;
async function assetsOf(dossier, ownerType) {
  const owners = {
    inspection_supervision_report: 'SELECT id FROM inspection_result_packages WHERE phase_id=$2',
    inspection_closure_meeting_cr: 'SELECT id FROM inspection_result_packages WHERE phase_id=$2',
    inspection_closure_meeting_cr_signed: 'SELECT id FROM inspection_result_packages WHERE phase_id=$2',
    inspection_fnc: 'SELECT f.id FROM inspection_fncs f JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id=$2',
    inspection_fnc_pac: 'SELECT s.id FROM inspection_fnc_pac_submissions s JOIN inspection_fncs f ON f.id=s.fnc_id JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id=$2',
  };
  return (await pool.query(`SELECT a.id FROM upload_assets a JOIN document_versions v ON v.file_url=a.file_url WHERE v.owner_type=$1 AND a.linked_owner_type=$1 AND v.is_current AND a.linked_owner_id IN (${owners[ownerType]}) ORDER BY a.id`, [ownerType, dossier.phase])).rows.map(row => row.id);
}
async function ciRead(assetId) {
  const direct = await http(pages.ci, `/api/files/${assetId}`);
  const grant = await http(pages.ci, `/api/files/${assetId}/access`, {});
  return { direct: direct.status, grant: grant.status };
}
async function ciPane(dossier, tab, text) {
  await go(pages.ci, pilotUrl(dossier, tab));
  await pages.ci.waitForFunction((label, text) => {
    const pane = Array.from(document.querySelectorAll('article')).find(element => element.getAttribute('aria-label') === label);
    return !!pane && pane.innerText.includes(text);
  }, { timeout: 20000 }, `Suivi du dossier ${dossier.reference}`, text);
  await readOnly(pages.ci);
}
async function ciDossier(dossier, ...texts) {
  await go(pages.ci, adminUrl(dossier));
  await pages.ci.waitForSelector('[data-audience="oversight"]', { timeout: 20000 });
  for (const text of texts) await visible(pages.ci, text);
  await readOnly(pages.ci);
}

try {
  for (const key of ['memberA', 'su', 'reception', 'assistantDg']) await session('admin', key, key);
  await session('admin', 'r3', 'ci');
  for (const key of ['A', 'B', 'C', 'D', 'E']) await session('portal', config.dossiers[key].applicantEmail, `owner${key}`);
  const pdfs = {};
  for (const name of ['plan', 'supervision', 'fnc-1', 'fnc-2', 'fnc-3', 'prepared', 'signed', 'pac-1', 'pac-2', 'pac-3', 'pac-2b', 'courrier-1', 'courrier-2', 'dg-signed', 'invoice', 'proof', 'legacy-closure', 'ci-attempt']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION G2 TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }
  pdfs.fncs = [pdfs.fnc_1, pdfs.fnc_2, pdfs.fnc_3];

  // Fixture: dossier A's audit plan gets a real, linked PDF (disposable DB).
  const planAsset = (await uploadViaApi(pages.memberA, pdfs.plan)).data.uploadAssetId;
  const plan = await one('SELECT id, document_version_id FROM inspection_audit_plans WHERE id=$1', [config.dossiers.A.plan]);
  await pool.query('UPDATE document_versions SET file_url=$1 WHERE id=$2', [`/api/files/${planAsset}`, plan.document_version_id]);
  await pool.query("UPDATE upload_assets SET linked_owner_type='inspection_audit_plan', linked_owner_id=$1 WHERE id=$2", [plan.id, planAsset]);

  await check('A - active inspection: CI lands on « Pilotage des inspections », opens the managed dossier read-only', async () => {
    const dossier = config.dossiers.A; await complete(dossier, 1, pdfs);
    await go(pages.ownerA, portalUrl(dossier)); await submitNextPac(pages.ownerA, pdfs.pac_1);
    await go(pages.ci, `${ADMIN}/`);
    await pages.ci.waitForFunction(() => location.pathname === '/mes-inspections', { timeout: 20000 });
    await visible(pages.ci, 'Pilotage des inspections');
    const nav = await pages.ci.evaluate(() => Array.from(document.querySelectorAll('nav a')).map(link => link.textContent.trim()));
    assert.ok(nav.includes('Inspections')); assert.ok(!nav.includes('Mes inspections'));
    await ciPane(dossier, 'pacInProgress', 'PAC en cours');
    await pages.ci.screenshot({ path: path.join(output, 'A-ci-pilotage-list.png'), fullPage: true });
    await ciDossier(dossier, 'Plan d’audit', 'Visite / inspection', 'Résultat d’inspection', 'Rapport de supervision', 'Non-conformités et PAC', 'Équipe en charge du dossier', 'TEST ONLY memberA', 'Historique M6');
    await pages.ci.screenshot({ path: path.join(output, 'A-ci-dossier-read-only.png'), fullPage: true });
    return { nav, stage: 'pac_in_progress' };
  });

  await check('B - PAC progress: 3 FNC, 1 accepted / 1 revision / 1 awaiting review, read-only', async () => {
    const dossier = config.dossiers.B; await complete(dossier, 3, pdfs);
    await go(pages.ownerB, portalUrl(dossier));
    for (const file of [pdfs.pac_1, pdfs.pac_2, pdfs.pac_3]) await submitNextPac(pages.ownerB, file);
    await go(pages.memberA, adminUrl(dossier));
    await review(pages.memberA, 'FNC 1', 'accepted');
    await review(pages.memberA, 'FNC 2', 'revision_requested', 'Préciser le délai G2');
    await ciPane(dossier, 'pacInProgress', 'PAC acceptés : 1 / 3');
    await visible(pages.ci, '1 en révision'); await visible(pages.ci, '1 en attente de validation');
    await ciDossier(dossier, 'Révision demandée', 'Motif : Préciser le délai G2', 'En attente de validation', 'Accepté le');
    const body = await pages.ci.evaluate(() => document.body.innerText);
    assert.ok(!body.includes('TEST ONLY memberA ·') || !/examiné par/i.test(body), 'no reviewer identity');
    assert.ok(!/Accepter le PAC|Demander une révision/.test(body));
    await pages.ci.screenshot({ path: path.join(output, 'B-ci-pac-progress.png'), fullPage: true });
    return { pac: '1/3' };
  });

  const files = {};
  await check('C - closure lifecycle seen read-only: ready, deposited, in DG signature, closed with signed courrier, M7 badge', async () => {
    const dossier = config.dossiers.C; await complete(dossier, 0, pdfs);
    await ciPane(dossier, 'readyForClosure', 'Prêt pour clôture');
    await depositViaUi(pages.memberA, dossier, pdfs.courrier_1);
    const attempt = await activeAttempt(dossier);
    files.officialActive = await assetOfVersion(attempt.official_document_version_id);
    await ciPane(dossier, 'closureCircuit', 'Courrier déposé');
    files.officialWhileActive = await ciRead(files.officialActive);
    assert.equal(await sendViaInbox(pages.reception, attempt.closure_circuit_id), 200);
    await ciPane(dossier, 'closureCircuit', 'En signature DG');
    assert.equal(await returnViaInbox(pages.assistantDg, attempt.closure_circuit_id, pdfs.dg_signed), 200);
    const row = await one('SELECT signed_document_version_id FROM inspection_m6_closures WHERE id=$1', [attempt.id]);
    files.signedCourrier = await assetOfVersion(row.signed_document_version_id);
    await ciPane(dossier, 'closed', 'Phase clôturée');
    await ciDossier(dossier, 'Courrier signé reçu - Phase M6 clôturée', 'Courrier de clôture signé par le DG');
    const opened = await http(pages.su, `/api/certificates/requests/${dossier.request}/start-delivery`, {});
    assert.ok([200, 201].includes(opened.status));
    await ciPane(dossier, 'closed', 'M7 ouverte');
    await pages.ci.screenshot({ path: path.join(output, 'C-ci-closed-m7.png'), fullPage: true });
    return { attempt: attempt.id };
  });

  // Legacy fixtures (disposable DB): an in-flight mission assigned to the CI
  // agent, and a closed legacy M6 with Finance and generic closure files.
  async function legacy(suffix, open, agentId) {
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'DISPOSABLE') RETURNING id", [`TEST G2 LEGACY ${suffix}`])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,$2,$3,'x') RETURNING id", [org, `TEST ONLY legacy ${suffix}`, `g2_legacy_${suffix.toLowerCase()}@example.test`])).id;
    const reference = `G2-LEGACY-${suffix}`;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [reference, applicant, org])).id;
    for (const code of ['M3', 'M4', 'M5']) await pool.query("INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,$2,'closed',now())", [request, code]);
    const phase = (await one(`INSERT INTO phases(request_id,phase_code,status,closed_at) VALUES($1,'M6',$2,$3) RETURNING id`, [request, open ? 'open' : 'closed', open ? null : new Date()])).id;
    const payment = (await one("INSERT INTO payments(phase_id,status,validated_at) VALUES($1,'validated',now()) RETURNING id", [phase])).id;
    const visit = (await one(`INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now() + interval '2 days','TEST ONLY site',$3,'not_required') RETURNING id`, [phase, agentId, open ? 'scheduled' : 'held'])).id;
    if (!open) await pool.query("INSERT INTO site_inspections(phase_id,meeting_id,r3_agent_id,verdict,note) VALUES($1,$2,$3,'compliant','NOTE INTERNE G2')", [phase, visit, agentId]);
    return { reference, request, phase, payment };
  }
  const legacyOpen = await legacy('OPEN', true, config.actors.r3.id); // assigned to the CI agent
  const legacyClosed = await legacy('CLOSED', false, config.actors.dn.id); // another agent's history
  for (const [name, owner, ownerId] of [['invoice', 'payment_invoice', legacyClosed.payment], ['proof', 'payment_proof', legacyClosed.payment], ['legacy_closure', 'phase_closure_document', legacyClosed.phase]]) {
    files[name] = (await uploadViaApi(pages.memberA, pdfs[name])).data.uploadAssetId;
    await pool.query('UPDATE upload_assets SET linked_owner_type=$1, linked_owner_id=$2 WHERE id=$3', [owner, ownerId, files[name]]);
  }
  await pool.query("UPDATE payments SET invoice_file_url=$1, proof_file_url=$2 WHERE id=$3", [`/api/files/${files.invoice}`, `/api/files/${files.proof}`, legacyOpen.payment]);

  await check('D - file access: approved inspection documents open; prepared CR, Finance, generic closure and cancelled-attempt files refused', async () => {
    const A = config.dossiers.A, B = config.dossiers.B, C = config.dossiers.C, D = config.dossiers.D;
    // PAC history: FNC 2 resubmitted after the revision request.
    await go(pages.ownerB, portalUrl(B)); await submitNextPac(pages.ownerB, pdfs.pac_2b, 'Nouvelle version du PAC');
    // Cancelled attempt on D.
    await complete(D, 0, pdfs); await depositViaUi(pages.memberA, D, pdfs.courrier_1);
    const cancelled = await activeAttempt(D); files.cancelledOfficial = await assetOfVersion(cancelled.official_document_version_id);
    await go(pages.memberA, adminUrl(D)); await cancelViaUi(pages.memberA, 'Erreur de version G2');
    const allowed = {
      plan: [planAsset],
      supervision: await assetsOf(A, 'inspection_supervision_report'),
      fnc: await assetsOf(B, 'inspection_fnc'),
      pacCurrentAndHistory: await assetsOf(B, 'inspection_fnc_pac'),
      signedCr: await assetsOf(A, 'inspection_closure_meeting_cr_signed'),
      signedCourrier: [files.signedCourrier],
    };
    assert.equal(allowed.pacCurrentAndHistory.length, 4, 'three PACs plus the FNC 2 history version');
    const reads = {};
    for (const [label, ids] of Object.entries(allowed)) for (const id of ids) {
      reads[`${label}:${id}`] = await ciRead(id);
      assert.deepEqual(reads[`${label}:${id}`], { direct: 200, grant: 200 }, `${label} ${id}`);
    }
    assert.deepEqual(files.officialWhileActive, { direct: 200, grant: 200 }, 'official courrier while active');
    const refused = { preparedCr: (await assetsOf(A, 'inspection_closure_meeting_cr'))[0], invoice: files.invoice, proof: files.proof, genericClosure: files.legacy_closure, cancelledAttempt: files.cancelledOfficial };
    for (const [label, id] of Object.entries(refused)) {
      const read = await ciRead(id); reads[`${label}:${id}`] = read;
      assert.deepEqual(read, { direct: 404, grant: 404 }, `${label} ${id}`);
    }
    // The dossier views never render the refused files.
    await ciDossier(A);
    assert.equal(await pages.ci.evaluate(id => document.body.innerHTML.includes(`/api/files/${id}`), refused.preparedCr), false);
    return reads;
  });

  await check('E - mutation denial: PAC review, FB-24 deposit / cancel, DG send, signed return and M7 open refused for CI; no state change', async () => {
    const B = config.dossiers.B, D = config.dossiers.D, E = config.dossiers.E;
    await complete(E, 0, pdfs); await depositViaUi(pages.memberA, E, pdfs.courrier_2);
    const active = await activeAttempt(E);
    const pacSubmission = (await one("SELECT s.id FROM inspection_fnc_pac_submissions s JOIN inspection_fncs f ON f.id=s.fnc_id JOIN inspection_result_packages p ON p.id=f.result_package_id WHERE p.phase_id=$1 AND s.review_decision IS NULL ORDER BY s.id LIMIT 1", [B.phase])).id;
    const asset = (await uploadViaApi(pages.ci, pdfs.ci_attempt)).data.uploadAssetId;
    const snapshot = async () => one(`SELECT (SELECT count(*) FROM audit_logs)::int audits, (SELECT count(*) FROM inspection_m6_closures)::int closures,
      (SELECT count(*) FROM inspection_m6_closures WHERE cancelled_at IS NOT NULL)::int cancels, (SELECT count(*) FROM inspection_fnc_pac_submissions WHERE review_decision IS NOT NULL)::int reviews,
      (SELECT count(*) FROM phase_closure_circuits WHERE status='in_signature_circuit')::int sent, (SELECT count(*) FROM phases WHERE phase_code='M7')::int m7, (SELECT count(*) FROM phases WHERE status='closed')::int closed`);
    const before = await snapshot();
    const task = encodeURIComponent(`phase_closure:${active.closure_circuit_id}`);
    const attempts = {
      pacReview: await http(pages.ci, `/api/site-inspection/pac-submissions/${pacSubmission}/review`, { decision: 'accepted' }),
      deposit: await http(pages.ci, `/api/site-inspection/requests/${D.request}/m6-closure/courrier`, { uploadAssetId: asset }),
      cancel: await http(pages.ci, `/api/site-inspection/m6-closures/${active.id}/cancel`, { reason: 'CI' }),
      dgSend: await http(pages.ci, `/api/courrier-tasks/${task}/confirm-printed-for-signature`, {}),
      signedReturn: await http(pages.ci, `/api/courrier-tasks/${task}/return-signed`, { uploadAssetId: asset, expectedOfficialDocumentVersionId: active.official_document_version_id }),
      m7Open: await http(pages.ci, `/api/certificates/requests/${D.request}/start-delivery`, {}),
    };
    for (const [name, response] of Object.entries(attempts)) assert.ok([401, 403, 404, 409].includes(response.status), `${name} ${response.status}`);
    assert.deepEqual(await snapshot(), before);
    await ciDossier(E, 'Courrier de clôture M6');
    return Object.fromEntries(Object.entries(attempts).map(([name, response]) => [name, `${response.status} ${response.data?.code ?? ''}`.trim()]));
  });

  await check('Legacy - historical label, existing data only, no Finance links; the assigned legacy action stays in « Mes missions historiques »', async () => {
    await ciPane(legacyClosed, 'all', 'Inspection historique');
    await ciDossier(legacyClosed, 'Inspection historique', 'Avis historique');
    const body = await pages.ci.evaluate(() => document.body.innerText);
    for (const invented of ['Plan d’audit', 'Non-conformités et PAC', 'Courrier de clôture M6', 'NOTE INTERNE']) assert.ok(!body.includes(invented), invented);
    for (const id of [files.invoice, files.proof, files.legacy_closure]) assert.equal(await pages.ci.evaluate(id => document.body.innerHTML.includes(`/api/files/${id}`), id), false);
    // The CI agent's own in-flight legacy mission: old card path, no Finance link.
    await go(pages.ci, adminUrl(legacyOpen)); await visible(pages.ci, 'Avis d’inspection - Inspection sur site');
    for (const id of [files.invoice, files.proof]) assert.equal(await pages.ci.evaluate(id => document.body.innerHTML.includes(`/api/files/${id}`), id), false);
    await go(pages.ci, `${ADMIN}/mes-inspections?vue=missions&tab=all`); await visible(pages.ci, 'Mes inspections'); await visible(pages.ci, legacyOpen.reference);
    await pages.ci.screenshot({ path: path.join(output, 'Legacy-ci-missions.png'), fullPage: true });
    return { legacyClosed: legacyClosed.reference, legacyOpen: legacyOpen.reference };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
