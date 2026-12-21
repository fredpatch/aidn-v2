import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createInspectionFnc,
  recordClosureMeetingPreparedCr,
  recordApplicantClosureMeetingSignedReturn,
  recordInspectionFncDocument,
  recordSupervisionReport,
  updateInspectionFnc,
  reviewPacSubmission,
} from '../site-inspection.controller.js';

function response() {
  let status = 200;
  let body: unknown;
  const res = {
    status(value: number) { status = value; return this; },
    json(value: unknown) { body = value; return this; },
  } as unknown as Response;
  return { res, result: () => ({ status, body }) };
}

function request(params: Record<string, string>, body: unknown): Request {
  return { params, body, user: { userId: 1, roles: [] }, applicant: { applicantId: 9 } } as unknown as Request;
}

describe('D2 result-evidence HTTP boundary', () => {
  it('rejects invalid route identities before any database lookup', async () => {
    for (const [handler, params] of [
      [recordSupervisionReport, { phaseId: '0' }],
      [createInspectionFnc, { phaseId: 'NaN' }],
      [updateInspectionFnc, { fncId: '-4' }],
      [recordInspectionFncDocument, { fncId: '2.5' }],
      [recordClosureMeetingPreparedCr, { phaseId: '0' }],
      [recordApplicantClosureMeetingSignedReturn, { phaseId: '-1' }],
      [reviewPacSubmission, { submissionId: '0' }],
    ] as const) {
      const target = response();
      await handler(request(params, {}), target.res);
      assert.deepEqual(target.result(), { status: 400, body: { message: 'Les données de preuve de résultat sont invalides.', code: 'RESULT_EVIDENCE_INPUT_INVALID' } });
    }
  });

  it('strictly rejects client-controlled package, actor, state and completion fields', async () => {
    const cases = [
      [recordSupervisionReport, { phaseId: '1' }, { uploadAssetId: 1, expectedRevision: 0, expectedDocumentVersionId: null, packageId: 1 }],
      [createInspectionFnc, { phaseId: '1' }, { clientCreationId: '11111111-1111-4111-8111-111111111111', description: 'x', expectedRevision: 0, actorUserId: 2 }],
      [updateInspectionFnc, { fncId: '1' }, { description: 'x', expectedRevision: 0, completedAt: new Date().toISOString() }],
      [recordInspectionFncDocument, { fncId: '1' }, { uploadAssetId: 1, expectedRevision: 0, expectedDocumentVersionId: null, status: 'published' }],
      [recordClosureMeetingPreparedCr, { phaseId: '1' }, { uploadAssetId: 1, expectedRevision: 0, expectedDocumentVersionId: null, publishedAt: new Date().toISOString() }],
      [recordApplicantClosureMeetingSignedReturn, { phaseId: '1' }, { uploadAssetId: 2, expectedPreparedDocumentVersionId: 3, signedBy: 4 }],
      // ANO-16 - the applicant comes from authentication only.
      [recordApplicantClosureMeetingSignedReturn, { phaseId: '1' }, { uploadAssetId: 2, expectedPreparedDocumentVersionId: 3, applicantId: 9 }],
      [recordApplicantClosureMeetingSignedReturn, { phaseId: '1' }, { uploadAssetId: 2, expectedPreparedDocumentVersionId: 3, expectedRevision: 1 }],
    ] as const;
    for (const [handler, params, body] of cases) {
      const target = response();
      await handler(request(params, body), target.res);
      assert.equal(target.result().status, 400);
      assert.equal((target.result().body as { code: string }).code, 'RESULT_EVIDENCE_INPUT_INVALID');
    }
  });
});
