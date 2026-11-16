import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { parseFileAddress } from '@aidn/shared';
import { db, type DbExecutor } from '../../shared/db/index.js';
import {
  requests,
  phases,
  meetings,
  preliminaryEvaluationForms,
  dgCircuitDocuments,
  dossierTeamProposals,
  dossierTeamProposalMembers,
  dossierTeams,
  dossierTeamMembers,
  legalDecisionTasks,
  phaseClosureCircuits,
  users,
  documentTemplates,
  documentVersions,
  uploadAssets,
  organisations,
  applicants,
  userRoles,
} from '../../shared/db/schema.js';
import { isPreliminaryOpenable } from '../dn-annotation/dn-annotation.stage.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';

/** Batch loader shared by the phase view and cockpit. Query count is constant,
 * independent of the number of dossiers. Artifact data, never mutable stage. */
export async function loadPreliminaryArtifactsForRequests(
  executor: DbExecutor,
  requestIds: number[]
) {
  if (!requestIds.length) return new Map<number, PreliminaryArtifacts>();
  const [rs, ps, ms, forms, circuits, proposals, members, legal, teams, closures, finalMembers] = [
    await executor
      .select({
        id: requests.id,
        status: requests.status,
        reference: requests.reference,
        organisationName: organisations.name,
        applicantName: applicants.fullName,
      })
      .from(requests)
      .innerJoin(organisations, eq(organisations.id, requests.organisationId))
      .innerJoin(applicants, eq(applicants.id, requests.applicantId))
      .where(inArray(requests.id, requestIds)),
    await executor
      .select()
      .from(phases)
      .where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M3'))),
    await executor
      .select({ meeting: meetings, requestId: phases.requestId })
      .from(meetings)
      .innerJoin(phases, eq(phases.id, meetings.phaseId))
      .where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M3')))
      .orderBy(desc(meetings.id)),
    await executor
      .select({
        form: preliminaryEvaluationForms,
        requestId: phases.requestId,
        templateFileUrl: documentTemplates.fileUrl,
      })
      .from(preliminaryEvaluationForms)
      .innerJoin(phases, eq(phases.id, preliminaryEvaluationForms.phaseId))
      .leftJoin(documentTemplates, eq(documentTemplates.id, preliminaryEvaluationForms.templateId))
      .where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M3'))),
    await executor
      .select()
      .from(dgCircuitDocuments)
      .where(inArray(dgCircuitDocuments.requestId, requestIds)),
    await executor
      .select({ proposal: dossierTeamProposals, ciValidatedByName: users.fullName })
      .from(dossierTeamProposals)
      .leftJoin(users, eq(users.id, dossierTeamProposals.ciValidatedBy))
      .where(inArray(dossierTeamProposals.requestId, requestIds)),
    await executor
      .select({
        requestId: dossierTeamProposals.requestId,
        userId: dossierTeamProposalMembers.userId,
        fullName: users.fullName,
        employeeCode: users.employeeCode,
        active: users.active,
        hasDnRole: sql<boolean>`exists (select 1 from ${userRoles} where ${userRoles.userId} = ${users.id} and ${inArray(userRoles.role, ['dn_agent', 'dn_supervisor'])})`,
      })
      .from(dossierTeamProposalMembers)
      .innerJoin(
        dossierTeamProposals,
        eq(dossierTeamProposals.id, dossierTeamProposalMembers.proposalId)
      )
      .innerJoin(users, eq(users.id, dossierTeamProposalMembers.userId))
      .where(inArray(dossierTeamProposals.requestId, requestIds)),
    await executor
      .select()
      .from(legalDecisionTasks)
      .where(inArray(legalDecisionTasks.requestId, requestIds)),
    await executor.select().from(dossierTeams).where(inArray(dossierTeams.requestId, requestIds)),
    await executor
      .select()
      .from(phaseClosureCircuits)
      .where(
        and(
          inArray(phaseClosureCircuits.requestId, requestIds),
          ne(phaseClosureCircuits.status, 'cancelled')
        )
      ),
    await executor
      .select({
        requestId: dossierTeams.requestId,
        userId: dossierTeamMembers.userId,
        fullName: users.fullName,
        employeeCode: users.employeeCode,
      })
      .from(dossierTeamMembers)
      .innerJoin(dossierTeams, eq(dossierTeams.id, dossierTeamMembers.teamId))
      .innerJoin(users, eq(users.id, dossierTeamMembers.userId))
      .where(inArray(dossierTeams.requestId, requestIds)),
  ];
  // Current circuit evidence and proposal invalidation history share one batch read.
  const versions = await executor
    .select({
      ownerId: documentVersions.ownerId,
      ownerType: documentVersions.ownerType,
      isCurrent: documentVersions.isCurrent,
      trashedAt: documentVersions.trashedAt,
      fileUrl: documentVersions.fileUrl,
      storageKey: uploadAssets.storageKey,
      orphanedAt: uploadAssets.orphanedAt,
      assetId: uploadAssets.id,
    })
    .from(documentVersions)
    .leftJoin(
      uploadAssets,
      and(
        eq(uploadAssets.fileUrl, documentVersions.fileUrl),
        eq(uploadAssets.linkedOwnerType, documentVersions.ownerType),
        eq(uploadAssets.linkedOwnerId, documentVersions.ownerId)
      )
    )
    .where(
      or(
        and(
          inArray(
            documentVersions.ownerId,
            circuits.map((c) => c.id)
          ),
          eq(documentVersions.ownerType, 'dg_circuit_document'),
          eq(documentVersions.isCurrent, true)
        ),
        and(
          inArray(
            documentVersions.ownerId,
            proposals.map((p) => p.proposal.id)
          ),
          eq(documentVersions.ownerType, 'dossier_team_proposal')
        ),
        and(
          inArray(
            documentVersions.ownerId,
            ms.map((m) => m.meeting.id)
          ),
          inArray(documentVersions.ownerType, [
            'meeting_report',
            'meeting_report_signed',
            'orientation_report_final',
          ]),
          eq(documentVersions.isCurrent, true)
        ),
        and(
          inArray(
            documentVersions.ownerId,
            legal.map((l) => l.id)
          ),
          eq(documentVersions.ownerType, 'legal_decision'),
          eq(documentVersions.isCurrent, true)
        )
      )
    );
  const documentAvailable = (ownerType: string, ownerId: number, fileUrl: string | null) => {
    const version = versions.find(
      (v) =>
        v.ownerType === ownerType &&
        v.ownerId === ownerId &&
        v.isCurrent &&
        !v.trashedAt &&
        v.fileUrl === fileUrl
    );
    return (
      !!version?.storageKey &&
      !version.orphanedAt &&
      parseFileAddress(fileUrl) === version.assetId &&
      storedFileExistsIn(UPLOADS_ROOT, version.storageKey)
    );
  };
  return new Map(
    rs.map((request): [number, PreliminaryArtifacts] => {
      const phase = ps.find((p) => p.requestId === request.id) ?? null;
      const current = (type: string) =>
        ms.find(
          (m) =>
            m.requestId === request.id &&
            m.meeting.meetingType === type &&
            m.meeting.status !== 'rescheduled'
        )?.meeting ?? null;
      const circuit = (type: string) => {
        const row = circuits.find((c) => c.requestId === request.id && c.entityType === type);
        if (!row) return null;
        const version = versions.find(
          (v) => v.ownerType === 'dg_circuit_document' && v.ownerId === row.id && v.isCurrent
        );
        return {
          ...row,
          fileUrl: version?.fileUrl ?? null,
          currentDocumentAvailable: documentAvailable(
            'dg_circuit_document',
            row.id,
            version?.fileUrl ?? null
          ),
        };
      };
      const proposalRow = proposals.find((p) => p.proposal.requestId === request.id);
      const proposal = proposalRow?.proposal;
      const team = teams.find((t) => t.requestId === request.id);
      const form = forms.find((f) => f.requestId === request.id);
      const decision = legal.find((l) => l.requestId === request.id);
      const history = (type: string) =>
        ms
          .filter(
            (m) =>
              m.requestId === request.id &&
              m.meeting.meetingType === type &&
              m.meeting.id !== current(type)?.id
          )
          .map((m) => m.meeting);
      return [
        request.id,
        {
          request,
          phase,
          openingReady: isPreliminaryOpenable(
            request.status,
            circuit('dn_director_annotation')?.status ?? null
          ),
          orientation: current('orientation'),
          preliminaryMeeting: current('preliminary'),
          preliminaryReportEvidence: {
            prepared:
              !!current('preliminary') &&
              documentAvailable(
                'meeting_report',
                current('preliminary')!.id,
                current('preliminary')!.crDocumentUrl
              ),
            signed:
              !!current('preliminary') &&
              documentAvailable(
                'meeting_report_signed',
                current('preliminary')!.id,
                current('preliminary')!.signedCrDocumentUrl
              ),
            final:
              !!current('preliminary') &&
              documentAvailable(
                'orientation_report_final',
                current('preliminary')!.id,
                current('preliminary')!.finalCrDocumentUrl
              ),
          },
          meetingHistory: {
            orientation: history('orientation'),
            preliminary: history('preliminary'),
          },
          preEvaluation: form ? { ...form.form, templateFileUrl: form.templateFileUrl } : null,
          firstDgCircuit: circuit('pre_evaluation'),
          directorDnCircuit: circuit('pre_evaluation_dn_annotation'),
          secondDgCircuit: circuit('pre_evaluation_proposal'),
          teamProposal: proposal
            ? {
                ...proposal,
                ciValidatedByName: proposalRow?.ciValidatedByName ?? null,
                currentDocumentAvailable: documentAvailable(
                  'dossier_team_proposal',
                  proposal.id,
                  proposal.proposalDocumentUrl
                ),
                membersEligible:
                  members.some((m) => m.requestId === request.id) &&
                  members
                    .filter((m) => m.requestId === request.id)
                    .every((m) => m.active && m.hasDnRole),
                proposalDocumentInvalidated: proposalDocumentInvalidated(
                  proposal.proposalDocumentUrl,
                  versions.filter(
                    (v) => v.ownerType === 'dossier_team_proposal' && v.ownerId === proposal.id
                  )
                ),
                memberIds: members.filter((m) => m.requestId === request.id).map((m) => m.userId),
                members: members
                  .filter((m) => m.requestId === request.id)
                  .map((m) => ({
                    id: m.userId,
                    fullName: m.fullName,
                    employeeCode: m.employeeCode,
                  })),
              }
            : null,
          legalDecision: decision
            ? {
                ...decision,
                currentDocumentAvailable: documentAvailable(
                  'legal_decision',
                  decision.id,
                  decision.decisionDocumentUrl
                ),
              }
            : null,
          finalTeam: team
            ? {
                ...team,
                members: finalMembers
                  .filter((m) => m.requestId === request.id)
                  .map((m) => ({
                    id: m.userId,
                    fullName: m.fullName,
                    employeeCode: m.employeeCode,
                  })),
                memberIds: finalMembers
                  .filter((m) => m.requestId === request.id)
                  .map((m) => m.userId),
              }
            : null,
          closure: closures.find((c) => c.phaseId === phase?.id) ?? null,
        },
      ];
    })
  );
}
export interface PreliminaryArtifacts {
  request: {
    id: number;
    status: string;
    reference?: string;
    organisationName?: string;
    applicantName?: string;
  };
  openingReady?: boolean;
  phase: typeof phases.$inferSelect | null;
  orientation: typeof meetings.$inferSelect | null;
  preliminaryMeeting: typeof meetings.$inferSelect | null;
  preliminaryReportEvidence?: { prepared: boolean; signed: boolean; final: boolean };
  meetingHistory?: {
    orientation: (typeof meetings.$inferSelect)[];
    preliminary: (typeof meetings.$inferSelect)[];
  };
  preEvaluation:
    (typeof preliminaryEvaluationForms.$inferSelect & { templateFileUrl?: string | null }) | null;
  firstDgCircuit: PreliminaryCircuitArtifact | null;
  directorDnCircuit: PreliminaryCircuitArtifact | null;
  secondDgCircuit: PreliminaryCircuitArtifact | null;
  teamProposal:
    | (typeof dossierTeamProposals.$inferSelect & {
        memberIds: number[];
        members?: PreliminaryMember[];
        ciValidatedByName?: string | null;
        proposalDocumentInvalidated?: boolean;
        currentDocumentAvailable?: boolean;
        membersEligible?: boolean;
      })
    | null;
  legalDecision:
    (typeof legalDecisionTasks.$inferSelect & { currentDocumentAvailable?: boolean }) | null;
  finalTeam:
    | (typeof dossierTeams.$inferSelect & { memberIds: number[]; members?: PreliminaryMember[] })
    | null;
  closure: typeof phaseClosureCircuits.$inferSelect | null;
}
type PreliminaryCircuitArtifact = typeof dgCircuitDocuments.$inferSelect & {
  fileUrl?: string | null;
  currentDocumentAvailable?: boolean;
};
type PreliminaryMember = { id: number; fullName: string; employeeCode: string };
/** A cleared URL alone can mean "never deposited"; trashed evidence distinguishes edits. */
export function proposalDocumentInvalidated(
  currentUrl: string | null,
  versions: Array<{ isCurrent: boolean; trashedAt: Date | null }>
): boolean {
  return !currentUrl && versions.some((v) => !v.isCurrent && v.trashedAt !== null);
}
export async function loadPreliminaryArtifacts(requestId: number, executor: DbExecutor = db) {
  const facts = (await loadPreliminaryArtifactsForRequests(executor, [requestId])).get(requestId);
  if (!facts) throw new Error('REQUEST_NOT_FOUND');
  return facts;
}
export function preliminaryReadinessBlocker(f: PreliminaryArtifacts): string | null {
  if (f.orientation?.status !== 'held') return 'ORIENTATION_NOT_HELD';
  if (!f.orientation.finalCrDocumentUrl) return 'ORIENTATION_FINAL_REPORT_REQUIRED';
  if (!f.preEvaluation?.submittedFileUrl) return 'DECLARATION_NOT_SUBMITTED';
  if (f.firstDgCircuit?.status !== 'pending_review') return 'PRELIMINARY_DG_RETURN_REQUIRED';
  if (f.directorDnCircuit?.status !== 'pending_review') return 'PRE_EVALUATION_DN_RETURN_REQUIRED';
  if (!f.teamProposal?.memberIds.length || !f.teamProposal.proposedApprovalNumber.trim())
    return 'TEAM_PROPOSAL_REQUIRED';
  if (!f.teamProposal.proposalDocumentUrl) return 'PROPOSAL_DOCUMENT_REQUIRED';
  if (!f.teamProposal.ciValidatedAt) return 'CI_VALIDATION_REQUIRED';
  if (f.secondDgCircuit?.status !== 'pending_review') return 'SECOND_DG_RETURN_REQUIRED';
  if (f.legalDecision?.status !== 'decision_uploaded' || !f.legalDecision.decisionDocumentUrl)
    return 'LEGAL_DECISION_REQUIRED';
  if (!f.finalTeam?.approvalNumber.trim() || !f.finalTeam.memberIds.length)
    return 'FINAL_TEAM_REQUIRED';
  if (f.preliminaryMeeting?.status !== 'held') return 'PRELIMINARY_MEETING_NOT_HELD';
  if (
    !f.preliminaryMeeting.finalCrDocumentUrl ||
    !f.preliminaryReportEvidence?.prepared ||
    !f.preliminaryReportEvidence.signed ||
    !f.preliminaryReportEvidence.final
  )
    return 'PRELIMINARY_FINAL_REPORT_REQUIRED';
  return null;
}
