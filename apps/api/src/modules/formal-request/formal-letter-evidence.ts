import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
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
  return (await loadVerifiedFormalReturns(executor, [requestId])).get(requestId) ?? false;
}

/** One documentary policy for commands and bulk cockpit facts. Four SQL reads
 * for populated inputs, regardless of dossier count; filesystem checks stay local.
 * No workflow stage or new evidence is persisted by this loader. */
export async function loadVerifiedFormalReturns(executor: DbExecutor, requestIds: number[]): Promise<Map<number, boolean>> {
  const result = new Map(requestIds.map(id => [id, false]));
  if (!requestIds.length) return result;
  const circuitRows = await executor.select({ circuit: dgCircuitDocuments }).from(dgCircuitDocuments)
    .innerJoin(requests, eq(requests.id, dgCircuitDocuments.requestId))
    .where(and(inArray(dgCircuitDocuments.requestId, requestIds), eq(dgCircuitDocuments.entityType, 'formal_request_letter')));
  const ids = circuitRows.map(row => row.circuit.id);
  if (!ids.length) return result;
  const versions = await executor.select().from(documentVersions)
    .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), inArray(documentVersions.ownerId, ids)));
  const addresses = [...new Set(versions.map(row => row.fileUrl))];
  const assets = addresses.length ? await executor.select().from(uploadAssets).where(inArray(uploadAssets.fileUrl, addresses)) : [];
  const audits = await executor.select({ entityId: auditLogs.entityId, requestId: auditLogs.requestId, details: auditLogs.details,
    versionId: documentVersions.id, sameTransaction: sql<boolean>`${auditLogs.createdAt} = ${documentVersions.uploadedAt}`,
  }).from(auditLogs).innerJoin(documentVersions, and(eq(documentVersions.ownerType, 'dg_circuit_document'),
    eq(documentVersions.ownerId, auditLogs.entityId), eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt)))
    .where(and(inArray(auditLogs.requestId, requestIds), eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'COURRIER_SIGNED_RETURNED')));
  for (const { circuit } of circuitRows) {
    if (circuit.status !== 'pending_review' || !circuit.signatureSentAt) continue;
    const own = versions.filter(version => version.ownerId === circuit.id);
    const current = own.find(version => version.isCurrent && !version.trashedAt);
    if (!current) continue;
    // Both dates originate in PostgreSQL. Never compare to the application clock.
    const original = own.find(version => version.id < current.id && !version.isCurrent && version.trashedAt
      && version.fileUrl !== current.fileUrl && version.uploadedAt <= current.uploadedAt);
    if (!original) continue;
    const linked = assets.filter(asset => asset.fileUrl === current.fileUrl && asset.linkedOwnerType === 'dg_circuit_document'
      && asset.linkedOwnerId === circuit.id && !asset.orphanedAt);
    if (linked.length !== 1 || !storedFileExistsIn(UPLOADS_ROOT, linked[0].storageKey)) continue;
    const asset = linked[0];
    if (assets.some(previous => previous.fileUrl === original.fileUrl && previous.storageKey === asset.storageKey)) continue;
    const verified = audits.some(audit => {
      if (audit.entityId !== circuit.id || audit.requestId !== circuit.requestId || audit.versionId !== current.id) return false;
      const proof = audit.details as Record<string, unknown> | null;
      if (proof?.requestId !== circuit.requestId || proof.entityType !== 'formal_request_letter') return false;
      return 'returnedVersionId' in proof || 'returnedAssetId' in proof
        ? proof.returnedVersionId === current.id && proof.returnedAssetId === asset.id
        : audit.sameTransaction;
    });
    result.set(circuit.requestId, verified);
  }
  return result;
}

export async function assertVerifiedFormalReturn(executor: DbExecutor, requestId: number): Promise<void> {
  if (!await hasVerifiedFormalReturn(executor, requestId)) throw new Error('FORMAL_RETURN_EVIDENCE_REQUIRED');
}
