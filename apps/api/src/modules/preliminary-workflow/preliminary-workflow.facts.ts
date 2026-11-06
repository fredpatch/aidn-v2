import { and, desc, eq, inArray } from 'drizzle-orm';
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
} from '../../shared/db/schema.js';

/** Batch loader shared by the phase view and cockpit. Query count is constant,
 * independent of the number of dossiers. Artifact data, never mutable stage. */
export async function loadPreliminaryArtifactsForRequests(
  executor: DbExecutor,
  requestIds: number[]
) {
  if (!requestIds.length) return new Map<number, PreliminaryArtifacts>();
  const [rs, ps, ms, forms, circuits, proposals, members, legal, teams, closures, finalMembers] = [
    await executor
      .select({ id: requests.id, status: requests.status })
      .from(requests)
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
      .select({ form: preliminaryEvaluationForms, requestId: phases.requestId })
      .from(preliminaryEvaluationForms)
      .innerJoin(phases, eq(phases.id, preliminaryEvaluationForms.phaseId))
      .where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M3'))),
    await executor
      .select()
      .from(dgCircuitDocuments)
      .where(inArray(dgCircuitDocuments.requestId, requestIds)),
    await executor
      .select()
      .from(dossierTeamProposals)
      .where(inArray(dossierTeamProposals.requestId, requestIds)),
    await executor
      .select({
        requestId: dossierTeamProposals.requestId,
        userId: dossierTeamProposalMembers.userId,
      })
      .from(dossierTeamProposalMembers)
      .innerJoin(
        dossierTeamProposals,
        eq(dossierTeamProposals.id, dossierTeamProposalMembers.proposalId)
      )
      .where(inArray(dossierTeamProposals.requestId, requestIds)),
    await executor
      .select()
      .from(legalDecisionTasks)
      .where(inArray(legalDecisionTasks.requestId, requestIds)),
    await executor.select().from(dossierTeams).where(inArray(dossierTeams.requestId, requestIds)),
    await executor
      .select()
      .from(phaseClosureCircuits)
      .where(inArray(phaseClosureCircuits.requestId, requestIds)),
    await executor
      .select({ requestId: dossierTeams.requestId, userId: dossierTeamMembers.userId })
      .from(dossierTeamMembers)
      .innerJoin(dossierTeams, eq(dossierTeams.id, dossierTeamMembers.teamId))
      .where(inArray(dossierTeams.requestId, requestIds)),
  ];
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
      const circuit = (type: string) =>
        circuits.find((c) => c.requestId === request.id && c.entityType === type) ?? null;
      const proposal = proposals.find((p) => p.requestId === request.id);
      const team = teams.find((t) => t.requestId === request.id);
      return [
        request.id,
        {
          request,
          phase,
          orientation: current('orientation'),
          preliminaryMeeting: current('preliminary'),
          preEvaluation: forms.find((f) => f.requestId === request.id)?.form ?? null,
          firstDgCircuit: circuit('pre_evaluation'),
          directorDnCircuit: circuit('pre_evaluation_dn_annotation'),
          secondDgCircuit: circuit('pre_evaluation_proposal'),
          teamProposal: proposal
            ? {
                ...proposal,
                memberIds: members.filter((m) => m.requestId === request.id).map((m) => m.userId),
              }
            : null,
          legalDecision: legal.find((l) => l.requestId === request.id) ?? null,
          finalTeam: team
            ? {
                ...team,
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
  request: { id: number; status: string };
  phase: typeof phases.$inferSelect | null;
  orientation: typeof meetings.$inferSelect | null;
  preliminaryMeeting: typeof meetings.$inferSelect | null;
  preEvaluation: typeof preliminaryEvaluationForms.$inferSelect | null;
  firstDgCircuit: typeof dgCircuitDocuments.$inferSelect | null;
  directorDnCircuit: typeof dgCircuitDocuments.$inferSelect | null;
  secondDgCircuit: typeof dgCircuitDocuments.$inferSelect | null;
  teamProposal: (typeof dossierTeamProposals.$inferSelect & { memberIds: number[] }) | null;
  legalDecision: typeof legalDecisionTasks.$inferSelect | null;
  finalTeam: (typeof dossierTeams.$inferSelect & { memberIds: number[] }) | null;
  closure: typeof phaseClosureCircuits.$inferSelect | null;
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
  return null;
}
