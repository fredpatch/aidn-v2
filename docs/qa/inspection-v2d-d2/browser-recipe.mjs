import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const config = JSON.parse(await fs.readFile('.superpowers/inspection-d2/browser-private-config.json', 'utf8'));
assert.match(config.database, /^inspection_d2_browser_\d+$/);
assert.equal(new URL(config.databaseUrl).pathname, `/${config.database}`);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const dossier = config.dossier;
const output = path.join(root, 'docs/qa/inspection-v2d-d2');
await fs.mkdir(output, { recursive: true });
const result = { startedAt: new Date().toISOString(), database: config.database, viewport: { width: 1440, height: 1100 }, checks: [], fixture: dossier };
try {
  const prior = JSON.parse(await fs.readFile(path.join(output, 'browser-results.json'), 'utf8'));
  if (prior.database === config.database) result.checks = prior.checks.filter(check => check.status === 'PASS');
} catch {}
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 30000, args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
result.chrome = await browser.version();
const contexts = [];
const pages = {};
async function http(page, url, body, method = body === undefined ? 'GET' : 'POST') {
  return page.evaluate(async (url, body, method) => {
    const response = await fetch(url, { method, credentials: 'include', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json().catch(() => null) };
  }, url, body, method);
}
async function go(page, url) { await page.goto(url, { waitUntil: 'networkidle0' }); }
async function visible(page, text) { await page.waitForFunction(text => document.body.innerText.includes(text), { timeout: 20000 }, text); }
async function click(page, text) {
  await page.waitForFunction(text => Array.from(document.querySelectorAll('button,a')).some(element => element.textContent.trim() === text && !element.disabled), { timeout: 20000 }, text);
  const handle = await page.evaluateHandle(text => Array.from(document.querySelectorAll('button,a')).find(element => element.textContent.trim() === text && !element.disabled), text);
  await handle.asElement().click();
}
async function field(page, selector, value) {
  await page.waitForSelector(selector);
  await page.$eval(selector, (element, value) => {
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function screenshot(page, name) { await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true }); }
async function session(name, applicant = false) {
  const context = await browser.createBrowserContext(); contexts.push(context);
  const page = await context.newPage(); await page.setViewport(result.viewport);
  await go(page, `http://127.0.0.1:${applicant ? 5184 : 5183}`);
  const login = await http(page, applicant ? '/api/applicant-auth/login' : '/api/auth/login', applicant
    ? { email: dossier.applicantEmail, password: config.password }
    : { employeeCode: config.actors[name].code, password: config.password });
  assert.equal(login.status, 200, JSON.stringify(login)); pages[name] = page; return page;
}
async function check(name, action) {
  if (result.checks.some(check => check.name === name && check.status === 'PASS')) { console.log(`RETAIN PASS ${name}`); return; }
  try { const detail = await action(); result.checks.push({ name, status: 'PASS', detail }); console.log(`PASS ${name}`); }
  catch (error) { result.checks.push({ name, status: 'FAIL', error: error.stack }); throw error; }
  finally { await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`); }
}
async function uploadInput(page, selector, file, endpointPart) {
  const response = page.waitForResponse(value => value.url().includes(endpointPart) && value.request().method() === 'POST');
  await (await page.$(selector)).uploadFile(file);
  const received = await response; assert.ok(received.ok(), `${received.status()} ${await received.text()}`);
}
const appUrl = `http://127.0.0.1:5183/demandes/${dossier.request}/demonstration-inspection`;
try {
  for (const name of ['memberA', 'memberB', 'dn', 'r3', 'su', 'finance']) await session(name);
  await session('owner', true);
  const pdfs = {};
  for (const name of ['supervision', 'fnc-a', 'fnc-b', 'fnc-c']) {
    const page = await browser.newPage();
    await page.setContent(`<h1>TEST ONLY - INSPECTION D2</h1><p>${name}</p><p>Disposable acceptance evidence.</p>`);
    const file = path.join('.superpowers/inspection-d2', `${name}.pdf`); await page.pdf({ path: file, format: 'A4' }); await page.close(); pdfs[name] = path.resolve(file);
  }
  const member = pages.memberA; await go(member, appUrl); await visible(member, 'Preuves de résultat');
  await check('Scenario A - supervision plus zero FNC is ready without completion', async () => {
    await uploadInput(member, 'input[aria-label="PDF du rapport de supervision"]', pdfs.supervision, '/supervision-report');
    await visible(member, 'Prêtes pour le CR de clôture'); await visible(member, 'Aucune FNC déclarée');
    const state = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [dossier.resultPackage]);
    const phase = await one('SELECT status,closed_at FROM phases WHERE id=$1', [dossier.phase]);
    assert.deepEqual(state, { revision: 1, completed_at: null }); assert.deepEqual(phase, { status: 'open', closed_at: null });
    assert.equal(Number((await one('SELECT count(*) FROM inspection_fncs WHERE result_package_id=$1', [dossier.resultPackage])).count), 0);
    await screenshot(member, 'A-zero-fnc-ready'); return { state, phase, fncCount: 0 };
  });
  async function addFnc(reference, description, pdf) {
    await click(member, 'Ajouter une FNC'); await field(member, '[name="reference"]', reference); await field(member, '[name="description"]', description);
    if (pdf) await (await member.$('[name="pdf"]')).uploadFile(pdf);
    const response = member.waitForResponse(value => value.url().endsWith(`/phases/${dossier.phase}/fncs`) && value.request().method() === 'POST');
    await click(member, 'Créer la FNC'); const received = await response; assert.equal(received.status(), 201, await received.text()); await visible(member, description);
  }
  await check('Scenario B - two FNC identities own two independent PDFs', async () => {
    await addFnc('FNC-A', 'Écart indépendant A', pdfs['fnc-a']); await addFnc('FNC-B', 'Écart indépendant B', pdfs['fnc-b']);
    await visible(member, 'Télécharger le PDF FNC 1'); await visible(member, 'Télécharger le PDF FNC 2');
    const rows = (await pool.query("SELECT f.id,f.document_version_id,v.owner_id,a.id asset_id,a.linked_owner_id,a.storage_key FROM inspection_fncs f JOIN document_versions v ON v.id=f.document_version_id JOIN upload_assets a ON a.file_url=v.file_url WHERE f.result_package_id=$1 ORDER BY f.id", [dossier.resultPackage])).rows;
    assert.equal(rows.length, 2); assert.equal(new Set(rows.map(row => row.id)).size, 2); assert.equal(new Set(rows.map(row => row.document_version_id)).size, 2); assert.equal(new Set(rows.map(row => row.asset_id)).size, 2); assert.equal(new Set(rows.map(row => row.storage_key)).size, 2);
    for (const row of rows) { assert.equal(row.owner_id, row.id); assert.equal(row.linked_owner_id, row.id); }
    await screenshot(member, 'B-two-independent-fncs'); return rows;
  });
  await check('Scenario C - exact incomplete blocker disappears after its own PDF', async () => {
    await addFnc('FNC-C', 'Écart temporairement incomplet', null); await visible(member, 'PDF individuel manquant'); await screenshot(member, 'C-incomplete-fnc-blocker');
    const incomplete = await one("SELECT id FROM inspection_fncs WHERE result_package_id=$1 AND business_reference='FNC-C'", [dossier.resultPackage]);
    const response = member.waitForResponse(value => value.url().endsWith(`/fncs/${incomplete.id}/document`) && value.request().method() === 'POST');
    await (await member.$('input[aria-label="PDF de la FNC 3"]')).uploadFile(pdfs['fnc-c']); const received = await response; assert.ok(received.ok(), await received.text());
    await member.waitForFunction(() => !document.body.innerText.includes('PDF individuel manquant')); await visible(member, 'Prêtes pour le CR de clôture');
    const fnc = await one('SELECT id,document_version_id FROM inspection_fncs WHERE id=$1', [incomplete.id]); assert.ok(fnc.document_version_id);
    await screenshot(member, 'C-complete-after-own-pdf'); return fnc;
  });
  await check('Scenario D - audience and mutation authority remain distinct', async () => {
    const packageState = await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [dossier.resultPackage]);
    const attempts = {};
    for (const name of ['dn', 'r3', 'su', 'finance']) {
      const read = await http(pages[name], `/api/site-inspection/by-request/${dossier.request}`);
      const mutation = await http(pages[name], `/api/site-inspection/phases/${dossier.phase}/fncs`, { clientCreationId: randomUUID(), description: `forbidden ${name}`, expectedRevision: packageState.revision });
      assert.equal(mutation.status, 403, `${name} ${JSON.stringify(mutation)}`); assert.equal(mutation.data.code, 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED');
      if (['dn', 'su'].includes(name)) assert.ok(read.data.resultEvidence); else assert.equal(read.data.resultEvidence, undefined);
      attempts[name] = { readHasEvidence: !!read.data.resultEvidence, mutation };
    }
    const applicantRead = await http(pages.owner, `/api/site-inspection/by-request/${dossier.request}`); assert.equal(applicantRead.data.resultEvidence, undefined); attempts.owner = { readHasEvidence: false };
    const asset = (await one("SELECT a.id FROM upload_assets a WHERE a.linked_owner_type='inspection_supervision_report' AND a.linked_owner_id=$1", [dossier.resultPackage])).id;
    for (const name of ['memberA', 'dn', 'su']) assert.equal((await http(pages[name], `/api/files/${asset}/access`, { disposition: 'attachment' })).status, 200);
    for (const name of ['r3', 'finance', 'owner']) assert.ok([403, 404].includes((await http(pages[name], `/api/files/${asset}/access`, { disposition: 'attachment' })).status));
    await go(pages.owner, `http://127.0.0.1:5184/dossiers/${dossier.request}`); assert.equal(await pages.owner.evaluate(() => /Preuves de résultat|FNC-A|Rapport de supervision/.test(document.body.innerText)), false);
    return attempts;
  });
  await check('D2 never completes M6 and never opens M7', async () => {
    const packageState = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [dossier.resultPackage]);
    const phase = await one('SELECT status,closed_at FROM phases WHERE id=$1', [dossier.phase]);
    const m7 = Number((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [dossier.request])).count);
    const verdicts = Number((await one('SELECT count(*) FROM site_inspections WHERE phase_id=$1', [dossier.phase])).count);
    assert.equal(packageState.completed_at, null); assert.deepEqual(phase, { status: 'open', closed_at: null }); assert.equal(m7, 0); assert.equal(verdicts, 0);
    return { packageState, phase, m7, verdicts };
  });
} catch (error) {
  result.error = error.stack; console.error(error); process.exitCode = 1;
} finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
