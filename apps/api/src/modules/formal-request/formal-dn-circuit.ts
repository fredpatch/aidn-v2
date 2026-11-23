import { and, eq, inArray, isNull } from 'drizzle-orm';
import { parseFileAddress } from '@aidn/shared';
import type { DbExecutor, DbTx } from '../../shared/db/index.js';
import { auditLogs, dgCircuitDocuments, documentVersions, uploadAssets } from '../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { cleanupGeneratedFileOnFailure } from '../files/generated-file-cleanup.js';
import { copyFileForDnCircuit, registerDnCircuitCopy } from '../dn-annotation/dn-annotation.copy.js';
import { logAudit } from '../auth/auth.service.js';
import { lockFormalPhase } from './formal-phase-guard.js';
import { assertVerifiedFormalGateReturn, loadVerifiedFormalGateReturns } from './formal-gate-evidence.js';

export const FORMAL_DN_ENTITY_TYPE = 'formal_request_dn_annotation' as const;

/** Request -> M4 -> source -> DN locks serialize creation with DG replay and closure.
 * The original returned DG asset keeps its owner; DN receives its own physical copy. */
export async function ensureFormalDnCircuit(tx: DbTx, requestId: number, actorUserId: number, onCopyCreated?: (storagePath: string) => void) {
  await lockFormalPhase(tx, requestId);
  await assertVerifiedFormalGateReturn(tx, requestId);
  const [dg] = await tx.select().from(dgCircuitDocuments).where(and(eq(dgCircuitDocuments.requestId, requestId), eq(dgCircuitDocuments.entityType, 'formal_request_letter'))).for('update');
  const [existing] = await tx.select().from(dgCircuitDocuments).where(and(eq(dgCircuitDocuments.requestId, requestId), eq(dgCircuitDocuments.entityType, FORMAL_DN_ENTITY_TYPE))).for('update');
  if (existing) return existing;
  const [source] = await tx.select({ version: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, and(eq(uploadAssets.fileUrl, documentVersions.fileUrl), eq(uploadAssets.linkedOwnerType, 'dg_circuit_document'), eq(uploadAssets.linkedOwnerId, dg.id), isNull(uploadAssets.orphanedAt)))
    .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, dg.id), eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt)));
  if (!source) throw new Error('FORMAL_GATE_RETURN_REQUIRED');
  const copy = await copyFileForDnCircuit({ fileUrl: source.version.fileUrl, originalName: source.asset.originalName });
  onCopyCreated?.(copy.storagePath);
  try {
  const [created] = await tx.insert(dgCircuitDocuments).values({ requestId, entityType: FORMAL_DN_ENTITY_TYPE, status: 'submitted' }).returning();
  await registerDnCircuitCopy(tx, created.id, source.asset, copy.storageKey, actorUserId);
  const [initial] = await tx.select().from(documentVersions).where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, created.id)));
  await logAudit({ userId: actorUserId, action: 'FORMAL_DN_CIRCUIT_PREPARED', module: 'M4', entityId: created.id, requestId,
    details: { requestId, dgCircuitId: dg.id, dgReturnedVersionId: source.version.id, dgReturnedAssetId: source.asset.id, dnSourceVersionId: initial.id, dnSourceAssetId: parseFileAddress(initial.fileUrl) } }, tx);
  return created;
  } catch (error) {
    await cleanupGeneratedFileOnFailure(copy.storagePath, 'formal-dn-circuit');
    throw error;
  }
}

/** Status alone is insufficient: exact DG current proof, copied DN source, then
 * a distinct owned DN return and its explicit version/asset audit are required. */
export async function loadVerifiedFormalDnReturns(executor: DbExecutor, requestIds: number[], verifiedDgReturns?: Map<number, boolean>): Promise<Map<number, boolean>> {
  const result = new Map(requestIds.map(id => [id, false]));
  if (!requestIds.length) return result;
  const dgVerified = verifiedDgReturns ?? await loadVerifiedFormalGateReturns(executor, requestIds);
  const circuits = await executor.select().from(dgCircuitDocuments).where(and(inArray(dgCircuitDocuments.requestId, requestIds), inArray(dgCircuitDocuments.entityType, [FORMAL_DN_ENTITY_TYPE, 'formal_request_letter'])));
  const ids = circuits.map(row => row.id);
  if (!ids.length) return result;
  const versions = await executor.select().from(documentVersions).where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), inArray(documentVersions.ownerId, ids)));
  const audits = await executor.select().from(auditLogs).where(and(inArray(auditLogs.requestId, requestIds), eq(auditLogs.module, 'M4'), inArray(auditLogs.action, ['FORMAL_DN_CIRCUIT_PREPARED', 'FORMAL_DN_ANNOTATION_RETURNED'])));
  const urls = versions.map(row => row.fileUrl);
  const assets = urls.length ? await executor.select().from(uploadAssets).where(inArray(uploadAssets.fileUrl, urls)) : [];
  const ownedAsset = (version: typeof documentVersions.$inferSelect) => {
    const linked = assets.filter(asset => asset.id === parseFileAddress(version.fileUrl) && asset.fileUrl === version.fileUrl && asset.linkedOwnerType === 'dg_circuit_document' && asset.linkedOwnerId === version.ownerId && !asset.orphanedAt);
    return linked.length === 1 && storedFileExistsIn(UPLOADS_ROOT, linked[0].storageKey) ? linked[0] : undefined;
  };
  for (const dn of circuits.filter(row => row.entityType === FORMAL_DN_ENTITY_TYPE)) {
    if (!dgVerified.get(dn.requestId) || dn.status !== 'pending_review' || !dn.signatureSentAt || !dn.signedAt || !dn.pendingReviewAt) continue;
    const dg = circuits.find(row => row.requestId === dn.requestId && row.entityType === 'formal_request_letter');
    const dgCurrent = versions.filter(row => row.ownerId === dg?.id && row.isCurrent && !row.trashedAt);
    const current = versions.filter(row => row.ownerId === dn.id && row.isCurrent && !row.trashedAt);
    if (dgCurrent.length !== 1 || current.length !== 1) continue;
    const returned = current[0];
    const returnedAsset = ownedAsset(returned);
    const dgAsset = ownedAsset(dgCurrent[0]);
    if (!returnedAsset || !dgAsset || returnedAsset.storageKey === dgAsset.storageKey) continue;
    const prepared = audits.filter(row => row.entityId === dn.id && row.requestId === dn.requestId && row.action === 'FORMAL_DN_CIRCUIT_PREPARED');
    const validSource = prepared.some(audit => {
      const proof = audit.details as Record<string, unknown> | null;
      const original = versions.find(row => row.id === proof?.dnSourceVersionId && row.ownerId === dn.id && !row.isCurrent && !!row.trashedAt && row.id < returned.id);
      const asset = original && ownedAsset(original);
      return !!original && !!asset && asset.storageKey !== returnedAsset.storageKey && asset.storageKey !== dgAsset.storageKey
        && proof?.requestId === dn.requestId && proof.dgCircuitId === dg?.id && proof.dgReturnedVersionId === dgCurrent[0].id && proof.dgReturnedAssetId === dgAsset.id && proof.dnSourceAssetId === asset.id;
    });
    const validReturn = audits.some(audit => {
      const proof = audit.details as Record<string, unknown> | null;
      return audit.entityId === dn.id && audit.requestId === dn.requestId && audit.action === 'FORMAL_DN_ANNOTATION_RETURNED' && proof?.requestId === dn.requestId && proof.returnedVersionId === returned.id && proof.returnedAssetId === returnedAsset.id;
    });
    result.set(dn.requestId, validSource && validReturn);
  }
  return result;
}

export async function hasVerifiedFormalDnReturn(executor: DbExecutor, requestId: number) {
  return (await loadVerifiedFormalDnReturns(executor, [requestId])).get(requestId) ?? false;
}

export async function assertVerifiedFormalDnReturn(executor: DbExecutor, requestId: number) {
  if (!await hasVerifiedFormalDnReturn(executor, requestId)) throw new Error('FORMAL_DN_RETURN_REQUIRED');
}
