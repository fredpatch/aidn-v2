import { api } from '../axios';
import type { PreliminaryWorkflow } from './preliminary-workflow.types';

export async function fetchPreliminaryWorkflow(requestId: string): Promise<PreliminaryWorkflow> {
  return (await api.get<PreliminaryWorkflow>(`/preliminary-workflow/requests/${requestId}`)).data;
}
export async function finalizeOrientationReport(meetingId: number, uploadAssetId: number) {
  await api.post(`/preliminary-workflow/meetings/${meetingId}/final-report`, { uploadAssetId });
}
export const finalizePreliminaryReport = finalizeOrientationReport;
export async function uploadProposalDocument(requestId: string, uploadAssetId: number) {
  await api.post(`/preliminary-workflow/requests/${requestId}/proposal-document`, {
    uploadAssetId,
  });
}
export async function validateProposalCi(requestId: string) {
  await api.post(`/preliminary-workflow/requests/${requestId}/ci-validation`);
}
export async function sendProposalToDg(requestId: string) {
  await api.post(`/preliminary-workflow/requests/${requestId}/send-proposal-to-dg`);
}
export async function ensureDirectorDnCircuit(requestId: string) {
  await api.post(`/preliminary-workflow/requests/${requestId}/ensure-director-dn-circuit`);
}
export async function scheduleWorkflowMeeting(input: {
  phaseId: number;
  meetingType: 'orientation' | 'preliminary';
  dnAgentId: number;
  scheduledAt: string;
  location?: string;
}) {
  return (await api.post<{ softOverlapWarning: boolean }>('/meetings', input)).data;
}
