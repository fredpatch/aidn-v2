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
}

export interface ResultEvidenceCommandResult {
  resultEvidence: InspectionResultEvidenceView;
}
