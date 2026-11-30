import { it } from 'node:test';
import assert from 'node:assert/strict';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

it('pins the execution package to both exact plan and same-phase visit using relational keys', () => {
  const table = (schema as unknown as Record<string, PgTable>).inspectionResultPackages;
  assert.ok(table, 'execution package schema must exist');
  const config = getTableConfig(table);
  const refs = config.foreignKeys.map(key => key.reference());
  assert.ok(refs.some(ref => ref.columns.map(c => c.name).join(',') === 'audit_plan_id,phase_id,site_visit_id'
    && ref.foreignColumns.map(c => c.name).join(',') === 'id,phase_id,site_visit_id'));
  assert.ok(refs.some(ref => ref.columns.map(c => c.name).join(',') === 'site_visit_id,phase_id'
    && ref.foreignColumns.map(c => c.name).join(',') === 'id,phase_id'));
  assert.ok(config.columns.some(c => c.name === 'performed_at' && c.notNull));
  assert.ok(config.columns.some(c => c.name === 'created_at' && c.notNull));
  assert.ok(!config.columns.some(c => c.name.startsWith('validated_')));
});
