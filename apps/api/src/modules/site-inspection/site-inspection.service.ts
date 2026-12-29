import { eq, and, desc, ne } from 'drizzle-orm';
import { INSPECTION_BUCKETS, OPERATIONAL_OWNERS, canRecordSiteVisitHeld, countBuckets, visitDayUrgency } from '@aidn/shared';
import { db } from '../../shared/db/index.js';
import {
  phases,
  requests,
  organisations,
  payments,
  meetings,
  siteInspections,
  users,
  inspectionExternalTracking,
} from '../../shared/db/schema.js';
import { getBooleanValue, INSPECTION_EXTERNALIZATION_KEY } from '../system-parameters/system-parameters.service.js';
import { assertInternalInspection, isOperationalPhase, resolveInspectionManagementMode } from './external-tracking.js';
import { externalInspectionBundle } from './external-projection.js';
import { EXTERNAL_SIGNATURE_ROLES, loadExternalReader } from './external-closure.policy.js';
import { notifyExternalM6 } from './external-notifications.js';
import { logAudit } from '../auth/auth.service.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';
import { attachPaymentInvoice, attachPaymentProof } from '../payments/payment-documents.js';
import { scheduleMeeting } from '../meetings/meetings.service.js';
import type {
  PaymentView,
  SiteVisitView,
  InspectionView,
  SiteInspectionBundle,
  InspectionQueueItem,
  InspectionQueueResponse,
} from './site-inspection.types.js';
import { rejectPhasePayment, validatePhasePayment } from '../payments/payment-decisions.js';
import { assertMeetingDossierOpen, assertPhaseDossierOpen, dossierFlags, isDossierClosed } from '../requests/dossier-open.js';
import { isAssignedDossierTeamMember, loadAssignedDossierTeamRequestIds } from '../dossier-teams/dossier-team-membership.js';
import { isManagedInspection, recordInspectionPerformed, loadInspectionExecutionDecision, loadInspectionExecutionDecisions } from './execution/execution.service.js';
import { loadAuditPlanReadModel } from './audit-plan/audit-plan.service.js';
import { loadInspectionResultFacts, loadInspectionResultFactsByPhase, toInspectionResultEvidenceView } from './result-evidence/result-evidence.facts.js';
import type { InspectionResultEvidenceView } from './result-evidence/result-evidence.types.js';
import { loadPacViewsByFnc, type PacReviewReadContext } from './pac/pac.facts.js';
import { pacReadinessOfEvidence } from './pac/pac.readiness.facts.js';
import { closureContextOf, loadM6ClosureRecordsByPhase, toM6ClosureView } from './m6-closure/m6-closure.facts.js';
import { canReadManagedInspectionAsOversight, loadInspectionOversightReader, requestHasM6Phase } from './oversight/oversight.access.js';
import { canOperateLegacySiteVisit, isLegacySiteVisitOperator } from './legacy-operator.js';

function toPaymentView(row: typeof payments.$inferSelect): PaymentView {
  return {
    id: row.id,
    status: row.status,
    invoiceFileUrl: row.invoiceFileUrl,
    invoiceUploadedAt: row.invoiceUploadedAt,
    proofFileUrl: row.proofFileUrl,
    proofUploadedAt: row.proofUploadedAt,
    validatedAt: row.validatedAt,
    rejectionReason: row.rejectionReason,
    rejectionAction: row.rejectionAction,
  };
}

function toSiteVisitView(row: typeof meetings.$inferSelect): SiteVisitView {
  return {
    id: row.id,
    r3AgentId: row.dnAgentId, // generic FK column, holds the assigned r3_agent for site_visit meetings
    scheduledAt: row.scheduledAt,
    location: row.location,
    status: row.status,
  };
}

function toInspectionView(row: typeof siteInspections.$inferSelect): InspectionView {
  return {
    id: row.id,
    r3AgentId: row.r3AgentId,
    verdict: row.verdict,
    note: row.note,
    submittedAt: row.submittedAt,
  };
}

// ── Open M6 ───────────────────────────────────────────────────────────────
export async function openSiteInspectionPhase(
  requestId: number,
  actorUserId: number
): Promise<{ id: number }> {
  return db.transaction(async tx => {
    const [request] = await tx.select().from(requests).where(eq(requests.id, requestId)).for('update');
    if (!request) throw new Error('REQUEST_NOT_FOUND');
    if (isDossierClosed(request.status)) throw new Error('DOSSIER_CLOSED');

    const [m5] = await tx.select().from(phases)
      .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M5')));
    if (!m5 || m5.status !== 'closed') throw new Error('M5_NOT_CLOSED');

    const [existing] = await tx.select().from(phases)
      .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M6')));
    if (existing) throw new Error('PHASE_ALREADY_OPEN');

    const external = await getBooleanValue(INSPECTION_EXTERNALIZATION_KEY, false, tx);
    const [phase] = await tx.insert(phases).values({ requestId, phaseCode: 'M6' }).returning();
    if (external) await tx.insert(inspectionExternalTracking).values({ phaseId: phase.id });
    else await tx.insert(payments).values({ phaseId: phase.id });

    await logAudit({
      userId: actorUserId,
      action: 'PHASE_OPENED',
      module: 'M6',
      entityId: phase.id,
      details: { requestId, phaseCode: 'M6' },
    }, tx);
    if (external) await logAudit({
      userId: actorUserId,
      action: 'M6_EXTERNAL_TRACKING_CREATED',
      module: 'M6',
      entityId: phase.id,
      requestId,
      details: { requestId, phaseId: phase.id, managementMode: 'external' },
    }, tx);
    // M6-EXT-07A - same transaction: a duplicate opening fails above (PHASE_ALREADY_OPEN).
    if (external) await notifyExternalM6(tx, 'opened', requestId);
    return { id: phase.id };
  });
}

// ── Bundle ────────────────────────────────────────────────────────────────
export async function getBundleForRequest(requestId: number, audience: 'dn' | 'applicant' | 'finance' | 'other' | 'courrier' = 'dn', viewerRoles: readonly string[] = [], viewerId?: number): Promise<SiteInspectionBundle> {
  const [phase] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M6')));

  if (!phase) {
    return { phase: null, payment: null, siteVisit: null, inspection: null };
  }

  if (await resolveInspectionManagementMode(phase.id, db) === 'external') return externalInspectionBundle(db, phase, audience, viewerId);

  const [payment] = await db.select().from(payments).where(eq(payments.phaseId, phase.id));

  // Current visit only: a reschedule leaves the old row as 'rescheduled' and
  // inserts a new one - same rule as the M3/M4 bundles.
  const [siteVisitRow] = await db
    .select()
    .from(meetings)
    .where(
      and(
        eq(meetings.phaseId, phase.id),
        eq(meetings.meetingType, 'site_visit'),
        ne(meetings.status, 'rescheduled')
      )
    )
    .orderBy(desc(meetings.scheduledAt));

  const [inspectionRow] = await db
    .select()
    .from(siteInspections)
    .where(eq(siteInspections.phaseId, phase.id));

  const planning = audience === 'other' ? null : await loadAuditPlanReadModel(phase.id, audience === 'dn');
  if (planning) planning.capabilities.canUploadPlan = planning.capabilities.canUploadPlan && viewerRoles.some(role => ['dn_agent','dn_supervisor','SU'].includes(role));
  if (planning) planning.capabilities.canSendInvoice = planning.capabilities.canSendInvoice && viewerRoles.some(role => role === 's5_agent' || role === 'SU');
  const execution = audience !== 'applicant' ? await loadInspectionExecutionDecision(db, phase.id, { userId: viewerId ?? 0 }) : null;
  // Applicants need the same authoritative facts as input to the explicit
  // applicant whitelist; the controller immediately strips all internal data.
  const resultFacts = (audience === 'applicant' || (audience === 'dn' && execution?.resultPackageId))
    ? await loadInspectionResultFacts(db, phase.id, { userId: viewerId ?? 0 })
    : null;
  const resultEvidence = toInspectionResultEvidenceView(resultFacts);
  if (resultEvidence) {
    const canApplicantSubmitPac = audience === 'applicant'
      && phase.status === 'open'
      && !isDossierClosed(resultFacts!.request.status)
      && !resultFacts!.hasM7
      && !!resultEvidence.completedAt
      && resultEvidence.completeness.complete;
    const pacs = await loadPacViewsByFnc(db, resultEvidence.fncs.map(fnc => fnc.id),
      canApplicantSubmitPac, audience === 'applicant' ? undefined : {
        actorUserId: viewerId ?? 0,
        activeFinalTeamMember: resultFacts!.member,
        dossierOpen: !isDossierClosed(resultFacts!.request.status),
        phaseCode: resultFacts!.phase.phaseCode,
        phaseStatus: resultFacts!.phase.status,
        hasM7: resultFacts!.hasM7,
        resultCompleted: !!resultFacts!.resultPackage?.completedAt,
        resultIntegrityValid: resultEvidence.completeness.complete,
      });
    resultEvidence.fncs = resultEvidence.fncs.map(fnc => ({ ...fnc, pac: pacs.get(fnc.id) }));
    resultEvidence.pacReadiness = pacReadinessOfEvidence(resultEvidence, pacs);
    // Internal projection; for the applicant it only feeds the whitelisted
    // closureCourrier (applicant-view.ts) and is stripped with resultEvidence.
    const records = (await loadM6ClosureRecordsByPhase(db, [phase.id])).get(phase.id);
    if (records) resultEvidence.m6Closure = toM6ClosureView(records, closureContextOf(resultFacts!, resultEvidence));
  }
  return {
    managementMode: 'internal',
    ...(execution?.managedInspection ? { managedInspection: true, executionStage: execution.executionStage, performedAt: execution.performedAt, recordedAt: execution.recordedAt, performedBy: execution.performedBy, resultPackageId: execution.resultPackageId, executionPlanId: execution.planId, executionDocumentVersionId: execution.documentVersionId, executionBlocker: execution.blockerCode } : {}),
    ...(planning ? audience === 'finance' ? { planningStage: planning.planningStage, planningBlocker: planning.planningBlocker,
      capabilities: { canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: planning.capabilities.canSendInvoice } } : planning : {}),
    ...(execution?.managedInspection ? { capabilities: { ...(planning?.capabilities ?? { canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false }), canMarkInspectionPerformed: execution.allowed, canSubmitLegacyVerdict: false } } : {}),
    // ANO-07 - legacy visit actions are server capabilities too: only the
    // assigned operational actor (final team member, or assigned SU) gets them.
    ...(audience === 'dn' && !execution?.managedInspection && siteVisitRow ? { capabilities: {
      ...(planning?.capabilities ?? { canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false }),
      ...(await legacyCapabilities(phase, siteVisitRow, payment ?? null, inspectionRow ?? null, viewerId, viewerRoles)),
    } } : {}),
    ...(resultEvidence ? { resultEvidence } : {}),
    phase: {
      id: phase.id,
      status: phase.status,
      openedAt: phase.openedAt,
      closedAt: phase.closedAt,
    },
    payment: payment ? toPaymentView(payment) : null,
    siteVisit: siteVisitRow ? toSiteVisitView(siteVisitRow) : null,
    inspection: inspectionRow ? toInspectionView(inspectionRow) : null,
  };
}

/** ANO-07 - legacy (unmanaged) visit actions for one viewer. The dossier
 *  state is still enforced by the services; this only decides who sees them. */
async function legacyCapabilities(
  phase: typeof phases.$inferSelect,
  visit: typeof meetings.$inferSelect,
  payment: typeof payments.$inferSelect | null,
  inspection: typeof siteInspections.$inferSelect | null,
  viewerId: number | undefined,
  viewerRoles: readonly string[]
): Promise<{ canMarkInspectionPerformed: boolean; canSubmitLegacyVerdict: boolean }> {
  const operator = viewerId !== undefined && await isLegacySiteVisitOperator(db, { requestId: phase.requestId, userId: viewerId, assignedAgentId: visit.dnAgentId, roles: viewerRoles });
  const open = operator && phase.status === 'open' && !inspection;
  return {
    canMarkInspectionPerformed: open && canRecordSiteVisitHeld(visit, payment),
    canSubmitLegacyVerdict: open && visit.status === 'held' && payment?.status === 'validated',
  };
}

export type InspectionReadAudience = 'dn' | 'finance' | 'other' | 'oversight' | 'courrier';

export async function requestHasExternalM6(requestId: number): Promise<boolean> {
  const [row] = await db.select({ id: phases.id }).from(phases)
    .innerJoin(inspectionExternalTracking, eq(inspectionExternalTracking.phaseId, phases.id))
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M6')));
  return !!row;
}

/** Staff read audience of a dossier's M6 bundle, in a fixed order: DN/SU,
 *  Finance, final team. INSPECTION-V2G - anyone else is served only as the
 *  read-only `oversight` audience, from a database re-read of the Cellule
 *  Inspection authority and an M6 phase on the request (FB-25). ANO-07 - this
 *  includes an r3_agent still assigned to a legacy visit: the former `other`
 *  mission view (held / verdict) is gone; a legacy operator who is on the
 *  final team is already served as `dn`. */
export async function resolveInspectionReadAudience(requestId: number, userId: number, roles: readonly string[], external = false): Promise<InspectionReadAudience> {
  if (external) {
    const reader = await loadExternalReader(db, userId);
    if (!reader.active) throw new Error('SITE_VISIT_NOT_ASSIGNED');
    roles = reader.roles;
  }
  if (roles.some(role => ['dn_agent','dn_supervisor','SU'].includes(role))) return 'dn';
  if (external && roles.some(role => EXTERNAL_SIGNATURE_ROLES.includes(role))) return 'courrier';
  if (roles.includes('s5_agent')) return 'finance';
  if (await isAssignedDossierTeamMember(db, requestId, userId)) return 'dn';
  const reader = await loadInspectionOversightReader(db, userId);
  if (canReadManagedInspectionAsOversight(reader, { hasM6Phase: await requestHasM6Phase(db, requestId) })) return 'oversight';
  throw new Error('SITE_VISIT_NOT_ASSIGNED');
}

// ── Invoice ───────────────────────────────────────────────────────────────
export async function uploadInvoice(
  phaseId: number,
  attachment: PreparedAttachment,
  actorUserId: number
): Promise<PaymentView> {
  return toPaymentView(await attachPaymentInvoice(phaseId, 'M6', attachment, actorUserId));
}

// ── Proof of payment ─────────────────────────────────────────────────────
export async function uploadPaymentProof(
  phaseId: number,
  requestId: number,
  applicantId: number,
  attachment: PreparedAttachment
): Promise<PaymentView> {
  return toPaymentView(await attachPaymentProof(phaseId, requestId, applicantId, 'M6', attachment));
}

// ── Validate / reject proof ──────────────────────────────────────────────
export async function validatePayment(phaseId: number, actorUserId: number): Promise<PaymentView> {
  // K5 - one transaction, row locked, phase checked to be M6.
  return toPaymentView(await validatePhasePayment({ phaseId, phaseCode: 'M6', actorUserId }));
}

export async function rejectPayment(
  phaseId: number,
  actorUserId: number,
  rejectionAction: 'request_new_proof' | 'reject_dossier',
  rejectionReason: string
): Promise<PaymentView> {
  // K4 - one transaction, row locked, phase checked to be M6.
  const updated = await rejectPhasePayment({ phaseId, phaseCode: 'M6', actorUserId, rejectionAction, rejectionReason });
  return toPaymentView(updated);
}

// ── Site visit scheduling - wraps the shared meetings module ────────────
export async function scheduleSiteVisit(params: {
  phaseId: number;
  r3AgentId: number;
  scheduledAt: string;
  location?: string;
  /** Who schedules (audit); r3AgentId is who is assigned. */
  actorUserId: number;
}): Promise<{ meeting: SiteVisitView; softOverlapWarning: boolean }> {
  const { meeting, softOverlapWarning } = await scheduleMeeting({
    phaseId: params.phaseId,
    meetingType: 'site_visit',
    actorUserId: params.actorUserId,
    dnAgentId: params.r3AgentId,
    scheduledAt: params.scheduledAt,
    location: params.location,
  });

  return {
    meeting: {
      id: meeting.id,
      r3AgentId: meeting.dnAgentId,
      scheduledAt: meeting.scheduledAt,
      location: meeting.location,
      status: meeting.status,
    },
    softOverlapWarning,
  };
}

export async function markAssignedSiteVisitHeld(
  meetingId: number,
  r3AgentId: number,
  input?: unknown,
  actorRoles?: readonly string[]
) {
  const [initialVisit] = await db.select().from(meetings).where(eq(meetings.id, meetingId));
  if (initialVisit?.meetingType === 'site_visit') await assertInternalInspection(db, initialVisit.phaseId);
  if (initialVisit && await isManagedInspection(db, initialVisit.phaseId)) return recordInspectionPerformed(meetingId, { userId: r3AgentId }, input);
  if (actorRoles && !actorRoles.some(role => role === 'r3_agent' || role === 'SU')) throw new Error('SITE_VISIT_NOT_ASSIGNED');
  await assertMeetingDossierOpen(db, meetingId);
  const [row] = await db
    .select({ visit: meetings, payment: payments, requestId: phases.requestId })
    .from(meetings)
    .innerJoin(phases, eq(phases.id, meetings.phaseId))
    .leftJoin(payments, eq(payments.phaseId, meetings.phaseId))
    .where(and(eq(meetings.id, meetingId), eq(meetings.meetingType, 'site_visit'), eq(meetings.dnAgentId, r3AgentId)));
  if (!row) throw new Error('SITE_VISIT_NOT_ASSIGNED');
  // ANO-07 - being the assigned CI agent is not enough: the Cellule Inspection
  // is read-only. Checked before any state precondition, so it never learns more.
  if (!(await isLegacySiteVisitOperator(db, { requestId: row.requestId, userId: r3AgentId, assignedAgentId: row.visit.dnAgentId, roles: actorRoles ?? [] }))) throw new Error('INSPECTION_OVERSIGHT_READ_ONLY');
  if (row.visit.status !== 'scheduled') throw new Error('MEETING_NOT_SCHEDULED');
  // B4 - a visit is recorded as held only once its M6 payment is validated.
  if (!canRecordSiteVisitHeld(row.visit, row.payment)) throw new Error('SITE_VISIT_PAYMENT_NOT_VALIDATED');

  // Compare-and-set: a concurrent call that already moved the visit gets no row.
  const [updated] = await db
    .update(meetings)
    .set({ status: 'held' })
    .where(and(eq(meetings.id, meetingId), eq(meetings.status, 'scheduled')))
    .returning();
  if (!updated) throw new Error('MEETING_NOT_SCHEDULED');

  await logAudit({
    userId: r3AgentId,
    action: 'SITE_VISIT_HELD',
    module: 'M6',
    entityId: meetingId,
  });

  return toSiteVisitView(updated);
}

// ── R3 verdict - single submission, auto-closes the phase ───────────────
/** BUG-M6-VERDICT-ATOMIC-1 - one transaction: opinion, M6 closure and both
 *  audit rows commit together or not at all. The M6 phase row is locked
 *  first (site_inspections has no unique phase_id): a concurrent submission
 *  waits, then sees the committed opinion and gets VERDICT_ALREADY_SUBMITTED
 *  (checked before PHASE_ALREADY_CLOSED, which stays the answer for an M6
 *  closed without an opinion). One timestamp for the opinion and the closure
 *  (phases.closed_at is the analytics opinion time, ROLE-ANALYTICS-1E). */
export async function submitInspectionVerdict(
  phaseId: number,
  r3AgentId: number,
  verdict: 'compliant' | 'non_compliant' | 'compliant_with_reserves',
  note: string,
  actorRoles: readonly string[] = []
): Promise<InspectionView> {
  const inspection = await db.transaction(async (tx) => {
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    await assertPhaseDossierOpen(tx, phaseId);
    const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId)).for('update');
    if (!phase) throw new Error('PHASE_NOT_FOUND');
    if (phase.phaseCode === 'M6') await assertInternalInspection(tx, phaseId);
    if (await isManagedInspection(tx, phaseId)) throw new Error('INSPECTION_LEGACY_VERDICT_NOT_ALLOWED');

    const [existing] = await tx
      .select({ id: siteInspections.id })
      .from(siteInspections)
      .where(eq(siteInspections.phaseId, phaseId));
    if (existing) throw new Error('VERDICT_ALREADY_SUBMITTED');
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');

    const [payment] = await tx.select().from(payments).where(eq(payments.phaseId, phaseId));
    if (!payment || payment.status !== 'validated') throw new Error('PAYMENT_NOT_VALIDATED');

    // Current visit only: after a reschedule the superseded row stays as
    // 'rescheduled' and must not be the one checked for 'held'.
    const [siteVisit] = await tx
      .select()
      .from(meetings)
      .where(
        and(
          eq(meetings.phaseId, phaseId),
          eq(meetings.meetingType, 'site_visit'),
          ne(meetings.status, 'rescheduled')
        )
      )
      .orderBy(desc(meetings.scheduledAt));
    if (!siteVisit) throw new Error('SITE_VISIT_NOT_SCHEDULED');
    if (siteVisit.dnAgentId !== r3AgentId) throw new Error('SITE_VISIT_NOT_ASSIGNED');
    // ANO-07 - the Cellule Inspection is read-only, even on its own legacy visit.
    if (!(await isLegacySiteVisitOperator(tx, { requestId: phase.requestId, userId: r3AgentId, assignedAgentId: siteVisit.dnAgentId, roles: actorRoles }))) throw new Error('INSPECTION_OVERSIGHT_READ_ONLY');
    if (siteVisit.status !== 'held') throw new Error('SITE_VISIT_NOT_HELD');

    const submittedAt = new Date();
    const [created] = await tx
      .insert(siteInspections)
      .values({ phaseId, meetingId: siteVisit.id, r3AgentId, verdict, note, submittedAt })
      .returning();

    // Auto-close: per M6 spec, no DN decision is required once R3's verdict
    // lands - closure happens immediately as part of this same action.
    // WORKFLOW-FOUNDATION-1A - KNOWN TRANSITIONAL EXCEPTION to the closure
    // courrier rule (modules/phase-closure): this obsolete inspection flow is
    // replaced wholesale by Inspection V2, which retires this auto-close.
    await tx
      .update(phases)
      .set({ status: 'closed', closedAt: submittedAt })
      .where(eq(phases.id, phaseId));

    await logAudit(
      {
        userId: r3AgentId,
        action: 'INSPECTION_VERDICT_SUBMITTED',
        module: 'M6',
        entityId: created.id,
        details: { verdict },
      },
      tx
    );

    await logAudit(
      {
        userId: r3AgentId,
        action: 'PHASE_CLOSED',
        module: 'M6',
        entityId: phaseId,
        details: { trigger: 'auto_on_verdict' },
      },
      tx
    );
    return created;
  });

  return toInspectionView(inspection);
}

// ── Cellule Inspection queue (read model) ────────────────────────────────
type QueueRow = {
  phaseId: number; phaseStatus: string; requestId: number; requestReference: string; requestType: string;
  requestStatus: string; organisationName: string; agentName: string | null;
  execution?: Awaited<ReturnType<typeof loadInspectionExecutionDecision>>; member?: boolean;
  resultEvidence?: InspectionResultEvidenceView | null;
  payment: typeof payments.$inferSelect | null; siteVisit: typeof meetings.$inferSelect; inspection: typeof siteInspections.$inferSelect | null;
};
type Op = Pick<InspectionQueueItem, 'bucket' | 'state' | 'owner' | 'actionKey' | 'blockReason' | 'urgency' | 'dueAt'>;

export function buildInspectionItem(row: QueueRow, viewerId: number, now: Date, viewerRoles: readonly string[] = []): InspectionQueueItem {
  const flags = dossierFlags(row.requestStatus);
  const done = (bucket: 'closed' | 'inactive', blockReason: Op['blockReason']): Op => ({
    bucket, state: 'done', owner: null, actionKey: 'none', blockReason, urgency: 'normal', dueAt: null,
  });
  let op: Op;
  if (flags.dossierClosed) op = done('inactive', 'dossier_closed');
  else if (row.inspection || row.phaseStatus === 'closed') op = done('closed', null);
  else if (row.payment?.status !== 'validated') {
    op = {
      bucket: 'awaiting_payment', state: 'blocked', actionKey: 'await_payment', blockReason: 'payment_not_validated', urgency: 'normal', dueAt: null,
      owner: row.payment?.status === 'awaiting_proof' ? OPERATIONAL_OWNERS.applicant : OPERATIONAL_OWNERS.finance,
    };
  } else if (row.execution?.managedInspection) {
    op = row.execution.allowed ? { bucket: 'to_hold', state: 'action_required', owner: OPERATIONAL_OWNERS.dossierTeam, actionKey: 'record_visit_held', blockReason: null, urgency: visitDayUrgency(row.siteVisit.scheduledAt, now), dueAt: row.siteVisit.scheduledAt.toISOString() }
      : { bucket: row.execution.resultPackageId ? 'result_incomplete' : 'inactive', state: row.execution.resultPackageId ? 'waiting' : 'blocked', owner: null, actionKey: 'none', blockReason: null, urgency: 'normal', dueAt: null };
  } else if (canRecordSiteVisitHeld(row.siteVisit, row.payment)) {
    op = {
      bucket: 'to_hold', state: 'action_required', owner: OPERATIONAL_OWNERS.inspection, actionKey: 'record_visit_held', blockReason: null,
      urgency: visitDayUrgency(row.siteVisit.scheduledAt, now), dueAt: row.siteVisit.scheduledAt.toISOString(),
    };
  } else if (row.siteVisit.status === 'held') {
    op = { bucket: 'verdict_due', state: 'action_required', owner: OPERATIONAL_OWNERS.inspection, actionKey: 'submit_verdict', blockReason: null, urgency: 'normal', dueAt: null };
  } else op = done('inactive', null); // no_show, file_cancelled...
  const legacyOperator = canOperateLegacySiteVisit({ assignedToActor: row.siteVisit.dnAgentId === viewerId, actorIsSu: viewerRoles.includes('SU'), finalTeamMember: !!row.member });
  return {
    id: `site_visit:${row.siteVisit.id}`,
    requestId: row.requestId,
    requestReference: row.requestReference,
    organisationName: row.organisationName,
    ...op,
    stepSince: (row.inspection?.submittedAt ?? row.siteVisit.scheduledAt).toISOString(),
    ...flags,
    phaseId: row.phaseId,
    phaseStatus: row.phaseStatus,
    requestType: row.requestType,
    payment: row.payment ? toPaymentView(row.payment) : null,
    siteVisit: toSiteVisitView(row.siteVisit),
    inspection: row.inspection ? toInspectionView(row.inspection) : null,
    ...(row.execution?.managedInspection ? { managedInspection: true, executionStage: row.execution.executionStage, performedAt: row.execution.performedAt, recordedAt: row.execution.recordedAt, performedBy: row.execution.performedBy, resultPackageId: row.execution.resultPackageId, executionPlanId: row.execution.planId, executionDocumentVersionId: row.execution.documentVersionId, capabilities: { canMarkInspectionPerformed: row.execution.allowed, canSubmitLegacyVerdict: false } } : {}),
    // ANO-07 - legacy actions are offered to the operational actor only, never
    // to a Cellule Inspection agent merely assigned to the visit.
    ...(row.execution?.managedInspection ? {} : { capabilities: {
      canMarkInspectionPerformed: legacyOperator && op.actionKey === 'record_visit_held',
      canSubmitLegacyVerdict: legacyOperator && op.actionKey === 'submit_verdict',
    } }),
    ...(row.resultEvidence ? { resultEvidence: row.resultEvidence } : {}),
    assignedToViewer: row.execution?.managedInspection ? !!row.member : row.siteVisit.dnAgentId === viewerId,
    assignedAgentName: row.agentName,
  };
}

/** D14 - an agent sees the missions assigned to them; SU sees every mission.
 *  One query either way. */
export async function getMyQueue(viewer: { userId: number; roles: readonly string[] }, now: Date = new Date()): Promise<InspectionQueueResponse> {
  const seeAll = viewer.roles.includes('SU');
  const rows = await db
    .select({
      phaseId: phases.id,
      phaseStatus: phases.status,
      requestId: requests.id,
      requestReference: requests.reference,
      requestType: requests.requestType,
      requestStatus: requests.status,
      organisationName: organisations.name,
      agentName: users.fullName,
      payment: payments,
      siteVisit: meetings,
      inspection: siteInspections,
    })
    .from(meetings)
    .innerJoin(phases, eq(meetings.phaseId, phases.id))
    .innerJoin(requests, eq(phases.requestId, requests.id))
    .innerJoin(organisations, eq(requests.organisationId, organisations.id))
    .leftJoin(users, eq(users.id, meetings.dnAgentId))
    .leftJoin(payments, eq(payments.phaseId, phases.id))
    .leftJoin(siteInspections, eq(siteInspections.phaseId, phases.id))
    .where(
      and(
        eq(phases.phaseCode, 'M6'),
        eq(meetings.meetingType, 'site_visit'),
        // One row per dossier: a superseded visit would list it twice.
        ne(meetings.status, 'rescheduled'),
        isOperationalPhase(db)
      )
    )
    .orderBy(desc(meetings.scheduledAt));
  const membership = await loadAssignedDossierTeamRequestIds(db, rows.map(row => row.requestId), viewer.userId);
  const decisions = await loadInspectionExecutionDecisions(db, rows.map(row => row.phaseId), viewer);
  const visible = rows.filter(row => seeAll || (decisions.get(row.phaseId)?.managedInspection ? membership.has(row.requestId) : viewer.roles.some(role => ['r3_agent','SU'].includes(role)) && row.siteVisit.dnAgentId === viewer.userId));
  // Keep the queue query shape constant whether zero, one or many result
  // packages exist. The facts loader batches every table and never queries per
  // mission or FNC.
  const resultFacts = await loadInspectionResultFactsByPhase(db, visible.map(row => row.phaseId), viewer);
  const evidenceByPhase = new Map<number, InspectionResultEvidenceView>();
  const reviewContexts = new Map<number, PacReviewReadContext>();
  for (const row of visible) {
    const facts = resultFacts.get(row.phaseId);
    const evidence = toInspectionResultEvidenceView(facts ?? null);
    if (!facts || !evidence) continue;
    evidenceByPhase.set(row.phaseId, evidence);
    for (const fnc of evidence.fncs) reviewContexts.set(fnc.id, {
      actorUserId: viewer.userId,
      activeFinalTeamMember: facts.member,
      dossierOpen: !isDossierClosed(facts.request.status),
      phaseCode: facts.phase.phaseCode,
      phaseStatus: facts.phase.status,
      hasM7: facts.hasM7,
      resultCompleted: !!facts.resultPackage?.completedAt,
      resultIntegrityValid: evidence.completeness.complete,
    });
  }
  const fncIds = [...reviewContexts.keys()];
  const pacs = await loadPacViewsByFnc(db, fncIds, false, reviewContexts, true);
  const closures = await loadM6ClosureRecordsByPhase(db, [...evidenceByPhase.keys()], { queryWhenEmpty: true, validateHistory: false });
  for (const [phaseId, evidence] of evidenceByPhase) {
    evidence.fncs = evidence.fncs.map(fnc => ({ ...fnc, pac: pacs.get(fnc.id) }));
    evidence.pacReadiness = pacReadinessOfEvidence(evidence, pacs);
    const records = closures.get(phaseId);
    if (records) evidence.m6Closure = toM6ClosureView(records, closureContextOf(resultFacts.get(phaseId)!, evidence));
  }
  const items = visible.map(row => buildInspectionItem({
    ...row,
    member: membership.has(row.requestId),
    execution: decisions.get(row.phaseId),
    resultEvidence: evidenceByPhase.get(row.phaseId) ?? null,
  }, viewer.userId, now, viewer.roles));
  return { items, counts: countBuckets(INSPECTION_BUCKETS, items) };
}
