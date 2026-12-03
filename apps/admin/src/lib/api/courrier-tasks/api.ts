import { api } from '../../axios';
import type { CourrierTaskListResponse } from './types';

export async function fetchCourrierTasks(params?: {
  bucket?: string;
  source?: string;
}): Promise<CourrierTaskListResponse> {
  const { data } = await api.get('/courrier-tasks', { params });
  return data;
}

export async function confirmCourrierPrinted(taskId: string): Promise<void> {
  await api.post(`/courrier-tasks/${encodeURIComponent(taskId)}/confirm-printed-for-signature`);
}

/** expectedOfficialDocumentVersionId: FB-24 managed M6 closure only (the exact
 *  official courrier the DG signed); the server refuses a stale pin. */
export async function returnAnnotatedCourrier(taskId: string, uploadAssetId: number, expectedOfficialDocumentVersionId?: number): Promise<void> {
  await api.post(`/courrier-tasks/${encodeURIComponent(taskId)}/return-signed`,
    expectedOfficialDocumentVersionId === undefined ? { uploadAssetId } : { uploadAssetId, expectedOfficialDocumentVersionId });
}
