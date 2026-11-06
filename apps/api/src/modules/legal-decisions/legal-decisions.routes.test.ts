import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
process.env.JWT_SECRET ??= 'legal-route-test';
process.env.JWT_REFRESH_SECRET ??= 'legal-refresh-test';
describe('Legal Decision HTTP boundaries', () => {
  let server: Server, base: string;
  let token: (roles: string[]) => string;
  let closePool: () => Promise<void>;
  before(async () => {
    const [
      { default: express },
      { default: cookies },
      { default: route },
      { default: teams },
      jwt,
      { db },
    ] = await Promise.all([
      import('express'),
      import('cookie-parser'),
      import('./legal-decisions.route.js'),
      import('../dossier-teams/dossier-teams.route.js'),
      import('../../shared/utils/jwt.js'),
      import('../../shared/db/index.js'),
    ]);
    const app = express();
    app.use(express.json(), cookies());
    app.use('/api/legal-decisions', route);
    app.use('/api', teams);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    token = (roles) => jwt.signAccessToken({ kind: 'staff', userId: 1, employeeCode: 'T', roles });
    closePool = () => db.$client.end();
  });
  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await closePool?.();
  });
  const call = (url: string, roles?: string[], method = 'GET', body?: unknown) =>
    fetch(`${base}${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(roles ? { Cookie: `aidn_access=${token(roles)}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  it('requires staff authentication and exposes no HTTP task-opening command', async () => {
    assert.equal((await call('/legal-decisions')).status, 401);
    for (const url of [
      '/legal-decisions',
      '/legal-decisions/requests/1',
      '/requests/1/legal-decision',
      '/legal-decisions/requests/1/open',
    ])
      assert.equal((await call(url, ['SU'], 'POST', {})).status, 404);
  });
  it('only DJ/SU can upload; DN and all unrelated staff are refused', async () => {
    for (const role of ['assistant_dj', 'SU'])
      assert.equal((await call('/legal-decisions/abc/decision', [role], 'POST', {})).status, 404);
    for (const role of [
      'dn_supervisor',
      'dn_agent',
      'assistant_dn',
      'reception',
      'assistant_dg',
      's5_agent',
      'r3_agent',
    ])
      assert.equal((await call('/legal-decisions/1/decision', [role], 'POST', {})).status, 403);
  });
  it('only supervisor/SU can finalize; malformed payloads never reach the DB', async () => {
    for (const role of ['dn_supervisor', 'SU'])
      assert.equal((await call('/requests/1/team/finalize', [role], 'POST', {})).status, 400);
    for (const role of [
      'dn_agent',
      'assistant_dj',
      'assistant_dn',
      'reception',
      'assistant_dg',
      's5_agent',
      'r3_agent',
    ])
      assert.equal((await call('/requests/1/team/finalize', [role], 'POST', {})).status, 403);
  });
  it('only DJ/SU see the queue; legal details have the narrower Decision-reader roles', async () => {
    for (const role of [
      'dn_supervisor',
      'dn_agent',
      'assistant_dn',
      'reception',
      'assistant_dg',
      's5_agent',
      'r3_agent',
    ])
      assert.equal((await call('/legal-decisions', [role])).status, 403);
    for (const role of ['assistant_dj', 'assistant_dn', 'dn_agent', 'dn_supervisor', 'SU'])
      assert.equal((await call('/legal-decisions/requests/abc', [role])).status, 404);
    for (const role of ['reception', 'assistant_dg', 's5_agent', 'r3_agent'])
      assert.equal((await call('/legal-decisions/requests/1', [role])).status, 403);
  });
});
