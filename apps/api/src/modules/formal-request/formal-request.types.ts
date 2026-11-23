import type { BundleMeeting } from '../meetings/bundle-meeting.js';
export interface FormalDocumentView {
  /** First actual submission, possibly supplied later in M5. */
  originalFileUrl?: string | null;
  originalSubmittedAt?: Date | null;
  id: number | null;
  slot: string;
  label: string;
  status: 'missing' | 'submitted';
  fileUrl: string | null;
  submittedAt: Date | null;
  currentVersionUploadedAt: Date | null;
  versionCount: number;
  hasPreviousVersions: boolean;
}

export interface FormalLetterCircuitView {
  /** Historical evidence ownership needs explicit recovery review. */
  compatibilityRecoveryRequired?: boolean;
  id: number;
  status: string;
  fileUrl: string | null;
  signedAt: Date | null;
  pendingReviewAt: Date | null;
  currentVersionUploadedAt: Date | null;
  versionCount: number;
  hasPreviousVersions: boolean;
}

export interface FormalPhaseBundle {
  /** Staff circuit detail; applicants receive only the neutral completion flag. */
  dnCircuit: FormalLetterCircuitView | null;
  verifiedDnReturn: boolean;
  canInviteFormalMeeting: boolean;
  gateCircuit: FormalLetterCircuitView | null;
  gateSatisfied: boolean;
  /** Explicit replacement upload is available for an open historical Form010. */
  gateNeedsResubmission: boolean;
  verifiedGateReturn: boolean;
  /** Ambiguous historical attempts require an explicit staff decision. */
  meetingRecoveryRequired?: boolean;
  phase: {
    id: number;
    status: string;
    openedAt: Date;
    closedAt: Date | null;
    /** WORKFLOW-FOUNDATION-1B - its closure courrier is deposited or in the DG circuit. */
    closureInProgress: boolean;
  } | null;
  letterCircuit: FormalLetterCircuitView | null;
  documents: FormalDocumentView[];
  /** SESSION1-MEET-1 - applicant block or staff negotiation view, by audience. */
  meeting: (BundleMeeting & { canFinalizeReport: boolean }) | null;
  completionRate: number; // 0-11
}
