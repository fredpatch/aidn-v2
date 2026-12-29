import type { MeetingConfirmationBlock, MeetingReportBlock } from './meetings.api';

export interface RequestView {
  id: number;
  reference: string;
  requestType: string;
  message: string | null;
  status: string;
  rejectionReason: string | null;
  circuitStatus: string | null;
  circuitDocumentUrl: string | null;
  circuitDocumentMimeType: string | null;
  createdAt: string;
}

export type PreliminaryMeeting = {
  id: number;
  meetingType?: string;
  scheduledAt: string;
  location: string | null;
  status: string;
} & MeetingConfirmationBlock &
  MeetingReportBlock;

export type PreliminaryMeetingHistory = Pick<
  PreliminaryMeeting,
  'id' | 'meetingType' | 'scheduledAt' | 'location' | 'status' | 'confirmationStatus'
>;

export interface PreliminaryBundle {
  /** External final signed document only; no internal closure circuit data. */
  signedClosureDocument?: { fileUrl: string } | null;
  /** WORKFLOW-FOUNDATION-1B - closure courrier in progress (neutral wording only). */
  phase: { id: number; status: string; closureInProgress?: boolean } | null;
  /** Compatibility alias; explicit orientation takes precedence when supplied. */
  meeting: PreliminaryMeeting | null;
  orientation?: PreliminaryMeeting | null;
  preliminaryMeeting?: PreliminaryMeeting | null;
  /** Fail closed when an older server omits this capability. */
  canSubmitDeclaration?: boolean;
  meetingHistory?: {
    orientation: PreliminaryMeetingHistory[];
    preliminary: PreliminaryMeetingHistory[];
  };
  evaluation: {
    templateFileUrl: string | null;
    madeAvailableAt: string | null;
    returnDeadline: string | null;
    submittedFileUrl: string | null;
    submittedAt: string | null;
  } | null;
}

export interface FormalDoc {
  id: number | null;
  slot: string;
  label: string;
  status: 'missing' | 'submitted';
  fileUrl: string | null;
  submittedAt: string | null;
}

export interface FormalBundle {
  gateCircuit?: { id: number; status: string; fileUrl: string | null } | null;
  gateSatisfied?: boolean;
  verifiedGateReturn?: boolean;
  verifiedDnReturn?: boolean;
  gateNeedsResubmission?: boolean;
  /** WORKFLOW-FOUNDATION-1B - closure courrier in progress (neutral wording only). */
  phase: { id: number; status: string; closureInProgress?: boolean } | null;
  letterCircuit: { id: number; status: string; fileUrl: string | null } | null;
  documents: FormalDoc[];
  meeting:
    | ({
        id: number;
        scheduledAt: string;
        location: string | null;
        status: string;
      } & MeetingConfirmationBlock &
        MeetingReportBlock)
    | null;
  completionRate: number;
}

/** Payment slot shared by M5 / M6 / M7 bundles (status = payment_proof_status). */
export interface PaymentInfo {
  id: number;
  status: string;
  invoiceFileUrl: string | null;
  proofFileUrl: string | null;
  rejectionReason: string | null;
}

export type EvaluationVerdict = 'validated' | 'rejected' | 'needs_correction' | null;

export interface DeepEvaluationBundle {
  /** WORKFLOW-FOUNDATION-1B - closure courrier in progress (neutral wording only). */
  phase: { id: number; status: string; closureInProgress?: boolean } | null;
  payment: PaymentInfo | null;
  evaluations: Array<{
    id: number;
    slot: string;
    label: string;
    currentFileUrl: string | null;
    verdict: EvaluationVerdict;
    correctionDeadline: string | null;
  }>;
  completionRate: { total: number; validated: number };
}

/** M6-EXT-06 - applicant-safe tracking of an externalized M6 (04D projection):
 *  no reference, note, actor, audit or circuit id, nor any capability. */
export interface ApplicantExternalTracking {
  confirmedAt: string | null;
  closureState: 'not_started' | 'submitted' | 'in_signature_circuit' | 'cancelled' | 'closed' | 'anomaly';
  officialClosureTrusted: boolean;
  /** M6-EXT-07A - applicant address of the inspection application
   *  (inspection_portal_url); absent or null while not configured. */
  applicationUrl?: string | null;
}

export interface SiteInspectionBundle {
  /** M6-EXT-06 - absent on internal and historical payloads. */
  managementMode?: 'internal' | 'external';
  externalTracking?: ApplicantExternalTracking;
  currentAuditPlan?: ApplicantAuditPlan | null;
  planningStage?: 'plan_required' | 'awaiting_applicant_response' | 'revision_requested' | 'invoice_available' | 'awaiting_payment' | 'proof_pending_validation' | 'payment_validated' | 'historical_continuation' | 'read_only';
  capabilities?: { canConfirmPlan: boolean; canRequestRevision: boolean };
  phase: { id: number; status: string; openedAt?: string | null; closedAt?: string | null } | null;
  payment: PaymentInfo | null;
  siteVisit: {
    id: number;
    scheduledAt: string;
    location: string | null;
    status: string;
  } | null;
  closureMeetingCrToSign: ApplicantInspectionResultFile | null;
  /** ANO-16 - the applicant's signed return of that CR, until the result is
   *  completed. Optional for older payloads. */
  closureMeetingCrSignature?: {
    preparedDocumentVersionId: number;
    signedReturned: boolean;
    canSubmitSignedReturn: boolean;
  } | null;
  resultDossier: ApplicantInspectionResultDossier | null;
  /** INSPECTION-V2F-F2 - FB-24: in progress (no document), then the DG-signed
   *  closure courrier once the phase is closed. Optional for older payloads. */
  closureCourrier?:
    | { state: 'in_progress' }
    | { state: 'closed'; closedAt: string; signedCourrier: ApplicantInspectionResultFile }
    | null;
}

export interface ApplicantInspectionResultFile {
  fileUrl: string;
  originalName: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
}

export interface ApplicantInspectionResultDossier {
  completedAt: string;
  supervisionReport: ApplicantInspectionResultFile;
  fncs: Array<{
    id: number;
    businessReference: string | null;
    description: string;
    file: ApplicantInspectionResultFile;
    pac?: ApplicantPacView;
  }>;
  closureMeetingReport: ApplicantInspectionResultFile;
}

export interface ApplicantPacSubmissionView {
  id: number; revisionNumber: number; submittedAt: string;
  reviewDecision: 'accepted' | 'revision_requested' | null;
  reviewReason: string | null; reviewedAt: string | null;
  file: ApplicantInspectionResultFile | null;
}
export interface ApplicantPacView {
  fncId: number;
  pacState: 'awaiting_submission' | 'submitted' | 'revision_requested' | 'accepted';
  currentSubmission: ApplicantPacSubmissionView | null;
  submissionHistory: ApplicantPacSubmissionView[];
  submissionCount: number; canApplicantSubmitPac: boolean; integrityBlocker: string | null;
}

export interface CertificatesBundle {
  phase: { id: number; status: string } | null;
  payment: PaymentInfo | null;
  certificate: {
    status: string;
    notifiedAt: string | null;
    collectedAt: string | null;
  } | null;
  /** INSPECTION-V2H-H2C - the acceptance / approval letters returned to the
   *  applicant (finalized only: no applicability, reason, draft or staff). */
  approvalDocuments?: ApplicantApprovalDocument[];
  /** The DG-signed M7 closure courrier, once recorded (never the draft). */
  closureDocument?: ApplicantClosureDocument | null;
}

export interface ApplicantApprovalDocument {
  type: string;
  label: string;
  finalizedAt: string;
  fileUrl: string;
}

export interface ApplicantClosureDocument {
  label: string;
  returnedAt: string;
  fileUrl: string;
}

export interface SubmitMyRequestInput {
  requestType: string;
  message: string;
  uploadAssetId: number;
}

export interface ApplicantAuditPlan {
  planId: number;
  documentVersionId: number;
  versionNumber: number;
  documentAddress: string | null;
  plannedStartAt: string;
  plannedEndAt: string | null;
  location: string;
  scope: string;
  uploadedAt: string;
  applicantStatus: 'pending_response' | 'confirmed' | 'revision_requested';
  applicantComment: string | null;
  respondedAt: string | null;
}
