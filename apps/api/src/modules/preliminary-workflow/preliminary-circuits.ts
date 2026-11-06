import { and, eq } from 'drizzle-orm';
import { db } from '../../shared/db/index.js';
import {
  dgCircuitDocuments,
  documentVersions,
  dossierTeamProposals,
} from '../../shared/db/schema.js';
import { lockOpenPreliminary } from '../dossier-teams/team-validation.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import {
  copyFileForDnCircuit,
  registerDnCircuitCopy,
} from '../dn-annotation/dn-annotation.copy.js';
import { cleanupGeneratedFileOnFailure } from '../files/generated-file-cleanup.js';
import { relocateDossierAssetAfterCommit } from '../files/relocate-asset.js';
import { logAudit } from '../auth/auth.service.js';
import { openLegalDecisionTask } from '../legal-decisions/legal-decisions.service.js';
import { assertDossierOpen } from '../requests/dossier-open.js';
import { assertOrientationFinal, requireCurrentDocument } from './preliminary-workflow.guards.js';

/** Explicit, idempotent recovery for an open legacy M3 whose genuine first DG
 * return predates the new DN circuit. It creates a pending task, never a return. */
export async function ensurePreEvaluationDnCircuit(requestId: number, actorUserId: number) {
  await assertDossierOpen(db, requestId);
  const [source] = await db
    .select()
    .from(dgCircuitDocuments)
    .where(
      and(
        eq(dgCircuitDocuments.requestId, requestId),
        eq(dgCircuitDocuments.entityType, 'pre_evaluation')
      )
    );
  if (source?.status !== 'pending_review') throw new Error('PRELIMINARY_DG_RETURN_REQUIRED');
  const [version] = await db
    .select()
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.ownerType, 'dg_circuit_document'),
        eq(documentVersions.ownerId, source.id),
        eq(documentVersions.isCurrent, true)
      )
    );
  if (!version) throw new Error('UPLOAD_FILE_MISSING');
  const asset = await db.transaction((tx) =>
    requireCurrentDocument(tx, 'dg_circuit_document', source.id, version.fileUrl)
  );
  const copy = await copyFileForDnCircuit({
    fileUrl: version.fileUrl,
    originalName: asset.originalName,
  });
  let used = false;
  try {
    const result = await db.transaction(async (tx) => {
      const phase = await lockOpenPreliminary(tx, requestId);
      await assertOrientationFinal(tx, phase.id);
      const [current] = await tx
        .select()
        .from(dgCircuitDocuments)
        .where(eq(dgCircuitDocuments.id, source.id))
        .for('update');
      if (current.status !== 'pending_review') throw new Error('PRELIMINARY_DG_RETURN_REQUIRED');
      await requireCurrentDocument(tx, 'dg_circuit_document', source.id, version.fileUrl);
      const [existing] = await tx
        .select()
        .from(dgCircuitDocuments)
        .where(
          and(
            eq(dgCircuitDocuments.requestId, requestId),
            eq(dgCircuitDocuments.entityType, 'pre_evaluation_dn_annotation')
          )
        );
      if (existing) return existing;
      const [dn] = await tx
        .insert(dgCircuitDocuments)
        .values({ requestId, entityType: 'pre_evaluation_dn_annotation', status: 'submitted' })
        .returning();
      await registerDnCircuitCopy(tx, dn.id, asset, copy.storageKey, actorUserId);
      await logAudit(
        {
          userId: actorUserId,
          requestId,
          entityId: dn.id,
          module: 'M3',
          action: 'PRE_EVALUATION_DN_CIRCUIT_CREATED',
          details: { requestId, sourceDgCircuitId: source.id, legacyRecovery: true },
        },
        tx
      );
      used = true;
      return dn;
    });
    if (!used) await cleanupGeneratedFileOnFailure(copy.storagePath, 'preliminary-circuits');
    return result;
  } catch (error) {
    await cleanupGeneratedFileOnFailure(copy.storagePath, 'preliminary-circuits');
    throw error;
  }
}

/** Both automatic transitions commit with the returned DG document/version.
 * A first return owns a separate DN copy; a second return is the legal source. */
export async function returnPreliminaryDgCircuit(
  requestId: number,
  entityType: 'pre_evaluation' | 'pre_evaluation_proposal',
  actorUserId: number,
  attachment: PreparedAttachment
) {
  await assertDossierOpen(db, requestId);
  const copy = entityType === 'pre_evaluation' ? await copyFileForDnCircuit(attachment) : null;
  let used = false;
  try {
    const result = await db.transaction(async (tx) => {
      const phase = await lockOpenPreliminary(tx, requestId);
      await assertOrientationFinal(tx, phase.id);
      const [circuit] = await tx
        .select()
        .from(dgCircuitDocuments)
        .where(
          and(
            eq(dgCircuitDocuments.requestId, requestId),
            eq(dgCircuitDocuments.entityType, entityType)
          )
        )
        .for('update');
      if (!circuit) throw new Error('DG_CIRCUIT_NOT_FOUND');
      const target = { ownerType: 'dg_circuit_document', ownerId: circuit.id } as const;
      if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') return circuit;
      if (circuit.status !== 'in_signature_circuit') throw new Error('INVALID_CIRCUIT_TRANSITION');
      await trashCurrentVersions(tx, target.ownerType, circuit.id);
      await tx
        .insert(documentVersions)
        .values(versionValues(attachment, target.ownerType, circuit.id));
      await linkLockedAsset(tx, attachment.assetId, target);
      const now = new Date();
      const [returned] = await tx
        .update(dgCircuitDocuments)
        .set({ status: 'pending_review', signedAt: now, pendingReviewAt: now })
        .where(eq(dgCircuitDocuments.id, circuit.id))
        .returning();
      if (entityType === 'pre_evaluation') {
        const [dn] = await tx
          .insert(dgCircuitDocuments)
          .values({ requestId, entityType: 'pre_evaluation_dn_annotation', status: 'submitted' })
          .returning();
        await registerDnCircuitCopy(tx, dn.id, attachment, copy!.storageKey, actorUserId);
        used = true;
        await logAudit(
          {
            userId: actorUserId,
            requestId,
            entityId: dn.id,
            module: 'M3',
            action: 'PRE_EVALUATION_DN_CIRCUIT_CREATED',
            details: { requestId },
          },
          tx
        );
      } else {
        const [proposal] = await tx
          .select()
          .from(dossierTeamProposals)
          .where(eq(dossierTeamProposals.requestId, requestId))
          .for('update');
        if (!proposal?.ciValidatedAt || !proposal.proposalDocumentUrl)
          throw new Error('CI_VALIDATION_REQUIRED');
        await openLegalDecisionTask(
          { requestId, proposalId: proposal.id, actorUserId, sourceDgCircuitId: circuit.id },
          tx
        );
      }
      await logAudit(
        {
          userId: actorUserId,
          requestId,
          entityId: circuit.id,
          module: 'M3',
          action: 'COURRIER_SIGNED_RETURNED',
          details: { requestId, entityType },
        },
        tx
      );
      return returned;
    });
    if (copy && !used)
      await cleanupGeneratedFileOnFailure(copy.storagePath, 'preliminary-circuits');
    await relocateDossierAssetAfterCommit(attachment.assetId, {
      ownerType: 'dg_circuit_document',
      ownerId: result.id,
    });
    return result;
  } catch (error) {
    if (copy) await cleanupGeneratedFileOnFailure(copy.storagePath, 'preliminary-circuits');
    throw error;
  }
}
