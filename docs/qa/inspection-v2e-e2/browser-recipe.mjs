import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const runtime = path.join(root, '.superpowers', 'inspection-e2');
const output = path.join(root, 'docs/qa/inspection-v2e-e2');
const config = JSON.parse(await fs.readFile(path.join(runtime, 'browser-private-config.json'), 'utf8'));
assert.match(config.database, /^inspection_e2_browser_\d+$/);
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
async function go(page, url) { await page.goto(url, { waitUntil: 'networkidle0' }); }
async function visible(page, text) { await page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 20000 }, text); }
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
  await field(page, '[name="reference"]', `E2-FNC-${index + 1}`);
  await field(page, '[name="description"]', `Écart E2 ${index + 1}`);
  await (await page.$('[name="pdf"]')).uploadFile(pdf);
  const response = page.waitForResponse(item => item.url().endsWith(`/phases/${dossier.phase}/fncs`) && item.request().method() === 'POST');
  await click(page, 'Créer la FNC'); assert.equal((await response).status(), 201); await visible(page, `Écart E2 ${index + 1}`);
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

try {
  await session('admin', 'memberA', 'memberA');
  await session('admin', 'memberB', 'memberB');
  await session('admin', 'foreignTeam', 'foreignTeam');
  await session('admin', 'dn', 'dn'); await session('admin', 'r3', 'r3'); await session('admin', 'su', 'su');
  for (const key of ['A', 'B', 'C', 'D']) await session('portal', config.dossiers[key].applicantEmail, `owner${key}`);

  const pdfs = { fncs: [], pacs: [] };
  for (const name of ['supervision','fnc-1','fnc-2','fnc-3','prepared','signed','pac-1','pac-2','pac-3','pac-4']) {
    const page = await browser.newPage(); await page.setContent(`<h1>INSPECTION E2 TEST ONLY</h1><p>${name}</p>`);
    const file = path.join(runtime, `${name}.pdf`); await page.pdf({ path: file }); await page.close(); pdfs[name.replaceAll('-', '_')] = path.resolve(file);
  }
  pdfs.supervision = pdfs.supervision; pdfs.prepared = pdfs.prepared; pdfs.signed = pdfs.signed;
  pdfs.fncs = [pdfs.fnc_1, pdfs.fnc_2, pdfs.fnc_3]; pdfs.pacs = [pdfs.pac_1, pdfs.pac_2, pdfs.pac_3, pdfs.pac_4];

  await check('A - final-team acceptance', async () => {
    const dossier = config.dossiers.A; await complete(dossier, 1, pdfs);
    const frozen = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [dossier.resultPackage]);
    const owner = pages.ownerA; await go(owner, portalUrl(dossier)); await visible(owner, 'PAC requis'); await submitNextPac(owner, pdfs.pacs[0]);
    const member = pages.memberA; await go(member, adminUrl(dossier)); await visible(member, 'PAC soumis'); await review(member, 'FNC 1', 'accepted');
    await go(owner, portalUrl(dossier)); await visible(owner, 'PAC accepté');
    assert.equal(await owner.$$('input[aria-label="PDF du PAC"]').then(rows => rows.length), 0);
    assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1', [dossier.phase]), { status: 'open', closed_at: null });
    assert.equal((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [dossier.request])).count, '0');
    assert.deepEqual(await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [dossier.resultPackage]), frozen);
    await owner.screenshot({ path: path.join(output, 'A-accepted-portal.png'), fullPage: true });
    return { phase: 'open', m7: 0, packageFrozen: true };
  });

  await check('B - revision reason, E1 resubmission, then acceptance', async () => {
    const dossier = config.dossiers.B; await complete(dossier, 1, pdfs);
    const owner = pages.ownerB; await go(owner, portalUrl(dossier)); await submitNextPac(owner, pdfs.pacs[0]);
    const member = pages.memberA; await go(member, adminUrl(dossier)); await review(member, 'FNC 1', 'revision_requested', 'Préciser les délais exacts');
    await go(owner, portalUrl(dossier)); await visible(owner, 'Motif: Préciser les délais exacts'); await submitNextPac(owner, pdfs.pacs[1], 'Nouvelle version du PAC');
    await go(member, adminUrl(dossier)); await visible(member, 'Révision 2'); await review(member, 'FNC 1', 'accepted');
    await go(owner, portalUrl(dossier)); await visible(owner, 'PAC accepté');
    const rows = (await pool.query('SELECT revision_number,review_decision,review_reason,document_version_id FROM inspection_fnc_pac_submissions WHERE fnc_id=(SELECT id FROM inspection_fncs WHERE result_package_id=$1) ORDER BY revision_number', [dossier.resultPackage])).rows;
    assert.deepEqual(rows.map(row => row.review_decision), ['revision_requested', 'accepted']);
    assert.equal(rows[0].review_reason, 'Préciser les délais exacts'); assert.notEqual(rows[0].document_version_id, rows[1].document_version_id);
    await owner.screenshot({ path: path.join(output, 'B-revision-loop.png'), fullPage: true }); return rows;
  });

  await check('C - three independent FNC PAC states', async () => {
    const dossier = config.dossiers.C; await complete(dossier, 3, pdfs);
    const owner = pages.ownerC; await go(owner, portalUrl(dossier));
    for (let index = 0; index < 3; index++) await submitNextPac(owner, pdfs.pacs[index]);
    const member = pages.memberA; await go(member, adminUrl(dossier)); await review(member, 'FNC 1', 'accepted'); await review(member, 'FNC 2', 'revision_requested', 'Compléter la mesure corrective');
    await go(owner, portalUrl(dossier)); await visible(owner, 'Compléter la mesure corrective');
    const states = (await pool.query("SELECT s.review_decision FROM inspection_fncs f JOIN inspection_fnc_pac_submissions s ON s.fnc_id=f.id WHERE f.result_package_id=$1 ORDER BY f.id", [dossier.resultPackage])).rows.map(row => row.review_decision ?? 'submitted');
    assert.deepEqual(states, ['accepted', 'revision_requested', 'submitted']);
    await owner.screenshot({ path: path.join(output, 'C-independent-fncs.png'), fullPage: true }); return states;
  });

  await check('D - nonmembers, SU, foreign-team member and applicant are denied', async () => {
    const dossier = config.dossiers.D; await complete(dossier, 1, pdfs);
    const owner = pages.ownerD; await go(owner, portalUrl(dossier)); await submitNextPac(owner, pdfs.pacs[0]);
    const submission = await one('SELECT s.id FROM inspection_fnc_pac_submissions s JOIN inspection_fncs f ON f.id=s.fnc_id WHERE f.result_package_id=$1', [dossier.resultPackage]);
    const statuses = {};
    for (const identity of ['dn','r3','su','foreignTeam']) statuses[identity] = (await http(pages[identity], `/api/site-inspection/pac-submissions/${submission.id}/review`, { decision: 'accepted' })).status;
    statuses.applicant = (await http(owner, `/api/site-inspection/pac-submissions/${submission.id}/review`, { decision: 'accepted' })).status;
    assert.deepEqual(statuses, { dn: 403, r3: 403, su: 403, foreignTeam: 403, applicant: 401 }); return statuses;
  });

  await check('E - first reviewer wins and the stale session refreshes without replay', async () => {
    const dossier = config.dossiers.D; const memberA = pages.memberA; const memberB = pages.memberB;
    await go(memberA, adminUrl(dossier)); await go(memberB, adminUrl(dossier)); await visible(memberA, 'PAC soumis'); await visible(memberB, 'PAC soumis');
    const submission = await one('SELECT s.id FROM inspection_fnc_pac_submissions s JOIN inspection_fncs f ON f.id=s.fnc_id WHERE f.result_package_id=$1', [dossier.resultPackage]);
    await review(memberA, 'FNC 1', 'accepted');
    let mutationCount = 0;
    const countMutation = request => {
      if (request.method() === 'POST' && request.url().endsWith(`/pac-submissions/${submission.id}/review`)) mutationCount += 1;
    };
    memberB.on('request', countMutation);
    await clickIn(memberB, 'FNC 1', 'Demander une révision');
    await field(memberB, 'textarea[aria-label="Motif de révision du PAC"]', 'Conflit attendu');
    const loser = memberB.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(`/pac-submissions/${submission.id}/review`));
    await click(memberB, 'Envoyer la demande de révision');
    assert.equal((await loser).status(), 409);
    await visible(memberB, 'Cette soumission PAC a déjà été examinée.');
    await visible(memberB, 'PAC accepté');
    await new Promise(resolve => setTimeout(resolve, 250));
    memberB.off('request', countMutation);
    assert.equal(mutationCount, 1, 'the stale UI must never replay the review mutation');
    assert.equal((await one("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_FNC_PAC_REVIEWED' AND entity_id=$1", [submission.id])).count, '1');
    assert.deepEqual(await one('SELECT review_decision,review_reason FROM inspection_fnc_pac_submissions WHERE id=$1', [submission.id]), { review_decision: 'accepted', review_reason: null });
    await memberB.screenshot({ path: path.join(output, 'E-stale-session-accepted.png'), fullPage: true }); return { winner: 'accepted', loser: 409, mutationCount, refreshedWithoutNavigation: true, auditCount: 1 };
  });
} catch (error) { result.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
