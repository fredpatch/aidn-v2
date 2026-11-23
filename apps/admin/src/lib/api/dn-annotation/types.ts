import type {
  DnCircuitActionKey,
  DnCircuitBucket,
  OperationalQueue,
  OperationalQueueItem,
} from '@aidn/shared';

export type DnAnnotationAction = 'prepare' | 'send_to_director' | 'upload_annotated_return';

export interface DnAnnotationTask extends OperationalQueueItem<
  DnCircuitBucket,
  DnCircuitActionKey
> {
  source?: 'dn_director_annotation' | 'pre_evaluation_dn_annotation' | 'pre_evaluation_proposal' | 'formal_request_dn_annotation';
  sourceLabel?: string;
  /** Existing phase workspace containing the authorized second-DG command. */
  phaseHref?: string;
  requestType: string;
  applicantName: string;
  circuitDocumentId: number | null;
  fileUrl: string | null;
  mimeType: string | null;
  createdAt: string;
  sentToDirectorAt: string | null;
  returnedAt: string | null;
  availableActions: DnAnnotationAction[];
  /** Whole working days since the hand-over (informational only, no alert). */
  directorWorkingDays: number | null;
  /** Returned without any document: the dossier predates this step. */
  predatesProcess: boolean;
}

export type DnAnnotationListResponse = OperationalQueue<DnAnnotationTask, DnCircuitBucket>;
