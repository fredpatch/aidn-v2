import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, type DbExecutor } from '../../shared/db/index.js';
import {
  dossierTeamMembers,
  dossierTeamProposalMembers,
  dossierTeamProposals,
  dossierTeams,
  legalDecisionTasks,
  requests,
  userRoles,
  users,
} from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import { assertEligibleTeamMembers, lockOpenPreliminary } from './team-validation.js';
import { parseTeamProposal } from './dossier-teams.input.js';
import { assertPreEvaluationDnReturned } from '../preliminary-workflow/preliminary-workflow.guards.js';
import { trashCurrentVersions } from '../uploads/upload-attachment.js';

const memberView = { id: users.id, fullName: users.fullName, employeeCode: users.employeeCode };

export async function getEligibleMembers(executor: DbExecutor = db) {
  return executor
    .selectDistinct(memberView)
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.active, true), inArray(userRoles.role, ['dn_agent', 'dn_supervisor'])))
    .orderBy(asc(users.fullName), asc(users.id));
}

export async function getDossierTeam(
  requestId: number,
  executor: DbExecutor = db
): Promise<Awaited<ReturnType<typeof readDossierTeam>>> {
  // One snapshot for headers and members, even during concurrent proposal saves.
  if (executor === db) {
    return db.transaction((tx) => readDossierTeam(requestId, tx), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }
  return readDossierTeam(requestId, executor);
}

async function readDossierTeam(requestId: number, executor: DbExecutor) {
  const [request] = await executor
    .select({ id: requests.id })
    .from(requests)
    .where(eq(requests.id, requestId));
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  const [proposal] = await executor
    .select()
    .from(dossierTeamProposals)
    .where(eq(dossierTeamProposals.requestId, requestId));
  const [team] = await executor
    .select()
    .from(dossierTeams)
    .where(eq(dossierTeams.requestId, requestId));
  const proposedMembers = proposal
    ? await executor
        .select(memberView)
        .from(dossierTeamProposalMembers)
        .innerJoin(users, eq(users.id, dossierTeamProposalMembers.userId))
        .where(eq(dossierTeamProposalMembers.proposalId, proposal.id))
        .orderBy(asc(users.fullName), asc(users.id))
    : [];
  const finalMembers = team
    ? await executor
        .select(memberView)
        .from(dossierTeamMembers)
        .innerJoin(users, eq(users.id, dossierTeamMembers.userId))
        .where(eq(dossierTeamMembers.teamId, team.id))
        .orderBy(asc(users.fullName), asc(users.id))
    : [];
  return {
    proposal: proposal
      ? {
          id: proposal.id,
          proposedApprovalNumber: proposal.proposedApprovalNumber,
          proposedBy: proposal.proposedBy,
          proposedAt: proposal.proposedAt,
          updatedAt: proposal.updatedAt,
          members: proposedMembers,
        }
      : null,
    team: team
      ? {
          id: team.id,
          approvalNumber: team.approvalNumber,
          finalizedBy: team.finalizedBy,
          finalizedAt: team.finalizedAt,
          members: finalMembers,
        }
      : null,
  };
}

/** The HTTP boundary enforces supervisor/SU authority. Legal transmission
 * freezes this proposal; finalization is a separate evidence-gated command. */
export async function saveTeamProposal(requestId: number, actorId: number, input: unknown) {
  const { memberIds, proposedApprovalNumber } = parseTeamProposal(input);
  return db.transaction(async (tx) => {
    await lockOpenPreliminary(tx, requestId);
    const [legalTask] = await tx.select({ id: legalDecisionTasks.id }).from(legalDecisionTasks).where(eq(legalDecisionTasks.requestId, requestId));
    if (legalTask) throw new Error('TEAM_PROPOSAL_FROZEN');
    const [frozen]=await tx.select({ciValidatedAt:dossierTeamProposals.ciValidatedAt}).from(dossierTeamProposals).where(eq(dossierTeamProposals.requestId,requestId));
    if(frozen?.ciValidatedAt)throw new Error('TEAM_PROPOSAL_FROZEN');
    await assertPreEvaluationDnReturned(tx,requestId);
    await assertEligibleTeamMembers(tx, memberIds);

    const [existing] = await tx
      .select()
      .from(dossierTeamProposals)
      .where(eq(dossierTeamProposals.requestId, requestId));
    const oldMembers = existing
      ? await tx
          .select({ userId: dossierTeamProposalMembers.userId })
          .from(dossierTeamProposalMembers)
          .where(eq(dossierTeamProposalMembers.proposalId, existing.id))
          .orderBy(asc(dossierTeamProposalMembers.userId))
      : [];
    const changed=!!existing&&(existing.proposedApprovalNumber!==proposedApprovalNumber||JSON.stringify(oldMembers.map((m)=>m.userId))!==JSON.stringify([...memberIds].sort((a,b)=>a-b)));
    if(changed&&existing.proposalDocumentUrl)await trashCurrentVersions(tx,'dossier_team_proposal',existing.id);
    const [proposal] = existing
      ? await tx
          .update(dossierTeamProposals)
          .set({ proposedApprovalNumber, updatedAt: new Date(), proposalDocumentUrl:changed?null:existing.proposalDocumentUrl })
          .where(eq(dossierTeamProposals.id, existing.id))
          .returning()
      : await tx
          .insert(dossierTeamProposals)
          .values({ requestId, proposedApprovalNumber, proposedBy: actorId })
          .returning();
    await tx
      .delete(dossierTeamProposalMembers)
      .where(eq(dossierTeamProposalMembers.proposalId, proposal.id));
    await tx
      .insert(dossierTeamProposalMembers)
      .values(memberIds.map((userId) => ({ proposalId: proposal.id, userId })));
    await logAudit(
      {
        userId: actorId,
        requestId,
        entityId: proposal.id,
        module: 'M3',
        action: existing ? 'DOSSIER_TEAM_PROPOSAL_UPDATED' : 'DOSSIER_TEAM_PROPOSAL_CREATED',
        details: {
          fromMemberIds: oldMembers.map((m) => m.userId),
          toMemberIds: [...memberIds].sort((a, b) => a - b),
          fromProposedApprovalNumber: existing?.proposedApprovalNumber ?? null,
          proposedApprovalNumber,
        },
      },
      tx
    );
    return getDossierTeam(requestId, tx);
  });
}
