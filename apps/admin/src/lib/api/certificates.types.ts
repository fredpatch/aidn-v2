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

export interface ScopeCategory {
  qualification: string;
  qualificationEn: string;
  limitations: string;
}

export interface ScopeDetails {
  aeronefs: ScopeCategory;
  moteurs: ScopeCategory;
  composants: ScopeCategory;
  specialisee: ScopeCategory;
}

export interface CertificateView {
  id: number;
  reference: string;
  certificateType: 'agreement' | 'recognition';
  typeOverriddenBy: number | null;
  status: string;
  createdAt: string;
  printedAt: string | null;
  signedAt: string | null;
  signedFileUrl: string | null;
  currentDocumentUrl: string | null;
  archivedAt: string | null;
  notifiedAt: string | null;
  collectedAt: string | null;
  approvalReferenceNumber: string | null;
  /** ANO-05 - dossier_teams.approval_number (server-derived, read-only), the
   *  number the certificate carries, and a stored value contradicting it. */
  authoritativeApprovalNumber: string | null;
  effectiveApprovalNumber: string | null;
  approvalNumberMismatch: { storedApprovalReferenceNumber: string; authoritativeApprovalNumber: string } | null;
  expiresAt: string | null;
  initialIssueDate: string | null;
  currentIssueDate: string | null;
  dgFullNameOverride: string | null;
  scopeDetails: ScopeDetails | null;
  daysToDeliver: number | null;
  daysToCollect: number | null;
}

export interface CertificateBundle {
  phase: {
    id: number;
    status: string;
    openedAt: string;
    closedAt: string | null;
  } | null;
  payment: PaymentView | null;
  certificate: CertificateView | null;
}

/** INSPECTION-V2H-H2A/H2B - GET /certificates/requests/:id/deliverables (DN / SU).
 *  Every capability and the closure readiness are the server's; the screens
 *  never derive them from raw statuses. */
export type M7DeliverableType =
  | 'responsible_manager_acceptance'
  | 'maintenance_manager_acceptance'
  | 'sms_manager_acceptance'
  | 'quality_manager_acceptance'
  | 'mpm_acceptance'
  | 'quality_manual_acceptance'
  | 'quality_manual_approval'
  | 'capability_list_approval';

export type M7ApplicabilitySubject = 'quality_manual' | 'capability_list';

export type M7ReadinessBlockerCode =
  | 'M7_NOT_OPEN'
  | 'M7_PAYMENT_NOT_VALIDATED'
  | 'M7_CERTIFICATE_NOT_ARCHIVED'
  | 'M7_CERTIFICATE_SCAN_INVALID'
  | 'M7_CERTIFICATE_NOT_COLLECTED'
  | 'M7_DELIVERABLE_APPLICABILITY_PENDING'
  | 'M7_DELIVERABLE_NOT_FINALIZED'
  | 'M7_DELIVERABLE_FILE_INVALID';

export interface M7ReadinessBlocker {
  code: M7ReadinessBlockerCode;
  deliverableTypes?: M7DeliverableType[];
}

export interface M7DeliverableView {
  type: M7DeliverableType;
  label: string;
  alwaysRequired: boolean;
  applicability: 'required' | 'not_applicable' | null;
  applicabilityReason: string | null;
  hasDocument: boolean;
  fileUrl: string | null;
  finalizedAt: string | null;
  canSetApplicability: boolean;
  canUpload: boolean;
  canFinalize: boolean;
}

export type M7ClosureState = 'not_ready' | 'ready' | 'submitted' | 'in_signature' | 'signed_returned' | 'anomaly';
/** ANO-09 - 'documentary_approval' is the current order (letters finalized,
 *  then invitation; the courrier comes after the handover). 'trusted_closure'
 *  and 'closure_anomaly' are legacy only (courrier signed before the
 *  invitation); 'pre_h2' predates the documentary approval. */
export type M7InvitationBasis = 'documentary_approval' | 'trusted_closure' | 'closure_anomaly' | 'pre_h2';

export interface M7ClosureView {
  state: M7ClosureState;
  submittedAt: string | null;
  signatureSentAt: string | null;
  signedReturnedAt: string | null;
  canInvite: boolean;
  invitationBasis: M7InvitationBasis | null;
}

export interface M7DeliverablesView {
  available: boolean;
  deliverables: M7DeliverableView[];
  /** Closure courrier readiness (delivery readiness + handover). */
  readiness: { ready: boolean; blockers: M7ReadinessBlocker[] };
  /** ANO-09 - the invitation gate (no courrier involved). */
  deliveryReadiness: { ready: boolean; blockers: M7ReadinessBlocker[] };
  closure: M7ClosureView;
}
