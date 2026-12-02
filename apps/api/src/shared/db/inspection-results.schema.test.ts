import { it } from 'node:test';
import assert from 'node:assert/strict';
import { getTableName } from 'drizzle-orm';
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

it('models each FNC as one stable package identity with at most one independent document', () => {
  const table = (schema as unknown as Record<string, PgTable>).inspectionFncs;
  assert.ok(table, 'inspection FNC schema must exist');
  const config = getTableConfig(table);
  const columns = Object.fromEntries(config.columns.map(column => [column.name, column]));

  assert.equal(columns.result_package_id.notNull, true);
  assert.equal(columns.client_creation_id.notNull, true);
  assert.equal(columns.client_creation_id.columnType, 'PgUUID');
  assert.equal(columns.business_reference.notNull, false);
  assert.equal(columns.description.notNull, true);
  assert.equal(columns.document_version_id.notNull, false);
  assert.equal(columns.created_by_user_id.notNull, true);
  assert.equal(columns.created_at.notNull, true);

  const packageKey = config.foreignKeys.find(key =>
    key.reference().columns.map(column => column.name).join(',') === 'result_package_id'
  );
  const packageReference = packageKey?.reference();
  assert.equal(packageReference?.foreignColumns.map(column => column.name).join(','), 'id');
  assert.equal(packageReference ? getTableName(packageReference.foreignTable) : null, 'inspection_result_packages');
  assert.equal(packageKey?.onDelete, 'restrict');

  assert.ok(config.uniqueConstraints.some(constraint =>
    constraint.columns.map(column => column.name).join(',') === 'result_package_id,client_creation_id'
  ));
  assert.ok(config.indexes.some(index => index.config.unique
    && index.config.columns.some(column => 'name' in column && column.name === 'document_version_id')));
  assert.ok(config.checks.some(check => check.name === 'inspection_fncs_business_reference_chk'));
  assert.ok(config.checks.some(check => check.name === 'inspection_fncs_description_chk'));
  assert.ok(!config.columns.some(column => ['status', 'accepted', 'rejected', 'closed', 'corrective_action', 'validated_at', 'validated_by'].includes(column.name)));
});

it('preserves both D2 evidence owners', () => {
  assert.ok(schema.documentOwnerTypeEnum.enumValues.includes('inspection_supervision_report' as never));
  assert.ok(schema.documentOwnerTypeEnum.enumValues.includes('inspection_fnc' as never));
});

it('adds distinct prepared and signed closure CR pointers without validation or publication columns', () => {
  const table = (schema as unknown as Record<string, PgTable>).inspectionResultPackages;
  const config = getTableConfig(table);
  const columns = Object.fromEntries(config.columns.map(column => [column.name, column]));

  assert.equal(columns.closure_prepared_document_version_id.notNull, false);
  assert.equal(columns.closure_signed_document_version_id.notNull, false);
  assert.ok(config.indexes.some(index => index.config.unique
    && index.config.columns.some(column => 'name' in column && column.name === 'closure_prepared_document_version_id')));
  assert.ok(config.indexes.some(index => index.config.unique
    && index.config.columns.some(column => 'name' in column && column.name === 'closure_signed_document_version_id')));
  assert.ok(config.checks.some(check => check.name === 'inspection_result_packages_closure_documents_chk'));
  assert.ok(!config.columns.some(column => ['validated_at', 'validated_by', 'published_at', 'published_by', 'status'].includes(column.name)));
});

it('registers exactly the two D3 closure CR owners', () => {
  assert.ok(schema.documentOwnerTypeEnum.enumValues.includes('inspection_closure_meeting_cr' as never));
  assert.ok(schema.documentOwnerTypeEnum.enumValues.includes('inspection_closure_meeting_cr_signed' as never));
  assert.equal(schema.documentOwnerTypeEnum.enumValues.filter(value => value.startsWith('inspection_closure')).length, 2);
});

it('models immutable PAC submissions per FNC with future review shape constraints', () => {
  const table = (schema as unknown as Record<string, PgTable>).inspectionFncPacSubmissions;
  assert.ok(table, 'PAC submission schema must exist');
  const config = getTableConfig(table);
  const columns = Object.fromEntries(config.columns.map(column => [column.name, column]));

  for (const name of ['fnc_id', 'revision_number', 'client_submission_id', 'document_version_id', 'submitted_by_applicant_id', 'submitted_at']) {
    assert.equal(columns[name]?.notNull, true, `${name} must be required`);
  }
  assert.equal(columns.client_submission_id.columnType, 'PgUUID');
  for (const name of ['review_decision', 'review_reason', 'reviewed_by_user_id', 'reviewed_at']) {
    assert.equal(columns[name]?.notNull, false, `${name} must be nullable until E2 review`);
  }

  const fncKey = config.foreignKeys.find(key => key.reference().columns.map(column => column.name).join(',') === 'fnc_id');
  assert.equal(fncKey ? getTableName(fncKey.reference().foreignTable) : null, 'inspection_fncs');
  assert.equal(fncKey?.onDelete, 'restrict');
  assert.ok(config.uniqueConstraints.some(constraint => constraint.columns.map(column => column.name).join(',') === 'fnc_id,revision_number'));
  assert.ok(config.uniqueConstraints.some(constraint => constraint.columns.map(column => column.name).join(',') === 'fnc_id,client_submission_id'));
  assert.ok(config.indexes.some(index => index.config.unique && index.config.columns.some(column => 'name' in column && column.name === 'document_version_id')));
  assert.ok(config.checks.some(check => check.name === 'inspection_fnc_pac_submissions_revision_positive_chk'));
  assert.ok(config.checks.some(check => check.name === 'inspection_fnc_pac_submissions_review_shape_chk'));
});

it('registers one dedicated PAC submission document owner', () => {
  assert.ok(schema.documentOwnerTypeEnum.enumValues.includes('inspection_fnc_pac' as never));
  assert.equal(schema.documentOwnerTypeEnum.enumValues.filter(value => value === 'inspection_fnc_pac').length, 1);
});
