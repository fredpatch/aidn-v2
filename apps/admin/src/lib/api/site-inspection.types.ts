import type { InspectionActionKey, InspectionBucket, OperationalQueue, OperationalQueueItem, PhaseClosureView } from '@aidn/shared';

export interface PaymentView {
  id: number;
  status: string;
  invoiceFileUrl: string | null;
  invoiceUploadedAt: string | null;
  proofFileUrl: string | null;
  proofUploadedAt: string | null;
  validatedAt: string | null;
  rejectionReason: string | null;
  rejectionAction: string | null;
}

export interface SiteVisitView {
  id: number;
  r3AgentId: number;
  scheduledAt: string;
  location: string | null;
  status: string;
}

export interface InspectionView {
  id: number;
  r3AgentId: number;
  verdict: 'compliant' | 'non_compliant' | 'compliant_with_reserves';
  note: string;
  submittedAt: string;
}

export interface AuditPlanView {
  planId: number; versionNumber: number; documentVersionId: number;
  documentAddress: string | null;
  plannedStartAt: string; plannedEndAt: string | null;
  location: string; scope: string; assignedInspectorId: number;
  uploadedBy: number; uploadedAt: string;
  applicantStatus: 'pending_response' | 'confirmed' | 'revision_requested';
  applicantComment: string | null; respondedByApplicantId: number | null;
  respondedAt: string | null; supersededAt: string | null; siteVisitId: number | null;
}
export interface UploadAuditPlanCommand {
  phaseId: number; uploadAssetId: number; expectedCurrentPlanId: number | null;
  plannedStartAt: string; plannedEndAt: string | null;
  location: string; scope: string; assignedInspectorId: number;
}
export interface InspectionExecutionView {
  managedInspection?: boolean;
  executionStage?: 'awaiting_execution_prerequisites' | 'audit_ready' | 'result_incomplete' | 'read_only';
  executionBlocker?: string | null;
  performedAt?: string | null;
  recordedAt?: string | null;
  performedBy?: number | null;
  resultPackageId?: number | null;
}
export interface ResultEvidenceFileView {
  documentVersionId: number; assetId: number; fileUrl: string; originalName: string;
  mimeType: 'application/pdf'; sizeBytes: number;
}
export interface InspectionFncView {
  id: number; clientCreationId: string; businessReference: string | null; description: string;
  hasDocument: boolean; documentVersionId: number | null; document: ResultEvidenceFileView | null; createdAt: string;
  pac?: InspectionFncPacView;
}
export interface PacSubmissionView {
  id: number; revisionNumber: number; submittedAt: string;
  reviewDecision: 'accepted' | 'revision_requested' | null; reviewReason: string | null;
  reviewedAt: string | null; reviewedByUserId: number | null; file: ResultEvidenceFileView | null;
}
export interface InspectionFncPacView {
  fncId: number; pacState: 'awaiting_submission' | 'submitted' | 'revision_requested' | 'accepted';
  currentSubmission: PacSubmissionView | null; submissionHistory: PacSubmissionView[];
  submissionCount: number; canApplicantSubmitPac: boolean; canTeamReviewPac: boolean; integrityBlocker: string | null;
}
export interface InspectionResultEvidenceView {
  packageId: number; revision: number; performedAt: string; recordedAt: string;
  supervisionReport: { present: boolean; documentVersionId: number | null; document: ResultEvidenceFileView | null };
  fncs: InspectionFncView[]; fncCount: number; fncFullyDocumentedCount: number;
  fncIncompleteCount: number; incompleteFncIds: number[];
  evidenceStage: 'awaiting_result_evidence' | 'result_evidence_in_progress' | 'result_evidence_ready_for_closure_cr';
  closureMeetingReport: {
    prepared: { present: boolean; documentVersionId: number | null; document: ResultEvidenceFileView | null };
    signed: { present: boolean; documentVersionId: number | null; document: ResultEvidenceFileView | null };
    final: ResultEvidenceFileView | null;
  };
  completeness: { complete: boolean; blockers: string[]; incompleteFncIds: number[] };
  completedAt: string | null;
  capabilities: {
    canUploadSupervisionReport: boolean; canReplaceSupervisionReport: boolean; canCreateFnc: boolean;
    canEditFnc: boolean; canUploadFncDocument: boolean; canReplaceFncDocument: boolean;
    canUploadClosurePreparedCr: boolean; canReplaceClosurePreparedCr: boolean;
  };
  /** E3 - server-derived; null before the result is completed. */
  pacReadiness?: PacReadinessView | null;
  /** INSPECTION-V2F-F1 - server-derived FB-24 closure projection. */
  m6Closure?: M6ClosureView;
}
export interface M6ClosureAttemptView {
  id: number; depositedAt: string; cancelledAt: string | null; cancelReason: string | null;
  officialDocument: ResultEvidenceFileView | null;
  /** F2 - DG-signed return recorded: M6 closed at this instant. */
  completedAt: string | null;
  signedDocument: ResultEvidenceFileView | null;
}
export interface M6ClosureView {
  state: 'not_ready' | 'ready_for_courrier' | 'awaiting_dg_signature' | 'closed' | 'anomaly';
  circuitStatus: 'submitted' | 'in_signature_circuit' | 'signed_returned' | null;
  blockers: string[];
  anomalies: string[];
  activeAttempt: M6ClosureAttemptView | null;
  attemptHistory: M6ClosureAttemptView[];
  legacyCircuit: { id: number; status: string } | null;
  capabilities: { canDeposit: boolean; canCancel: boolean; canRecoverLegacyCircuit: boolean };
}
export interface PacReadinessView {
  fncCount: number; acceptedCount: number; allRequiredPacsAccepted: boolean;
  /** pac_missing | pac_awaiting_review | pac_revision_requested | pac_document_invalid, then ":<fncId>". */
  blockers: string[];
  readyForClosureWorkflow: boolean;
}
export interface MarkInspectionPerformedCommand {
  expectedPlanId: number;
  expectedDocumentVersionId: number;
  performedAt?: string;
}
export interface InspectionExecutionResult extends InspectionExecutionView {
  siteVisit: SiteVisitView;
  capabilities?: { canMarkInspectionPerformed: boolean };
}
export type InspectionManagementMode = 'internal' | 'external';

/** M6-EXT-04D - administrative capabilities of an external M6 (staff only). */
export interface ExternalAdministrativeCapabilities {
  canConfirmExternalCompletion: boolean;
  canRevokeExternalCompletion: boolean;
  canDeposit: boolean;
  canSendToDg: boolean;
  canRecordSignedReturn: boolean;
  canCancel: boolean;
  canOpenM7: boolean;
}

export type ExternalClosureState = 'not_started' | 'submitted' | 'in_signature_circuit' | 'cancelled' | 'closed' | 'anomaly';

/** M6-EXT-04D - externalTracking of GET /site-inspection/by-request/:requestId.
 *  The optional fields are restricted: they are absent (not null) for readers
 *  the server does not grant them to. Dates are ISO strings over JSON;
 *  externalCompletedOn is a calendar day (AAAA-MM-JJ). */
export interface ExternalTrackingView {
  confirmedAt: string | null;
  closureState: ExternalClosureState;
  officialClosureTrusted: boolean;
  signedCourrier: { fileUrl: string; originalName: string | null; mimeType: string | null; sizeBytes: number | null } | null;
  confirmationId?: number | null;
  /** M6-EXT-07A - staff address of the inspection application
   *  (inspection_admin_url), for administrative readers only; absent or null
   *  while not configured. */
  applicationUrl?: string | null;
  externalReference?: string | null;
  externalCompletedOn?: string | null;
  confirmedByUserId?: number | null;
  confirmationNote?: string | null;
  hasHistoricalDeposit?: boolean;
  closure?: PhaseClosureView | null;
  history?: Array<Omit<PhaseClosureView, 'draftDocumentUrl' | 'signedDocumentUrl'>>;
}

export interface SiteInspectionBundle extends InspectionExecutionView {
  resultEvidence?: InspectionResultEvidenceView | null;
  currentAuditPlan?: AuditPlanView | null;
  auditPlanHistory?: AuditPlanView[];
  planningStage?: 'plan_required' | 'awaiting_applicant_response' | 'revision_requested' | 'invoice_available' | 'awaiting_payment' | 'proof_pending_validation' | 'payment_validated' | 'historical_continuation' | 'read_only';
  planningBlocker?: string | null;
  capabilities?: { canUploadPlan: boolean; canConfirmPlan: boolean; canRequestRevision: boolean; canSendInvoice: boolean; canMarkInspectionPerformed?: boolean; canSubmitLegacyVerdict?: boolean } & Partial<ExternalAdministrativeCapabilities>;
  /** M6-EXT-04D - decided by the server from the persisted external tracking.
   *  Absent on older payloads and on the empty bundle: treated as internal. */
  managementMode?: InspectionManagementMode;
  externalTracking?: ExternalTrackingView;
  phase: {
    id: number;
    status: string;
    openedAt: string;
    closedAt: string | null;
  } | null;
  payment: PaymentView | null;
  siteVisit: SiteVisitView | null;
  inspection: InspectionView | null;
}

/** Mirrors the API's InspectionQueueItem; dates are ISO strings over JSON. */
export interface InspectionQueueItem extends OperationalQueueItem<InspectionBucket, InspectionActionKey>, InspectionExecutionView {
  resultEvidence?: InspectionResultEvidenceView | null;
  executionPlanId?: number | null;
  executionDocumentVersionId?: number | null;
  /** Server-decided. ANO-07 - on a legacy visit, only the operational actor
   *  (assigned final-team member, or assigned SU) gets them; never the CI. */
  capabilities?: { canMarkInspectionPerformed: boolean; canSubmitLegacyVerdict?: boolean };
  phaseId: number;
  phaseStatus: string;
  requestType: string;
  payment: PaymentView | null;
  siteVisit: SiteVisitView;
  inspection: InspectionView | null;
  /** D11/D14 - the services act only for the assigned agent. */
  assignedToViewer: boolean;
  assignedAgentName: string | null;
}

export type InspectionQueueResponse = OperationalQueue<InspectionQueueItem, InspectionBucket>;

// ── INSPECTION-V2G-G2 - FB-25 Cellule Inspection oversight (read-only) ─────
// The list contract lives in @aidn/shared (InspectionOversightResponse). The
// dossier drill-down mirrors the G1 API whitelist exactly; every value is
// server-derived and rendered as is.
export interface OversightFile {
  fileUrl: string;
  originalName: string | null;
  sizeBytes: number | null;
}

export interface InspectionOversightBundle {
  audience: 'oversight';
  requestId: number;
  requestReference: string;
  organisationName: string;
  applicantName: string;
  requestType: string;
  managed: boolean;
  dossierClosed: boolean;
  stage: import('@aidn/shared').InspectionOversightStage;
  stepSince: string;
  phase: { status: string; openedAt: string; closedAt: string | null };
  payment: { milestone: import('@aidn/shared').InspectionOversightPaymentMilestone } | null;
  performedAt: string | null;
  resultCompletedAt: string | null;
  fncCount: number;
  pac: import('@aidn/shared').InspectionOversightPac | null;
  m7: { opened: boolean; openedAt: string | null };
  legacyOpinionRecordedAt: string | null;
  teamMemberNames: string[];
  auditPlan: {
    state: import('@aidn/shared').InspectionOversightAuditPlanState;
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
        submissions: Array<{
          revisionNumber: number;
          submittedAt: string;
          decision: 'accepted' | 'revision_requested' | null;
          reviewedAt: string | null;
          revisionReason: string | null;
          document: OversightFile | null;
        }>;
      };
    }>;
    closureMeetingCr: { finalized: boolean; document: OversightFile | null };
  } | null;
  closure: {
    state: import('@aidn/shared').InspectionOversightClosureState;
    circuitStatus: 'submitted' | 'in_signature_circuit' | 'signed_returned' | null;
    depositedAt: string | null;
    sentToDgAt: string | null;
    signedAt: string | null;
    officialCourrier: OversightFile | null;
    signedCourrier: OversightFile | null;
    cancelledAttempts: Array<{ depositedAt: string; cancelledAt: string }>;
  } | null;
  activity: Array<{ at: string; label: string; actorName: string | null }>;
  capabilities: Record<string, false>;
}

/** The server chose the read-only oversight audience for this caller. */
export function isInspectionOversightBundle(bundle: unknown): bundle is InspectionOversightBundle {
  return !!bundle && typeof bundle === 'object' && (bundle as { audience?: unknown }).audience === 'oversight';
}
