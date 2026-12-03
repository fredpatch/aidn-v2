import fs from 'node:fs/promises';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../../shared/db/index.js';
import { documentVersions, inspectionFncPacSubmissions, uploadAssets } from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import type { InspectionFncPacView, PacSubmissionView, ResultEvidenceFileView } from '../result-evidence/result-evidence.types.js';
import { derivePacState } from './pac.policy.js';
import { decidePacReview } from './pac.review.policy.js';

export interface PacReviewReadContext {
  actorUserId: number;
  activeFinalTeamMember: boolean;
  dossierOpen: boolean;
  phaseCode: string;
  phaseStatus: string;
  hasM7: boolean;
  resultCompleted: boolean;
  resultIntegrityValid: boolean;
}

async function validFile(document: typeof documentVersions.$inferSelect, asset: typeof uploadAssets.$inferSelect): Promise<ResultEvidenceFileView | null> {
  if (document.ownerType !== 'inspection_fnc_pac' || document.ownerId !== asset.linkedOwnerId || asset.linkedOwnerType !== 'inspection_fnc_pac'
    || document.fileUrl !== asset.fileUrl || asset.fileUrl !== fileAddress(asset.id) || document.mimeType !== 'application/pdf' || asset.mimeType !== 'application/pdf'
    || !document.isCurrent || document.trashedAt || asset.orphanedAt) return null;
  const path = resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
  if (!path) return null;
  try {
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) return null;
    await validateFileContent({ filePath: path, originalName: asset.originalName, declaredMime: asset.mimeType });
    return { documentVersionId: document.id, assetId: asset.id, fileUrl: asset.fileUrl, originalName: asset.originalName, mimeType: 'application/pdf', sizeBytes: asset.sizeBytes };
  } catch { return null; }
}

export async function loadPacViewsByFnc(
  executor: DbExecutor,
  fncIds: number[],
  canSubmit: boolean,
  reviewContext?: PacReviewReadContext | ReadonlyMap<number, PacReviewReadContext>,
  queryWhenEmpty = false,
): Promise<Map<number, InspectionFncPacView>> {
  const result = new Map<number, InspectionFncPacView>();
  if (!fncIds.length && !queryWhenEmpty) return result;
  const rows = await executor.select({ submission: inspectionFncPacSubmissions, document: documentVersions, asset: uploadAssets })
    .from(inspectionFncPacSubmissions)
    .leftJoin(documentVersions, and(eq(documentVersions.id, inspectionFncPacSubmissions.documentVersionId), eq(documentVersions.ownerType, 'inspection_fnc_pac'), eq(documentVersions.ownerId, inspectionFncPacSubmissions.id)))
    .leftJoin(uploadAssets, and(eq(uploadAssets.fileUrl, documentVersions.fileUrl), eq(uploadAssets.linkedOwnerType, 'inspection_fnc_pac'), eq(uploadAssets.linkedOwnerId, inspectionFncPacSubmissions.id)))
    .where(fncIds.length ? inArray(inspectionFncPacSubmissions.fncId, fncIds) : sql`false`)
    .orderBy(asc(inspectionFncPacSubmissions.fncId), asc(inspectionFncPacSubmissions.revisionNumber), asc(inspectionFncPacSubmissions.id));
  const projected = await Promise.all(rows.map(async row => ({ row, file: row.document && row.asset ? await validFile(row.document, row.asset) : null })));
  for (const fncId of fncIds) {
    const history: PacSubmissionView[] = projected.filter(item => item.row.submission.fncId === fncId).map(item => ({
      id: item.row.submission.id, revisionNumber: item.row.submission.revisionNumber, submittedAt: item.row.submission.submittedAt,
      reviewDecision: item.row.submission.reviewDecision as 'accepted' | 'revision_requested' | null, reviewReason: item.row.submission.reviewReason,
      reviewedAt: item.row.submission.reviewedAt, reviewedByUserId: item.row.submission.reviewedByUserId, file: item.file,
    }));
    const currentSubmission = history.at(-1) ?? null;
    const integrityBlocker = currentSubmission && !currentSubmission.file ? 'PAC_LATEST_EVIDENCE_INVALID' : null;
    const pacState = derivePacState(currentSubmission ? { reviewDecision: currentSubmission.reviewDecision } : null);
    const context = reviewContext && 'get' in reviewContext ? reviewContext.get(fncId) : reviewContext;
    const reviewOutcome = context ? decidePacReview({
      ...context,
      targetSubmissionId: currentSubmission?.id ?? null,
      currentSubmissionId: currentSubmission?.id ?? null,
      targetEvidenceValid: !!currentSubmission?.file,
      targetReviewDecision: currentSubmission?.reviewDecision ?? null,
      targetReviewReason: currentSubmission?.reviewReason ?? null,
      targetReviewedByUserId: currentSubmission?.reviewedByUserId ?? null,
    }, { decision: 'accepted', reason: null }) : null;
    result.set(fncId, { fncId, pacState, currentSubmission, submissionHistory: history, submissionCount: history.length,
      canApplicantSubmitPac: canSubmit && !integrityBlocker && (pacState === 'awaiting_submission' || pacState === 'revision_requested'),
      canTeamReviewPac: reviewOutcome?.kind === 'apply', integrityBlocker });
  }
  return result;
}
