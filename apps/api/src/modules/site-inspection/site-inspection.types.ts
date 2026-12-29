import type { InspectionActionKey, InspectionBucket, OperationalQueue, OperationalQueueItem, PhaseClosureView } from '@aidn/shared';
import type { InspectionExecutionDecision } from './execution/execution.service.js';
import type { AuditPlanReadModel } from './audit-plan/audit-plan.types.js';
import type { InspectionResultEvidenceView } from './result-evidence/result-evidence.types.js';
import type { InspectionManagementMode } from './external-tracking.js';

export interface ExternalAdministrativeCapabilities {
  canConfirmExternalCompletion: boolean;
  canRevokeExternalCompletion: boolean;
  canDeposit: boolean;
  canSendToDg: boolean;
  canRecordSignedReturn: boolean;
  canCancel: boolean;
  canOpenM7: boolean;
}

export interface ExternalTrackingView {
  confirmedAt: Date | null;
  closureState: 'not_started' | 'submitted' | 'in_signature_circuit' | 'cancelled' | 'closed' | 'anomaly';
  officialClosureTrusted: boolean;
  signedCourrier: Pick<import('./result-evidence/result-evidence.types.js').ResultEvidenceFileView, 'fileUrl' | 'originalName' | 'mimeType' | 'sizeBytes'> | null;
  /** M6-EXT-07A - inspection application address for this audience only:
   *  inspection_portal_url for the applicant, inspection_admin_url for the
   *  administrative (DN / courrier) readers; null when absent or invalid,
   *  and never sent to Finance or oversight readers. */
  applicationUrl?: string | null;
  /** Restricted staff fields. */
  confirmationId?: number | null;
  externalReference?: string | null;
  externalCompletedOn?: string | null;
  confirmedByUserId?: number | null;
  confirmationNote?: string | null;
  hasHistoricalDeposit?: boolean;
  closure?: PhaseClosureView | null;
  history?: Array<Omit<PhaseClosureView, 'draftDocumentUrl' | 'signedDocumentUrl'>>;
}

export interface PaymentView {
  id: number;
  status: string;
  invoiceFileUrl: string | null;
  invoiceUploadedAt: Date | null;
  proofFileUrl: string | null;
  proofUploadedAt: Date | null;
  validatedAt: Date | null;
  rejectionReason: string | null;
  rejectionAction: string | null;
}

export interface SiteVisitView {
  id: number;
  r3AgentId: number;
  scheduledAt: Date;
  location: string | null;
  status: string;
}

export interface InspectionView {
  id: number;
  r3AgentId: number;
  verdict: 'compliant' | 'non_compliant' | 'compliant_with_reserves';
  note: string;
  submittedAt: Date;
}

export interface InspectionExecutionView {
  managedInspection?: boolean;
  executionStage?: InspectionExecutionDecision['executionStage'];
  performedAt?: Date | null; recordedAt?: Date | null; performedBy?: number | null; resultPackageId?: number | null;
  executionPlanId?: number | null; executionDocumentVersionId?: number | null; executionBlocker?: string | null;
}
export interface SiteInspectionBundle extends InspectionExecutionView {
  managementMode?: InspectionManagementMode;
  externalTracking?: ExternalTrackingView;
  /** Internal D2 read model. Applicant/Finance/CI projections never receive it. */
  resultEvidence?: InspectionResultEvidenceView | null;
  currentAuditPlan?: AuditPlanReadModel['currentAuditPlan'];
  auditPlanHistory?: AuditPlanReadModel['auditPlanHistory'];
  planningStage?: AuditPlanReadModel['planningStage'];
  planningBlocker?: string | null;
  capabilities?: AuditPlanReadModel['capabilities'] & Partial<ExternalAdministrativeCapabilities> & { canMarkInspectionPerformed?: boolean; canSubmitLegacyVerdict?: boolean };
  phase: {
    id: number;
    status: string;
    openedAt: Date;
    closedAt: Date | null;
  } | null;
  payment: PaymentView | null;
  siteVisit: SiteVisitView | null;
  inspection: InspectionView | null;
}

export interface InspectionQueueItem extends OperationalQueueItem<InspectionBucket, InspectionActionKey>, InspectionExecutionView {
  resultEvidence?: InspectionResultEvidenceView | null;
  capabilities?: { canMarkInspectionPerformed: boolean; canSubmitLegacyVerdict: boolean };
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
