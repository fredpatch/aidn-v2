import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decideLegacyCircuitRecovery,
  decideM6ClosureCancel,
  decideM6ClosureDeposit,
  deriveM6ClosureState,
  parseM6ClosureDepositInput,
  parseM6ClosureReasonInput,
  type M6ClosureFacts,
} from './m6-closure.policy.js';

const ready = { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true };
const base = (over: Partial<M6ClosureFacts> = {}): M6ClosureFacts => ({
  managed: true, dossierOpen: true, phaseOpen: true, hasM7: false, member: true,
  readiness: ready, activeAttempt: null, trustedCompleted: false, genericCircuit: null, ...over,
});

describe('deriveM6ClosureState', () => {
  it('ready when E3 readiness holds and nothing is in flight', () => {
    assert.deepEqual(deriveM6ClosureState(base()), { state: 'ready_for_courrier', blockers: [], anomalies: [] });
  });
  it('not ready with safe blockers', () => {
    assert.deepEqual(deriveM6ClosureState(base({ readiness: null })).blockers, ['result_not_completed']);
    assert.deepEqual(deriveM6ClosureState(base({ readiness: { ...ready, allRequiredPacsAccepted: false, readyForClosureWorkflow: false } })).blockers, ['pac_not_accepted']);
    assert.deepEqual(deriveM6ClosureState(base({ readiness: { ...ready, readyForClosureWorkflow: false } })).blockers, ['result_integrity_broken']);
    assert.deepEqual(deriveM6ClosureState(base({ genericCircuit: { status: 'submitted' } })), { state: 'not_ready', blockers: ['legacy_closure_circuit_active'], anomalies: [] });
  });
  it('awaiting DG signature while an open attempt exists', () => {
    for (const circuitStatus of ['submitted', 'in_signature_circuit']) {
      assert.equal(deriveM6ClosureState(base({ activeAttempt: { circuitStatus, completed: false } })).state, 'awaiting_dg_signature');
    }
  });
  it('anomalies are read-only and never closed in F1', () => {
    assert.deepEqual(deriveM6ClosureState(base({ phaseOpen: false })).anomalies, ['m6_closed_without_trusted_closure']);
    assert.deepEqual(deriveM6ClosureState(base({ hasM7: true })).anomalies, ['m7_without_trusted_closure']);
    assert.deepEqual(deriveM6ClosureState(base({ genericCircuit: { status: 'signed_returned' } })).anomalies, ['generic_circuit_signed_returned']);
    assert.deepEqual(deriveM6ClosureState(base({ activeAttempt: { circuitStatus: 'cancelled', completed: false } })).anomalies, ['attempt_circuit_incoherent']);
    assert.equal(deriveM6ClosureState(base({ activeAttempt: { circuitStatus: 'submitted', completed: false }, genericCircuit: { status: 'submitted' } })).state, 'anomaly');
  });
});

describe('decideM6ClosureDeposit', () => {
  it('allows a ready, open, managed dossier for a final-team member only', () => {
    assert.equal(decideM6ClosureDeposit(base()), null);
    assert.equal(decideM6ClosureDeposit(base({ member: false })), 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED');
    assert.equal(decideM6ClosureDeposit(base({ managed: false })), 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED');
  });
  it('refuses closed dossier/phase, M7, active attempts, legacy circuits and missing readiness', () => {
    assert.equal(decideM6ClosureDeposit(base({ dossierOpen: false })), 'DOSSIER_CLOSED');
    assert.equal(decideM6ClosureDeposit(base({ phaseOpen: false })), 'INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN');
    assert.equal(decideM6ClosureDeposit(base({ hasM7: true })), 'INSPECTION_M6_CLOSURE_M7_EXISTS');
    assert.equal(decideM6ClosureDeposit(base({ activeAttempt: { circuitStatus: 'submitted', completed: false } })), 'INSPECTION_M6_CLOSURE_ATTEMPT_ACTIVE');
    assert.equal(decideM6ClosureDeposit(base({ genericCircuit: { status: 'in_signature_circuit' } })), 'INSPECTION_M6_CLOSURE_LEGACY_CIRCUIT_ACTIVE');
    assert.equal(decideM6ClosureDeposit(base({ readiness: null })), 'INSPECTION_M6_CLOSURE_NOT_READY');
    assert.equal(decideM6ClosureDeposit(base({ readiness: { ...ready, readyForClosureWorkflow: false } })), 'INSPECTION_M6_CLOSURE_NOT_READY');
  });
});

describe('decideM6ClosureCancel', () => {
  const open = { cancelledAt: null, cancelReason: null, completed: false, circuitStatus: 'submitted' };
  it('applies to an unsigned open attempt, replays the exact same cancellation', () => {
    assert.deepEqual(decideM6ClosureCancel(base(), open, 'Motif'), { kind: 'apply' });
    assert.deepEqual(decideM6ClosureCancel(base(), { ...open, circuitStatus: 'in_signature_circuit' }, 'Motif'), { kind: 'apply' });
    const cancelled = { ...open, cancelledAt: new Date(), cancelReason: 'Motif', circuitStatus: 'cancelled' };
    assert.deepEqual(decideM6ClosureCancel(base(), cancelled, 'Motif'), { kind: 'replay' });
    assert.deepEqual(decideM6ClosureCancel(base(), cancelled, 'Autre'), { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_ALREADY_CANCELLED' });
  });
  it('refuses signed/completed attempts, non-members and missing targets', () => {
    assert.deepEqual(decideM6ClosureCancel(base(), { ...open, completed: true }, 'M'), { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_COMPLETED' });
    assert.deepEqual(decideM6ClosureCancel(base(), { ...open, circuitStatus: 'signed_returned' }, 'M'), { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_COMPLETED' });
    assert.deepEqual(decideM6ClosureCancel(base({ member: false }), open, 'M'), { kind: 'deny', code: 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED' });
    assert.deepEqual(decideM6ClosureCancel(base(), null, 'M'), { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_NOT_FOUND' });
    assert.deepEqual(decideM6ClosureCancel(base({ hasM7: true }), open, 'M'), { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_M7_EXISTS' });
  });
});

describe('decideLegacyCircuitRecovery', () => {
  it('cancels only unsigned circuits no FB-24 attempt owns', () => {
    assert.equal(decideLegacyCircuitRecovery(base(), { status: 'submitted', ownedByAttempt: false }), null);
    assert.equal(decideLegacyCircuitRecovery(base(), { status: 'in_signature_circuit', ownedByAttempt: false }), null);
    assert.equal(decideLegacyCircuitRecovery(base(), { status: 'signed_returned', ownedByAttempt: false }), 'INSPECTION_M6_LEGACY_CIRCUIT_NOT_ACTIVE');
    assert.equal(decideLegacyCircuitRecovery(base(), { status: 'submitted', ownedByAttempt: true }), 'INSPECTION_M6_LEGACY_CIRCUIT_TRUSTED');
    assert.equal(decideLegacyCircuitRecovery(base(), null), 'INSPECTION_M6_LEGACY_CIRCUIT_NOT_FOUND');
    assert.equal(decideLegacyCircuitRecovery(base({ member: false }), { status: 'submitted', ownedByAttempt: false }), 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED');
    assert.equal(decideLegacyCircuitRecovery(base({ managed: false }), { status: 'submitted', ownedByAttempt: false }), 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED');
  });
});

describe('command input', () => {
  it('accepts only the upload asset id, and a bounded trimmed reason', () => {
    assert.deepEqual(parseM6ClosureDepositInput({ uploadAssetId: 4 }), { uploadAssetId: 4 });
    for (const bad of [{}, { uploadAssetId: 0 }, { uploadAssetId: 4, phaseId: 1 }, { uploadAssetId: 4, closureCircuitId: 2 }]) {
      assert.throws(() => parseM6ClosureDepositInput(bad), /INSPECTION_M6_CLOSURE_INPUT_INVALID/);
    }
    assert.deepEqual(parseM6ClosureReasonInput({ reason: '  Courrier   erroné ' }), { reason: 'Courrier erroné' });
    for (const bad of [{}, { reason: '   ' }, { reason: 'x'.repeat(2001) }, { reason: 'ok', extra: 1 }]) {
      assert.throws(() => parseM6ClosureReasonInput(bad), /INSPECTION_M6_CLOSURE_REASON_REQUIRED/);
    }
  });
});
