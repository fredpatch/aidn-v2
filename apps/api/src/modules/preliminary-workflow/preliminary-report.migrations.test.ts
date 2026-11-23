import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../drizzle');
it('0019 changes only the two report checks and its snapshot preserves all other schema', () => {
  const sql = fs.readFileSync(
    path.join(migrations, '0019_preliminary_report_signed_return.sql'),
    'utf8'
  );
  assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ADD COLUMN|CREATE TABLE|ALTER TYPE)\b/i);
  assert.equal((sql.match(/ADD CONSTRAINT/g) ?? []).length, 2);
  const before = JSON.parse(
    fs.readFileSync(path.join(migrations, 'meta/0018_snapshot.json'), 'utf8')
  );
  const after = JSON.parse(
    fs.readFileSync(path.join(migrations, 'meta/0019_snapshot.json'), 'utf8')
  );
  assert.equal(after.prevId, before.id);
  for (const key of ['meetings_signed_cr_coherent_chk', 'meetings_final_cr_coherent']) {
    const constraint = after.tables['public.meetings'].checkConstraints[key];
    assert.ok(sql.includes(`CHECK (${constraint.value})`));
    before.tables['public.meetings'].checkConstraints[key] = constraint;
  }
  before.prevId = after.prevId;
  before.id = after.id;
  assert.deepEqual(after, before);
});
it(
  'preliminary final CR requires prepared and signed references while orientation on-site final remains valid',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const { rows: constraints } = await client.query(
        "SELECT conname,pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='meetings'::regclass AND conname IN ('meetings_signed_cr_coherent_chk','meetings_final_cr_coherent')"
      );
      assert.equal(constraints.length, 2);
      const final = constraints.find((r) => r.conname === 'meetings_final_cr_coherent').def;
      assert.match(final, /preliminary/);
      assert.match(final, /cr_document_url IS NOT NULL/);
      assert.match(final, /signed_cr_document_url IS NOT NULL/);
      assert.match(final, /meeting_type (?:<> 'preliminary'|= 'orientation')/);
    } finally {
      await client.end();
    }
  }
);
