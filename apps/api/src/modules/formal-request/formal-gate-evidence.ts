import { and, eq, inArray, isNull } from 'drizzle-orm';
import { FORMAL_GATE_SLOT, parseFileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../shared/db/index.js';
import { auditLogs, dgCircuitDocuments, documentVersions, formalRequestDocuments, phases, uploadAssets } from '../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { loadVerifiedFormalReturns } from './formal-letter-evidence.js';

/** The original belongs to the actual Form010 slot. The circuit stores a
 * reference to that evidence, never a duplicate asset or an ownership relink. */
async function loadSources(executor: DbExecutor, requestIds: number[]) {
  if (!requestIds.length) return [];
  return executor.select({ requestId: phases.requestId, slot: formalRequestDocuments,
    version: documentVersions, asset: uploadAssets }).from(phases)
    .innerJoin(formalRequestDocuments, and(eq(formalRequestDocuments.phaseId, phases.id),
      eq(formalRequestDocuments.slot, FORMAL_GATE_SLOT), eq(formalRequestDocuments.status, 'submitted')))
    .innerJoin(documentVersions, and(eq(documentVersions.ownerType, 'formal_request_document'),
      eq(documentVersions.ownerId, formalRequestDocuments.id), eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt)))
    .innerJoin(uploadAssets, and(eq(uploadAssets.fileUrl, documentVersions.fileUrl),
      eq(uploadAssets.linkedOwnerType, 'formal_request_document'), eq(uploadAssets.linkedOwnerId, formalRequestDocuments.id), isNull(uploadAssets.orphanedAt)))
    .where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M4')));
}

export async function loadFormalGateDocuments(executor: DbExecutor, requestIds: number[]): Promise<Map<number, boolean>> {
  const result = new Map(requestIds.map(id => [id, false]));
  const sources = await loadSources(executor, requestIds);
  for (const source of sources) if (sources.filter(row => row.requestId === source.requestId).length === 1
    && source.slot.fileUrl === source.version.fileUrl && parseFileAddress(source.version.fileUrl) === source.asset.id
    && storedFileExistsIn(UPLOADS_ROOT, source.asset.storageKey)) result.set(source.requestId, true);
  return result;
}
export async function hasFormalGateDocument(executor: DbExecutor, requestId: number): Promise<boolean> {
  return (await loadFormalGateDocuments(executor, [requestId])).get(requestId) ?? false;
}
export async function assertFormalGateDocument(executor: DbExecutor, requestId: number): Promise<void> {
  if (!await hasFormalGateDocument(executor, requestId)) throw new Error('FORMAL_GATE_DOCUMENT_REQUIRED');
}

/** Only the source referenced by the real slot may enter the existing circuit. */
export async function loadFormalGateCircuitSources(executor: DbExecutor, requestIds: number[]): Promise<Map<number, boolean>> {
  return loadFormalGateSubmissionProvenance(executor, requestIds, true);
}

/** Submission provenance survives the signed return replacing the circuit's
 * current version. Only an explicit new upload may repair a legacy slot. */
export async function loadFormalGateSubmissionProvenance(executor: DbExecutor, requestIds: number[], currentCircuitSourceOnly = false): Promise<Map<number, boolean>> {
  const result = new Map(requestIds.map(id => [id, false]));
  if (!requestIds.length) return result;
  const sources = await loadSources(executor, requestIds);
  const references = await executor.select({ audit: auditLogs, version: documentVersions, requestId: dgCircuitDocuments.requestId })
    .from(dgCircuitDocuments).innerJoin(auditLogs, and(eq(auditLogs.entityId, dgCircuitDocuments.id),
      eq(auditLogs.requestId, dgCircuitDocuments.requestId), eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'FORMAL_GATE_SUBMITTED')))
    .innerJoin(documentVersions, and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, dgCircuitDocuments.id),
      currentCircuitSourceOnly ? and(eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt)) : undefined))
    .where(and(inArray(dgCircuitDocuments.requestId, requestIds), eq(dgCircuitDocuments.entityType, 'formal_request_letter')));
  for (const source of sources) {
    if (sources.filter(row => row.requestId === source.requestId).length !== 1 || source.slot.fileUrl !== source.version.fileUrl
      || parseFileAddress(source.version.fileUrl) !== source.asset.id || !storedFileExistsIn(UPLOADS_ROOT, source.asset.storageKey)) continue;
    result.set(source.requestId, references.some(({ audit, version, requestId }) => {
      const proof = audit.details as Record<string, unknown> | null;
      return requestId === source.requestId && proof?.slotId === source.slot.id && proof.slotVersionId === source.version.id
        && proof.circuitSourceVersionId === version.id && version.fileUrl === source.version.fileUrl;
    }));
  }
  return result;
}
export async function assertFormalGateCircuitSource(executor: DbExecutor, requestId: number): Promise<void> {
  await assertFormalGateDocument(executor, requestId);
  if (!(await loadFormalGateCircuitSources(executor, [requestId])).get(requestId)) throw new Error('FORMAL_GATE_SOURCE_REQUIRED');
}

/** Narrow file permission: the slot asset remains slot-owned. Reception/DG
 * can print only its exact documented source reference, never other M4 pieces. */
export async function isFormalGateCircuitSourceAsset(executor: DbExecutor, slotId: number, assetId: number): Promise<boolean> {
  const [phase] = await executor.select({ requestId: phases.requestId }).from(formalRequestDocuments)
    .innerJoin(phases, eq(phases.id, formalRequestDocuments.phaseId)).where(and(eq(formalRequestDocuments.id, slotId),
      eq(formalRequestDocuments.slot, FORMAL_GATE_SLOT), eq(phases.phaseCode, 'M4')));
  if (!phase) return false;
  const source = (await loadSources(executor, [phase.requestId])).filter(row => row.slot.id === slotId);
  if (source.length !== 1 || source[0].asset.id !== assetId || source[0].slot.fileUrl !== source[0].version.fileUrl
    || parseFileAddress(source[0].version.fileUrl) !== assetId || !storedFileExistsIn(UPLOADS_ROOT, source[0].asset.storageKey)) return false;
  const refs = await executor.select({ proof: auditLogs.details, version: documentVersions })
    .from(dgCircuitDocuments).innerJoin(auditLogs, and(eq(auditLogs.entityId, dgCircuitDocuments.id),
      eq(auditLogs.requestId, dgCircuitDocuments.requestId), eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'FORMAL_GATE_SUBMITTED')))
    .innerJoin(documentVersions, and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, dgCircuitDocuments.id)))
    .where(and(eq(dgCircuitDocuments.requestId, phase.requestId), eq(dgCircuitDocuments.entityType, 'formal_request_letter')));
  return refs.some(({ proof, version }) => {
    const details = proof as Record<string, unknown> | null;
    return details?.slotId === slotId && details.slotVersionId === source[0].version.id
      && details.circuitSourceVersionId === version.id && version.fileUrl === source[0].version.fileUrl;
  });
}

/** A returned legacy letter is insufficient. The same existing DG circuit must
 * have processed the current real Form010 source, with explicit provenance. */
export async function loadVerifiedFormalGateReturns(executor: DbExecutor, requestIds: number[]): Promise<Map<number, boolean>> {
  const result = new Map(requestIds.map(id => [id, false]));
  if (!requestIds.length) return result;
  const sources = await loadSources(executor, requestIds);
  const returned = await loadVerifiedFormalReturns(executor, requestIds);
  const references = await executor.select({ audit: auditLogs, version: documentVersions, circuit: dgCircuitDocuments })
    .from(dgCircuitDocuments).innerJoin(auditLogs, and(eq(auditLogs.entityId, dgCircuitDocuments.id),
      eq(auditLogs.requestId, dgCircuitDocuments.requestId), eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'FORMAL_GATE_SUBMITTED')))
    .innerJoin(documentVersions, and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, dgCircuitDocuments.id)))
    .where(and(inArray(dgCircuitDocuments.requestId, requestIds), eq(dgCircuitDocuments.entityType, 'formal_request_letter')));
  for (const source of sources) {
    if (!returned.get(source.requestId) || sources.filter(row => row.requestId === source.requestId).length !== 1
      || source.slot.fileUrl !== source.version.fileUrl || parseFileAddress(source.version.fileUrl) !== source.asset.id
      || !storedFileExistsIn(UPLOADS_ROOT, source.asset.storageKey)) continue;
    const verified = references.some(({ audit, version, circuit }) => {
      const proof = audit.details as Record<string, unknown> | null;
      return circuit.requestId === source.requestId && proof?.slotId === source.slot.id
        && proof.slotVersionId === source.version.id && proof.circuitSourceVersionId === version.id
        && version.fileUrl === source.version.fileUrl && !version.isCurrent && !!version.trashedAt
        // A newer optional-letter scan must never masquerade as the Form010 return.
        && !!circuit.signatureSentAt
        && references.some(other => other.circuit.id === circuit.id && other.version.isCurrent
          && !other.version.trashedAt && other.version.id > version.id && other.version.uploadedAt >= audit.createdAt);
    });
    result.set(source.requestId, verified);
  }
  return result;
}
export async function hasVerifiedFormalGateReturn(executor: DbExecutor, requestId: number): Promise<boolean> {
  return (await loadVerifiedFormalGateReturns(executor, [requestId])).get(requestId) ?? false;
}
export async function assertVerifiedFormalGateReturn(executor: DbExecutor, requestId: number): Promise<void> {
  await assertFormalGateDocument(executor, requestId);
  if (!await hasVerifiedFormalGateReturn(executor, requestId)) throw new Error('FORMAL_GATE_RETURN_REQUIRED');
}
