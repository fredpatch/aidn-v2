import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canViewInspectionOversight, INSPECTION_OVERSIGHT_ROLES } from '@aidn/shared';
import { canReadManagedInspectionAsOversight, toInspectionOversightReader } from './oversight.access.js';
import { countOversight, deriveOversightStage, oversightPacAggregate, paymentMilestone, sortOversight, type OversightStageFacts } from './oversight.policy.js';

/** INSPECTION-V2G-G1 - FB-25 oversight: authority, stage precedence, counts, order. */
describe('Cellule Inspection oversight reader (pure)', () => {
  const reader = (active: boolean | null, roles: string[]) => toInspectionOversightReader(5, active === null ? null : { active }, roles);

  it('allows an active r3_agent and SU only; inactive, removed role and other roles are denied', () => {
    assert.deepEqual([...INSPECTION_OVERSIGHT_ROLES], ['r3_agent', 'SU']);
    assert.equal(reader(true, ['r3_agent']).canViewInspectionOversight, true);
    assert.equal(reader(true, ['SU']).canViewInspectionOversight, true);
    assert.equal(reader(false, ['r3_agent']).canViewInspectionOversight, false, 'inactive');
    assert.equal(reader(true, []).canViewInspectionOversight, false, 'role removed in the database (stale JWT irrelevant)');
    assert.equal(reader(null, ['r3_agent']).canViewInspectionOversight, false, 'unknown account');
    for (const role of ['dn_agent', 'dn_supervisor', 's5_agent', 'reception', 'assistant_dg', 'assistant_dn', 'assistant_dj']) {
      assert.equal(reader(true, [role]).canViewInspectionOversight, false, role);
    }
    assert.deepEqual(reader(true, ['r3_agent', 'dn_agent']), { userId: 5, active: true, hasR3Agent: true, isSU: false, canViewInspectionOversight: true });
  });

  it('the shared helper is display-only and mirrors the list', () => {
    assert.equal(canViewInspectionOversight(['r3_agent']), true);
    assert.equal(canViewInspectionOversight(['dn_agent']), false);
  });

  it('dossier rule: live authority and an M6 phase; nothing else', () => {
    const ci = reader(true, ['r3_agent']);
    assert.equal(canReadManagedInspectionAsOversight(ci, { hasM6Phase: true }), true);
    assert.equal(canReadManagedInspectionAsOversight(ci, { hasM6Phase: false }), false);
    assert.equal(canReadManagedInspectionAsOversight(reader(false, ['r3_agent']), { hasM6Phase: true }), false);
  });
});

describe('oversight lifecycle stage', () => {
  const base: OversightStageFacts = {
    managed: true, closureState: 'not_ready', allRequiredPacsAccepted: null, resultCompleted: false,
    performed: false, paymentStatus: 'awaiting_invoice', visitExists: false, planConfirmed: false,
  };
  const stage = (over: Partial<OversightStageFacts>) => deriveOversightStage({ ...base, ...over });

  it('derives every stage', () => {
    assert.equal(stage({ managed: false, closureState: null }), 'legacy');
    assert.equal(stage({}), 'planning');
    assert.equal(stage({ planConfirmed: true, visitExists: true }), 'awaiting_payment');
    assert.equal(stage({ planConfirmed: true, visitExists: true, paymentStatus: 'pending_validation' }), 'awaiting_payment');
    assert.equal(stage({ planConfirmed: true, visitExists: true, paymentStatus: 'validated' }), 'scheduled');
    assert.equal(stage({ performed: true, paymentStatus: 'validated', visitExists: true }), 'performed');
    assert.equal(stage({ performed: true, resultCompleted: true, allRequiredPacsAccepted: false }), 'pac_in_progress');
    assert.equal(stage({ performed: true, resultCompleted: true, allRequiredPacsAccepted: true, closureState: 'ready_for_courrier' }), 'ready_for_closure');
    assert.equal(stage({ performed: true, resultCompleted: true, allRequiredPacsAccepted: true, closureState: 'awaiting_dg_signature' }), 'closure_in_signature');
    assert.equal(stage({ performed: true, resultCompleted: true, allRequiredPacsAccepted: true, closureState: 'closed' }), 'closed');
    assert.equal(stage({ closureState: 'anomaly' }), 'anomaly');
  });

  it('zero FNC: a completed result with no PAC goes straight to ready', () => {
    assert.equal(stage({ performed: true, resultCompleted: true, allRequiredPacsAccepted: true, closureState: 'ready_for_courrier' }), 'ready_for_closure');
  });

  it('a later state always wins over an earlier one', () => {
    assert.equal(stage({ closureState: 'closed', resultCompleted: true, allRequiredPacsAccepted: false, performed: true }), 'closed');
    assert.equal(stage({ closureState: 'anomaly', resultCompleted: true, allRequiredPacsAccepted: true }), 'anomaly');
    assert.equal(stage({ performed: true, paymentStatus: 'awaiting_proof' }), 'performed');
    // Review fixes: blocked closure after full acceptance is an anomaly, never
    // "performed"; a validated payment without a live visit is not "awaiting payment".
    assert.equal(stage({ performed: true, resultCompleted: true, allRequiredPacsAccepted: true, closureState: 'not_ready' }), 'anomaly');
    assert.equal(stage({ paymentStatus: 'validated', visitExists: false, planConfirmed: true }), 'planning');
    // A legacy dossier is never projected onto the managed lifecycle.
    assert.equal(stage({ managed: false, closureState: 'closed', performed: true }), 'legacy');
  });
});

describe('oversight projections', () => {
  it('payment milestone only', () => {
    assert.equal(paymentMilestone(null), null);
    assert.equal(paymentMilestone({ status: 'awaiting_invoice', rejectionAction: null }), 'awaiting_invoice');
    assert.equal(paymentMilestone({ status: 'awaiting_proof', rejectionAction: null }), 'awaiting_proof');
    assert.equal(paymentMilestone({ status: 'pending_validation', rejectionAction: null }), 'proof_to_validate');
    assert.equal(paymentMilestone({ status: 'validated', rejectionAction: null }), 'validated');
    assert.equal(paymentMilestone({ status: 'rejected', rejectionAction: 'request_new_proof' }), 'awaiting_proof');
    assert.equal(paymentMilestone({ status: 'rejected', rejectionAction: 'reject_dossier' }), 'rejected');
  });

  it('PAC aggregate: 3 FNC, 1 accepted / 1 revision / 1 awaiting review', () => {
    assert.deepEqual(oversightPacAggregate(['accepted', 'revision_requested', 'submitted'], false),
      { accepted: 1, awaitingReview: 1, revisionRequested: 1, awaitingSubmission: 0, allRequiredAccepted: false });
    assert.deepEqual(oversightPacAggregate([], true), { accepted: 0, awaitingReview: 0, revisionRequested: 0, awaitingSubmission: 0, allRequiredAccepted: true });
  });

  it('counts come from the same stages', () => {
    const counts = countOversight(['planning', 'scheduled', 'pac_in_progress', 'ready_for_closure', 'closure_in_signature', 'closed', 'closed', 'anomaly', 'legacy']
      .map(stage => ({ stage: stage as never })));
    assert.deepEqual(counts, { inProgress: 2, pacInProgress: 1, readyForClosure: 1, closureCircuit: 1, closed: 2, anomalies: 1, legacy: 1, all: 9 });
  });

  it('active lifecycle oldest first, then history newest first; ties by request id', () => {
    const item = (requestId: number, stage: string, stepSince: string) => ({ requestId, stage: stage as never, stepSince });
    const ordered = sortOversight([
      item(1, 'closed', '2026-01-01T00:00:00Z'), item(2, 'planning', '2026-03-01T00:00:00Z'),
      item(3, 'closed', '2026-02-01T00:00:00Z'), item(4, 'pac_in_progress', '2026-01-15T00:00:00Z'),
      item(5, 'legacy', '2026-02-01T00:00:00Z'), item(6, 'planning', '2026-03-01T00:00:00Z'),
    ]).map(entry => entry.requestId);
    assert.deepEqual(ordered, [4, 2, 6, 3, 5, 1]);
  });
});
