import { and, asc, eq } from 'drizzle-orm';
import { parseFileAddress } from '@aidn/shared';
import { db, type DbTx } from '../../shared/db/index.js';
import {
  legalDecisionTasks,
  dossierTeamProposals,
  dossierTeams,
  dossierTeamMembers,
  requests,
  organisations,
  documentVersions,
  uploadAssets,
} from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import { getDossierTeam } from '../dossier-teams/dossier-teams.service.js';
import { parseFinalTeam } from '../dossier-teams/dossier-teams.input.js';
import {
  assertEligibleTeamMembers,
  lockOpenPreliminary,
} from '../dossier-teams/team-validation.js';
import { dossierFlags } from '../requests/dossier-open.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit } from '../files/relocate-asset.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';

async function lockProposal(tx: DbTx, requestId: number, proposalId?: number) {
  const [proposal] = await tx
    .select()
    .from(dossierTeamProposals)
    .where(eq(dossierTeamProposals.requestId, requestId))
    .for('update');
  if (!proposal || (proposalId !== undefined && proposal.id !== proposalId))
    throw new Error('TEAM_PROPOSAL_NOT_FOUND');
  return proposal;
}
async function assertNoTeam(tx: DbTx, requestId: number) {
  const [team] = await tx
    .select({ id: dossierTeams.id })
    .from(dossierTeams)
    .where(eq(dossierTeams.requestId, requestId));
  if (team) throw new Error('DOSSIER_TEAM_ALREADY_FINALIZED');
}

/** Internal transition, called in the second DG return transaction after CI
 * validation. No HTTP command can create a legal task directly. */
export async function openLegalDecisionTask(input: {
  requestId: number;
  proposalId: number;
  actorUserId: number;
  sourceDgCircuitId?:number;
}, transaction?:DbTx) {
  const execute=async (tx:DbTx) => {
    await lockOpenPreliminary(tx, input.requestId);
    const proposal = await lockProposal(tx, input.requestId, input.proposalId);
    await assertNoTeam(tx, input.requestId);
    const [existing] = await tx
      .select({ id: legalDecisionTasks.id })
      .from(legalDecisionTasks)
      .where(eq(legalDecisionTasks.requestId, input.requestId));
    if (existing) throw new Error('LEGAL_TASK_ALREADY_EXISTS');
    const [task] = await tx
      .insert(legalDecisionTasks)
      .values({ requestId: input.requestId, proposalId: proposal.id, openedBy: input.actorUserId,sourceDgCircuitId:input.sourceDgCircuitId })
      .returning();
    await logAudit(
      {
        userId: input.actorUserId,
        requestId: input.requestId,
        entityId: task.id,
        module: 'M3',
        action: 'LEGAL_DECISION_TASK_OPENED',
        details: {
          requestId: input.requestId,
          proposalId: proposal.id,
          legalDecisionTaskId: task.id,
        },
      },
      tx
    );
    return task;
  };
  return transaction?execute(transaction):db.transaction(execute);
}

export async function getLegalDecisionTask(requestId: number) {
  const [task] = await db
    .select()
    .from(legalDecisionTasks)
    .where(eq(legalDecisionTasks.requestId, requestId));
  return task ? { ...task, sourceDocumentUrl: await legalSourceDocument(db, task.sourceDgCircuitId) } : null;
}

async function legalSourceDocument(executor: typeof db | DbTx, circuitId: number | null) {
  if (!circuitId) return null;
  const [version] = await executor.select({ fileUrl: documentVersions.fileUrl }).from(documentVersions)
    .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, circuitId), eq(documentVersions.isCurrent, true)));
  return version?.fileUrl ?? null;
}

export async function listLegalDecisionTasks() {
  return db.transaction(
    async (tx) => {
      const rows = await tx
        .select({
          task: legalDecisionTasks,
          requestReference: requests.reference,
          dossierStatus: requests.status,
          organisationName: organisations.name,
        })
        .from(legalDecisionTasks)
        .innerJoin(requests, eq(requests.id, legalDecisionTasks.requestId))
        .innerJoin(organisations, eq(organisations.id, requests.organisationId))
        .orderBy(asc(legalDecisionTasks.openedAt), asc(legalDecisionTasks.id));
      return Promise.all(
        rows.map(async (row) => {
          const teamState = await getDossierTeam(row.task.requestId, tx);
          return {
            ...row.task,
            sourceDocumentUrl: await legalSourceDocument(tx, row.task.sourceDgCircuitId),
            requestReference: row.requestReference,
            organisationName: row.organisationName,
            ...dossierFlags(row.dossierStatus),
            proposedApprovalNumber: teamState.proposal!.proposedApprovalNumber,
            proposedMembers: teamState.proposal!.members,
            finalTeamId: teamState.team?.id ?? null,
          };
        })
      );
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function uploadLegalDecision(
  taskId: number,
  actorUserId: number,
  attachment: PreparedAttachment
) {
  const [found] = await db
    .select({ requestId: legalDecisionTasks.requestId })
    .from(legalDecisionTasks)
    .where(eq(legalDecisionTasks.id, taskId));
  if (!found) throw new Error('LEGAL_TASK_NOT_FOUND');
  const task = await db.transaction(async (tx) => {
    await lockOpenPreliminary(tx, found.requestId);
    const proposal = await lockProposal(tx, found.requestId);
    const [locked] = await tx
      .select()
      .from(legalDecisionTasks)
      .where(eq(legalDecisionTasks.id, taskId))
      .for('update');
    if (!locked || locked.proposalId !== proposal.id) throw new Error('LEGAL_TASK_NOT_FOUND');
    await assertNoTeam(tx, found.requestId);
    if (locked.status !== 'awaiting_decision') throw new Error('LEGAL_DECISION_ALREADY_UPLOADED');
    const target = { ownerType: 'legal_decision', ownerId: taskId } as const;
    if ((await claimUploadAsset(tx, attachment, target)) !== 'unlinked')
      throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
    await tx.insert(documentVersions).values(versionValues(attachment, target.ownerType, taskId));
    await linkLockedAsset(tx, attachment.assetId, target);
    const now = new Date();
    const [updated] = await tx
      .update(legalDecisionTasks)
      .set({
        status: 'decision_uploaded',
        decisionDocumentUrl: attachment.fileUrl,
        decisionUploadedAt: now,
        decisionUploadedBy: actorUserId,
        updatedAt: now,
      })
      .where(eq(legalDecisionTasks.id, taskId))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        requestId: found.requestId,
        entityId: taskId,
        module: 'M3',
        action: 'LEGAL_DECISION_UPLOADED',
        details: {
          requestId: found.requestId,
          proposalId: proposal.id,
          legalDecisionTaskId: taskId,
        },
      },
      tx
    );
    return updated;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, {
    ownerType: 'legal_decision',
    ownerId: taskId,
  });
  return task;
}

async function requireDecisionEvidence(
  tx: DbTx,
  task: typeof legalDecisionTasks.$inferSelect | undefined
) {
  if (!task || task.status !== 'decision_uploaded' || !task.decisionDocumentUrl)
    throw new Error('LEGAL_DECISION_REQUIRED');
  const assetId = parseFileAddress(task.decisionDocumentUrl);
  if (!assetId) throw new Error('LEGAL_DECISION_REQUIRED');
  const [asset] = await tx
    .select()
    .from(uploadAssets)
    .where(eq(uploadAssets.id, assetId))
    .for('share');
  if (
    !asset ||
    asset.orphanedAt ||
    asset.linkedOwnerType !== 'legal_decision' ||
    asset.linkedOwnerId !== task.id ||
    asset.fileUrl !== task.decisionDocumentUrl ||
    !storedFileExistsIn(UPLOADS_ROOT, asset.storageKey)
  )
    throw new Error('LEGAL_DECISION_REQUIRED');
  const [version] = await tx
    .select({ id: documentVersions.id })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.ownerType, 'legal_decision'),
        eq(documentVersions.ownerId, task.id),
        eq(documentVersions.fileUrl, task.decisionDocumentUrl),
        eq(documentVersions.isCurrent, true)
      )
    );
  if (!version) throw new Error('LEGAL_DECISION_REQUIRED');
}

/** Explicit supervisor/SU command: values are selected from the actual Decision,
 * never copied automatically from the proposal or on upload completion. */
export async function finalizeDossierTeam(requestId: number, actorUserId: number, input: unknown) {
  const { memberIds, approvalNumber } = parseFinalTeam(input);
  return db.transaction(async (tx) => {
    await lockOpenPreliminary(tx, requestId);
    const proposal = await lockProposal(tx, requestId);
    const [task] = await tx
      .select()
      .from(legalDecisionTasks)
      .where(
        and(
          eq(legalDecisionTasks.requestId, requestId),
          eq(legalDecisionTasks.proposalId, proposal.id)
        )
      )
      .for('update');
    await assertNoTeam(tx, requestId);
    await requireDecisionEvidence(tx, task);
    await assertEligibleTeamMembers(tx, memberIds);
    const now = new Date();
    const [team] = await tx
      .insert(dossierTeams)
      .values({
        requestId,
        approvalNumber,
        finalizedBy: actorUserId,
        finalizedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await tx
      .insert(dossierTeamMembers)
      .values(memberIds.map((userId) => ({ teamId: team.id, userId })));
    const details = {
      requestId,
      proposalId: proposal.id,
      legalDecisionTaskId: task.id,
      memberIds,
      approvalNumber,
    };
    for (const action of ['DOSSIER_TEAM_FINALIZED', 'APPROVAL_NUMBER_VALIDATED']) {
      await logAudit(
        { userId: actorUserId, requestId, entityId: team.id, module: 'M3', action, details },
        tx
      );
    }
    return getDossierTeam(requestId, tx);
  });
}
