import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { parseFileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../shared/db/index.js';
import {
  dgCircuitDocuments,
  meetings,
  documentVersions,
  uploadAssets,
  phases,
} from '../../shared/db/schema.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import type { UploadOwnerType } from '../uploads/uploads.types.js';
export async function assertPreEvaluationDnReturned(tx: DbExecutor, requestId: number) {
  const rows = await tx
    .select({ entityType: dgCircuitDocuments.entityType, status: dgCircuitDocuments.status })
    .from(dgCircuitDocuments)
    .where(
      and(
        eq(dgCircuitDocuments.requestId, requestId),
        inArray(dgCircuitDocuments.entityType, ['pre_evaluation', 'pre_evaluation_dn_annotation'])
      )
    );
  if (
    !['pre_evaluation', 'pre_evaluation_dn_annotation'].every((type) =>
      rows.some((r) => r.entityType === type && r.status === 'pending_review')
    )
  )
    throw new Error('PRE_EVALUATION_DN_RETURN_REQUIRED');
  await assertRequestOrientationFinal(tx, requestId);
}
export async function assertRequestOrientationFinal(tx: DbExecutor, requestId: number) {
  const [phase] = await tx
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M3')));
  if (!phase || phase.status !== 'open') throw new Error('PRELIMINARY_NOT_OPEN');
  await assertOrientationFinal(tx, phase.id);
}
export async function assertFirstDgReturned(tx: DbExecutor, requestId: number) {
  await assertRequestOrientationFinal(tx, requestId);
  const [first] = await tx
    .select()
    .from(dgCircuitDocuments)
    .where(
      and(
        eq(dgCircuitDocuments.requestId, requestId),
        eq(dgCircuitDocuments.entityType, 'pre_evaluation')
      )
    );
  if (first?.status !== 'pending_review') throw new Error('PRELIMINARY_DG_RETURN_REQUIRED');
}
export async function assertOrientationFinal(tx: DbExecutor, phaseId: number) {
  const [meeting] = await tx
    .select()
    .from(meetings)
    .where(
      and(
        eq(meetings.phaseId, phaseId),
        eq(meetings.meetingType, 'orientation'),
        ne(meetings.status, 'rescheduled')
      )
    )
    .orderBy(desc(meetings.id));
  if (meeting?.status !== 'held') throw new Error('ORIENTATION_NOT_HELD');
  if (!meeting.finalCrDocumentUrl) throw new Error('ORIENTATION_FINAL_REPORT_REQUIRED');
}
export async function requireCurrentDocument(
  tx: DbExecutor,
  ownerType: UploadOwnerType,
  ownerId: number,
  url: string | null
) {
  const id = parseFileAddress(url);
  if (!id) throw new Error('PROPOSAL_DOCUMENT_REQUIRED');
  const [asset] = await tx.select().from(uploadAssets).where(eq(uploadAssets.id, id));
  const [version] = await tx
    .select({ id: documentVersions.id })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.ownerType, ownerType),
        eq(documentVersions.ownerId, ownerId),
        eq(documentVersions.fileUrl, url!),
        eq(documentVersions.isCurrent, true)
      )
    );
  if (
    !asset ||
    asset.orphanedAt ||
    asset.linkedOwnerType !== ownerType ||
    asset.linkedOwnerId !== ownerId ||
    !version ||
    !storedFileExistsIn(UPLOADS_ROOT, asset.storageKey)
  )
    throw new Error('PROPOSAL_DOCUMENT_REQUIRED');
  return asset;
}
