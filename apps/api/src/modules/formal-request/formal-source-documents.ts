import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { parseFileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../shared/db/index.js';
import { auditLogs, dgCircuitDocuments, documentVersions, uploadAssets } from '../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { loadFormalGateSubmissionProvenance } from './formal-gate-evidence.js';

export interface FormalSourceDocument {
  kind: 'form010' | 'formal_letter';
  label: string;
  fileUrl: string;
  mimeType: string;
}

/** Original submitted documents travel with one DG task. Never substitute the
 * current signed DG return for a source, or infer a letter from a Form010 row.
 * All evidence is loaded in batches, independently of queue size. */
export async function loadFormalSourceDocuments(executor: DbExecutor, requestIds: number[]): Promise<Map<number, FormalSourceDocument[]>> {
  const result = new Map<number, FormalSourceDocument[]>(requestIds.map(id => [id, []]));
  if (!requestIds.length) return result;
  const [rows, audits, provenance] = await Promise.all([
    executor.select({ circuit: dgCircuitDocuments, version: documentVersions, asset: uploadAssets })
      .from(dgCircuitDocuments).innerJoin(documentVersions, and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, dgCircuitDocuments.id)))
      .innerJoin(uploadAssets, and(eq(uploadAssets.fileUrl, documentVersions.fileUrl), isNull(uploadAssets.orphanedAt)))
      .where(and(inArray(dgCircuitDocuments.requestId, requestIds), eq(dgCircuitDocuments.entityType, 'formal_request_letter'))),
    executor.select().from(auditLogs).where(and(inArray(auditLogs.requestId, requestIds), eq(auditLogs.module, 'M4'),
      inArray(auditLogs.action, ['FORMAL_GATE_SUBMITTED', 'FORMAL_LETTER_SUBMITTED']))).orderBy(desc(auditLogs.id)),
    loadFormalGateSubmissionProvenance(executor, requestIds),
  ]);
  for (const requestId of requestIds) {
    const versions = rows.filter(row => row.circuit.requestId === requestId);
    const circuit = versions[0]?.circuit;
    if (!circuit) continue;
    const proofs = audits.filter(audit => audit.requestId === requestId && audit.entityId === circuit.id);
    const gate = proofs.find(audit => audit.action === 'FORMAL_GATE_SUBMITTED');
    const letter = proofs.find(audit => audit.action === 'FORMAL_LETTER_SUBMITTED');
    const gateProof = gate?.details as { circuitSourceVersionId?: number; legacyLetterVersionId?: number } | null;
    const letterProof = letter?.details as { letterVersionId?: number } | null;
    const form = provenance.get(requestId) ? versions.find(row => row.version.id === gateProof?.circuitSourceVersionId) : undefined;
    // An old repair's legacy pointer can identify a later DG scan. Prefer the
    // actual submitted letter audit, or the earliest owned original no later
    // than that audit; never relabel a subsequent return as the original.
    const originals = versions.filter(row => row.asset.linkedOwnerType === 'dg_circuit_document'
      && row.asset.linkedOwnerId === circuit.id
      && (letter ? row.version.uploadedAt <= letter.createdAt : !gate)
      && (!gateProof?.circuitSourceVersionId || row.version.id < gateProof.circuitSourceVersionId))
      .sort((a, b) => a.version.id - b.version.id);
    const optional = letterProof?.letterVersionId
      ? versions.find(row => row.version.id === letterProof.letterVersionId)
      : originals[0];
    for (const [kind, source, label] of [
      ['form010', form, 'Formulaire DN-AIR-R2-3-F-E-010 - Demande d’agrément OMA'],
      ['formal_letter', optional, 'Lettre de demande officielle'],
    ] as const) {
      if (!source || parseFileAddress(source.version.fileUrl) !== source.asset.id
        || !storedFileExistsIn(UPLOADS_ROOT, source.asset.storageKey)) continue;
      const expectedOwner = kind === 'form010' ? 'formal_request_document' : 'dg_circuit_document';
      if (source.asset.linkedOwnerType !== expectedOwner
        || (kind === 'formal_letter' && source.asset.linkedOwnerId !== circuit.id)) continue;
      result.get(requestId)!.push({ kind, label, fileUrl: source.version.fileUrl, mimeType: source.version.mimeType });
    }
  }
  return result;
}
