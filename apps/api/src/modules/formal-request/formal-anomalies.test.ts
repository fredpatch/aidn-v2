import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFormalAnomalies, inspectFormalAnomalies, type FormalInventorySnapshot } from './formal-anomalies.js';
import { formalDocumentSlotEnum } from '../../shared/db/schema.js';

function healthy(): FormalInventorySnapshot {
  return {
    phases: [{ id: 1, request_id: 2, status: 'open', closure_document_url: null }],
    slots: formalDocumentSlotEnum.enumValues.map((slot, id) => ({ id: id + 1, phase_id: 1, slot, status: 'submitted' })),
    meetings: [], circuits: [], closures: [], versions: [], assets: [], returns: [],
  };
}

test('complete open M4 has no inventory findings', () => {
  assert.deepEqual(classifyFormalAnomalies(healthy()), []);
});

test('inventories all six requested anomaly classes without leaking file addresses', () => {
  const snapshot = healthy();
  snapshot.phases[0].status = 'closed';
  snapshot.slots.pop();
  snapshot.meetings.push(...[1, 2].map((id) => ({ id, phase_id: 1, status: 'scheduled', confirmation_status: 'awaiting_applicant', cr_document_url: null, signed_cr_document_url: null })));
  snapshot.circuits.push({ id: 10, request_id: 2, status: 'pending_review', signature_sent_at: null, signed_at: null });
  snapshot.versions.push({ id: 30, owner_type: 'formal_request_document', owner_id: 10, file_url: '/uploads/private.pdf', is_current: true, trashed_at: null, uploaded_at: new Date() });
  const issues = classifyFormalAnomalies(snapshot);
  for (const code of ['MISSING_FIXED_SLOT_ROWS', 'MULTIPLE_NON_RESCHEDULED_FORMAL_MEETINGS', 'LETTER_RETURN_EVIDENCE_UNPROVEN', 'LETTER_CURRENT_VERSION_OWNER_MISMATCH', 'CLOSURE_EVIDENCE_INCONSISTENT', 'CLOSED_M4_WRITABLE_LOOKING_ARTIFACTS']) {
    assert.ok(issues.some((issue) => issue.issueCode === code), code);
  }
  assert.ok(issues.every((issue) => issue.requestId === 2 && issue.phaseId === 1 && issue.recoverableAutomatically === false));
  assert.ok(!JSON.stringify(issues).includes('/uploads/'));
});

test('returned evidence requires physical file, linked owner, return audit and replaced original', () => {
  const snapshot = healthy();
  const now = new Date();
  snapshot.circuits.push({ id: 20, request_id: 2, status: 'pending_review', signature_sent_at: now, signed_at: now });
  snapshot.versions.push({ id: 21, owner_type: 'dg_circuit_document', owner_id: 20, file_url: '/api/files/22', is_current: true, trashed_at: null, uploaded_at: now });
  snapshot.assets.push({ id: 22, file_url: '/api/files/22', storage_key: 'private.pdf', linked_owner_type: 'dg_circuit_document', linked_owner_id: 20, orphaned_at: null, physically_present: true });
  snapshot.returns.push({ entity_id: 20, request_id: 2, version_id: 21, same_transaction: true, details: { requestId: 2, entityType: 'formal_request_letter' } });
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'LETTER_RETURN_EVIDENCE_UNPROVEN'));
  snapshot.versions.push({ ...snapshot.versions[0], id: 19, is_current: false, trashed_at: now, file_url: '/api/files/18' });
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
  snapshot.returns[0].details!.returnedVersionId = 99;
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'LETTER_RETURN_EVIDENCE_UNPROVEN'), 'explicit mismatched proof must not fall back to matching timestamp');
  snapshot.returns[0].details = { requestId: 2, entityType: 'formal_request_letter', returnedVersionId: 21, returnedAssetId: 22 };
  snapshot.returns[0].same_transaction = false;
  assert.deepEqual(classifyFormalAnomalies(snapshot), [], 'explicit version/asset identity proves modern return');
  snapshot.circuits[0].signature_sent_at = new Date(now.getTime() + 1);
  assert.deepEqual(classifyFormalAnomalies(snapshot), [], 'application signature clock 1ms ahead of DB time must not reject proven evidence');
  snapshot.circuits[0].signature_sent_at = new Date(now.getTime() - 1);
  assert.deepEqual(classifyFormalAnomalies(snapshot), [], 'original DB upload 1ms after application signature time must not reject proven evidence');
  snapshot.assets[0].physically_present = false;
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'LETTER_RETURN_EVIDENCE_UNPROVEN'));
});

test('modern letter ownership suppresses unrelated numeric legacy collisions', () => {
  const snapshot = healthy();
  snapshot.circuits.push({ id: 20, request_id: 2, status: 'submitted', signature_sent_at: null, signed_at: null });
  snapshot.versions.push(...['dg_circuit_document', 'formal_request_document'].map((owner_type, id) => ({ id, owner_type, owner_id: 20, file_url: `/api/files/${id + 40}`, is_current: true, trashed_at: null, uploaded_at: new Date() })));
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
});

test('verified closed closure remains clean; missing signed physical evidence is reported', () => {
  const snapshot = healthy();
  snapshot.phases[0].status = 'closed';
  snapshot.phases[0].closure_document_url = '/api/files/40';
  snapshot.closures.push({ id: 50, phase_id: 1, request_id: 2, status: 'signed_returned', draft_document_url: '/api/files/39', signed_document_url: '/api/files/40', signed_at: new Date() });
  snapshot.versions.push({ id: 51, owner_type: 'phase_closure_document', owner_id: 1, file_url: '/api/files/40', is_current: true, trashed_at: null, uploaded_at: new Date() });
  snapshot.assets.push({ id: 40, file_url: '/api/files/40', storage_key: 'signed.pdf', linked_owner_type: 'phase_closure_document', linked_owner_id: 1, orphaned_at: null, physically_present: true });
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
  snapshot.assets[0].physically_present = false;
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'CLOSURE_EVIDENCE_INCONSISTENT'));
});

test('rescheduled meeting history does not create duplicate formal meeting findings', () => {
  const snapshot = healthy();
  snapshot.meetings.push(...['scheduled', 'rescheduled'].map((status, id) => ({ id, phase_id: 1, status, confirmation_status: 'awaiting_applicant', cr_document_url: null, signed_cr_document_url: null })));
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
});

test('B2 exact latest authority decision accepts terminal meeting history and rejects stale coverage', () => {
  const snapshot = healthy();
  snapshot.meetings.push(...['no_show', 'held'].map((status, id) => ({ id: id + 1, phase_id: 1, status, confirmation_status: 'confirmed', cr_document_url: null, signed_cr_document_url: null })));
  const details = { phaseId: 1, authoritativeMeetingId: 2, coveredMeetingIds: [1, 2], reason: 'Replacement after absence', recovery: false };
  snapshot.authorities = [{ id: 8, entity_id: 1, request_id: 2, details }, { id: 3, entity_id: 1, request_id: 2, details: { ...details, coveredMeetingIds: [2] } }];
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
  snapshot.authorities.push({ id: 9, entity_id: 1, request_id: 2, details: { ...details, coveredMeetingIds: [2] } });
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'MULTIPLE_NON_RESCHEDULED_FORMAL_MEETINGS'));
});

test('B2 authority decision cannot hide multiple active formal meetings', () => {
  const snapshot = healthy();
  snapshot.meetings.push(...[1, 2].map((id) => ({ id, phase_id: 1, status: 'scheduled', confirmation_status: 'awaiting_applicant', cr_document_url: null, signed_cr_document_url: null })));
  snapshot.authorities = [{ id: 8, entity_id: 1, request_id: 2, details: { phaseId: 1, authoritativeMeetingId: 2, coveredMeetingIds: [1, 2], reason: 'Invalid selection', recovery: true } }];
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'MULTIPLE_NON_RESCHEDULED_FORMAL_MEETINGS'));
});

test('B2 cancelled draft history and replacement closure use separate retained and current evidence', () => {
  const snapshot = healthy();
  const now = new Date();
  snapshot.closures.push({ id: 50, phase_id: 1, request_id: 2, status: 'cancelled', draft_document_url: '/api/files/39', signed_document_url: null, signed_at: null });
  snapshot.versions.push({ id: 51, owner_type: 'phase_closure_document', owner_id: 1, file_url: '/api/files/39', is_current: true, trashed_at: null, uploaded_at: now });
  snapshot.assets.push({ id: 39, file_url: '/api/files/39', storage_key: 'cancelled.pdf', linked_owner_type: 'phase_closure_document', linked_owner_id: 1, orphaned_at: null, physically_present: true });
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
  snapshot.versions[0].is_current = false;
  snapshot.versions[0].trashed_at = now;
  snapshot.phases[0].status = 'closed';
  snapshot.phases[0].closure_document_url = '/api/files/40';
  snapshot.closures.push({ id: 52, phase_id: 1, request_id: 2, status: 'signed_returned', draft_document_url: '/api/files/38', signed_document_url: '/api/files/40', signed_at: now });
  snapshot.versions.push({ id: 53, owner_type: 'phase_closure_document', owner_id: 1, file_url: '/api/files/40', is_current: true, trashed_at: null, uploaded_at: now });
  snapshot.assets.push({ id: 40, file_url: '/api/files/40', storage_key: 'signed.pdf', linked_owner_type: 'phase_closure_document', linked_owner_id: 1, orphaned_at: null, physically_present: true });
  assert.deepEqual(classifyFormalAnomalies(snapshot), []);
  snapshot.versions.splice(0, 1);
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'CLOSURE_EVIDENCE_INCONSISTENT'), 'cancelled draft must remain versioned');
});

test('B2 active replacement missing its own current evidence remains inconsistent', () => {
  const snapshot = healthy();
  snapshot.closures.push({ id: 50, phase_id: 1, request_id: 2, status: 'cancelled', draft_document_url: '/api/files/39', signed_document_url: null, signed_at: null }, { id: 52, phase_id: 1, request_id: 2, status: 'submitted', draft_document_url: '/api/files/40', signed_document_url: null, signed_at: null });
  snapshot.versions.push({ id: 51, owner_type: 'phase_closure_document', owner_id: 1, file_url: '/api/files/39', is_current: true, trashed_at: null, uploaded_at: new Date() });
  snapshot.assets.push({ id: 39, file_url: '/api/files/39', storage_key: 'cancelled.pdf', linked_owner_type: 'phase_closure_document', linked_owner_id: 1, orphaned_at: null, physically_present: true });
  assert.ok(classifyFormalAnomalies(snapshot).some((i) => i.issueCode === 'CLOSURE_EVIDENCE_INCONSISTENT'));
});

test('inspector always rolls back its repeatable-read read-only transaction on failure', async () => {
  const statements: string[] = [];
  const client = { query: async (sql: string) => { statements.push(sql); if (sql.startsWith('SELECT')) throw new Error('injected'); return { rows: [] }; } };
  await assert.rejects(inspectFormalAnomalies(client), /injected/);
  assert.equal(statements[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(statements.at(-1), 'ROLLBACK');
});
