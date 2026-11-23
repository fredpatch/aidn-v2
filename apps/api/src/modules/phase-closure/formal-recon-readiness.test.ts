import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formalCoreReadiness, type FormalCoreReadinessFacts } from './phase-closure.policy.js';

const complete = (): FormalCoreReadinessFacts => ({
  gateSatisfied: true,
  verifiedFormalReturn: true,
  authoritativeMeeting: { status: 'held' },
  verifiedFinalReport: true,
});

describe('FORMAL-RECON-3 closure readiness', () => {
  it('requires the real Form 010 even when an old letter returned', () => {
    assert.equal(formalCoreReadiness({ ...complete(), gateSatisfied: false }).blockerCode, 'FORMAL_GATE_DOCUMENT_REQUIRED');
  });
  it('requires the gate DG return, authoritative held meeting and final CR', () => {
    assert.equal(formalCoreReadiness({ ...complete(), verifiedFormalReturn: false }).blockerCode, 'FORMAL_RETURN_EVIDENCE_REQUIRED');
    assert.equal(formalCoreReadiness({ ...complete(), authoritativeMeeting: null }).blockerCode, 'FORMAL_MEETING_REQUIRED');
    assert.equal(formalCoreReadiness({ ...complete(), authoritativeMeeting: { status: 'scheduled' } }).blockerCode, 'FORMAL_MEETING_NOT_HELD');
    const incomplete = formalCoreReadiness({ ...complete(), verifiedFinalReport: false });
    assert.equal(incomplete.blockerCode, 'FORMAL_FINAL_REPORT_REQUIRED');
    assert.equal(incomplete.blockerMessage, 'Le CR final de la réunion formelle est requis après le retour signé du postulant.');
  });
  it('does not require a letter or 100% supporting checklist', () => {
    assert.equal(formalCoreReadiness(complete()).ready, true);
  });
});
