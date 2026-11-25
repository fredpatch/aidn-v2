import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getTableName, type SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';
import pg from 'pg';

const dialect = new PgDialect();
const sqlText = (value: SQL) => dialect.sqlToQuery(value).sql;

// This catches a missing table, dropped active-version uniqueness, or a
// response actor accidentally linked to staff instead of the applicant.
describe('inspection audit-plan schema contract', () => {
  function table() {
    const result = (schema as unknown as Record<string, PgTable>).inspectionAuditPlans;
    assert.ok(result, 'inspectionAuditPlans must be exported');
    return result;
  }

  it('stores exactly one transmitted-version record with neutral inspector naming', () => {
    const config = getTableConfig(table());
    assert.equal(config.name, 'inspection_audit_plans');
    assert.deepEqual(config.columns.map((column) => column.name).sort(), [
      'id', 'phase_id', 'version_number', 'document_version_id',
      'planned_start_at', 'planned_end_at', 'location', 'scope',
      'assigned_inspector_id', 'uploaded_by', 'uploaded_at', 'applicant_status',
      'applicant_comment', 'responded_by_applicant_id', 'responded_at',
      'superseded_at', 'site_visit_id',
    ].sort());
    const actor = config.foreignKeys.find((key) => key.reference().columns[0].name === 'responded_by_applicant_id');
    assert.ok(actor);
    assert.equal(getTableName(actor.reference().foreignTable), 'applicants');
    assert.equal(actor.reference().foreignColumns[0].name, 'id');
    const status = config.columns.find((column) => column.name === 'applicant_status');
    assert.equal(status?.dataType, 'string');
    assert.equal(status?.default, 'pending_response');
    assert.equal(status?.notNull, true);
  });

  it('enforces phase version, current version, document and visit uniqueness', () => {
    const indexes = getTableConfig(table()).indexes.map(({ config }) => ({
      name: config.name, unique: config.unique,
      columns: config.columns.map((column) => 'name' in column ? column.name : null),
      where: config.where ? sqlText(config.where) : null,
    }));
    assert.equal(indexes.length, 4);
    assert.ok(indexes.every((index) => index.unique));
    assert.ok(indexes.some((index) => index.columns.join(',') === 'phase_id,version_number' && index.where === null));
    assert.ok(indexes.some((index) => index.columns.join(',') === 'phase_id' && /"superseded_at" IS NULL/.test(index.where ?? '')));
    assert.ok(indexes.some((index) => index.columns.join(',') === 'document_version_id' && index.where === null));
    assert.ok(indexes.some((index) => index.columns.join(',') === 'site_visit_id' && /"site_visit_id" IS NOT NULL/.test(index.where ?? '')));
  });

  it('has bounded nonblank metadata, valid period and coherent response checks', () => {
    const checks = new Map(getTableConfig(table()).checks.map((check) => [check.name, sqlText(check.value)]));
    assert.match(checks.get('inspection_audit_plans_version_positive_chk') ?? '', /"version_number" > 0/);
    assert.match(checks.get('inspection_audit_plans_period_chk') ?? '', /"planned_end_at" IS NULL OR .*"planned_end_at" > .*"planned_start_at"/);
    assert.match(checks.get('inspection_audit_plans_location_chk') ?? '', /\[\^\[:space:\]\]/);
    assert.match(checks.get('inspection_audit_plans_location_chk') ?? '', /500/);
    assert.match(checks.get('inspection_audit_plans_scope_chk') ?? '', /4000/);
    assert.match(checks.get('inspection_audit_plans_status_chk') ?? '', /'pending_response', 'confirmed', 'revision_requested'/);
    const response = checks.get('inspection_audit_plans_response_shape_chk') ?? '';
    assert.match(response, /'pending_response'/);
    assert.match(response, /'confirmed'/);
    assert.match(response, /'revision_requested'/);
    assert.match(response, /"applicant_comment" IS NOT NULL/);
    assert.match(response, /\[\^\[:space:\]\]/);
    assert.match(response, /2000/);
    assert.match(response, /"site_visit_id" IS NULL/);
    assert.match(response, /"site_visit_id" IS NOT NULL/);
  });

  it('registers the dedicated document owner', () => {
    assert.ok(schema.documentOwnerTypeEnum.enumValues.some((value) => value === 'inspection_audit_plan'));
  });
});

describe('inspection audit-plan SQL invariants', {
  skip: process.env.DATABASE_URL ? false : 'requires a migrated disposable PostgreSQL database',
}, () => {
  let client: pg.Client;
  let phaseId: number;
  let userId: number;
  let applicantId: number;
  let visitId: number;
  let nextVersion = 0;
  const now = new Date('2035-01-01T10:00:00Z');
  const one = async (query: string, values: unknown[] = []) => (await client.query(query, values)).rows[0];

  before(async () => {
    client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query('BEGIN');
    const tag = `PS${Date.now().toString(36)}${process.pid}`;
    userId = (await one("INSERT INTO users(employee_code, full_name, email) VALUES ($1,'DN schema',$2) RETURNING id", [tag, `${tag}@test.local`])).id;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES ($1,$1,'Libreville') RETURNING id", [tag])).id;
    applicantId = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES ($1,'Owner',$2,'test') RETURNING id", [org, `owner-${tag}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type) VALUES ($1,$2,$3,'issuance') RETURNING id", [tag, applicantId, org])).id;
    phaseId = (await one("INSERT INTO phases(request_id,phase_code) VALUES ($1,'M6') RETURNING id", [request])).id;
    visitId = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,confirmation_status) VALUES ($1,'site_visit',$2,$3,'not_required') RETURNING id", [phaseId, userId, now])).id;
  });

  after(async () => {
    if (client) {
      await client.query('ROLLBACK');
      await client.end();
    }
  });

  async function insert(overrides: Record<string, unknown> = {}) {
    const document = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type) VALUES ('inspection_audit_plan',$1,'/schema-test.pdf','application/pdf') RETURNING id", [2147483647 - nextVersion])).id;
    const values: Record<string, unknown> = {
      phase_id: phaseId, version_number: ++nextVersion, document_version_id: document,
      planned_start_at: now, location: 'Libreville', scope: 'Audit OMA',
      assigned_inspector_id: userId, uploaded_by: userId, superseded_at: now,
      ...overrides,
    };
    const columns = Object.keys(values);
    return one(`INSERT INTO inspection_audit_plans(${columns.join(',')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, Object.values(values));
  }

  async function rejects(overrides: Record<string, unknown>, code: string, constraint: string | string[]) {
    await client.query('SAVEPOINT invalid_plan');
    try {
      await assert.rejects(() => insert(overrides), (error: unknown) => {
        const actual = error as { code: string; constraint: string };
        assert.equal(actual.code, code);
        assert.ok([constraint].flat().includes(actual.constraint), `unexpected constraint: ${actual.constraint}`);
        return true;
      });
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT invalid_plan');
      await client.query('RELEASE SAVEPOINT invalid_plan');
    }
  }

  it('defaults a real new version to pending with no response evidence', async () => {
    const row = await insert();
    assert.equal(row.applicant_status, 'pending_response');
    assert.equal(row.applicant_comment, null);
    assert.equal(row.responded_at, null);
    assert.equal(row.responded_by_applicant_id, null);
    assert.equal(row.site_visit_id, null);
  });

  it('rejects duplicate active versions, ordinals, documents and visits', async () => {
    const active = await insert({ superseded_at: null });
    await rejects({ superseded_at: null }, '23505', 'inspection_audit_plans_one_active_phase_idx');
    await rejects({ version_number: active.version_number }, '23505', 'inspection_audit_plans_phase_version_idx');
    await rejects({ document_version_id: active.document_version_id }, '23505', 'inspection_audit_plans_document_version_idx');
    const confirmed = { applicant_status: 'confirmed', responded_by_applicant_id: applicantId, responded_at: now, site_visit_id: visitId };
    await insert(confirmed);
    await rejects(confirmed, '23505', 'inspection_audit_plans_site_visit_idx');
  });

  it('rejects invalid periods, nonpositive ordinals and whitespace or oversized metadata', async () => {
    await rejects({ version_number: 0 }, '23514', 'inspection_audit_plans_version_positive_chk');
    for (const end of [now, new Date(now.getTime() - 1)]) {
      await rejects({ planned_end_at: end }, '23514', 'inspection_audit_plans_period_chk');
    }
    for (const value of ['', ' ', '\t\n\r']) {
      await rejects({ location: value }, '23514', 'inspection_audit_plans_location_chk');
      await rejects({ scope: value }, '23514', 'inspection_audit_plans_scope_chk');
    }
    await rejects({ location: 'a'.repeat(501) }, '23514', 'inspection_audit_plans_location_chk');
    await rejects({ scope: 'a'.repeat(4001) }, '23514', 'inspection_audit_plans_scope_chk');
    await insert({ location: 'a'.repeat(500), scope: 'a'.repeat(4000), planned_end_at: new Date(now.getTime() + 1) });
  });

  it('requires exact response shapes and bounded nonblank revision reasons', async () => {
    for (const field of ['applicant_comment', 'responded_by_applicant_id', 'responded_at', 'site_visit_id']) {
      const values: Record<string, unknown> = { applicant_comment: 'Reason', responded_by_applicant_id: applicantId, responded_at: now, site_visit_id: visitId };
      await rejects({ [field]: values[field] }, '23514', 'inspection_audit_plans_response_shape_chk');
    }
    await rejects({ applicant_status: 'confirmed' }, '23514', 'inspection_audit_plans_response_shape_chk');
    const revision = { applicant_status: 'revision_requested', responded_by_applicant_id: applicantId, responded_at: now };
    for (const comment of [null, '', ' \t\n', 'a'.repeat(2001)]) {
      await rejects({ ...revision, applicant_comment: comment }, '23514', 'inspection_audit_plans_response_shape_chk');
    }
    await rejects({ ...revision, applicant_comment: 'Please revise', site_visit_id: visitId }, '23514', 'inspection_audit_plans_response_shape_chk');
    await rejects({ applicant_status: 'draft' }, '23514', ['inspection_audit_plans_status_chk', 'inspection_audit_plans_response_shape_chk']);
    const accepted = await insert({ ...revision, applicant_comment: 'a'.repeat(2000) });
    assert.equal(accepted.applicant_comment.length, 2000);
  });

  it('preserves exact revision evidence when a current version is superseded', async () => {
    // The earlier active fixture is historical before this independent version.
    await client.query('UPDATE inspection_audit_plans SET superseded_at=$1 WHERE phase_id=$2 AND superseded_at IS NULL', [now, phaseId]);
    const original = await insert({ superseded_at: null, applicant_status: 'revision_requested', applicant_comment: 'Shift the audit date', responded_by_applicant_id: applicantId, responded_at: now });
    await client.query('UPDATE inspection_audit_plans SET superseded_at=$1 WHERE id=$2', [new Date(now.getTime() + 1000), original.id]);
    await insert({ superseded_at: null });
    const saved = await one('SELECT * FROM inspection_audit_plans WHERE id=$1', [original.id]);
    assert.deepEqual({ ...saved, superseded_at: null }, { ...original, superseded_at: null });
  });
});
