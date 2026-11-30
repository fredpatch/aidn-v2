import type { InspectionActionKey, InspectionBucket, OperationalQueue, OperationalQueueItem } from '@aidn/shared';
import type { InspectionExecutionDecision } from './execution/execution.service.js';
import type { AuditPlanReadModel } from './audit-plan/audit-plan.types.js';
import type { InspectionResultEvidenceView } from './result-evidence/result-evidence.types.js';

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
  /** Internal D2 read model. Applicant/Finance/CI projections never receive it. */
  resultEvidence?: InspectionResultEvidenceView | null;
  currentAuditPlan?: AuditPlanReadModel['currentAuditPlan'];
  auditPlanHistory?: AuditPlanReadModel['auditPlanHistory'];
  planningStage?: AuditPlanReadModel['planningStage'];
  planningBlocker?: string | null;
  capabilities?: AuditPlanReadModel['capabilities'] & { canMarkInspectionPerformed?: boolean; canSubmitLegacyVerdict?: boolean };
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
