import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decidePacReview, parsePacReviewCommand, type PacReviewPolicyFacts } from './pac.review.policy.js';

const eligible = (overrides: Partial<PacReviewPolicyFacts> = {}): PacReviewPolicyFacts => ({
  actorUserId: 7,
  activeFinalTeamMember: true,
  dossierOpen: true,
  phaseCode: 'M6',
  phaseStatus: 'open',
  hasM7: false,
  resultCompleted: true,
  resultIntegrityValid: true,
  targetEvidenceValid: true,
  targetSubmissionId: 41,
  currentSubmissionId: 41,
  targetReviewDecision: null,
  targetReviewReason: null,
  targetReviewedByUserId: null,
  ...overrides,
});

describe('strict PAC review command', () => {
  it('accepts only acceptance without a reason or a normalized revision reason', () => {
    assert.deepEqual(parsePacReviewCommand({ decision: 'accepted' }), { decision: 'accepted', reason: null });
    assert.deepEqual(parsePacReviewCommand({ decision: 'revision_requested', reason: '  Corriger   la date  ' }), {
      decision: 'revision_requested', reason: 'Corriger la date',
    });
  });

  it('rejects unknown decisions, fields, blank/long revision reasons and acceptance notes', () => {
    for (const input of [
      {}, { decision: 'rejected' }, { decision: 'accepted', reason: '' }, { decision: 'accepted', note: 'ok' },
      { decision: 'revision_requested' }, { decision: 'revision_requested', reason: '   ' },
      { decision: 'revision_requested', reason: 'x'.repeat(2001) },
    ]) assert.throws(() => parsePacReviewCommand(input), /PAC_REVIEW_INPUT_INVALID/);
  });
});

describe('PAC review eligibility, stale and replay policy', () => {
  it('applies only to an eligible current unreviewed submission', () => {
    assert.deepEqual(decidePacReview(eligible(), { decision: 'accepted', reason: null }), { kind: 'apply' });
  });

  it('checks the authoritative current target before considering replay', () => {
    assert.deepEqual(decidePacReview(eligible({ currentSubmissionId: 42, targetReviewDecision: 'accepted', targetReviewedByUserId: 7 }), { decision: 'accepted', reason: null }), {
      kind: 'deny', code: 'PAC_REVIEW_SUBMISSION_STALE',
    });
  });

  it('replays only an exact same-reviewer decision and normalized reason before already-reviewed', () => {
    assert.deepEqual(decidePacReview(eligible({ targetReviewDecision: 'accepted', targetReviewedByUserId: 7 }), { decision: 'accepted', reason: null }), { kind: 'replay' });
    assert.deepEqual(decidePacReview(eligible({ targetReviewDecision: 'revision_requested', targetReviewReason: 'Corriger la date', targetReviewedByUserId: 7 }), { decision: 'revision_requested', reason: 'Corriger la date' }), { kind: 'replay' });
    for (const facts of [
      eligible({ targetReviewDecision: 'accepted', targetReviewedByUserId: 8 }),
      eligible({ targetReviewDecision: 'revision_requested', targetReviewReason: 'Autre', targetReviewedByUserId: 7 }),
      eligible({ targetReviewDecision: 'revision_requested', targetReviewReason: 'Corriger la date', targetReviewedByUserId: 8 }),
    ]) assert.deepEqual(decidePacReview(facts, { decision: 'accepted', reason: null }), { kind: 'deny', code: 'PAC_REVIEW_ALREADY_REVIEWED' });
  });

  it('owns every actor and inspection-context eligibility decision', () => {
    const cases: Array<[Partial<PacReviewPolicyFacts>, string]> = [
      [{ activeFinalTeamMember: false }, 'PAC_REVIEW_TEAM_MEMBERSHIP_REQUIRED'],
      [{ dossierOpen: false }, 'PAC_REVIEW_DOSSIER_CLOSED'],
      [{ phaseCode: 'M5' }, 'PAC_REVIEW_PHASE_NOT_OPEN'],
      [{ phaseStatus: 'closed' }, 'PAC_REVIEW_PHASE_NOT_OPEN'],
      [{ hasM7: true }, 'PAC_REVIEW_M7_EXISTS'],
      [{ resultCompleted: false }, 'PAC_REVIEW_RESULT_NOT_COMPLETED'],
      [{ resultIntegrityValid: false }, 'PAC_REVIEW_RESULT_INTEGRITY_BROKEN'],
      [{ targetSubmissionId: null }, 'PAC_REVIEW_SUBMISSION_NOT_FOUND'],
      [{ targetEvidenceValid: false }, 'PAC_REVIEW_DOCUMENT_INVALID'],
    ];
    for (const [overrides, code] of cases) assert.deepEqual(decidePacReview(eligible(overrides), { decision: 'accepted', reason: null }), { kind: 'deny', code });
  });
});
