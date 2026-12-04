import fs from 'node:fs/promises';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../../shared/db/index.js';
import { documentVersions, inspectionM6Closures, inspectionResultPackages, phaseClosureCircuits, phases, uploadAssets } from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import type { ResultEvidenceFileView } from '../result-evidence/result-evidence.types.js';

/** INSPECTION-V2F-F2 - trusted provenance of a managed M6 closure. The only
 *  authority for managed M7 opening and for the applicant's signed courrier:
 *  never inferred from phases.status, closed_at or a generic closure circuit. */

export const M6_OFFICIAL_OWNER = 'inspection_m6_closure_courrier' as const;
export const M6_SIGNED_OWNER = 'inspection_m6_closure_courrier_signed' as const;

type ClosureRow = typeof inspectionM6Closures.$inferSelect;
type CircuitRow = typeof phaseClosureCircuits.$inferSelect;

/** INSPECTION-V2G - the database half of the pinned-PDF check (owner, asset
 *  link, address, PDF mime, current, not trashed/orphaned). No disk access:
 *  list read models use it alone; every protected read adds validPinnedPdf. */
export function pinnedPdfRecord(document: typeof documentVersions.$inferSelect, asset: typeof uploadAssets.$inferSelect, ownerType: string, ownerId: number): ResultEvidenceFileView | null {
  if (document.ownerType !== ownerType || document.ownerId !== ownerId || asset.linkedOwnerType !== ownerType || asset.linkedOwnerId !== ownerId
    || document.fileUrl !== asset.fileUrl || asset.fileUrl !== fileAddress(asset.id) || document.mimeType !== 'application/pdf' || asset.mimeType !== 'application/pdf'
    || !document.isCurrent || document.trashedAt || asset.orphanedAt) return null;
  return { documentVersionId: document.id, assetId: asset.id, fileUrl: asset.fileUrl, originalName: asset.originalName, mimeType: 'application/pdf', sizeBytes: asset.sizeBytes };
}

/** Live integrity of a pinned PDF: owner, asset link, address, physical file and content. */
export async function validPinnedPdf(document: typeof documentVersions.$inferSelect, asset: typeof uploadAssets.$inferSelect, ownerType: string, ownerId: number): Promise<ResultEvidenceFileView | null> {
  if (!pinnedPdfRecord(document, asset, ownerType, ownerId)) return null;
  const path = resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
  if (!path) return null;
  try {
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) return null;
    await validateFileContent({ filePath: path, originalName: asset.originalName, declaredMime: asset.mimeType });
    return { documentVersionId: document.id, assetId: asset.id, fileUrl: asset.fileUrl, originalName: asset.originalName, mimeType: 'application/pdf', sizeBytes: asset.sizeBytes };
  } catch { return null; }
}

export interface TrustedClosureEvidence {
  phase: { id: number; requestId: number; phaseCode: string; status: string; closedAt: Date | null; closureDocumentUrl: string | null };
  /** Every non-cancelled attempt of the phase (at most one by constraint). */
  attempts: ClosureRow[];
  circuit: CircuitRow | null;
  resultPackage: { id: number; phaseId: number } | null;
  official: ResultEvidenceFileView | null;
  signed: ResultEvidenceFileView | null;
}

/** Pure: every condition of a trusted FB-24 completion. Any broken link is false. */
export function isTrustedM6Closure(evidence: TrustedClosureEvidence): boolean {
  const { phase, circuit, resultPackage, official, signed } = evidence;
  if (evidence.attempts.length !== 1) return false;
  const [attempt] = evidence.attempts;
  if (attempt.cancelledAt || !attempt.completedAt || !attempt.completedByUserId || !attempt.signedDocumentVersionId) return false;
  if (phase.phaseCode !== 'M6' || phase.status !== 'closed' || !phase.closedAt || phase.closedAt.getTime() !== attempt.completedAt.getTime()) return false;
  if (attempt.phaseId !== phase.id || attempt.requestId !== phase.requestId) return false;
  if (!circuit || circuit.id !== attempt.closureCircuitId || circuit.phaseId !== phase.id || circuit.requestId !== phase.requestId
    || circuit.status !== 'signed_returned') return false;
  if (!resultPackage || resultPackage.id !== attempt.resultPackageId || resultPackage.phaseId !== phase.id) return false;
  if (attempt.signedDocumentVersionId === attempt.officialDocumentVersionId) return false;
  if (!official || official.documentVersionId !== attempt.officialDocumentVersionId) return false;
  if (!signed || signed.documentVersionId !== attempt.signedDocumentVersionId || signed.assetId === official.assetId) return false;
  return phase.closureDocumentUrl === signed.fileUrl && circuit.signedDocumentUrl === signed.fileUrl;
}

/** The pinned official and signed courriers of one attempt, validated live. */
export async function loadPinnedCourriers(executor: DbExecutor, attempt: ClosureRow): Promise<{ official: ResultEvidenceFileView | null; signed: ResultEvidenceFileView | null }> {
  const ids = [attempt.officialDocumentVersionId, ...(attempt.signedDocumentVersionId ? [attempt.signedDocumentVersionId] : [])];
  const rows = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(inArray(documentVersions.id, ids));
  const pick = async (id: number | null, ownerType: string) => {
    const row = id ? rows.find(candidate => candidate.document.id === id) : undefined;
    return row ? validPinnedPdf(row.document, row.asset, ownerType, attempt.id) : null;
  };
  return { official: await pick(attempt.officialDocumentVersionId, M6_OFFICIAL_OWNER), signed: await pick(attempt.signedDocumentVersionId, M6_SIGNED_OWNER) };
}

/** Trusted managed M6 closure of the phase, re-read and re-validated on
 *  `executor` (the caller's transaction when it decides on it). */
export async function hasTrustedManagedM6Closure(executor: DbExecutor, phaseId: number): Promise<boolean> {
  const [phase] = await executor.select().from(phases).where(eq(phases.id, phaseId));
  if (!phase || phase.phaseCode !== 'M6' || phase.status !== 'closed') return false;
  const attempts = await executor.select().from(inspectionM6Closures)
    .where(and(eq(inspectionM6Closures.phaseId, phaseId), isNull(inspectionM6Closures.cancelledAt)));
  if (attempts.length !== 1) return false;
  const [attempt] = attempts;
  const [circuit] = await executor.select().from(phaseClosureCircuits).where(eq(phaseClosureCircuits.id, attempt.closureCircuitId));
  const [resultPackage] = await executor.select({ id: inspectionResultPackages.id, phaseId: inspectionResultPackages.phaseId })
    .from(inspectionResultPackages).where(eq(inspectionResultPackages.id, attempt.resultPackageId));
  const { official, signed } = await loadPinnedCourriers(executor, attempt);
  return isTrustedM6Closure({ phase, attempts, circuit: circuit ?? null, resultPackage: resultPackage ?? null, official, signed });
}
