import { and, eq } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import { db } from '../../../shared/db/index.js';
import { inspectionAuditPlans, meetings, payments, phases, requests } from '../../../shared/db/schema.js';
import { assertDossierOpen } from '../../requests/dossier-open.js';
import { insertMeetingRow } from '../../meetings/meeting-write.js';
import { initialConfirmationStatus } from '../../meetings/meeting-confirmation.js';
import { logAudit } from '../../auth/auth.service.js';
import { loadCurrentAuditPlan } from './audit-plan.facts.js';
import { lockAuditPlanEvidence, verifyAuditPlanDocument } from './audit-plan.evidence.js';
import { auditPlanView } from './audit-plan.service.js';
import { toApplicantAuditPlanView } from './audit-plan.view.js';
import type { ApplicantAuditPlanView } from './audit-plan.types.js';

type Action = 'confirm' | 'request_revision';

/** Identities and schedule never come from the request body. The response is write-once. */
export async function respondToAuditPlan(planId: number, input: unknown, action: Action, applicantId: number): Promise<ApplicantAuditPlanView> {
  if (!Number.isSafeInteger(planId) || planId <= 0) throw new Error('AUDIT_PLAN_NOT_FOUND');
  const [owned] = await db.select({ phaseId: phases.id }).from(inspectionAuditPlans)
    .innerJoin(phases, eq(phases.id, inspectionAuditPlans.phaseId)).innerJoin(requests, eq(requests.id, phases.requestId))
    .where(and(eq(inspectionAuditPlans.id, planId), eq(requests.applicantId, applicantId)));
  if (!owned) throw new Error('AUDIT_PLAN_NOT_FOUND');
  const body = input as { expectedDocumentVersionId?: unknown; applicantComment?: unknown } | null;
  const allowedKeys = action === 'confirm' ? ['expectedDocumentVersionId'] : ['expectedDocumentVersionId', 'applicantComment'];
  if (!body || Array.isArray(body) || Object.keys(body).some(key => !allowedKeys.includes(key))
    || typeof body.expectedDocumentVersionId !== 'number' || !Number.isSafeInteger(body.expectedDocumentVersionId) || body.expectedDocumentVersionId <= 0) throw new Error('AUDIT_PLAN_RESPONSE_INPUT_INVALID');
  const comment = action === 'request_revision' && typeof body.applicantComment === 'string' ? body.applicantComment.trim() : null;
  if (action === 'request_revision' && !comment) throw new Error('AUDIT_PLAN_REVISION_REASON_REQUIRED');
  if (comment && comment.length > 2000) throw new Error('AUDIT_PLAN_REVISION_REASON_TOO_LONG');
  const result = await db.transaction(async tx => {
    await assertInternalInspection(tx, owned.phaseId);
    const [payment] = await tx.select().from(payments).where(eq(payments.phaseId, owned.phaseId)).for('update');
    if (!payment) throw new Error('PAYMENT_NOT_FOUND');
    const [context] = await tx.select({ phase: phases, request: requests }).from(phases).innerJoin(requests, eq(requests.id, phases.requestId))
      .where(eq(phases.id, owned.phaseId)).for('share', { of: requests });
    if (!context || context.request.applicantId !== applicantId) throw new Error('AUDIT_PLAN_NOT_FOUND');
    await assertDossierOpen(tx, context.request.id);
    const [phase] = await tx.select().from(phases).where(eq(phases.id, owned.phaseId)).for('update');
    if (phase.phaseCode !== 'M6' || phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    const [next] = await tx.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, context.request.id), eq(phases.phaseCode, 'M7'))).limit(1);
    if (next) throw new Error('AUDIT_PLAN_PHASE_PASSED');
    await tx.select({ id: inspectionAuditPlans.id }).from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId, phase.id)).orderBy(inspectionAuditPlans.id).for('update');
    const plan = await loadCurrentAuditPlan(tx, phase.id);
    if (!plan || plan.id !== planId || plan.documentVersionId !== body.expectedDocumentVersionId) throw new Error('AUDIT_PLAN_STALE');
    const visits = await tx.select().from(meetings).where(and(eq(meetings.phaseId, phase.id), eq(meetings.meetingType, 'site_visit'))).orderBy(meetings.id).for('update');
    if (plan.applicantStatus === 'pending_response' && visits.some(visit => visit.status !== 'rescheduled')) throw new Error('AUDIT_PLAN_LEGACY_VISIT_CONFLICT');
    await lockAuditPlanEvidence(tx, plan);
    const evidence = await verifyAuditPlanDocument(tx, plan);
    if (!evidence) throw new Error('AUDIT_PLAN_EVIDENCE_REQUIRED');
    if (plan.applicantStatus !== 'pending_response') {
      const same = plan.respondedByApplicantId === applicantId && ((action === 'confirm' && plan.applicantStatus === 'confirmed')
        || (action === 'request_revision' && plan.applicantStatus === 'revision_requested' && plan.applicantComment === comment));
      if (same) return plan;
      throw new Error('AUDIT_PLAN_ALREADY_RESPONDED');
    }
    if (payment.status !== 'awaiting_invoice' || payment.invoiceFileUrl || payment.invoiceUploadedAt || payment.proofFileUrl || payment.proofUploadedAt || payment.validatedAt || payment.validatedBy) throw new Error('AUDIT_PLAN_FROZEN_INVOICED');
    const now = new Date();
    const visit = action === 'confirm' ? await insertMeetingRow(tx, {
      phaseId: phase.id, meetingType: 'site_visit', dnAgentId: plan.assignedInspectorId,
      scheduledAt: plan.plannedStartAt, location: plan.location, status: 'scheduled', confirmationStatus: initialConfirmationStatus('site_visit'),
    }) : null;
    const [saved] = await tx.update(inspectionAuditPlans).set({ applicantStatus: action === 'confirm' ? 'confirmed' : 'revision_requested',
      applicantComment: comment, respondedByApplicantId: applicantId, respondedAt: now, siteVisitId: visit?.id ?? null }).where(eq(inspectionAuditPlans.id, plan.id)).returning();
    const details = { requestId: context.request.id, phaseId: phase.id, planId: plan.id, versionNumber: plan.versionNumber,
      documentVersionId: plan.documentVersionId, uploadAssetId: evidence.assetId, applicantId, respondedAt: now.toISOString() };
    if (visit) await logAudit({ applicantId, requestId: context.request.id, action: 'MEETING_SCHEDULED', module: 'M6', entityId: visit.id,
      details: { ...details, siteVisitId: visit.id, source: 'audit_plan_confirmation', assignedInspectorId: plan.assignedInspectorId } }, tx);
    await logAudit({ applicantId, requestId: context.request.id, action: action === 'confirm' ? 'AUDIT_PLAN_CONFIRMED' : 'AUDIT_PLAN_REVISION_REQUESTED', module: 'M6', entityId: plan.id,
      details: { ...details, ...(visit ? { siteVisitId: visit.id } : { applicantComment: comment }) } }, tx);
    return saved;
  });
  return toApplicantAuditPlanView(await auditPlanView(db, result));
}
