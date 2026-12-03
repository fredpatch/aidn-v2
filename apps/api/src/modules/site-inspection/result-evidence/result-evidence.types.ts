import type { PacReadinessView } from '../pac/pac.readiness.policy.js';
import type { M6ClosureView } from '../m6-closure/m6-closure.facts.js';

export type ResultEvidenceStage =
  | 'awaiting_result_evidence'
  | 'result_evidence_in_progress'
  | 'result_evidence_ready_for_closure_cr';

export interface ResultEvidenceFileView {
  documentVersionId: number;
  assetId: number;
  fileUrl: string;
  originalName: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
}

export interface InspectionFncView {
  id: number;
  clientCreationId: string;
  businessReference: string | null;
  description: string;
  hasDocument: boolean;
  /** Current pinned row, even when its file fails validation and is hidden. */
  documentVersionId: number | null;
  document: ResultEvidenceFileView | null;
  createdAt: Date;
  pac?: InspectionFncPacView;
}

export type PacState = 'awaiting_submission' | 'submitted' | 'revision_requested' | 'accepted';
export interface PacSubmissionView {
  id: number;
  revisionNumber: number;
  submittedAt: Date;
  reviewDecision: 'accepted' | 'revision_requested' | null;
  reviewReason: string | null;
  reviewedAt: Date | null;
  reviewedByUserId: number | null;
  file: ResultEvidenceFileView | null;
}
export interface InspectionFncPacView {
  fncId: number;
  pacState: PacState;
  currentSubmission: PacSubmissionView | null;
  submissionHistory: PacSubmissionView[];
  submissionCount: number;
  canApplicantSubmitPac: boolean;
  canTeamReviewPac: boolean;
  integrityBlocker: string | null;
}

export interface ResultEvidenceCapabilities {
  canUploadSupervisionReport: boolean;
  canReplaceSupervisionReport: boolean;
  canCreateFnc: boolean;
  canEditFnc: boolean;
  canUploadFncDocument: boolean;
  canReplaceFncDocument: boolean;
  canUploadClosurePreparedCr: boolean;
  canReplaceClosurePreparedCr: boolean;
  canRecordClosureSignedReturn: boolean;
}

export interface InspectionResultEvidenceView {
  packageId: number;
  revision: number;
  performedAt: Date;
  recordedAt: Date;
  supervisionReport: {
    present: boolean;
    documentVersionId: number | null;
    document: ResultEvidenceFileView | null;
  };
  fncs: InspectionFncView[];
  fncCount: number;
  fncFullyDocumentedCount: number;
  fncIncompleteCount: number;
  incompleteFncIds: number[];
  evidenceStage: ResultEvidenceStage;
  closureMeetingReport: {
    prepared: { present: boolean; documentVersionId: number | null; document: ResultEvidenceFileView | null };
    signed: { present: boolean; documentVersionId: number | null; document: ResultEvidenceFileView | null };
    final: ResultEvidenceFileView | null;
  };
  completeness: {
    complete: boolean;
    blockers: string[];
    incompleteFncIds: number[];
  };
  completedAt: Date | null;
  capabilities: ResultEvidenceCapabilities;
  /** E3 - server-derived dossier PAC readiness; present once PAC views are
   *  attached, null before the D3 result is completed. Internal only. */
  pacReadiness?: PacReadinessView | null;
  /** INSPECTION-V2F - FB-24 closure projection (internal staff only). */
  m6Closure?: M6ClosureView;
}

export interface ResultEvidenceCommandResult {
  resultEvidence: InspectionResultEvidenceView;
}
