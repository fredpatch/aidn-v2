import { and, eq, inArray } from 'drizzle-orm';
import { db, type DbExecutor } from '../../../shared/db/index.js';
import { assertInternalInspection } from '../external-tracking.js';
import { auditLogs, inspectionAuditPlans, inspectionResultPackages, meetings, payments, phases, requests } from '../../../shared/db/schema.js';
import { logAudit } from '../../auth/auth.service.js';
import { loadAssignedDossierTeamRequestIds, lockAssignedDossierTeamMember } from '../../dossier-teams/dossier-team-membership.js';
import { verifyAuditPlanDocuments, lockAuditPlanEvidence } from '../audit-plan/audit-plan.evidence.js';
import { decideInspectionExecution, parseInspectionExecutionInput, resolvePerformedAt } from './execution.policy.js';

export interface InspectionExecutionDecision {
  allowed: boolean; blockerCode: string | null; managedInspection: boolean;
  executionStage: 'awaiting_execution_prerequisites' | 'audit_ready' | 'result_incomplete';
  planId: number | null; documentVersionId: number | null; siteVisitId: number | null;
  performedAt: Date | null; recordedAt: Date | null; performedBy: number | null; resultPackageId: number | null;
}
export async function loadInspectionExecutionDecisions(executor: DbExecutor, phaseIds: number[], actor: { userId: number }): Promise<Map<number, InspectionExecutionDecision>> {
  const result = new Map<number, InspectionExecutionDecision>();
  if (!phaseIds.length) return result;
  const rows = await executor.select({ phase: phases, request: requests, payment: payments }).from(phases)
    .innerJoin(requests, eq(requests.id, phases.requestId)).leftJoin(payments, eq(payments.phaseId, phases.id)).where(inArray(phases.id, phaseIds));
  const plans = await executor.select().from(inspectionAuditPlans).where(inArray(inspectionAuditPlans.phaseId, phaseIds));
  const visits = await executor.select().from(meetings).where(inArray(meetings.phaseId, phaseIds));
  const packages = await executor.select().from(inspectionResultPackages).where(inArray(inspectionResultPackages.phaseId, phaseIds));
  const requestIds = rows.map(row => row.request.id);
  const next = requestIds.length ? await executor.select().from(phases).where(and(inArray(phases.requestId, requestIds),eq(phases.phaseCode,'M7'))) : [];
  const memberships = await loadAssignedDossierTeamRequestIds(executor, requestIds, actor.userId);
  const evidence = await verifyAuditPlanDocuments(executor, plans.filter(plan => plan.supersededAt === null));
  for (const id of phaseIds) {
    const context = rows.find(row => row.phase.id === id), history = plans.filter(plan => plan.phaseId === id), current = history.filter(plan => plan.supersededAt === null);
    const plan = current[0], visit = visits.find(visit => visit.id === plan?.siteVisitId), pkg = packages.find(pkg => pkg.phaseId === id);
    const exactVisit = !!plan && !!visit && visit.phaseId === id && visit.meetingType === 'site_visit'
      && visit.dnAgentId === plan.assignedInspectorId && visit.scheduledAt.getTime() === plan.plannedStartAt.getTime() && visit.location === plan.location;
    const blockerCode = context ? decideInspectionExecution({ dossierStatus: context.request.status, phaseCode: context.phase.phaseCode,
      phaseStatus: context.phase.status, hasM7: next.some(phase => phase.requestId === context.request.id), member: memberships.has(context.request.id),
      paymentValidated: context.payment?.status === 'validated', currentPlanCount: current.length, hasPlanHistory: history.length > 0,
      planConfirmedByOwner: !!plan && plan.applicantStatus === 'confirmed' && !!plan.respondedAt && plan.respondedByApplicantId === context.request.applicantId && plan.applicantComment === null,
      documentValid: !!plan && evidence.has(plan.id), exactVisit, visitStatus: visit?.status, packageExists: !!pkg }) : 'PHASE_NOT_FOUND';
    const performed = current.length === 1 && exactVisit && !!pkg && !!visit && visit.status === 'held' && pkg.auditPlanId === plan?.id && pkg.siteVisitId === visit.id;
    result.set(id,{ allowed: blockerCode === null, blockerCode, managedInspection: history.length > 0 || !!pkg,
      executionStage: performed ? 'result_incomplete' : blockerCode === null ? 'audit_ready' : 'awaiting_execution_prerequisites',
      planId: plan?.id ?? null, documentVersionId: plan?.documentVersionId ?? null, siteVisitId: visit?.id ?? null,
      performedAt: pkg?.performedAt ?? null, recordedAt: pkg?.createdAt ?? null, performedBy: pkg?.createdByUserId ?? null, resultPackageId: pkg?.id ?? null });
  }
  return result;
}
export async function loadInspectionExecutionDecision(executor: DbExecutor, phaseId: number, actor: { userId: number }): Promise<InspectionExecutionDecision> {
  return (await loadInspectionExecutionDecisions(executor,[phaseId],actor)).get(phaseId)!;
}
export async function isManagedInspection(executor: DbExecutor, phaseId: number): Promise<boolean> {
  const [plan] = await executor.select({id:inspectionAuditPlans.id}).from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId,phaseId)).limit(1);
  if(plan) return true;
  const [pkg] = await executor.select({id:inspectionResultPackages.id}).from(inspectionResultPackages).where(eq(inspectionResultPackages.phaseId,phaseId)).limit(1);
  return !!pkg;
}
export async function recordInspectionPerformed(meetingId: number, actor: { userId: number }, rawInput: unknown) {
  const input = parseInspectionExecutionInput(rawInput);
  const [initial] = await db.select().from(meetings).where(eq(meetings.id,meetingId));
  if(!initial) throw new Error('SITE_VISIT_NOT_ASSIGNED');
  return db.transaction(async tx => {
    await tx.select().from(payments).where(eq(payments.phaseId,initial.phaseId)).for('update');
    const [context] = await tx.select({phase:phases,request:requests}).from(phases).innerJoin(requests,eq(requests.id,phases.requestId))
      .where(eq(phases.id,initial.phaseId)).for('share',{of:requests});
    if(!context) throw new Error('PHASE_NOT_FOUND');
    if (context.phase.phaseCode === 'M6') await assertInternalInspection(tx, initial.phaseId);
    await tx.select().from(phases).where(eq(phases.id,initial.phaseId)).for('update');
    await lockAssignedDossierTeamMember(tx,context.request.id,actor.userId);
    const plans = await tx.select().from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId,initial.phaseId)).orderBy(inspectionAuditPlans.id).for('update');
    const plan = plans.find(plan => plan.supersededAt === null);
    if(!plan || plan.id !== input.expectedPlanId || plan.documentVersionId !== input.expectedDocumentVersionId) throw new Error('AUDIT_PLAN_STALE');
    const [visit] = await tx.select().from(meetings).where(eq(meetings.id,meetingId)).for('update');
    const [pkg] = await tx.select().from(inspectionResultPackages).where(eq(inspectionResultPackages.phaseId,initial.phaseId)).for('update');
    await lockAuditPlanEvidence(tx,plan);
    const decision = await loadInspectionExecutionDecision(tx,initial.phaseId,actor);
    if(plan.siteVisitId !== meetingId) throw new Error('AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT');
    const now = new Date();
    const performedAt = resolvePerformedAt(input.performedAt,now);
    if(pkg && visit.status === 'held') {
      // Replay must prove the original actor, exact business time and authoritative event.
      const replayPrerequisite = decision.blockerCode === 'INSPECTION_EXECUTION_CONFLICT';
      const events = await tx.select().from(auditLogs).where(and(eq(auditLogs.action,'SITE_VISIT_HELD'),eq(auditLogs.entityId,meetingId)));
      const matching = events.filter(event => { const d = event.details as Record<string,unknown> | null;
        return event.userId === actor.userId && event.requestId === context.request.id && d?.resultPackageId === pkg.id && d?.planId === plan.id
          && d?.documentVersionId === plan.documentVersionId && d?.performedAt === pkg.performedAt.toISOString(); });
      if(!replayPrerequisite || pkg.auditPlanId !== plan.id || pkg.siteVisitId !== meetingId || pkg.createdByUserId !== actor.userId
        || (input.performedAt !== undefined && performedAt.getTime() !== pkg.performedAt.getTime()) || matching.length !== 1) throw new Error('INSPECTION_EXECUTION_CONFLICT');
      return executionResponse(visit,pkg);
    }
    if(!decision.allowed) throw new Error(decision.blockerCode!);
    const [held] = await tx.update(meetings).set({status:'held'}).where(and(eq(meetings.id,meetingId),eq(meetings.status,'scheduled'))).returning();
    if(!held) throw new Error('INSPECTION_EXECUTION_CONFLICT');
    const [created] = await tx.insert(inspectionResultPackages).values({phaseId:initial.phaseId,auditPlanId:plan.id,siteVisitId:meetingId,performedAt,createdByUserId:actor.userId,createdAt:now}).returning();
    await logAudit({userId:actor.userId,requestId:context.request.id,action:'SITE_VISIT_HELD',module:'M6',entityId:meetingId,
      details:{phaseId:initial.phaseId,planId:plan.id,documentVersionId:plan.documentVersionId,resultPackageId:created.id,performedAt:performedAt.toISOString(),recordedAt:now.toISOString()}},tx);
    return executionResponse(held,created);
  });
}
function executionResponse(visit: typeof meetings.$inferSelect, pkg: typeof inspectionResultPackages.$inferSelect) {
  const siteVisit = {id:visit.id,r3AgentId:visit.dnAgentId,scheduledAt:visit.scheduledAt,location:visit.location,status:visit.status};
  return {...siteVisit,siteVisit,managedInspection:true,executionStage:'result_incomplete' as const,performedAt:pkg.performedAt,recordedAt:pkg.createdAt,performedBy:pkg.createdByUserId,resultPackageId:pkg.id,capabilities:{canMarkInspectionPerformed:false}};
}
