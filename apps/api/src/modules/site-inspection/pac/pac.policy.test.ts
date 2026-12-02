import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { derivePacState, parsePacSubmissionInput } from './pac.policy.js';

describe('PAC state derivation', () => {
  it('derives awaiting, submitted, revision requested and accepted from the latest submission only', () => {
    assert.equal(derivePacState(null), 'awaiting_submission');
    assert.equal(derivePacState({ reviewDecision: null }), 'submitted');
    assert.equal(derivePacState({ reviewDecision: 'revision_requested' }), 'revision_requested');
    assert.equal(derivePacState({ reviewDecision: 'accepted' }), 'accepted');
  });
});

describe('strict PAC submission input', () => {
  it('accepts only an upload, client UUID and pinned current submission', () => {
    assert.deepEqual(parsePacSubmissionInput({
      uploadAssetId: 12,
      clientSubmissionId: '11111111-1111-4111-8111-111111111111',
      expectedCurrentSubmissionId: null,
    }), {
      uploadAssetId: 12,
      clientSubmissionId: '11111111-1111-4111-8111-111111111111',
      expectedCurrentSubmissionId: null,
    });
    assert.equal(parsePacSubmissionInput({
      uploadAssetId: 13,
      clientSubmissionId: '22222222-2222-4222-8222-222222222222',
      expectedCurrentSubmissionId: 9,
    }).expectedCurrentSubmissionId, 9);
  });

  it('rejects malformed identities and every client-controlled business field', () => {
    for (const value of [
      { uploadAssetId: 0, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null },
      { uploadAssetId: 1, clientSubmissionId: 'no', expectedCurrentSubmissionId: null },
      { uploadAssetId: 1, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: 0 },
      { uploadAssetId: 1, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null, revisionNumber: 1 },
      { uploadAssetId: 1, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null, reviewDecision: 'accepted' },
    ]) assert.throws(() => parsePacSubmissionInput(value), /PAC_SUBMISSION_INPUT_INVALID/);
  });
});
