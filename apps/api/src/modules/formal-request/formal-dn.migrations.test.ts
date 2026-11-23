import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dgCircuitEntityTypeEnum } from '../../shared/db/schema.js';

const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../drizzle');
it('0021 adds only the authorized Formal DN origin without changing schema or data', () => {
  const sql = fs.readFileSync(path.join(migrations, '0021_formal_dn_annotation.sql'), 'utf8');
  assert.equal(sql.trim(), "ALTER TYPE \"public\".\"dg_circuit_entity_type\" ADD VALUE 'formal_request_dn_annotation';");
  const before = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/0020_snapshot.json'), 'utf8'));
  const after = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/0021_snapshot.json'), 'utf8'));
  assert.equal(after.prevId, before.id);
  assert.deepEqual(dgCircuitEntityTypeEnum.enumValues, after.enums['public.dg_circuit_entity_type'].values);
  before.enums['public.dg_circuit_entity_type'].values.push('formal_request_dn_annotation');
  before.id = after.id;
  before.prevId = after.prevId;
  assert.deepEqual(after, before);
});
