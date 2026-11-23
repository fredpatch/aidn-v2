import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../drizzle');
it('0020 changes only the authorized final report check and preserves all other schema', () => {
  const sql = fs.readFileSync(path.join(migrations, '0020_formal_report_signed_return.sql'), 'utf8');
  assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ADD COLUMN|CREATE TABLE|ALTER TYPE)\b/i);
  assert.equal((sql.match(/DROP CONSTRAINT/g) ?? []).length, 1);
  assert.equal((sql.match(/ADD CONSTRAINT/g) ?? []).length, 1);
  const before = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/0019_snapshot.json'), 'utf8'));
  const after = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/0020_snapshot.json'), 'utf8'));
  assert.equal(after.prevId, before.id);
  const constraint = after.tables['public.meetings'].checkConstraints.meetings_final_cr_coherent;
  assert.ok(sql.includes(`CHECK (${constraint.value})`));
  before.tables['public.meetings'].checkConstraints.meetings_final_cr_coherent = constraint;
  before.prevId = after.prevId;
  before.id = after.id;
  assert.deepEqual(after, before);
});
