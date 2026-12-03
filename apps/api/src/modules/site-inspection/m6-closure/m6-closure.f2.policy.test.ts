import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PacReadinessView } from '../pac/pac.readiness.policy.js';
import {
  decideM6ClosureSendToDg,
  decideM6ClosureSignedReturn,
  deriveM6ClosureState,
  parseM6SignedReturnInput,
  type DgCircuitFacts,
  type M6ClosureFacts,
  type SignedReturnTarget,
} from './m6-closure.policy.js';
import { isTrustedM6Closure, type TrustedClosureEvidence } from './m6-closure.trust.js';

/** INSPECTION-V2F-F2 - pure DG circuit, signed return and trust decisions. */
const ready = { readyForClosureWorkflow: true, allRequiredPacsAccepted: true } as PacReadinessView;
const facts = (patch: Partial<DgCircuitFacts> = {}): DgCircuitFacts => ({
  managed: true, dossierOpen: true, phaseOpen: true, hasM7: false, signatureActor: true, readiness: ready, officialValid: true, ...patch,
});
const target = (patch: Partial<SignedReturnTarget> = {}): SignedReturnTarget => ({
  cancelled: false, completed: false, circuitStatus: 'in_signature_circuit', officialDocumentVersionId: 10, completedByUserId: null, signedAssetId: null, ...patch,
});
const input = { uploadAssetId: 7, expectedOfficialDocumentVersionId: 10 };
const code = (outcome: { kind: string; code?: string }) => outcome.kind === 'deny' ? outcome.code : outcome.kind;

describe('FB-24 F2 send to DG', () => {
  it('applies only for a signature actor on a submitted, ready, valid attempt', () => {
    assert.equal(code(decideM6ClosureSendToDg(facts(), target({ circuitStatus: 'submitted' }), false)), 'apply');
    assert.equal(code(decideM6ClosureSendToDg(facts({ signatureActor: false }), target({ circuitStatus: 'submitted' }), false)), 'INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED');
    assert.equal(code(decideM6ClosureSendToDg(facts(), null, false)), 'INSPECTION_M6_CLOSURE_NOT_FOUND');
    assert.equal(code(decideM6ClosureSendToDg(facts({ managed: false }), target({ circuitStatus: 'submitted' }), false)), 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED');
    assert.equal(code(decideM6ClosureSendToDg(facts(), target({ circuitStatus: 'cancelled', cancelled: true }), false)), 'INSPECTION_M6_CLOSURE_STALE');
    assert.equal(code(decideM6ClosureSendToDg(facts(), target({ completed: true, circuitStatus: 'signed_returned' }), true)), 'INSPECTION_M6_CLOSURE_ALREADY_COMPLETED');
    assert.equal(code(decideM6ClosureSendToDg(facts({ dossierOpen: false }), target({ circuitStatus: 'submitted' }), false)), 'DOSSIER_CLOSED');
    assert.equal(code(decideM6ClosureSendToDg(facts({ phaseOpen: false }), target({ circuitStatus: 'submitted' }), false)), 'INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN');
    assert.equal(code(decideM6ClosureSendToDg(facts({ hasM7: true }), target({ circuitStatus: 'submitted' }), false)), 'INSPECTION_M6_CLOSURE_M7_EXISTS');
    assert.equal(code(decideM6ClosureSendToDg(facts({ readiness: { ...ready, readyForClosureWorkflow: false } }), target({ circuitStatus: 'submitted' }), false)), 'INSPECTION_M6_CLOSURE_NOT_READY');
    assert.equal(code(decideM6ClosureSendToDg(facts({ officialValid: false }), target({ circuitStatus: 'submitted' }), false)), 'INSPECTION_M6_CLOSURE_OFFICIAL_DOCUMENT_INVALID');
  });
  it('an exact retry by the same actor replays; another actor conflicts', () => {
    assert.equal(code(decideM6ClosureSendToDg(facts(), target(), true)), 'replay');
    assert.equal(code(decideM6ClosureSendToDg(facts(), target(), false)), 'INSPECTION_M6_CLOSURE_ALREADY_IN_SIGNATURE');
  });
});

describe('FB-24 F2 signed return', () => {
  it('applies from in_signature_circuit only, pinned to the exact official version', () => {
    assert.equal(code(decideM6ClosureSignedReturn(facts(), target(), input, 3)), 'apply');
    assert.equal(code(decideM6ClosureSignedReturn(facts(), target({ circuitStatus: 'submitted' }), input, 3)), 'INSPECTION_M6_CLOSURE_NOT_IN_SIGNATURE');
    assert.equal(code(decideM6ClosureSignedReturn(facts(), target(), { ...input, expectedOfficialDocumentVersionId: 11 }, 3)), 'INSPECTION_M6_CLOSURE_STALE');
    assert.equal(code(decideM6ClosureSignedReturn(facts(), target({ cancelled: true, circuitStatus: 'cancelled' }), input, 3)), 'INSPECTION_M6_CLOSURE_STALE');
    assert.equal(code(decideM6ClosureSignedReturn(facts({ signatureActor: false }), target(), input, 3)), 'INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED');
    assert.equal(code(decideM6ClosureSignedReturn(facts({ readiness: null }), target(), input, 3)), 'INSPECTION_M6_CLOSURE_NOT_READY');
    assert.equal(code(decideM6ClosureSignedReturn(facts({ officialValid: false }), target(), input, 3)), 'INSPECTION_M6_CLOSURE_OFFICIAL_DOCUMENT_INVALID');
    assert.equal(code(decideM6ClosureSignedReturn(facts(), target({ circuitStatus: 'missing' }), input, 3)), 'INSPECTION_M6_CLOSURE_CIRCUIT_INCOHERENT');
  });
  it('after completion: exact replay by the same actor and asset; anything else conflicts', () => {
    const done = target({ completed: true, circuitStatus: 'signed_returned', completedByUserId: 3, signedAssetId: 7 });
    // Replay does not depend on the now-closed phase.
    assert.equal(code(decideM6ClosureSignedReturn(facts({ phaseOpen: false }), done, input, 3)), 'replay');
    assert.equal(code(decideM6ClosureSignedReturn(facts({ phaseOpen: false }), done, { ...input, uploadAssetId: 8 }, 3)), 'INSPECTION_M6_CLOSURE_ALREADY_COMPLETED');
    assert.equal(code(decideM6ClosureSignedReturn(facts({ phaseOpen: false }), done, input, 4)), 'INSPECTION_M6_CLOSURE_ALREADY_COMPLETED');
  });
  it('input is strictly the asset and the expected official version', () => {
    assert.deepEqual(parseM6SignedReturnInput(input), input);
    for (const bad of [{}, { uploadAssetId: 7 }, { ...input, phaseId: 1 }, { ...input, completedAt: 'x' }, { ...input, uploadAssetId: -1 }, null]) {
      assert.throws(() => parseM6SignedReturnInput(bad), /INSPECTION_M6_SIGNED_RETURN_INPUT_INVALID/);
    }
  });
});

describe('FB-24 F2 trusted closure predicate', () => {
  const at = new Date('2026-12-03T10:00:00.000Z');
  const file = (documentVersionId: number, assetId: number) => ({ documentVersionId, assetId, fileUrl: `/api/files/${assetId}`, originalName: 'x.pdf', mimeType: 'application/pdf' as const, sizeBytes: 9 });
  const valid = (): TrustedClosureEvidence => ({
    phase: { id: 1, requestId: 2, phaseCode: 'M6', status: 'closed', closedAt: new Date(at), closureDocumentUrl: '/api/files/21' },
    attempts: [{
      id: 5, phaseId: 1, requestId: 2, resultPackageId: 3, closureCircuitId: 4, officialDocumentVersionId: 10, signedDocumentVersionId: 11,
      startedByUserId: 9, startedAt: at, completedByUserId: 8, completedAt: new Date(at), cancelledByUserId: null, cancelledAt: null, cancelReason: null,
    }],
    circuit: { id: 4, phaseId: 1, requestId: 2, status: 'signed_returned', signedDocumentUrl: '/api/files/21' } as TrustedClosureEvidence['circuit'],
    resultPackage: { id: 3, phaseId: 1 },
    official: file(10, 20),
    signed: file(11, 21),
  });
  it('holds for a coherent completed closure', () => assert.equal(isTrustedM6Closure(valid()), true));
  it('fails on any broken condition', () => {
    const broken: Array<[string, (e: TrustedClosureEvidence) => void]> = [
      ['missing row', e => { e.attempts = []; }],
      ['two rows', e => { e.attempts = [e.attempts[0], { ...e.attempts[0], id: 6 }]; }],
      ['cancelled', e => { e.attempts[0].cancelledAt = at; }],
      ['incomplete', e => { e.attempts[0].completedAt = null; }],
      ['no completer', e => { e.attempts[0].completedByUserId = null; }],
      ['no signed version', e => { e.attempts[0].signedDocumentVersionId = null; }],
      ['missing signed doc', e => { e.signed = null; }],
      ['broken official doc', e => { e.official = null; }],
      ['signed = official', e => { e.signed = file(10, 20); e.attempts[0].signedDocumentVersionId = 10; }],
      ['wrong circuit state', e => { e.circuit!.status = 'in_signature_circuit'; }],
      ['wrong circuit id', e => { e.circuit!.id = 99; }],
      ['missing circuit', e => { e.circuit = null; }],
      ['M6 open', e => { e.phase.status = 'open'; }],
      ['closed_at mismatch', e => { e.phase.closedAt = new Date(at.getTime() + 1); }],
      ['cross-phase attempt', e => { e.attempts[0].phaseId = 77; }],
      ['cross-phase circuit', e => { e.circuit!.phaseId = 77; }],
      ['cross-phase package', e => { e.resultPackage = { id: 3, phaseId: 77 }; }],
      ['closure document not the signed return', e => { e.phase.closureDocumentUrl = '/api/files/20'; }],
      ['not M6', e => { e.phase.phaseCode = 'M5'; }],
    ];
    for (const [label, mutate] of broken) {
      const evidence = valid();
      mutate(evidence);
      assert.equal(isTrustedM6Closure(evidence), false, label);
    }
  });
});

describe('FB-24 F2 read-model state', () => {
  const base: M6ClosureFacts = {
    managed: true, dossierOpen: true, phaseOpen: false, hasM7: false, member: true, readiness: ready,
    activeAttempt: { circuitStatus: 'signed_returned', completed: true }, trustedCompleted: true, genericCircuit: null,
  };
  it('closed only on the trusted completion; M7 after it is coherent', () => {
    assert.equal(deriveM6ClosureState(base).state, 'closed');
    assert.equal(deriveM6ClosureState({ ...base, hasM7: true }).state, 'closed');
  });
  it('a completed attempt whose evidence broke is an anomaly', () => {
    const derived = deriveM6ClosureState({ ...base, trustedCompleted: false });
    assert.equal(derived.state, 'anomaly');
    assert.ok(derived.anomalies.includes('trusted_closure_evidence_invalid'));
  });
});
