/** INSPECTION-V2H-H2B - trusted M7 closure courrier: the DG-signed return of
 *  the generic FB-11 circuit (phase_closure_circuits), pinned as the M7
 *  phase's current phase_closure_document and physically valid. Unlike M6 it
 *  never proves that M7 is closed: it is the prerequisite of the invitation.
 *  M7 itself closes on the physical handover (H1). */
import fs from 'node:fs/promises';
import { and, eq, ne } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../../shared/db/index.js';
import { documentVersions, phaseClosureCircuits, phases, uploadAssets } from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { validPinnedPdf } from '../../site-inspection/m6-closure/m6-closure.trust.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';

export type M7ClosureCircuit = typeof phaseClosureCircuits.$inferSelect;

/** The non-cancelled circuit of an M7 phase (at most one by index). */
export async function activeM7ClosureCircuit(executor: DbExecutor, m7PhaseId: number): Promise<M7ClosureCircuit | null> {
  const [circuit] = await executor
    .select()
    .from(phaseClosureCircuits)
    .where(and(eq(phaseClosureCircuits.phaseId, m7PhaseId), ne(phaseClosureCircuits.status, 'cancelled')));
  return circuit ?? null;
}

/** The current phase_closure_document version of the phase is exactly
 *  `fileUrl`, linked to this phase, a valid PDF on disk. */
export async function isCurrentValidM7ClosureDocument(executor: DbExecutor, m7PhaseId: number, fileUrl: string | null): Promise<boolean> {
  if (!fileUrl) return false;
  const [found] = await executor
    .select({ document: documentVersions, asset: uploadAssets })
    .from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(and(
      eq(documentVersions.ownerType, 'phase_closure_document'),
      eq(documentVersions.ownerId, m7PhaseId),
      eq(documentVersions.isCurrent, true),
      eq(documentVersions.fileUrl, fileUrl),
    ));
  return !!found && (await validPinnedPdf(found.document, found.asset, 'phase_closure_document', m7PhaseId)) !== null;
}

/** True only for a coherent signed return of this M7 phase. */
export async function hasTrustedM7Closure(executor: DbExecutor, m7PhaseId: number): Promise<boolean> {
  const [phase] = await executor.select().from(phases).where(eq(phases.id, m7PhaseId));
  if (!phase || phase.phaseCode !== 'M7') return false;
  const circuit = await activeM7ClosureCircuit(executor, m7PhaseId);
  if (!circuit || circuit.status !== 'signed_returned' || !circuit.signedAt) return false;
  if (circuit.requestId !== phase.requestId || circuit.signedDocumentUrl === circuit.draftDocumentUrl) return false;
  return isCurrentValidM7ClosureDocument(executor, m7PhaseId, circuit.signedDocumentUrl);
}

/** A real, non-empty PDF upload, checked before anything is locked. */
export async function assertValidM7ClosurePdf(executor: DbExecutor, assetId: number): Promise<void> {
  const [asset] = await executor.select().from(uploadAssets).where(eq(uploadAssets.id, assetId));
  const path = asset ? resolveStoragePath(UPLOADS_ROOT, asset.storageKey) : null;
  try {
    if (!asset || !path || asset.mimeType !== 'application/pdf' || asset.fileUrl !== fileAddress(asset.id)) throw new Error('invalid');
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) throw new Error('invalid');
    await validateFileContent({ filePath: path, originalName: asset.originalName, declaredMime: asset.mimeType });
  } catch {
    throw new Error('M7_CLOSURE_FILE_INVALID');
  }
}
