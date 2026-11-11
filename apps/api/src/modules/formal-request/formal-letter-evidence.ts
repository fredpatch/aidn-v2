import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../shared/db/index.js';
import { auditLogs, dgCircuitDocuments, documentVersions, requests, uploadAssets } from '../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';

/** Documentary proof, never inferred from a status/date alone. Callers mutating
 * M4 first lock request -> phase -> circuit; this helper joins that transaction.
 * Historical physical returns used transaction-default timestamps for both the
 * inserted version and audit: SQL equality preserves that deterministic proof.
 * Ambiguous legacy/status-only records fail closed and require explicit recovery.
 */
export async function hasVerifiedFormalReturn(executor: DbExecutor, requestId: number): Promise<boolean> {
  const [found] = await executor.select({ circuit: dgCircuitDocuments })
    .from(dgCircuitDocuments)
    .innerJoin(requests, eq(requests.id, dgCircuitDocuments.requestId))
    .where(and(eq(dgCircuitDocuments.requestId, requestId), eq(dgCircuitDocuments.entityType, 'formal_request_letter')));
  const circuit = found?.circuit;
  if (!circuit || circuit.status !== 'pending_review' || !circuit.signatureSentAt) return false;

  const versions = await executor.select().from(documentVersions)
    .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, circuit.id)));
  const current = versions.find((version) => version.isCurrent && !version.trashedAt);
  if (!current) return false;
  // A second, distinct file is necessary even when an audit claims a return.
  // Order versions using their DB sequence/default timestamp. Signature dates
  // come from the application clock and may precede earlier DB writes by a few
  // milliseconds, so comparing the two clocks would reject legitimate returns.
  const original = versions.find((version) => version.id < current.id && !version.isCurrent && version.trashedAt
    && version.fileUrl !== current.fileUrl && version.uploadedAt <= current.uploadedAt);
  if (!original) return false;

  const assets = await executor.select().from(uploadAssets).where(and(
    eq(uploadAssets.fileUrl, current.fileUrl), eq(uploadAssets.linkedOwnerType, 'dg_circuit_document'),
    eq(uploadAssets.linkedOwnerId, circuit.id), isNull(uploadAssets.orphanedAt),
  ));
  // Ambiguous duplicate addresses cannot establish which upload was returned.
  if (assets.length !== 1 || !storedFileExistsIn(UPLOADS_ROOT, assets[0].storageKey)) return false;
  const asset = assets[0];
  const originalAssets = await executor.select({ storageKey: uploadAssets.storageKey }).from(uploadAssets)
    .where(eq(uploadAssets.fileUrl, original.fileUrl));
  if (originalAssets.some((previous) => previous.storageKey === asset.storageKey)) return false;

  const audits = await executor.select({ details: auditLogs.details,
    sameTransaction: sql<boolean>`${auditLogs.createdAt} = ${documentVersions.uploadedAt}`,
  }).from(auditLogs)
    .innerJoin(documentVersions, eq(documentVersions.id, current.id))
    .where(and(eq(auditLogs.entityId, circuit.id), eq(auditLogs.requestId, requestId),
      eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'COURRIER_SIGNED_RETURNED')));
  return audits.some(({ details, sameTransaction }) => {
    const proof = details as Record<string, unknown> | null;
    if (proof?.requestId !== requestId || proof.entityType !== 'formal_request_letter') return false;
    if ('returnedVersionId' in proof || 'returnedAssetId' in proof) {
      return proof.returnedVersionId === current.id && proof.returnedAssetId === asset.id;
    }
    return sameTransaction;
  });
}

export async function assertVerifiedFormalReturn(executor: DbExecutor, requestId: number): Promise<void> {
  if (!await hasVerifiedFormalReturn(executor, requestId)) throw new Error('FORMAL_RETURN_EVIDENCE_REQUIRED');
}
