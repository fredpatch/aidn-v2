/** INSPECTION-V2G-G1 - FB-25 Cellule Inspection oversight read models.
 *
 *  Two read-only projections, both explicit whitelists:
 *  - the cross-dossier list (database facts only, no PDF read);
 *  - the dossier drill-down (full live document checks, like every other
 *    internal read model).
 *  Neither carries a user, document-version, asset, attempt or circuit id, a
 *  blocker or diagnostic code, Finance data or a true capability. Reads never
 *  go through a write guard, so closed dossiers, closed M6 and opened M7 stay
 *  readable. */
import { and, desc, eq } from 'drizzle-orm';
import type {
  InspectionOversightClosureState,
  InspectionOversightItem,
  InspectionOversightPac,
  InspectionOversightPaymentMilestone,
  InspectionOversightResponse,
  InspectionOversightStage,
} from '@aidn/shared';
import { db, type DbExecutor } from '../../../shared/db/index.js';
import { applicants, auditLogs, users } from '../../../shared/db/schema.js';
import { isDossierClosed } from '../../requests/dossier-open.js';
import { resolveRequestActivityPresentation } from '../../requests/request-activity-labels.js';
import { loadAuditPlanReadModel } from '../audit-plan/audit-plan.service.js';
import { deriveM6ClosureState, OPEN_CIRCUIT_STATUSES } from '../m6-closure/m6-closure.policy.js';
import { loadM6ClosureRecordsByPhase, m6ClosureFactsOf, type M6ClosureRecords } from '../m6-closure/m6-closure.facts.js';
import { loadPacViewsByFnc } from '../pac/pac.facts.js';
import { pacReadinessOfEvidence } from '../pac/pac.readiness.facts.js';
import { areAllRequiredPacsAccepted, toPacReadinessView, type PacReadinessView } from '../pac/pac.readiness.policy.js';
import { loadInspectionResultFacts, toInspectionResultEvidenceView } from '../result-evidence/result-evidence.facts.js';
import type { InspectionFncPacView, ResultEvidenceFileView } from '../result-evidence/result-evidence.types.js';
import { loadOversightFacts, type OversightDossierFacts } from './oversight.facts.js';
import { countOversight, deriveOversightStage, latestDate, oversightPacAggregate, paymentMilestone, sortOversight } from './oversight.policy.js';

const iso = (date: Date | null | undefined): string | null => date ? date.toISOString() : null;

interface ClosureSummary {
  state: InspectionOversightClosureState;
  circuitStatus: 'submitted' | 'in_signature_circuit' | 'signed_returned' | null;
  depositedAt: Date | null;
  sentToDgAt: Date | null;
  signedAt: Date | null;
}

/** FB-24 state from closure records (deriveM6ClosureState), never a capability. */
function closureSummary(facts: OversightDossierFacts, records: M6ClosureRecords, readiness: PacReadinessView | null): ClosureSummary {
  const derived = deriveM6ClosureState(m6ClosureFactsOf(records, {
    managed: true,
    dossierOpen: !isDossierClosed(facts.request.status),
    phaseOpen: facts.phase.status === 'open',
    hasM7: !!facts.m7,
    member: false,
    readiness,
    phase: facts.phase,
    resultPackage: facts.resultPackage ? { id: facts.resultPackage.id, phaseId: facts.resultPackage.phaseId } : null,
  }));
  const active = records.attempts.find(row => row.cancelledAt === null) ?? null;
  const circuit = active ? records.circuits.find(row => row.id === active.closureCircuitId) ?? null : null;
  return {
    state: derived.state,
    circuitStatus: derived.state === 'closed' ? 'signed_returned'
      : derived.state === 'awaiting_dg_signature' && circuit && OPEN_CIRCUIT_STATUSES.includes(circuit.status)
        ? circuit.status as 'submitted' | 'in_signature_circuit' : null,
    depositedAt: active?.startedAt ?? null,
    sentToDgAt: circuit?.signatureSentAt ?? null,
    signedAt: active?.completedAt ?? null,
  };
}

/** Database-only readiness: completion receipt plus the database half of
 *  each latest PAC's evidence check (the drill-down re-validates files). */
function listReadiness(facts: OversightDossierFacts): PacReadinessView | null {
  if (!facts.resultPackage?.completedAt) return null;
  return toPacReadinessView({
    resultCompleted: true,
    resultIntegrityValid: true,
    pacs: areAllRequiredPacsAccepted(facts.pacs.map(pac => ({
      fncId: pac.fncId,
      latest: pac.hasLatest ? { reviewDecision: pac.state === 'accepted' ? 'accepted' : pac.state === 'revision_requested' ? 'revision_requested' : null, evidenceValid: pac.evidenceValid } : null,
    }))),
  });
}

function stageSince(stage: InspectionOversightStage, facts: OversightDossierFacts, closure: ClosureSummary | null): Date {
  const pkg = facts.resultPackage;
  const lastPac = latestDate(...facts.pacs.map(pac => pac.lastEventAt));
  const fallback = facts.phase.openedAt;
  switch (stage) {
    case 'legacy': return facts.legacyInspection?.submittedAt ?? facts.phase.closedAt ?? facts.visit?.scheduledAt ?? fallback;
    case 'anomaly': return facts.phase.closedAt ?? closure?.depositedAt ?? fallback;
    case 'closed': return closure?.signedAt ?? facts.phase.closedAt ?? fallback;
    case 'closure_in_signature': return closure?.sentToDgAt ?? closure?.depositedAt ?? fallback;
    case 'ready_for_closure':
    case 'pac_in_progress': return latestDate(pkg?.completedAt, lastPac) ?? fallback;
    case 'performed': return pkg?.performedAt ?? fallback;
    case 'scheduled': return facts.payment?.validatedAt ?? facts.visit?.scheduledAt ?? fallback;
    case 'awaiting_payment': return latestDate(facts.currentPlan?.respondedAt, facts.payment?.invoiceUploadedAt, facts.payment?.proofUploadedAt) ?? fallback;
    case 'planning': return facts.currentPlan?.uploadedAt ?? fallback;
  }
}

interface Lifecycle {
  managed: boolean;
  stage: InspectionOversightStage;
  stepSince: Date;
  closure: ClosureSummary | null;
  pac: InspectionOversightPac | null;
  milestone: InspectionOversightPaymentMilestone | null;
}

/** One lifecycle evaluation for the list (database readiness) and the drill-down (validated readiness). */
function lifecycleOf(facts: OversightDossierFacts, readiness: PacReadinessView | null, records: M6ClosureRecords = facts.closureRecords): Lifecycle {
  const managed = facts.hasPlan || !!facts.resultPackage;
  const closure = managed ? closureSummary(facts, records, readiness) : null;
  const stage = deriveOversightStage({
    managed,
    closureState: closure?.state ?? null,
    allRequiredPacsAccepted: readiness ? readiness.allRequiredPacsAccepted : null,
    resultCompleted: !!facts.resultPackage?.completedAt,
    performed: !!facts.resultPackage,
    paymentStatus: facts.payment?.status ?? null,
    visitExists: !!facts.visit && ['scheduled', 'held'].includes(facts.visit.status),
    planConfirmed: facts.currentPlan?.applicantStatus === 'confirmed',
  });
  return {
    managed,
    stage,
    stepSince: stageSince(stage, facts, closure),
    closure,
    pac: facts.resultPackage?.completedAt && readiness ? oversightPacAggregate(facts.pacs.map(pac => pac.state), readiness.allRequiredPacsAccepted) : null,
    milestone: paymentMilestone(facts.payment),
  };
}

function auditPlanSummary(facts: OversightDossierFacts): InspectionOversightItem['auditPlan'] {
  const plan = facts.currentPlan;
  if (!plan) return null;
  return {
    state: plan.applicantStatus === 'pending_response' ? 'sent' : plan.applicantStatus,
    sentAt: plan.uploadedAt.toISOString(),
    confirmedAt: plan.applicantStatus === 'confirmed' ? iso(plan.respondedAt) : null,
  };
}

export function toOversightItem(facts: OversightDossierFacts, lifecycle: Lifecycle = lifecycleOf(facts, listReadiness(facts))): InspectionOversightItem {
  const { managed, closure } = lifecycle;
  return {
    id: `m6:${facts.request.id}`,
    requestId: facts.request.id,
    requestReference: facts.request.reference,
    organisationName: facts.organisationName,
    applicantName: facts.applicantName,
    requestType: facts.request.requestType,
    managed,
    dossierClosed: isDossierClosed(facts.request.status),
    stage: lifecycle.stage,
    stepSince: lifecycle.stepSince.toISOString(),
    phase: { status: facts.phase.status, openedAt: facts.phase.openedAt.toISOString(), closedAt: iso(facts.phase.closedAt) },
    auditPlan: managed ? auditPlanSummary(facts) : null,
    payment: lifecycle.milestone ? { milestone: lifecycle.milestone } : null,
    visit: facts.visit ? { scheduledAt: facts.visit.scheduledAt.toISOString(), status: facts.visit.status } : null,
    performedAt: iso(facts.resultPackage?.performedAt),
    resultCompletedAt: iso(facts.resultPackage?.completedAt),
    fncCount: facts.pacs.length,
    pac: lifecycle.pac,
    closure: closure ? { state: closure.state, circuitStatus: closure.circuitStatus, depositedAt: iso(closure.depositedAt), signedAt: iso(closure.signedAt) } : null,
    m7: { opened: !!facts.m7, openedAt: iso(facts.m7?.openedAt) },
    legacyOpinionRecordedAt: managed ? null : iso(facts.legacyInspection?.submittedAt),
    teamMemberNames: facts.teamMemberNames,
  };
}

/** GET /site-inspection/oversight - every dossier with an M6 phase. Callers
 *  have already re-read the reader's authority from the database. */
export async function listInspectionOversight(executor: DbExecutor = db): Promise<InspectionOversightResponse> {
  const items = sortOversight((await loadOversightFacts(executor)).map(facts => toOversightItem(facts)));
  return { items, counts: countOversight(items) };
}

// ── Dossier drill-down ─────────────────────────────────────────────────────

export interface OversightFile { fileUrl: string; originalName: string | null; sizeBytes: number | null }
const file = (view: ResultEvidenceFileView | null | undefined): OversightFile | null =>
  view ? { fileUrl: view.fileUrl, originalName: view.originalName, sizeBytes: view.sizeBytes } : null;

export interface OversightActivity { at: string; label: string; actorName: string | null }

/** Managed M6 inspection events the shared dossier catalogue does not name.
 *  Kept here so the oversight activity reads well without changing which
 *  events other feeds (dashboard) show. */
const OVERSIGHT_ACTIVITY_LABELS: Record<string, string> = {
  AUDIT_PLAN_UPLOADED: 'Plan d’audit transmis',
  AUDIT_PLAN_SUPERSEDED: 'Plan d’audit remplacé',
  AUDIT_PLAN_CONFIRMED: 'Plan d’audit confirmé par le postulant',
  AUDIT_PLAN_REVISION_REQUESTED: 'Révision du plan d’audit demandée',
  INSPECTION_SUPERVISION_REPORT_RECORDED: 'Rapport de supervision déposé',
  INSPECTION_SUPERVISION_REPORT_REPLACED: 'Rapport de supervision remplacé',
  INSPECTION_FNC_CREATED: 'Non-conformité enregistrée',
  INSPECTION_FNC_UPDATED: 'Non-conformité mise à jour',
  INSPECTION_FNC_DOCUMENT_RECORDED: 'Fiche de non-conformité déposée',
  INSPECTION_FNC_DOCUMENT_REPLACED: 'Fiche de non-conformité remplacée',
  INSPECTION_CLOSURE_CR_TRANSMITTED: 'CR de réunion de clôture transmis',
  INSPECTION_CLOSURE_CR_SIGNED_RETURN_RECORDED: 'CR de réunion de clôture signé reçu',
  INSPECTION_CLOSURE_CR_FINALIZED: 'CR de réunion de clôture finalisé',
  INSPECTION_RESULT_PACKAGE_COMPLETED: 'Résultat d’inspection complet',
  INSPECTION_FNC_PAC_SUBMITTED: 'PAC déposé par le postulant',
  INSPECTION_FNC_PAC_REVIEWED: 'PAC examiné',
};

/** Payment events name no Finance actor (FB-25 Finance boundary). */
const ANONYMOUS_ACTIVITY = new Set(['INVOICE_UPLOADED', 'PAYMENT_PROOF_UPLOADED', 'PAYMENT_VALIDATED', 'PAYMENT_REJECTED']);
export const OVERSIGHT_ACTIVITY_LIMIT = 200;

/** M6 business events of one dossier: date, business label, display name.
 *  Never the audit id, details JSON, IP or raw action code. */
export async function loadOversightActivity(executor: DbExecutor, requestId: number): Promise<OversightActivity[]> {
  const rows = await executor.select({
    at: auditLogs.createdAt, action: auditLogs.action, module: auditLogs.module, staffName: users.fullName, applicantName: applicants.fullName,
  }).from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.userId))
    .leftJoin(applicants, eq(applicants.id, auditLogs.applicantId))
    .where(and(eq(auditLogs.requestId, requestId), eq(auditLogs.module, 'M6')))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(OVERSIGHT_ACTIVITY_LIMIT);
  return rows.map(row => ({
    at: row.at.toISOString(),
    label: OVERSIGHT_ACTIVITY_LABELS[row.action] ?? resolveRequestActivityPresentation(row.action, row.module).title,
    actorName: ANONYMOUS_ACTIVITY.has(row.action) ? null : row.staffName ?? row.applicantName ?? null,
  }));
}

export interface InspectionOversightBundle extends Omit<InspectionOversightItem, 'id' | 'closure' | 'auditPlan'> {
  audience: 'oversight';
  auditPlan: {
    state: 'sent' | 'confirmed' | 'revision_requested';
    versionNumber: number;
    plannedStartAt: string;
    plannedEndAt: string | null;
    location: string;
    scope: string;
    sentAt: string;
    respondedAt: string | null;
    revisionReason: string | null;
    document: OversightFile | null;
  } | null;
  visit: { scheduledAt: string; status: string; location: string | null } | null;
  result: {
    completedAt: string | null;
    supervisionReport: OversightFile | null;
    fncs: Array<{
      reference: string | null;
      description: string;
      document: OversightFile | null;
      pac: {
        state: 'awaiting_submission' | 'submitted' | 'revision_requested' | 'accepted';
        acceptedAt: string | null;
        submissions: Array<{ revisionNumber: number; submittedAt: string; decision: 'accepted' | 'revision_requested' | null; reviewedAt: string | null; revisionReason: string | null; document: OversightFile | null }>;
      };
    }>;
    closureMeetingCr: { finalized: boolean; document: OversightFile | null };
  } | null;
  closure: {
    state: InspectionOversightClosureState;
    circuitStatus: 'submitted' | 'in_signature_circuit' | 'signed_returned' | null;
    depositedAt: string | null;
    sentToDgAt: string | null;
    signedAt: string | null;
    officialCourrier: OversightFile | null;
    signedCourrier: OversightFile | null;
    cancelledAttempts: Array<{ depositedAt: string; cancelledAt: string }>;
  } | null;
  activity: OversightActivity[];
  capabilities: Record<string, false>;
}

/** Every capability the internal bundles can carry, always false here. */
const NO_CAPABILITY = {
  canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false,
  canMarkInspectionPerformed: false, canSubmitLegacyVerdict: false,
  canUploadSupervisionReport: false, canReplaceSupervisionReport: false, canCreateFnc: false, canEditFnc: false,
  canUploadFncDocument: false, canReplaceFncDocument: false, canUploadClosurePreparedCr: false,
  canReplaceClosurePreparedCr: false, canRecordClosureSignedReturn: false,
  canReviewPac: false, canSubmitPac: false,
  canDeposit: false, canCancel: false, canRecoverLegacyCircuit: false,
  canSendToDg: false, canRecordSignedReturn: false, canOpenM7: false,
} as const satisfies Record<string, false>;

/** The oversight dossier view; null when the request has no M6 phase. */
export async function getInspectionOversightBundle(requestId: number): Promise<InspectionOversightBundle | null> {
  const [facts] = await loadOversightFacts(db, { requestIds: [requestId] });
  if (!facts) return null;
  const managed = facts.hasPlan || !!facts.resultPackage;
  // Full live checks for documents shown on the dossier page: viewer 0 is
  // never a team member, so no capability can be derived from it.
  const resultFacts = managed && facts.resultPackage ? await loadInspectionResultFacts(db, facts.phase.id, { userId: 0 }) : null;
  const view = toInspectionResultEvidenceView(resultFacts);
  const pacs = view ? await loadPacViewsByFnc(db, view.fncs.map(fnc => fnc.id), false) : new Map<number, InspectionFncPacView>();
  const readiness = view ? pacReadinessOfEvidence(view, pacs) : null;
  const records = managed
    ? (await loadM6ClosureRecordsByPhase(db, [facts.phase.id], { validateHistory: false })).get(facts.phase.id) ?? facts.closureRecords
    : facts.closureRecords;
  const lifecycle = lifecycleOf(facts, readiness, records);
  const item = toOversightItem(facts, lifecycle);
  const plan = managed && facts.currentPlan ? (await loadAuditPlanReadModel(facts.phase.id, false)).currentAuditPlan : null;
  const active = records.attempts.find(row => row.cancelledAt === null) ?? null;
  const closureCompleted = lifecycle.closure?.state === 'closed';
  return {
    requestId: item.requestId,
    requestReference: item.requestReference,
    organisationName: item.organisationName,
    applicantName: item.applicantName,
    requestType: item.requestType,
    managed: item.managed,
    dossierClosed: item.dossierClosed,
    stage: item.stage,
    stepSince: item.stepSince,
    phase: item.phase,
    payment: item.payment,
    performedAt: item.performedAt,
    resultCompletedAt: item.resultCompletedAt,
    fncCount: item.fncCount,
    pac: item.pac,
    m7: item.m7,
    legacyOpinionRecordedAt: item.legacyOpinionRecordedAt,
    teamMemberNames: item.teamMemberNames,
    audience: 'oversight',
    auditPlan: plan ? {
      state: plan.applicantStatus === 'pending_response' ? 'sent' : plan.applicantStatus,
      versionNumber: plan.versionNumber,
      plannedStartAt: plan.plannedStartAt.toISOString(),
      plannedEndAt: iso(plan.plannedEndAt),
      location: plan.location,
      scope: plan.scope,
      sentAt: plan.uploadedAt.toISOString(),
      respondedAt: iso(plan.respondedAt),
      revisionReason: plan.applicantStatus === 'revision_requested' ? plan.applicantComment : null,
      document: plan.documentAddress ? { fileUrl: plan.documentAddress, originalName: null, sizeBytes: null } : null,
    } : null,
    visit: facts.visit ? { scheduledAt: facts.visit.scheduledAt.toISOString(), status: facts.visit.status, location: facts.visit.location } : null,
    result: view ? {
      completedAt: iso(view.completedAt),
      supervisionReport: file(view.supervisionReport.document),
      fncs: view.fncs.map(fnc => {
        const pac = pacs.get(fnc.id);
        const history = pac?.submissionHistory ?? [];
        const accepted = pac?.pacState === 'accepted' ? pac.currentSubmission : null;
        return {
          reference: fnc.businessReference,
          description: fnc.description,
          document: file(fnc.document),
          pac: {
            state: pac?.pacState ?? 'awaiting_submission',
            acceptedAt: iso(accepted?.reviewedAt),
            submissions: history.map(submission => ({
              revisionNumber: submission.revisionNumber,
              submittedAt: submission.submittedAt.toISOString(),
              decision: submission.reviewDecision,
              reviewedAt: iso(submission.reviewedAt),
              revisionReason: submission.reviewDecision === 'revision_requested' ? submission.reviewReason : null,
              document: file(submission.file),
            })),
          },
        };
      }),
      // Only the final signed CR: the prepared copy is an internal working document.
      closureMeetingCr: {
        finalized: !!view.completedAt && !!view.closureMeetingReport.final,
        document: view.completedAt ? file(view.closureMeetingReport.final) : null,
      },
    } : null,
    closure: lifecycle.closure ? {
      state: lifecycle.closure.state,
      circuitStatus: lifecycle.closure.circuitStatus,
      depositedAt: iso(lifecycle.closure.depositedAt),
      sentToDgAt: iso(lifecycle.closure.sentToDgAt),
      signedAt: iso(lifecycle.closure.signedAt),
      // Official courrier of the active or trusted-completed attempt; the
      // signed one only once the trusted closure holds.
      officialCourrier: active && (closureCompleted || lifecycle.closure.state === 'awaiting_dg_signature') ? file(records.officialDocuments.get(active.id)) : null,
      signedCourrier: active && closureCompleted ? file(records.signedDocuments.get(active.id)) : null,
      cancelledAttempts: records.attempts.filter(row => row.cancelledAt !== null)
        .map(row => ({ depositedAt: row.startedAt.toISOString(), cancelledAt: row.cancelledAt!.toISOString() })),
    } : null,
    activity: await loadOversightActivity(db, requestId),
    capabilities: NO_CAPABILITY,
  };
}
