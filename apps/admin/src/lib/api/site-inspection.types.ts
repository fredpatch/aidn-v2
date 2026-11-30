import type { InspectionActionKey, InspectionBucket, OperationalQueue, OperationalQueueItem } from '@aidn/shared';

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
export interface MarkInspectionPerformedCommand {
  expectedPlanId: number;
  expectedDocumentVersionId: number;
  performedAt?: string;
}
export interface InspectionExecutionResult extends InspectionExecutionView {
  siteVisit: SiteVisitView;
  capabilities?: { canMarkInspectionPerformed: boolean };
}
export interface SiteInspectionBundle extends InspectionExecutionView {
  currentAuditPlan?: AuditPlanView | null;
  auditPlanHistory?: AuditPlanView[];
  planningStage?: 'plan_required' | 'awaiting_applicant_response' | 'revision_requested' | 'invoice_available' | 'awaiting_payment' | 'proof_pending_validation' | 'payment_validated' | 'historical_continuation' | 'read_only';
  planningBlocker?: string | null;
  capabilities?: { canUploadPlan: boolean; canConfirmPlan: boolean; canRequestRevision: boolean; canSendInvoice: boolean; canMarkInspectionPerformed?: boolean };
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
  executionPlanId?: number | null;
  executionDocumentVersionId?: number | null;
  capabilities?: { canMarkInspectionPerformed: boolean };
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
