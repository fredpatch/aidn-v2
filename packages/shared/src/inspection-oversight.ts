/** INSPECTION-V2G-G1 - FB-25 Cellule Inspection read-only oversight.
 *
 *  `r3_agent` is the Cellule Inspection (statuses.ts). Oversight is a read
 *  audience only: it never grants an operational capability, and it never
 *  makes the Cellule the owner of a dossier.
 *
 *  These helpers drive navigation and route display only. The API decides
 *  every data access from a database re-read of the account and its roles,
 *  never from the token or from this list alone. */

export const INSPECTION_OVERSIGHT_ROLES = ['r3_agent', 'SU'] as const;

export function canViewInspectionOversight(roles: readonly string[]): boolean {
  return roles.some(role => (INSPECTION_OVERSIGHT_ROLES as readonly string[]).includes(role));
}

/** Server-derived lifecycle stage of one M6 inspection. Never recomputed by a client. */
export type InspectionOversightStage =
  | 'planning'
  | 'awaiting_payment'
  | 'scheduled'
  | 'performed'
  | 'pac_in_progress'
  | 'ready_for_closure'
  | 'closure_in_signature'
  | 'closed'
  | 'anomaly'
  | 'legacy';

export type InspectionOversightBucket =
  | 'inProgress'
  | 'pacInProgress'
  | 'readyForClosure'
  | 'closureCircuit'
  | 'closed'
  | 'anomalies'
  | 'legacy';

export const INSPECTION_OVERSIGHT_STAGE_BUCKET: Record<InspectionOversightStage, InspectionOversightBucket> = {
  planning: 'inProgress',
  awaiting_payment: 'inProgress',
  scheduled: 'inProgress',
  performed: 'inProgress',
  pac_in_progress: 'pacInProgress',
  ready_for_closure: 'readyForClosure',
  closure_in_signature: 'closureCircuit',
  closed: 'closed',
  anomaly: 'anomalies',
  legacy: 'legacy',
};

export type InspectionOversightCounts = Record<InspectionOversightBucket | 'all', number>;

/** Payment milestone only: never an amount, a file, a reason or a Finance actor. */
export type InspectionOversightPaymentMilestone =
  | 'awaiting_invoice'
  | 'awaiting_proof'
  | 'proof_to_validate'
  | 'validated'
  | 'rejected';

export type InspectionOversightAuditPlanState = 'sent' | 'confirmed' | 'revision_requested';

export type InspectionOversightClosureState = 'not_ready' | 'ready_for_courrier' | 'awaiting_dg_signature' | 'closed' | 'anomaly';

export interface InspectionOversightPac {
  accepted: number;
  awaitingReview: number;
  revisionRequested: number;
  awaitingSubmission: number;
  allRequiredAccepted: boolean;
}

export interface InspectionOversightItem {
  id: string;
  requestId: number;
  requestReference: string;
  organisationName: string;
  applicantName: string;
  requestType: string;
  managed: boolean;
  dossierClosed: boolean;
  stage: InspectionOversightStage;
  stepSince: string;
  phase: { status: string; openedAt: string; closedAt: string | null };
  auditPlan: { state: InspectionOversightAuditPlanState; sentAt: string; confirmedAt: string | null } | null;
  payment: { milestone: InspectionOversightPaymentMilestone } | null;
  visit: { scheduledAt: string; status: string } | null;
  performedAt: string | null;
  resultCompletedAt: string | null;
  fncCount: number;
  pac: InspectionOversightPac | null;
  closure: {
    state: InspectionOversightClosureState;
    circuitStatus: 'submitted' | 'in_signature_circuit' | 'signed_returned' | null;
    depositedAt: string | null;
    signedAt: string | null;
  } | null;
  m7: { opened: boolean; openedAt: string | null };
  legacyOpinionRecordedAt: string | null;
  teamMemberNames: string[];
}

export interface InspectionOversightResponse {
  items: InspectionOversightItem[];
  counts: InspectionOversightCounts;
}
