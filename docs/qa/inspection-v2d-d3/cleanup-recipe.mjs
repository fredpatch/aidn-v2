import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'apps/api/package.json'));
const pg = require('pg');
const runtime = '.superpowers/inspection-d3';
const config = JSON.parse(await fs.readFile(`${runtime}/browser-private-config.json`, 'utf8'));
const url = new URL(config.databaseUrl);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^inspection_d3_browser_\d+$/.test(config.database) || url.pathname !== `/${config.database}`) throw new Error('Unexpected disposable database');
url.pathname = '/postgres';
const control = new pg.Client({ connectionString: url.href }); await control.connect();
await fs.writeFile(`${runtime}/browser-stop`, 'stop');
try {
  for (let i = 0; i < 60; i++) {
    const exists = (await control.query('SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname=$1) present', [config.database])).rows[0].present;
    if (!exists) break; if (i === 59) throw new Error('Cleanup timeout'); await new Promise(resolve => setTimeout(resolve, 500));
  }
  const cleanup = JSON.parse(await fs.readFile('docs/qa/inspection-v2d-d3/cleanup.json', 'utf8'));
  if (!cleanup.databaseDropped || cleanup.database !== config.database) throw new Error('Cleanup evidence mismatch');
  await fs.access(`${runtime}/browser-private-config.json`).then(() => { throw new Error('Private configuration remains'); }, error => { if (error.code !== 'ENOENT') throw error; });
  for (const port of cleanup.ports) {
    let reachable = false; try { reachable = (await fetch(`http://127.0.0.1:${port}/health`)).ok; } catch {}
    if (reachable) throw new Error(`Owned port ${port} remains reachable`);
  }
  cleanup.verificationAt = new Date().toISOString(); cleanup.ownDatabaseAbsenceVerified = true; cleanup.ownedPortsStoppedVerified = true;
  await fs.writeFile('docs/qa/inspection-v2d-d3/cleanup.json', `${JSON.stringify(cleanup, null, 2)}\n`); console.log('D3 disposable cleanup verified');
} finally { await control.end(); }
