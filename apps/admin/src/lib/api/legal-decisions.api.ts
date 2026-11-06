import { api } from '../axios';
import type { DossierTeamMember, DossierTeamState } from './dossier-teams.api';
export interface LegalDecisionTask {
  id: number;
  requestId: number;
  proposalId: number;
  status: 'awaiting_decision' | 'decision_uploaded';
  openedAt: string;
  openedBy: number;
  decisionDocumentUrl: string | null;
  decisionUploadedAt: string | null;
  decisionUploadedBy: number | null;
  createdAt: string;
  updatedAt: string;
}
export interface LegalDecisionQueueItem extends LegalDecisionTask {
  requestReference: string;
  organisationName: string;
  proposedApprovalNumber: string;
  proposedMembers: DossierTeamMember[];
  dossierStatus: string;
  dossierClosed: boolean;
  finalTeamId: number | null;
}
export async function fetchLegalDecisionTasks() {
  return (await api.get<{ items: LegalDecisionQueueItem[] }>('/legal-decisions')).data;
}
export async function fetchLegalDecision(requestId: string) {
  return (
    await api.get<{ task: LegalDecisionTask | null }>(`/legal-decisions/requests/${requestId}`)
  ).data;
}
export async function uploadLegalDecision(taskId: number, uploadAssetId: number) {
  return (
    await api.post<LegalDecisionTask>(`/legal-decisions/${taskId}/decision`, { uploadAssetId })
  ).data;
}
export async function finalizeDossierTeam(
  requestId: string,
  input: { memberIds: number[]; approvalNumber: string }
) {
  return (await api.post<DossierTeamState>(`/requests/${requestId}/team/finalize`, input)).data;
}
