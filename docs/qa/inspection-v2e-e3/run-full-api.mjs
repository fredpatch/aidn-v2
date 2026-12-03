import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const harnessRoot = process.cwd();
const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
}
const sourceRoot = path.resolve(option('--source', harnessRoot));
const output = path.resolve(option('--output', path.join(harnessRoot, '.superpowers/sdd/inspection-v2e-e3-api.xml')));
const require = createRequire(path.join(harnessRoot, 'apps/api/package.json'));
const pg = require('pg');
const dotenv = require('dotenv');
const sourceEnv = dotenv.parse(await fs.readFile(path.join(sourceRoot, 'apps/api/.env')));
const source = new URL(sourceEnv.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(source.hostname)) throw new Error('Loopback PostgreSQL required');
const database = `inspection_e3_full_api_${Date.now()}`;
if (!/^inspection_e3_full_api_\d+$/.test(database)) throw new Error('Unsafe database name');
const target = new URL(source.href); target.pathname = `/${database}`;
const controlUrl = new URL(source.href); controlUrl.pathname = '/postgres';
const control = new pg.Client({ connectionString: controlUrl.href });
const env = { ...sourceEnv, ...process.env, DATABASE_URL: target.href, PGOPTIONS: '-c TimeZone=UTC' };
const tsx = path.join(sourceRoot, 'node_modules/tsx/dist/cli.mjs');

function run(command, commandArgs, cwd, allowFailure = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd, env, stdio: 'inherit', windowsHide: true });
    child.once('exit', code => code === 0 || allowFailure ? resolve(code ?? 1) : reject(new Error(`${commandArgs.join(' ')} exited ${code}`)));
  });
}

let created = false;
let testExit = 1;
try {
  await fs.mkdir(path.dirname(output), { recursive: true });
  await control.connect();
  await control.query(`CREATE DATABASE "${database}"`); created = true;
  await run(process.execPath, [tsx, 'src/scripts/migrate.ts'], path.join(sourceRoot, 'apps/api'));
  testExit = await run(process.execPath, [tsx, '--test', '--test-concurrency=1', '--test-isolation=process', '--test-reporter=junit', `--test-reporter-destination=${output}`, '--test-reporter=spec', `--test-reporter-destination=${output.replace(/.xml$/, '.progress.log')}`, 'src/**/*.test.ts'], path.join(sourceRoot, 'apps/api'), true);
  console.log(`FULL_API_RESULT source=${sourceRoot} output=${output} exit=${testExit}`);
} finally {
  if (created) {
    await control.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1', [database]);
    await control.query(`DROP DATABASE IF EXISTS "${database}"`);
  }
  await control.end().catch(() => undefined);
  console.log(`FULL_API_CLEANUP database=${database} dropped=${created}`);
}
process.exitCode = testExit;
