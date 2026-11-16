import { and, eq } from 'drizzle-orm';
import { db } from '../../shared/db/index.js';
import {
  dossierTeamProposals,
  dossierTeamProposalMembers,
  dgCircuitDocuments,
  legalDecisionTasks,
  meetings,
  phases,
  documentVersions,
} from '../../shared/db/schema.js';
import {
  lockOpenPreliminary,
  assertEligibleTeamMembers,
} from '../dossier-teams/team-validation.js';
import {
  assertPreEvaluationDnReturned,
  requireCurrentDocument,
} from './preliminary-workflow.guards.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit } from '../files/relocate-asset.js';
import { logAudit } from '../auth/auth.service.js';
import {
  copyFileForDnCircuit,
  registerDnCircuitCopy,
} from '../dn-annotation/dn-annotation.copy.js';
import { cleanupGeneratedFileOnFailure } from '../files/generated-file-cleanup.js';

/** Existing final-report endpoint dispatches by the actual meeting type. */
export async function finalizeMeetingReport(
  meetingId: number,
  actorUserId: number,
  attachment: PreparedAttachment
) {
  const [meeting] = await db
    .select({ meetingType: meetings.meetingType })
    .from(meetings)
    .where(eq(meetings.id, meetingId));
  if (!meeting) throw new Error('MEETING_NOT_FOUND');
  return meeting.meetingType === 'preliminary'
    ? finalizePreliminaryReport(meetingId, actorUserId, attachment)
    : finalizeOrientationReport(meetingId, actorUserId, attachment);
}
export async function finalizePreliminaryReport(
  meetingId: number,
  actorUserId: number,
  attachment: PreparedAttachment
) {
  const [found] = await db
    .select({ requestId: phases.requestId })
    .from(meetings)
    .innerJoin(phases, eq(phases.id, meetings.phaseId))
    .where(eq(meetings.id, meetingId));
  if (!found) throw new Error('MEETING_NOT_FOUND');
  const target = { ownerType: 'orientation_report_final', ownerId: meetingId } as const;
  const saved = await db.transaction(async (tx) => {
    const phase = await lockOpenPreliminary(tx, found.requestId);
    const [meeting] = await tx
      .select()
      .from(meetings)
      .where(eq(meetings.id, meetingId))
      .for('update');
    if (
      !meeting ||
      meeting.phaseId !== phase.id ||
      meeting.meetingType !== 'preliminary' ||
      meeting.status !== 'held'
    )
      throw new Error('PRELIMINARY_MEETING_NOT_HELD');
    if (meeting.finalCrDocumentUrl) throw new Error('MEETING_REPORT_ALREADY_FINALIZED');
    try {
      await requireCurrentDocument(tx, 'meeting_report', meetingId, meeting.crDocumentUrl);
    } catch {
      throw new Error('MEETING_REPORT_MISSING');
    }
    try {
      await requireCurrentDocument(
        tx,
        'meeting_report_signed',
        meetingId,
        meeting.signedCrDocumentUrl
      );
    } catch {
      throw new Error('MEETING_SIGNED_REPORT_REQUIRED');
    }
    if ((await claimUploadAsset(tx, attachment, target)) !== 'unlinked')
      throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
    await tx
      .insert(documentVersions)
      .values(versionValues(attachment, target.ownerType, meetingId));
    await linkLockedAsset(tx, attachment.assetId, target);
    const [updated] = await tx
      .update(meetings)
      .set({
        finalCrDocumentUrl: attachment.fileUrl,
        finalCrUploadedAt: new Date(),
        finalCrUploadedBy: actorUserId,
      })
      .where(eq(meetings.id, meetingId))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        requestId: found.requestId,
        entityId: meetingId,
        module: 'M3',
        action: 'PRELIMINARY_REPORT_FINALIZED',
        details: { meetingId, phaseId: phase.id },
      },
      tx
    );
    return updated;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return saved;
}

export async function finalizeOrientationReport(
  meetingId: number,
  actorUserId: number,
  attachment: PreparedAttachment
) {
  const [found] = await db
    .select({ requestId: phases.requestId })
    .from(meetings)
    .innerJoin(phases, eq(phases.id, meetings.phaseId))
    .where(eq(meetings.id, meetingId));
  if (!found) throw new Error('MEETING_NOT_FOUND');
  const saved = await db.transaction(async (tx) => {
    const phase = await lockOpenPreliminary(tx, found.requestId);
    const [meeting] = await tx
      .select()
      .from(meetings)
      .where(eq(meetings.id, meetingId))
      .for('update');
    if (
      !meeting ||
      meeting.phaseId !== phase.id ||
      meeting.meetingType !== 'orientation' ||
      meeting.status !== 'held'
    )
      throw new Error('ORIENTATION_NOT_HELD');
    if (meeting.finalCrDocumentUrl) throw new Error('ORIENTATION_REPORT_ALREADY_FINALIZED');
    const target = { ownerType: 'orientation_report_final', ownerId: meetingId } as const;
    if ((await claimUploadAsset(tx, attachment, target)) !== 'unlinked')
      throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
    await tx
      .insert(documentVersions)
      .values(versionValues(attachment, target.ownerType, meetingId));
    await linkLockedAsset(tx, attachment.assetId, target);
    const [row] = await tx
      .update(meetings)
      .set({
        finalCrDocumentUrl: attachment.fileUrl,
        finalCrUploadedAt: new Date(),
        finalCrUploadedBy: actorUserId,
      })
      .where(eq(meetings.id, meetingId))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        requestId: found.requestId,
        entityId: meetingId,
        module: 'M3',
        action: 'ORIENTATION_REPORT_FINALIZED',
        details: { requestId: found.requestId, phaseId: phase.id, meetingId },
      },
      tx
    );
    return row;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, {
    ownerType: 'orientation_report_final',
    ownerId: meetingId,
  });
  return saved;
}

export async function uploadProposalDocument(
  requestId: number,
  actorUserId: number,
  attachment: PreparedAttachment
) {
  const proposal = await db.transaction(async (tx) => {
    await lockOpenPreliminary(tx, requestId);
    await assertPreEvaluationDnReturned(tx, requestId);
    const [p] = await tx
      .select()
      .from(dossierTeamProposals)
      .where(eq(dossierTeamProposals.requestId, requestId))
      .for('update');
    if (!p) throw new Error('TEAM_PROPOSAL_REQUIRED');
    const [legal] = await tx
      .select({ id: legalDecisionTasks.id })
      .from(legalDecisionTasks)
      .where(eq(legalDecisionTasks.requestId, requestId));
    if (p.ciValidatedAt || legal) throw new Error('TEAM_PROPOSAL_FROZEN');
    const target = { ownerType: 'dossier_team_proposal', ownerId: p.id } as const;
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') return p;
    await trashCurrentVersions(tx, target.ownerType, p.id);
    await tx.insert(documentVersions).values(versionValues(attachment, target.ownerType, p.id));
    await linkLockedAsset(tx, attachment.assetId, target);
    const [row] = await tx
      .update(dossierTeamProposals)
      .set({ proposalDocumentUrl: attachment.fileUrl, updatedAt: new Date() })
      .where(eq(dossierTeamProposals.id, p.id))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        requestId,
        entityId: p.id,
        module: 'M3',
        action: 'DOSSIER_TEAM_PROPOSAL_UPDATED',
        details: { requestId, proposalId: p.id, completedDocumentUpdated: true },
      },
      tx
    );
    return row;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, {
    ownerType: 'dossier_team_proposal',
    ownerId: proposal.id,
  });
  return proposal;
}
export async function recordProposalCiValidation(requestId: number, actorUserId: number) {
  return db.transaction(async (tx) => {
    await lockOpenPreliminary(tx, requestId);
    await assertPreEvaluationDnReturned(tx, requestId);
    const [p] = await tx
      .select()
      .from(dossierTeamProposals)
      .where(eq(dossierTeamProposals.requestId, requestId))
      .for('update');
    if (!p) throw new Error('TEAM_PROPOSAL_REQUIRED');
    if (p.ciValidatedAt) throw new Error('CI_ALREADY_VALIDATED');
    await requireCurrentDocument(tx, 'dossier_team_proposal', p.id, p.proposalDocumentUrl);
    const members = await tx
      .select({ userId: dossierTeamProposalMembers.userId })
      .from(dossierTeamProposalMembers)
      .where(eq(dossierTeamProposalMembers.proposalId, p.id));
    if (!members.length || !p.proposedApprovalNumber.trim())
      throw new Error('TEAM_PROPOSAL_REQUIRED');
    await assertEligibleTeamMembers(
      tx,
      members.map((m) => m.userId)
    );
    const [row] = await tx
      .update(dossierTeamProposals)
      .set({ ciValidatedAt: new Date(), ciValidatedBy: actorUserId, updatedAt: new Date() })
      .where(eq(dossierTeamProposals.id, p.id))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        requestId,
        entityId: p.id,
        module: 'M3',
        action: 'DOSSIER_TEAM_PROPOSAL_CI_VALIDATED',
        details: { requestId, proposalId: p.id },
      },
      tx
    );
    return row;
  });
}
export async function sendValidatedProposalToDg(requestId: number, actorUserId: number) {
  await db.transaction((tx) => lockOpenPreliminary(tx, requestId));
  const [found] = await db
    .select()
    .from(dossierTeamProposals)
    .where(eq(dossierTeamProposals.requestId, requestId));
  if (!found?.ciValidatedAt) throw new Error('CI_VALIDATION_REQUIRED');
  const meta = await requireCurrentDocument(
    db,
    'dossier_team_proposal',
    found.id,
    found.proposalDocumentUrl
  );
  const copy = await copyFileForDnCircuit({
    fileUrl: meta.fileUrl,
    originalName: meta.originalName,
  });
  try {
    return await db.transaction(async (tx) => {
      await lockOpenPreliminary(tx, requestId);
      await assertPreEvaluationDnReturned(tx, requestId);
      const [p] = await tx
        .select()
        .from(dossierTeamProposals)
        .where(eq(dossierTeamProposals.id, found.id))
        .for('update');
      if (!p?.ciValidatedAt) throw new Error('CI_VALIDATION_REQUIRED');
      await requireCurrentDocument(tx, 'dossier_team_proposal', p.id, p.proposalDocumentUrl);
      const [exists] = await tx
        .select({ id: dgCircuitDocuments.id })
        .from(dgCircuitDocuments)
        .where(
          and(
            eq(dgCircuitDocuments.requestId, requestId),
            eq(dgCircuitDocuments.entityType, 'pre_evaluation_proposal')
          )
        );
      if (exists) throw new Error('SECOND_DG_ALREADY_EXISTS');
      const [circuit] = await tx
        .insert(dgCircuitDocuments)
        .values({ requestId, entityType: 'pre_evaluation_proposal', status: 'submitted' })
        .returning();
      await registerDnCircuitCopy(tx, circuit.id, meta, copy.storageKey, actorUserId);
      await logAudit(
        {
          userId: actorUserId,
          requestId,
          entityId: circuit.id,
          module: 'M3',
          action: 'PRE_EVALUATION_PROPOSAL_DG_CIRCUIT_CREATED',
          details: { requestId, proposalId: p.id },
        },
        tx
      );
      return circuit;
    });
  } catch (error) {
    await cleanupGeneratedFileOnFailure(copy.storagePath, 'preliminary-proposal');
    throw error;
  }
}
