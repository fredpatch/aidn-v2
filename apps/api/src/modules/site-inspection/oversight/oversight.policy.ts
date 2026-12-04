/** INSPECTION-V2G-G1 - pure FB-25 oversight derivations. Every lifecycle
 *  stage, count and order the Cellule Inspection sees comes from here, on the
 *  server; Admin never reconstructs them. */
import {
  INSPECTION_OVERSIGHT_STAGE_BUCKET,
  type InspectionOversightClosureState,
  type InspectionOversightCounts,
  type InspectionOversightItem,
  type InspectionOversightPac,
  type InspectionOversightPaymentMilestone,
  type InspectionOversightStage,
} from '@aidn/shared';

export interface OversightStageFacts {
  /** Managed = an audit plan or a result package exists (isManagedInspection). */
  managed: boolean;
  /** FB-24 closure state (deriveM6ClosureState), managed only. */
  closureState: InspectionOversightClosureState | null;
  /** The completed result's PAC aggregate; null before completion. */
  allRequiredPacsAccepted: boolean | null;
  resultCompleted: boolean;
  /** A result package exists: the inspection was recorded as performed. */
  performed: boolean;
  paymentStatus: string | null;
  /** A live site visit exists (scheduled or held; never no_show / cancelled / rescheduled). */
  visitExists: boolean;
  planConfirmed: boolean;
}

/** Deterministic precedence, latest lifecycle state first, so an older stage
 *  never overrides a later one:
 *  anomaly > closed > closure_in_signature > ready_for_closure >
 *  pac_in_progress > performed > scheduled > awaiting_payment > planning.
 *
 *  `scheduled` requires the validated payment: in the managed flow the visit
 *  exists from the plan confirmation, before the invoice, so "a visit exists"
 *  alone would hide the whole payment step behind `scheduled`. */
export function deriveOversightStage(facts: OversightStageFacts): InspectionOversightStage {
  if (!facts.managed) return 'legacy';
  if (facts.closureState === 'anomaly') return 'anomaly';
  if (facts.closureState === 'closed') return 'closed';
  if (facts.closureState === 'awaiting_dg_signature') return 'closure_in_signature';
  if (facts.closureState === 'ready_for_courrier') return 'ready_for_closure';
  if (facts.resultCompleted && facts.allRequiredPacsAccepted === false) return 'pac_in_progress';
  // Completed with every PAC accepted, yet not ready for the courrier (broken
  // evidence, an old generic circuit, a closed dossier): it needs the DN, it
  // is not back at "performed".
  if (facts.resultCompleted && facts.allRequiredPacsAccepted === true) return 'anomaly';
  if (facts.performed) return 'performed';
  if (facts.paymentStatus === 'validated') return facts.visitExists ? 'scheduled' : 'planning';
  if (facts.planConfirmed || facts.visitExists || (facts.paymentStatus !== null && facts.paymentStatus !== 'awaiting_invoice')) return 'awaiting_payment';
  return 'planning';
}

export function paymentMilestone(payment: { status: string; rejectionAction: string | null } | null): InspectionOversightPaymentMilestone | null {
  if (!payment) return null;
  switch (payment.status) {
    case 'awaiting_invoice': return 'awaiting_invoice';
    case 'awaiting_proof': return 'awaiting_proof';
    case 'pending_validation': return 'proof_to_validate';
    case 'validated': return 'validated';
    // A rejected proof with a new-proof request waits for the applicant again.
    case 'rejected': return payment.rejectionAction === 'request_new_proof' ? 'awaiting_proof' : 'rejected';
    default: return null;
  }
}

/** Latest-revision PAC states of a completed result, as counts only. */
export function oversightPacAggregate(
  states: ReadonlyArray<'awaiting_submission' | 'submitted' | 'revision_requested' | 'accepted'>,
  allRequiredAccepted: boolean,
): InspectionOversightPac {
  return {
    accepted: states.filter(state => state === 'accepted').length,
    awaitingReview: states.filter(state => state === 'submitted').length,
    revisionRequested: states.filter(state => state === 'revision_requested').length,
    awaitingSubmission: states.filter(state => state === 'awaiting_submission').length,
    allRequiredAccepted,
  };
}

export function countOversight(items: ReadonlyArray<Pick<InspectionOversightItem, 'stage'>>): InspectionOversightCounts {
  const counts: InspectionOversightCounts = {
    inProgress: 0, pacInProgress: 0, readyForClosure: 0, closureCircuit: 0, closed: 0, anomalies: 0, legacy: 0, all: items.length,
  };
  for (const item of items) counts[INSPECTION_OVERSIGHT_STAGE_BUCKET[item.stage]]++;
  return counts;
}

const HISTORY: ReadonlySet<InspectionOversightStage> = new Set(['closed', 'legacy']);

/** Active lifecycle first, oldest step first; then history (closed, legacy),
 *  newest first. Ties by request id: stable across calls. */
export function sortOversight<T extends Pick<InspectionOversightItem, 'stage' | 'stepSince' | 'requestId'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aHistory = HISTORY.has(a.stage), bHistory = HISTORY.has(b.stage);
    if (aHistory !== bHistory) return aHistory ? 1 : -1;
    const delta = Date.parse(a.stepSince) - Date.parse(b.stepSince);
    if (delta !== 0) return aHistory ? -delta : delta;
    return a.requestId - b.requestId;
  });
}

/** Latest of the given dates (ISO), ignoring nulls. */
export function latestDate(...dates: ReadonlyArray<Date | null | undefined>): Date | null {
  return dates.reduce<Date | null>((latest, date) => date && (!latest || date > latest) ? date : latest, null);
}
