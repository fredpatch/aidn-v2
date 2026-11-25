export type AuditPlanStatus = 'pending_response' | 'confirmed' | 'revision_requested';
export type PlanningStage = 'plan_required' | 'awaiting_applicant_response' | 'revision_requested' | 'invoice_available' | 'awaiting_payment' | 'proof_pending_validation' | 'payment_validated' | 'historical_continuation' | 'read_only';

export interface UploadAuditPlanCommand {
  phaseId: number;
  uploadAssetId: number;
  expectedCurrentPlanId: number | null;
  plannedStartAt: string;
  plannedEndAt: string | null;
  location: string;
  scope: string;
  assignedInspectorId: number;
}

export interface AuditPlanView {
  planId: number;
  versionNumber: number;
  documentVersionId: number;
  documentAddress: string | null;
  plannedStartAt: Date;
  plannedEndAt: Date | null;
  location: string;
  scope: string;
  assignedInspectorId: number;
  uploadedBy: number;
  uploadedAt: Date;
  applicantStatus: AuditPlanStatus;
  applicantComment: string | null;
  respondedByApplicantId: number | null;
  respondedAt: Date | null;
  supersededAt: Date | null;
  siteVisitId: number | null;
}

export type ApplicantAuditPlanView = Pick<AuditPlanView,
  'planId' | 'versionNumber' | 'documentVersionId' | 'documentAddress' | 'plannedStartAt'
  | 'plannedEndAt' | 'location' | 'scope' | 'uploadedAt' | 'applicantStatus' | 'applicantComment' | 'respondedAt'>;

export interface AuditPlanReadModel {
  currentAuditPlan: AuditPlanView | null;
  auditPlanHistory?: AuditPlanView[];
  planningStage: PlanningStage;
  planningBlocker: string | null;
  capabilities: { canUploadPlan: boolean; canConfirmPlan: boolean; canRequestRevision: boolean; canSendInvoice: boolean };
}
