import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decideInspectionExecution, parseInspectionExecutionInput, resolvePerformedAt } from './execution.policy.js';

const now = new Date('2026-11-26T12:00:00Z');
const facts = () => ({ dossierStatus: 'in_progress', phaseCode: 'M6', phaseStatus: 'open', hasM7: false,
  paymentValidated: true, member: true, currentPlanCount: 1, hasPlanHistory: true, planConfirmedByOwner: true,
  documentValid: true, exactVisit: true, visitStatus: 'scheduled', packageExists: false });
describe('inspection execution authorization and readiness', () => {
  it('allows a final team member without consulting role or primary reference', () => assert.equal(decideInspectionExecution(facts()), null));
  for (const [field, value, expected] of [
    ['member', false, 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED'], ['dossierStatus', 'rejected', 'DOSSIER_CLOSED'],
    ['phaseStatus', 'closed', 'PHASE_ALREADY_CLOSED'], ['hasM7', true, 'AUDIT_PLAN_PHASE_PASSED'],
    ['paymentValidated', false, 'SITE_VISIT_PAYMENT_NOT_VALIDATED'], ['currentPlanCount', 0, 'AUDIT_PLAN_INTEGRITY_CONFLICT'],
    ['currentPlanCount', 2, 'AUDIT_PLAN_INTEGRITY_CONFLICT'], ['planConfirmedByOwner', false, 'AUDIT_PLAN_CONFIRMATION_REQUIRED'],
    ['documentValid', false, 'AUDIT_PLAN_EVIDENCE_REQUIRED'], ['exactVisit', false, 'AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT'],
    ['visitStatus', 'held', 'MEETING_NOT_SCHEDULED'], ['visitStatus', 'rescheduled', 'MEETING_NOT_SCHEDULED'],
    ['visitStatus', 'no_show', 'MEETING_NOT_SCHEDULED'], ['packageExists', true, 'INSPECTION_EXECUTION_CONFLICT'],
  ] as const) it(`blocks ${field}=${value}`, () => assert.equal(decideInspectionExecution({ ...facts(), [field]: value }), expected));
});
describe('inspection performedAt input', () => {
  it('normalizes explicit business time while keeping server time separate', () => {
    const input = parseInspectionExecutionInput({ expectedPlanId: 1, expectedDocumentVersionId: 2, performedAt: '2026-11-26T09:30:00+01:00' });
    assert.equal(resolvePerformedAt(input.performedAt, now).toISOString(), '2026-11-26T08:30:00.000Z');
    assert.equal(resolvePerformedAt(undefined, now).toISOString(), '2026-11-26T12:00:00.000Z');
  });
  for (const value of ['2026-11-26T10:00:00', '2026-02-30T10:00:00Z', 'invalid', '2026-11-27T10:00:00Z']) {
    it(`rejects invalid or future business date ${value}`, () => assert.throws(() => resolvePerformedAt(value, now), /INSPECTION_PERFORMED_AT_INVALID/));
  }
  it('rejects client recording time and missing pinned plan', () => {
    assert.throws(() => parseInspectionExecutionInput({ expectedPlanId: 1, expectedDocumentVersionId: 2, recordedAt: now.toISOString() }), /INSPECTION_EXECUTION_INPUT_INVALID/);
    assert.throws(() => parseInspectionExecutionInput({}), /INSPECTION_EXECUTION_INPUT_INVALID/);
  });
});
