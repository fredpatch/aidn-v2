import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor, DbTx } from '../../../shared/db/index.js';
import { documentVersions, inspectionAuditPlans, meetings, payments, phases, requests } from '../../../shared/db/schema.js';
import { isDossierClosed } from '../../requests/dossier-open.js';
import { isMeetingOperationallyConfirmed } from '../../meetings/meeting-confirmation.js';
import { lockAuditPlanEvidence, verifyAuditPlanDocuments } from './audit-plan.evidence.js';

type Plan = typeof inspectionAuditPlans.$inferSelect;
type Payment = typeof payments.$inferSelect;
export interface InspectionInvoiceDecision {
  allowed: boolean;
  blockerCode: string | null;
  planId: number | null;
  versionNumber: number | null;
  documentVersionId: number | null;
  respondedAt: Date | null;
}

function decision(blockerCode: string | null, plan?: Plan): InspectionInvoiceDecision {
  return { allowed: blockerCode === null, blockerCode, planId: plan?.id ?? null,
    versionNumber: plan?.versionNumber ?? null, documentVersionId: plan?.documentVersionId ?? null, respondedAt: plan?.respondedAt ?? null };
}

/** One authoritative current-plan policy, used by mutation and queue readers. */
export async function loadInspectionInvoiceDecisions(executor: DbExecutor, phaseIds: number[]): Promise<Map<number, InspectionInvoiceDecision>> {
  const result = new Map<number, InspectionInvoiceDecision>();
  if (!phaseIds.length) return result;
  const rows = await executor.select({ phase: phases, request: requests, payment: payments }).from(phases)
    .innerJoin(requests, eq(requests.id, phases.requestId)).innerJoin(payments, eq(payments.phaseId, phases.id)).where(inArray(phases.id, phaseIds));
  const plans = await executor.select().from(inspectionAuditPlans).where(inArray(inspectionAuditPlans.phaseId, phaseIds));
  const visits = await executor.select().from(meetings).where(inArray(meetings.phaseId, phaseIds));
  const requestIds = [...new Set(rows.map(row => row.request.id))];
  const next = requestIds.length ? await executor.select().from(phases).where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M7'))) : [];
  const paymentIds = rows.map(row => row.payment.id);
  const issued = paymentIds.length ? await executor.select().from(documentVersions)
    .where(and(eq(documentVersions.ownerType, 'payment_invoice'), inArray(documentVersions.ownerId, paymentIds))) : [];
  const evidence = await verifyAuditPlanDocuments(executor, plans.filter(plan => plan.supersededAt === null && plan.applicantStatus === 'confirmed'));
  for (const id of phaseIds) {
    const row = rows.find(row => row.phase.id === id);
    if (!row || row.phase.phaseCode !== 'M6') { result.set(id, decision('PHASE_NOT_FOUND')); continue; }
    const history = plans.filter(plan => plan.phaseId === id), current = history.filter(plan => plan.supersededAt === null);
    const plan = current[0];
    let blocker: string | null = null;
    if (isDossierClosed(row.request.status)) blocker = 'DOSSIER_CLOSED';
    else if (row.phase.status !== 'open') blocker = 'PHASE_ALREADY_CLOSED';
    else if (next.some(phase => phase.requestId === row.request.id)) blocker = 'AUDIT_PLAN_PHASE_PASSED';
    else if (row.payment.status !== 'awaiting_invoice' || hasFinancialEvidence(row.payment) || issued.some(doc => doc.ownerId === row.payment.id)) blocker = 'AUDIT_PLAN_FINANCIAL_STATE_CONFLICT';
    else if (current.length > 1 || (!plan && history.length)) blocker = 'AUDIT_PLAN_INTEGRITY_CONFLICT';
    else if (!plan) blocker = 'AUDIT_PLAN_REQUIRED';
    else if (plan.applicantStatus !== 'confirmed') blocker = 'AUDIT_PLAN_CONFIRMATION_REQUIRED';
    else if (!plan.respondedAt || plan.respondedByApplicantId !== row.request.applicantId || plan.applicantComment !== null) blocker = 'AUDIT_PLAN_RESPONSE_INTEGRITY_CONFLICT';
    else {
      const visit = visits.find(visit => visit.id === plan.siteVisitId);
      if (!visit || visit.phaseId !== id || visit.meetingType !== 'site_visit' || !isMeetingOperationallyConfirmed(visit)
        || !['scheduled', 'held'].includes(visit.status) || visit.dnAgentId !== plan.assignedInspectorId
        || visit.scheduledAt.getTime() !== plan.plannedStartAt.getTime() || visit.location !== plan.location) blocker = 'AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT';
      else if (!evidence.has(plan.id)) blocker = 'AUDIT_PLAN_EVIDENCE_REQUIRED';
    }
    result.set(id, decision(blocker, plan));
  }
  return result;
}

function hasFinancialEvidence(payment: Payment): boolean {
  return !!(payment.invoiceFileUrl || payment.invoiceUploadedAt || payment.proofFileUrl || payment.proofUploadedAt
    || payment.validatedAt || payment.validatedBy || payment.rejectionAction || payment.rejectionReason);
}

/** Payment serialization root is already held. Historical invoices retain their
 * existing replacement/proof/review behavior; inconsistent state is never a bypass. */
export async function assertInspectionFirstInvoice(tx: DbTx, phaseId: number, payment: Payment): Promise<InspectionInvoiceDecision | null> {
  if (payment.phaseId !== phaseId) throw new Error('AUDIT_PLAN_FINANCIAL_STATE_CONFLICT');
  // Older genuine invoices may lack their optional upload timestamp. Their
  // persisted file reference and issued payment state still permit replacement.
  const existingInvoice = !!payment.invoiceFileUrl;
  if (payment.status !== 'awaiting_invoice') {
    if (!existingInvoice) throw new Error('AUDIT_PLAN_FINANCIAL_STATE_CONFLICT');
    return null;
  }
  if (hasFinancialEvidence(payment)) throw new Error('AUDIT_PLAN_FINANCIAL_STATE_CONFLICT');
  const [initial] = await tx.select().from(phases).where(eq(phases.id, phaseId));
  if (!initial) throw new Error('PHASE_NOT_FOUND');
  await tx.select().from(requests).where(eq(requests.id, initial.requestId)).for('share');
  await tx.select().from(phases).where(eq(phases.id, phaseId)).for('update');
  const plans = await tx.select().from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId, phaseId)).orderBy(inspectionAuditPlans.id).for('update');
  const issued = await tx.select().from(documentVersions)
    .where(and(eq(documentVersions.ownerType, 'payment_invoice'), eq(documentVersions.ownerId, payment.id))).for('update');
  if (issued.length) throw new Error('AUDIT_PLAN_FINANCIAL_STATE_CONFLICT');
  const current = plans.find(plan => plan.supersededAt === null);
  if (current) {
    await lockAuditPlanEvidence(tx, current);
    if (current.siteVisitId) await tx.select().from(meetings).where(eq(meetings.id, current.siteVisitId)).for('update');
  }
  const allowed = (await loadInspectionInvoiceDecisions(tx, [phaseId])).get(phaseId)!;
  if (!allowed.allowed) throw new Error(allowed.blockerCode!);
  return allowed;
}
