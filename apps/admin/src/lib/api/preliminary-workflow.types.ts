import type { NextActionOwner, PhaseClosureView } from '@aidn/shared';
import type { TeamProposal, DossierTeamState } from './dossier-teams.api';

/** JSON projection of preliminary-workflow.view.ts. Availability is server-owned;
 * the client applies role authority separately, never recomputes progression. */
export interface WorkflowMeeting {
  canUploadReport?: boolean;
  id: number;
  meetingType: string;
  dnAgentId: number;
  scheduledAt: string;
  location: string | null;
  status: string;
  confirmationStatus: string;
  confirmedAt: string | null;
  crDocumentUrl: string | null;
  crUploadedAt: string | null;
  signedCrDocumentUrl: string | null;
  signedCrUploadedAt: string | null;
  finalCrDocumentUrl: string | null;
  finalCrUploadedAt: string | null;
}
export interface WorkflowCircuit {
  id: number;
  status: string;
  fileUrl: string | null;
  currentDocumentAvailable?: boolean;
  signatureSentAt?: string | null;
  pendingReviewAt?: string | null;
}
export interface PreliminaryCapabilities {
  openPhase: boolean;
  scheduleOrientation: boolean;
  manageOrientation: boolean;
  uploadPreparedOrientationReport: boolean;
  finalizeOrientationReport: boolean;
  finalizePreliminaryReport: boolean;
  makeFormAvailable: boolean;
  editProposal: boolean;
  uploadProposalDocument: boolean;
  validateCi: boolean;
  sendProposalToDg: boolean;
  ensureDirectorDnCircuit: boolean;
  finalizeTeam: boolean;
  schedulePreliminary: boolean;
  managePreliminary: boolean;
  depositClosure: boolean;
}
export interface PreliminaryWorkflow {
  request: {
    id: number;
    status: string;
    reference?: string;
    organisationName?: string | null;
    applicantName?: string | null;
  };
  phase: { id: number; status: string; openedAt: string; closedAt: string | null } | null;
  workflowStage: string;
  nextAction: { key: string; label: string; owner: NextActionOwner } | null;
  readiness: { ready: boolean; blockerCode: string | null; blockerMessage: string | null };
  capabilities: PreliminaryCapabilities;
  orientation: WorkflowMeeting | null;
  orientationReport: {
    prepared: string | null;
    applicantSigned: string | null;
    final: string | null;
    onSiteFinalizationAllowed: boolean;
  } | null;
  preEvaluation: {
    id: number;
    madeAvailableAt: string | null;
    returnDeadline: string | null;
    submittedAt: string | null;
    submittedFileUrl: string | null;
    templateFileUrl?: string | null;
  } | null;
  firstDgCircuit: WorkflowCircuit | null;
  directorDnCircuit: WorkflowCircuit | null;
  secondDgCircuit: WorkflowCircuit | null;
  teamProposal:
    | (TeamProposal & {
        memberIds: number[];
        proposalDocumentUrl: string | null;
        proposalDocumentInvalidated?: boolean;
        ciValidatedAt: string | null;
        ciValidatedBy: number | null;
        ciValidatedByName?: string | null;
      })
    | null;
  ciValidation: {
    validatedAt: string | null;
    validatedBy: number | null;
    validatedByName?: string | null;
  } | null;
  legalDecision: {
    id: number;
    status: string;
    decisionDocumentUrl: string | null;
    openedAt: string;
    decisionUploadedAt?: string | null;
  } | null;
  finalTeam: (NonNullable<DossierTeamState['team']> & { memberIds: number[] }) | null;
  preliminaryMeeting: WorkflowMeeting | null;
  meetingHistory?: { orientation: WorkflowMeeting[]; preliminary: WorkflowMeeting[] };
  closure: PhaseClosureView | null;
}
