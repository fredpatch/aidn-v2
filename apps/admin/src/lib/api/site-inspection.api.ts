import { api } from '../axios';
import type {
  SiteInspectionBundle,
  UploadAuditPlanCommand,
  AuditPlanView,
  InspectionQueueResponse,
  MarkInspectionPerformedCommand,
  InspectionExecutionResult,
  InspectionResultEvidenceView,
} from './site-inspection.types';

export async function fetchSiteInspectionBundle(requestId: string): Promise<SiteInspectionBundle> {
  const { data } = await api.get(`/site-inspection/by-request/${requestId}`);
  return data;
}

export async function startSiteInspection(requestId: string): Promise<void> {
  await api.post(`/site-inspection/requests/${requestId}/start-site-inspection`);
}

export async function uploadInvoice(phaseId: number, uploadAssetId: number): Promise<void> {
  await api.post(`/site-inspection/phases/${phaseId}/invoice`, { uploadAssetId });
}

export async function validatePayment(phaseId: number): Promise<void> {
  await api.post(`/site-inspection/phases/${phaseId}/payment/validate`);
}

export async function rejectPayment(
  phaseId: number,
  rejectionAction: 'request_new_proof' | 'reject_dossier',
  rejectionReason: string
): Promise<void> {
  await api.post(`/site-inspection/phases/${phaseId}/payment/reject`, {
    rejectionAction,
    rejectionReason,
  });
}

export async function scheduleSiteVisit(params: {
  phaseId: number;
  r3AgentId: number;
  scheduledAt: string;
  location?: string;
}): Promise<{ softOverlapWarning: boolean }> {
  const { data } = await api.post(`/site-inspection/phases/${params.phaseId}/site-visit`, {
    r3AgentId: params.r3AgentId,
    scheduledAt: params.scheduledAt,
    location: params.location,
  });
  return { softOverlapWarning: data.softOverlapWarning };
}

// Reuses the shared meetings module's status endpoint - a site visit is a
// meeting under the hood (meetingType: 'site_visit').
export async function markSiteVisitHeld(meetingId: number, command?: MarkInspectionPerformedCommand): Promise<InspectionExecutionResult> {
  const { data } = command
    ? await api.patch(`/site-inspection/site-visits/${meetingId}/held`, command)
    : await api.patch(`/site-inspection/site-visits/${meetingId}/held`);
  return data;
}

export async function submitVerdict(
  phaseId: number,
  verdict: 'compliant' | 'non_compliant' | 'compliant_with_reserves',
  note: string
): Promise<void> {
  await api.post(`/site-inspection/phases/${phaseId}/verdict`, { verdict, note });
}

export async function fetchMyQueue(): Promise<InspectionQueueResponse> {
  const { data } = await api.get('/site-inspection/my-queue');
  return data;
}

export type ResultEvidenceResult = { resultEvidence: InspectionResultEvidenceView };

export async function reviewPacSubmission(
  submissionId: number,
  command: { decision: 'accepted' } | { decision: 'revision_requested'; reason: string },
): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/pac-submissions/${submissionId}/review`, command);
  return data;
}

/** INSPECTION-V2F-F1 - FB-24 official M6 closure courrier (final dossier team). */
export async function depositM6ClosureCourrier(requestId: string, uploadAssetId: number): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/requests/${requestId}/m6-closure/courrier`, { uploadAssetId });
  return data;
}

export async function cancelM6ClosureAttempt(closureId: number, reason: string): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/m6-closures/${closureId}/cancel`, { reason });
  return data;
}

export async function recoverLegacyM6ClosureCircuit(circuitId: number, reason: string): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/m6-closure/legacy-circuits/${circuitId}/cancel`, { reason });
  return data;
}

export async function recordSupervisionReport(phaseId: number, command: { uploadAssetId: number; expectedRevision: number; expectedDocumentVersionId: number | null }): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/phases/${phaseId}/supervision-report`, command);
  return data;
}

export async function createInspectionFnc(phaseId: number, command: { clientCreationId: string; businessReference?: string | null; description: string; uploadAssetId?: number; expectedRevision: number }): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/phases/${phaseId}/fncs`, command);
  return data;
}

export async function updateInspectionFnc(fncId: number, command: { businessReference?: string | null; description: string; expectedRevision: number }): Promise<ResultEvidenceResult> {
  const { data } = await api.patch(`/site-inspection/fncs/${fncId}`, command);
  return data;
}

export async function recordInspectionFncDocument(fncId: number, command: { uploadAssetId: number; expectedRevision: number; expectedDocumentVersionId: number | null }): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/fncs/${fncId}/document`, command);
  return data;
}

export async function recordClosureMeetingPreparedCr(phaseId: number, command: { uploadAssetId: number; expectedRevision: number; expectedDocumentVersionId: number | null }): Promise<ResultEvidenceResult> {
  const { data } = await api.post(`/site-inspection/phases/${phaseId}/closure-meeting-cr/report`, command);
  return data;
}

// ANO-16 - the signed M6 closure-meeting CR is returned by the applicant from
// the Portal; staff have no signed-return command.

export async function fetchUsersByRole(
  role: string
): Promise<{ id: number; fullName: string; employeeCode: string }[]> {
  const { data } = await api.get(`/users/by-role/${role}`);
  return data;
}

export async function fetchPrimaryReferenceCandidates(requestId: string): Promise<{ id: number; fullName: string; employeeCode: string }[]> {
  const { data } = await api.get(`/site-inspection/requests/${requestId}/primary-reference-candidates`);
  return data;
}

// STORAGE-0B - one shared upload helper (returns uploadAssetId).
export { uploadFile } from '../uploads';

export async function uploadAuditPlan({ phaseId, ...command }: UploadAuditPlanCommand): Promise<AuditPlanView> {
  const { data } = await api.post('/site-inspection/phases/' + phaseId + '/audit-plans', command);
  return data;
}

/** INSPECTION-V2G-G2 - FB-25: the only source of the Cellule Inspection list. */
export async function fetchInspectionOversight(): Promise<import('@aidn/shared').InspectionOversightResponse> {
  const { data } = await api.get('/site-inspection/oversight');
  return data;
}

/** M6-EXT-04B - administrative confirmation that the external inspection
 *  treatment is finished. Every field is optional; empty ones are omitted. */
export interface ExternalCompletionCommand {
  externalReference?: string;
  externalCompletedOn?: string;
  confirmationNote?: string;
}

export async function confirmExternalCompletion(phaseId: number, command: ExternalCompletionCommand): Promise<{ phaseId: number; confirmationId: number }> {
  const { data } = await api.post(`/site-inspection/phases/${phaseId}/external-completion/confirm`, command);
  return data;
}

/** Revokes the active confirmation, pinned to the server's confirmationId. */
export async function revokeExternalCompletion(phaseId: number, command: { reason: string; expectedConfirmationId: number }): Promise<{ phaseId: number; confirmationId: null }> {
  const { data } = await api.post(`/site-inspection/phases/${phaseId}/external-completion/revoke`, command);
  return data;
}
