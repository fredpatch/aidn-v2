import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decideResultEvidenceMutation,
  deriveResultEvidenceState,
  isInspectionResultPackageComplete,
  parseClosurePreparedInput,
  parseClosureSignedInput,
  parseCreateFncInput,
  parseFncDocumentInput,
  parseSupervisionInput,
  parseUpdateFncInput,
  type ResultEvidenceMutationFacts,
} from './result-evidence.policy.js';

const openFacts = (overrides: Partial<ResultEvidenceMutationFacts> = {}): ResultEvidenceMutationFacts => ({
  dossierStatus: 'in_progress',
  phaseCode: 'M6',
  phaseStatus: 'open',
  hasM7: false,
  managedInspection: true,
  packageExists: true,
  packageCoherent: true,
  visitStatus: 'held',
  member: true,
  completedAt: null,
  ...overrides,
});

describe('D2 mutation policy', () => {
  it('accepts only an active final-team member in an open coherent held-package context', () => {
    assert.equal(decideResultEvidenceMutation(openFacts()), null);
    const cases: Array<[Partial<ResultEvidenceMutationFacts>, string]> = [
      [{ dossierStatus: 'rejected' }, 'DOSSIER_CLOSED'],
      [{ phaseCode: 'M5' }, 'RESULT_EVIDENCE_PHASE_NOT_FOUND'],
      [{ phaseStatus: 'closed' }, 'RESULT_EVIDENCE_PHASE_NOT_OPEN'],
      [{ hasM7: true }, 'RESULT_EVIDENCE_PHASE_PASSED'],
      [{ managedInspection: false }, 'RESULT_EVIDENCE_MANAGED_INSPECTION_REQUIRED'],
      [{ packageExists: false }, 'RESULT_EVIDENCE_PACKAGE_REQUIRED'],
      [{ packageCoherent: false }, 'RESULT_EVIDENCE_PACKAGE_INTEGRITY_CONFLICT'],
      [{ visitStatus: 'scheduled' }, 'RESULT_EVIDENCE_VISIT_NOT_HELD'],
      [{ member: false }, 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED'],
      [{ completedAt: new Date('2026-11-30T08:00:00Z') }, 'RESULT_EVIDENCE_PACKAGE_COMPLETED'],
    ];
    for (const [change, expected] of cases) assert.equal(decideResultEvidenceMutation(openFacts(change)), expected);
  });
});

describe('D2 evidence state', () => {
  it('treats zero FNC as valid once supervision is valid', () => {
    assert.equal(deriveResultEvidenceState(false, []), 'awaiting_result_evidence');
    assert.equal(deriveResultEvidenceState(true, []), 'result_evidence_ready_for_closure_cr');
  });

  it('reports progress until every existing FNC owns a valid PDF', () => {
    assert.equal(deriveResultEvidenceState(true, [true, false]), 'result_evidence_in_progress');
    assert.equal(deriveResultEvidenceState(true, [true, true]), 'result_evidence_ready_for_closure_cr');
    assert.equal(deriveResultEvidenceState(false, [true]), 'result_evidence_in_progress');
  });
});

describe('strict D2 command inputs', () => {
  it('normalizes FNC metadata and accepts an optional first PDF', () => {
    assert.deepEqual(parseCreateFncInput({
      clientCreationId: '974795d3-c741-4f66-9a1f-f715c1ca6ee0',
      businessReference: '  FNC-01  ',
      description: '  Fixation non conforme  ',
      expectedRevision: 4,
    }), {
      clientCreationId: '974795d3-c741-4f66-9a1f-f715c1ca6ee0',
      businessReference: 'FNC-01',
      description: 'Fixation non conforme',
      expectedRevision: 4,
    });
    assert.equal(parseCreateFncInput({
      clientCreationId: '974795d3-c741-4f66-9a1f-f715c1ca6ee0',
      description: 'Écart',
      uploadAssetId: 23,
      expectedRevision: 0,
    }).uploadAssetId, 23);
  });

  it('pins supervision and FNC documents to revision and current version', () => {
    assert.deepEqual(parseSupervisionInput({ uploadAssetId: 5, expectedRevision: 2, expectedDocumentVersionId: null }), {
      uploadAssetId: 5, expectedRevision: 2, expectedDocumentVersionId: null,
    });
    assert.deepEqual(parseFncDocumentInput({ uploadAssetId: 6, expectedRevision: 3, expectedDocumentVersionId: 11 }), {
      uploadAssetId: 6, expectedRevision: 3, expectedDocumentVersionId: 11,
    });
    assert.deepEqual(parseUpdateFncInput({ businessReference: null, description: '  Corrigé  ', expectedRevision: 4 }), {
      businessReference: null, description: 'Corrigé', expectedRevision: 4,
    });
  });

  it('rejects blank, overlong, malformed, negative, and client-controlled fields', () => {
    const invalid = [
      () => parseCreateFncInput({ clientCreationId: 'no', description: 'x', expectedRevision: 0 }),
      () => parseCreateFncInput({ clientCreationId: '974795d3-c741-4f66-9a1f-f715c1ca6ee0', description: ' ', expectedRevision: 0 }),
      () => parseCreateFncInput({ clientCreationId: '974795d3-c741-4f66-9a1f-f715c1ca6ee0', description: 'x'.repeat(4001), expectedRevision: 0 }),
      () => parseCreateFncInput({ clientCreationId: '974795d3-c741-4f66-9a1f-f715c1ca6ee0', businessReference: 'x'.repeat(101), description: 'x', expectedRevision: 0 }),
      () => parseSupervisionInput({ uploadAssetId: 1, expectedRevision: -1, expectedDocumentVersionId: null }),
      () => parseSupervisionInput({ uploadAssetId: 1, expectedRevision: 0, expectedDocumentVersionId: null, packageId: 9 }),
      () => parseUpdateFncInput({ description: 'x', expectedRevision: 0, status: 'accepted' }),
    ];
    for (const parse of invalid) assert.throws(parse, /RESULT_EVIDENCE_INPUT_INVALID/);
  });
});

describe('D3 package completeness', () => {
  it('accepts zero FNC only with held inspection, coherent package, supervision and both valid closure CR versions', () => {
    assert.equal(isInspectionResultPackageComplete({
      inspectionHeld: true,
      packageCoherent: true,
      supervisionValid: true,
      closurePreparedValid: true,
      closureSignedValid: true,
      fncs: [],
    }).complete, true);
  });

  it('identifies every incomplete FNC and every missing result component', () => {
    assert.deepEqual(isInspectionResultPackageComplete({
      inspectionHeld: true,
      packageCoherent: true,
      supervisionValid: false,
      closurePreparedValid: true,
      closureSignedValid: false,
      fncs: [{ id: 14, documentValid: true }, { id: 15, documentValid: false }],
    }), {
      complete: false,
      blockers: ['supervision_report_missing', 'closure_signed_cr_missing', 'fnc_document_missing:15'],
      incompleteFncIds: [15],
    });
  });
});

describe('strict D3 closure CR inputs', () => {
  it('pins prepared replacement and signed return to exact authoritative versions', () => {
    assert.deepEqual(parseClosurePreparedInput({ uploadAssetId: 8, expectedRevision: 4, expectedDocumentVersionId: null }), {
      uploadAssetId: 8, expectedRevision: 4, expectedDocumentVersionId: null,
    });
    // ANO-16 - the applicant pins the prepared CR only; no revision, no actor.
    assert.deepEqual(parseClosureSignedInput({ uploadAssetId: 9, expectedPreparedDocumentVersionId: 22 }), {
      uploadAssetId: 9, expectedPreparedDocumentVersionId: 22,
    });
    assert.throws(() => parseClosureSignedInput({ uploadAssetId: 9, expectedRevision: 5, expectedPreparedDocumentVersionId: 22 }), /RESULT_EVIDENCE_INPUT_INVALID/);
  });

  it('rejects client-controlled authorship and completion fields', () => {
    assert.throws(() => parseClosureSignedInput({
      uploadAssetId: 9, expectedPreparedDocumentVersionId: 22, completedAt: new Date().toISOString(),
    }), /RESULT_EVIDENCE_INPUT_INVALID/);
    assert.throws(() => parseClosureSignedInput({
      uploadAssetId: 9, expectedPreparedDocumentVersionId: 22, applicantId: 3,
    }), /RESULT_EVIDENCE_INPUT_INVALID/);
  });
});
