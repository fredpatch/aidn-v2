import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { areAllRequiredPacsAccepted, isM6ReadyForClosureWorkflow, toPacReadinessView, type PacReadinessFncFacts } from './pac.readiness.policy.js';
import { decideDeliveryOpening, decideGenericM6Closure } from './m6-closure.guard.js';

const accepted = (fncId: number, evidenceValid = true): PacReadinessFncFacts => ({ fncId, latest: { reviewDecision: 'accepted', evidenceValid } });
const submitted = (fncId: number): PacReadinessFncFacts => ({ fncId, latest: { reviewDecision: null, evidenceValid: true } });
const revision = (fncId: number): PacReadinessFncFacts => ({ fncId, latest: { reviewDecision: 'revision_requested', evidenceValid: true } });
const missing = (fncId: number): PacReadinessFncFacts => ({ fncId, latest: null });

describe('areAllRequiredPacsAccepted', () => {
  it('zero FNC requires no PAC', () => {
    assert.deepEqual(areAllRequiredPacsAccepted([]), { accepted: true, fncCount: 0, acceptedCount: 0, blockers: [] });
  });

  it('evaluates one FNC by its latest submission state', () => {
    assert.deepEqual(areAllRequiredPacsAccepted([missing(7)]), { accepted: false, fncCount: 1, acceptedCount: 0, blockers: ['pac_missing:7'] });
    assert.deepEqual(areAllRequiredPacsAccepted([submitted(7)]).blockers, ['pac_awaiting_review:7']);
    assert.deepEqual(areAllRequiredPacsAccepted([revision(7)]).blockers, ['pac_revision_requested:7']);
    assert.deepEqual(areAllRequiredPacsAccepted([accepted(7)]), { accepted: true, fncCount: 1, acceptedCount: 1, blockers: [] });
  });

  it('aggregates many FNCs: all accepted, or one blocker keeps the dossier not ready', () => {
    assert.equal(areAllRequiredPacsAccepted([accepted(1), accepted(2), accepted(3)]).accepted, true);
    assert.deepEqual(areAllRequiredPacsAccepted([accepted(1), accepted(2), revision(3)]), { accepted: false, fncCount: 3, acceptedCount: 2, blockers: ['pac_revision_requested:3'] });
    assert.deepEqual(areAllRequiredPacsAccepted([accepted(1), accepted(2), accepted(3)]), { accepted: true, fncCount: 3, acceptedCount: 3, blockers: [] });
  });

  it('accepted latest with a broken PDF is not accepted', () => {
    assert.deepEqual(areAllRequiredPacsAccepted([accepted(4, false)]), { accepted: false, fncCount: 1, acceptedCount: 0, blockers: ['pac_document_invalid:4'] });
  });

  it('returns exact, FNC-ordered blockers whatever the input order', () => {
    const facts = [accepted(40, false), revision(30), missing(10), submitted(20), accepted(50)];
    assert.deepEqual(areAllRequiredPacsAccepted(facts).blockers, ['pac_missing:10', 'pac_awaiting_review:20', 'pac_revision_requested:30', 'pac_document_invalid:40']);
    assert.deepEqual(areAllRequiredPacsAccepted([...facts].reverse()).blockers, areAllRequiredPacsAccepted(facts).blockers);
  });
});

describe('isM6ReadyForClosureWorkflow', () => {
  const ok = areAllRequiredPacsAccepted([]);
  it('requires a completed result, live D3 integrity and the PAC aggregate', () => {
    assert.equal(isM6ReadyForClosureWorkflow({ resultCompleted: true, resultIntegrityValid: true, pacs: ok }), true);
    assert.equal(isM6ReadyForClosureWorkflow({ resultCompleted: false, resultIntegrityValid: true, pacs: ok }), false);
    assert.equal(isM6ReadyForClosureWorkflow({ resultCompleted: true, resultIntegrityValid: false, pacs: ok }), false);
    assert.equal(isM6ReadyForClosureWorkflow({ resultCompleted: true, resultIntegrityValid: true, pacs: areAllRequiredPacsAccepted([submitted(1)]) }), false);
  });
  it('keeps the PAC aggregate separate from broken D3 integrity', () => {
    const view = toPacReadinessView({ resultCompleted: true, resultIntegrityValid: false, pacs: areAllRequiredPacsAccepted([accepted(1)]) });
    assert.deepEqual(view, { fncCount: 1, acceptedCount: 1, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: false });
  });
});

describe('managed M6/M7 guards', () => {
  it('legacy M6 keeps the generic rules; managed M6 is always refused, readiness never authorizes it', () => {
    assert.equal(decideGenericM6Closure({ managed: false }), null);
    assert.equal(decideGenericM6Closure({ managed: true }), 'INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED');
  });
  it('M7 needs a closed M6; managed M6 also needs trusted FB-24 closure provenance', () => {
    assert.equal(decideDeliveryOpening({ m6Status: null, managed: false, trustedManagedClosure: false }), 'M6_NOT_CLOSED');
    assert.equal(decideDeliveryOpening({ m6Status: 'open', managed: true, trustedManagedClosure: false }), 'M6_NOT_CLOSED');
    assert.equal(decideDeliveryOpening({ m6Status: 'closed', managed: true, trustedManagedClosure: false }), 'INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED');
    assert.equal(decideDeliveryOpening({ m6Status: 'closed', managed: false, trustedManagedClosure: false }), null);
    assert.equal(decideDeliveryOpening({ m6Status: 'closed', managed: true, trustedManagedClosure: true }), null);
    assert.equal(decideDeliveryOpening({ m6Status: 'open', managed: true, trustedManagedClosure: true }), 'M6_NOT_CLOSED');
  });
});
