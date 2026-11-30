import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const puppeteer = require('puppeteer');
const config = JSON.parse(await fs.readFile('.superpowers/inspection-d3/browser-private-config.json', 'utf8'));
assert.match(config.database, /^inspection_d3_browser_\d+$/);
assert.equal(new URL(config.databaseUrl).pathname, `/${config.database}`);
const pool = new pg.Pool({ connectionString: config.databaseUrl, options: '-c TimeZone=UTC' });
const one = async (query, values = []) => (await pool.query(query, values)).rows[0];
const output = path.join(root, 'docs/qa/inspection-v2d-d3');
await fs.mkdir(output, { recursive: true });
const result = { startedAt: new Date().toISOString(), database: config.database, viewport: { width: 1440, height: 1200 }, checks: [], dossiers: config.dossiers };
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
async function staffSession(name, key = name) {
  const context = await browser.createBrowserContext(); contexts.push(context);
  const page = await context.newPage(); await page.setViewport(result.viewport); await go(page, 'http://127.0.0.1:5283');
  const login = await http(page, '/api/auth/login', { employeeCode: config.actors[name].code, password: config.password });
  assert.equal(login.status, 200, JSON.stringify(login)); pages[key] = page; return page;
}
async function applicantSession(email, key) {
  const context = await browser.createBrowserContext(); contexts.push(context);
  const page = await context.newPage(); await page.setViewport(result.viewport); await go(page, 'http://127.0.0.1:5284');
  const login = await http(page, '/api/applicant-auth/login', { email, password: config.password });
  assert.equal(login.status, 200, JSON.stringify(login)); pages[key] = page; return page;
}
async function check(name, action) {
  try { const detail = await action(); result.checks.push({ name, status: 'PASS', detail }); console.log(`PASS ${name}`); }
  catch (error) { result.checks.push({ name, status: 'FAIL', error: error.stack }); throw error; }
  finally { await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`); }
}
async function uploadInput(page, selector, file, endpointPart, expectedStatus = 200) {
  const response = page.waitForResponse(value => value.url().includes(endpointPart) && value.request().method() === 'POST');
  await (await page.$(selector)).uploadFile(file);
  const received = await response;
  if (expectedStatus === 200) assert.ok(received.ok(), `${received.status()} ${await received.text()}`);
  else assert.equal(received.status(), expectedStatus, await received.text());
  return received;
}
const adminUrl = dossier => `http://127.0.0.1:5283/demandes/${dossier.request}/demonstration-inspection`;
const portalUrl = dossier => `http://127.0.0.1:5284/dossiers/${dossier.request}`;
async function openAdmin(page, dossier) { await go(page, adminUrl(dossier)); await visible(page, 'Preuves de résultat'); }
async function addFnc(page, dossier, reference, description, pdf) {
  await click(page, 'Ajouter une FNC'); await field(page, '[name="reference"]', reference); await field(page, '[name="description"]', description);
  if (pdf) await (await page.$('[name="pdf"]')).uploadFile(pdf);
  const response = page.waitForResponse(value => value.url().endsWith(`/phases/${dossier.phase}/fncs`) && value.request().method() === 'POST');
  await click(page, 'Créer la FNC'); const received = await response; assert.equal(received.status(), 201, await received.text()); await visible(page, description);
}
async function access(page, address) { return http(page, `${address}/access`, { disposition: 'attachment' }); }

try {
  await staffSession('memberA'); await staffSession('memberB'); await staffSession('memberA', 'memberStale');
  for (const name of ['dn', 'r3', 'su', 'finance']) await staffSession(name);
  for (const suffix of ['A', 'B', 'C']) await applicantSession(config.dossiers[suffix].applicantEmail, `owner${suffix}`);
  await applicantSession(config.foreignEmail, 'foreign');
  const pdfs = {};
  for (const name of ['supervision-a', 'prepared-a', 'signed-a', 'supervision-b', 'fnc-a', 'fnc-b', 'prepared-b', 'signed-b', 'supervision-c', 'fnc-c', 'prepared-c', 'signed-c', 'prepared-d', 'prepared-d-v2', 'signed-d']) {
    const page = await browser.newPage();
    await page.setContent(`<h1>TEST ONLY - INSPECTION D3</h1><p>${name}</p><p>Disposable acceptance evidence.</p>`);
    const file = path.join('.superpowers/inspection-d3', `${name}.pdf`); await page.pdf({ path: file, format: 'A4' }); await page.close(); pdfs[name] = path.resolve(file);
  }

  await check('Scenario A - zero FNC completes, freezes and publishes while M6 stays open', async () => {
    const d = config.dossiers.A; const member = pages.memberA; await openAdmin(member, d);
    await uploadInput(member, 'input[aria-label="PDF du rapport de supervision"]', pdfs['supervision-a'], '/supervision-report');
    await uploadInput(member, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs['prepared-a'], '/closure-meeting-cr/report');
    await go(pages.ownerA, portalUrl(d)); await visible(pages.ownerA, 'CR de réunion de clôture à signer');
    const before = await http(pages.ownerA, `/api/site-inspection/by-request/${d.request}`);
    assert.equal(before.status, 200); assert.ok(before.data.closureMeetingCrToSign); assert.equal(before.data.resultDossier, null);
    assert.equal((await access(pages.ownerA, before.data.closureMeetingCrToSign.fileUrl)).status, 200);
    const supervisionAsset = (await one("SELECT a.id FROM upload_assets a WHERE a.linked_owner_type='inspection_supervision_report' AND a.linked_owner_id=$1", [d.resultPackage])).id;
    assert.ok([403, 404].includes((await http(pages.ownerA, `/api/files/${supervisionAsset}/access`, { disposition: 'attachment' })).status));
    await uploadInput(member, 'input[aria-label="PDF du retour signé du CR de clôture"]', pdfs['signed-a'], '/closure-meeting-cr/signed-report');
    await visible(member, 'Dossier de résultat complet : phase en cours');
    await go(pages.ownerA, portalUrl(d)); await visible(pages.ownerA, 'Résultat de l’inspection'); await visible(pages.ownerA, '0 FNC : Aucune non-conformité relevée');
    const published = await http(pages.ownerA, `/api/site-inspection/by-request/${d.request}`); assert.ok(published.data.resultDossier); assert.equal(published.data.closureMeetingCrToSign, null);
    for (const file of [published.data.resultDossier.supervisionReport, published.data.resultDossier.closureMeetingReport]) assert.equal((await access(pages.ownerA, file.fileUrl)).status, 200);
    const state = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [d.resultPackage]);
    const phase = await one('SELECT status,closed_at FROM phases WHERE id=$1', [d.phase]);
    assert.ok(state.completed_at); assert.equal(state.revision, 3); assert.deepEqual(phase, { status: 'open', closed_at: null });
    assert.equal(Number((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [d.request])).count), 0);
    await screenshot(member, 'A-zero-fnc-admin-complete'); await screenshot(pages.ownerA, 'A-zero-fnc-portal-published');
    return { state, phase, fncCount: 0 };
  });

  await check('Scenario B - two independent FNC PDFs are published separately', async () => {
    const d = config.dossiers.B; const member = pages.memberA; await openAdmin(member, d);
    await uploadInput(member, 'input[aria-label="PDF du rapport de supervision"]', pdfs['supervision-b'], '/supervision-report');
    await addFnc(member, d, 'FNC-A', 'Écart indépendant A', pdfs['fnc-a']); await addFnc(member, d, 'FNC-B', 'Écart indépendant B', pdfs['fnc-b']);
    await uploadInput(member, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs['prepared-b'], '/closure-meeting-cr/report');
    await uploadInput(member, 'input[aria-label="PDF du retour signé du CR de clôture"]', pdfs['signed-b'], '/closure-meeting-cr/signed-report');
    await go(pages.ownerB, portalUrl(d)); await visible(pages.ownerB, 'FNC-A'); await visible(pages.ownerB, 'FNC-B');
    const published = await http(pages.ownerB, `/api/site-inspection/by-request/${d.request}`); assert.equal(published.data.resultDossier.fncs.length, 2);
    const rows = (await pool.query("SELECT f.id,f.document_version_id,v.owner_id,a.id asset_id,a.linked_owner_id,a.storage_key FROM inspection_fncs f JOIN document_versions v ON v.id=f.document_version_id JOIN upload_assets a ON a.file_url=v.file_url WHERE f.result_package_id=$1 ORDER BY f.id", [d.resultPackage])).rows;
    assert.equal(new Set(rows.map(row => row.document_version_id)).size, 2); assert.equal(new Set(rows.map(row => row.asset_id)).size, 2); assert.equal(new Set(rows.map(row => row.owner_id)).size, 2);
    for (const fnc of published.data.resultDossier.fncs) assert.equal((await access(pages.ownerB, fnc.file.fileUrl)).status, 200);
    await screenshot(pages.ownerB, 'B-two-fnc-portal-published'); return rows;
  });

  await check('Scenario C - incomplete FNC blocks publication until its own PDF arrives', async () => {
    const d = config.dossiers.C; const member = pages.memberA; await openAdmin(member, d);
    await uploadInput(member, 'input[aria-label="PDF du rapport de supervision"]', pdfs['supervision-c'], '/supervision-report');
    await addFnc(member, d, 'FNC-C', 'Écart temporairement incomplet', null);
    await uploadInput(member, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs['prepared-c'], '/closure-meeting-cr/report');
    await uploadInput(member, 'input[aria-label="PDF du retour signé du CR de clôture"]', pdfs['signed-c'], '/closure-meeting-cr/signed-report');
    await visible(member, 'PDF individuel manquant : FNC FNC-C');
    assert.equal((await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [d.resultPackage])).completed_at, null);
    await go(pages.ownerC, portalUrl(d)); assert.equal(await pages.ownerC.evaluate(() => document.body.innerText.includes('Résultat de l’inspection')), false);
    await visible(pages.ownerC, 'CR de réunion de clôture à signer'); await screenshot(member, 'C-incomplete-fnc-blocker');
    await go(member, adminUrl(d)); await visible(member, 'PDF individuel manquant');
    const response = member.waitForResponse(value => value.url().includes('/fncs/') && value.url().endsWith('/document') && value.request().method() === 'POST');
    await (await member.$('input[aria-label="PDF de la FNC 1"]')).uploadFile(pdfs['fnc-c']); assert.ok((await response).ok());
    await visible(member, 'Dossier de résultat complet : phase en cours');
    await go(pages.ownerC, portalUrl(d)); await visible(pages.ownerC, 'Résultat de l’inspection'); await visible(pages.ownerC, 'FNC-C');
    await screenshot(pages.ownerC, 'C-complete-after-own-pdf');
    return await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [d.resultPackage]);
  });

  await check('Scenario D - stale prepared replacement loses to signed finalization without retargeting', async () => {
    const d = config.dossiers.D; const member = pages.memberA; await openAdmin(member, d);
    await uploadInput(member, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs['prepared-d'], '/closure-meeting-cr/report');
    const original = await one('SELECT closure_prepared_document_version_id FROM inspection_result_packages WHERE id=$1', [d.resultPackage]);
    await openAdmin(pages.memberStale, d); await openAdmin(pages.memberB, d);
    await uploadInput(pages.memberB, 'input[aria-label="PDF du retour signé du CR de clôture"]', pdfs['signed-d'], '/closure-meeting-cr/signed-report');
    await uploadInput(pages.memberStale, 'input[aria-label="PDF du CR de réunion de clôture validé"]', pdfs['prepared-d-v2'], '/closure-meeting-cr/report', 409);
    await visible(pages.memberStale, 'CR signé retourné et final');
    const current = await one('SELECT revision,closure_prepared_document_version_id,closure_signed_document_version_id FROM inspection_result_packages WHERE id=$1', [d.resultPackage]);
    assert.equal(current.revision, 2); assert.equal(current.closure_prepared_document_version_id, original.closure_prepared_document_version_id); assert.ok(current.closure_signed_document_version_id);
    await screenshot(pages.memberStale, 'D-stale-replacement-conflict'); return current;
  });

  await check('Scenario E - completion freeze and audience boundaries remain enforced', async () => {
    const d = config.dossiers.A; const packageState = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [d.resultPackage]);
    const teamMutation = await http(pages.memberA, `/api/site-inspection/phases/${d.phase}/fncs`, { clientCreationId: randomUUID(), description: 'Frozen', expectedRevision: packageState.revision });
    assert.equal(teamMutation.status, 409); assert.equal(teamMutation.data.code, 'RESULT_EVIDENCE_PACKAGE_COMPLETED');
    const r3Verdict = await http(pages.r3, `/api/site-inspection/phases/${d.phase}/verdict`, { verdict: 'compliant', note: 'legacy' });
    assert.equal(r3Verdict.status, 409); assert.equal(r3Verdict.data.code, 'INSPECTION_LEGACY_VERDICT_NOT_ALLOWED');
    const m7 = await http(pages.dn, `/api/certificates/requests/${d.request}/start-delivery`, {}); assert.equal(m7.status, 409); assert.equal(m7.data.code, 'M6_NOT_CLOSED');
    const ownerBundle = await http(pages.ownerA, `/api/site-inspection/by-request/${d.request}`); const finalFile = ownerBundle.data.resultDossier.closureMeetingReport.fileUrl;
    for (const name of ['r3', 'finance']) {
      const bundle = await http(pages[name], `/api/site-inspection/by-request/${d.request}`); assert.equal(bundle.data.resultEvidence, undefined);
      assert.ok([403, 404].includes((await access(pages[name], finalFile)).status));
    }
    assert.equal((await http(pages.foreign, `/api/site-inspection/by-request/${d.request}`)).status, 404);
    const generic = await pages.su.evaluate(async packageId => {
      const form = new FormData(); form.append('file', new File(['%PDF-1.4\nSU\n%%EOF'], 'su.pdf', { type: 'application/pdf' }));
      const uploaded = await fetch('/api/uploads', { method: 'POST', credentials: 'include', body: form }).then(async response => ({ status: response.status, data: await response.json() }));
      const linked = await fetch('/api/uploads/link', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uploadAssetId: uploaded.data.uploadAssetId, ownerType: 'inspection_closure_meeting_cr', ownerId: packageId }) });
      return { upload: uploaded.status, link: linked.status };
    }, d.resultPackage);
    assert.equal(generic.upload, 201); assert.equal(generic.link, 409);
    const phase = await one('SELECT status,closed_at FROM phases WHERE id=$1', [d.phase]); assert.deepEqual(phase, { status: 'open', closed_at: null });
    assert.equal(Number((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [d.request])).count), 0);
    return { teamMutation, r3Verdict, m7, generic, phase };
  });
} catch (error) {
  result.error = error.stack; console.error(error); process.exitCode = 1;
} finally {
  result.finishedAt = new Date().toISOString(); await fs.writeFile(path.join(output, 'browser-results.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const context of contexts) await context.close().catch(() => undefined); await browser.close(); await pool.end();
}
