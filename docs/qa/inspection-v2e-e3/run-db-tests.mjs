import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const root = process.cwd();
const require = createRequire(path.join(root, 'apps/api/package.json'));
const pg = require('pg');
const dotenv = require('dotenv');
const sourceEnv = dotenv.parse(await fs.readFile(path.join(root, 'apps/api/.env')));
const source = new URL(sourceEnv.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(source.hostname)) throw new Error('Loopback PostgreSQL required');
const database = `inspection_e3_test_${Date.now()}`;
if (!/^inspection_e3_test_\d+$/.test(database)) throw new Error('Unsafe database name');
const target = new URL(source.href); target.pathname = `/${database}`;
const controlUrl = new URL(source.href); controlUrl.pathname = '/postgres';
const control = new pg.Client({ connectionString: controlUrl.href });
const env = { ...sourceEnv, ...process.env, DATABASE_URL: target.href, PGOPTIONS: '-c TimeZone=UTC' };
const testTargets = process.argv.slice(2);

function run(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${args.join(' ')} exited ${code}`)));
  });
}

let created = false;
try {
  await control.connect();
  await control.query(`CREATE DATABASE "${database}"`); created = true;
  await run([path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'src/scripts/migrate.ts'], path.join(root, 'apps/api'));
  await run([path.join(root, 'node_modules/tsx/dist/cli.mjs'), '--test', '--test-concurrency=1', '--test-isolation=process', ...(testTargets.length ? testTargets : [
    'src/modules/site-inspection/pac/pac.readiness.policy.test.ts',
    'src/modules/site-inspection/pac/pac.readiness.db.test.ts',
  ])], path.join(root, 'apps/api'));
  console.log(`PAC_READINESS_DB_TESTS_PASSED ${database}`);
} finally {
  if (created) {
    await control.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1', [database]);
    await control.query(`DROP DATABASE IF EXISTS "${database}"`);
  }
  await control.end().catch(() => undefined);
  console.log(`PAC_READINESS_DB_CLEANUP database=${database} dropped=${created}`);
}
