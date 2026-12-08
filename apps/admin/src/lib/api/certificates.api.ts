import { api } from '../axios';
import type {
  CertificateBundle,
  M7ApplicabilitySubject,
  M7DeliverableType,
  M7DeliverablesView,
  ScopeDetails,
} from './certificates.types';

export async function fetchCertificateBundle(requestId: string): Promise<CertificateBundle> {
  const { data } = await api.get(`/certificates/by-request/${requestId}`);
  return data;
}

export async function startDelivery(requestId: string): Promise<void> {
  await api.post(`/certificates/requests/${requestId}/start-delivery`);
}

export async function uploadInvoice(phaseId: number, uploadAssetId: number): Promise<void> {
  await api.post(`/certificates/phases/${phaseId}/invoice`, { uploadAssetId });
}

export async function validatePayment(phaseId: number): Promise<void> {
  await api.post(`/certificates/phases/${phaseId}/payment/validate`);
}

export async function rejectPayment(
  phaseId: number,
  rejectionAction: 'request_new_proof' | 'reject_dossier',
  rejectionReason: string
): Promise<void> {
  await api.post(`/certificates/phases/${phaseId}/payment/reject`, {
    rejectionAction,
    rejectionReason,
  });
}

export interface CertificateFieldsInput {
  approvalReferenceNumber?: string;
  expiresAt?: string;
  initialIssueDate?: string;
  currentIssueDate?: string;
  dgFullNameOverride?: string;
  scopeDetails?: ScopeDetails;
}

export async function updateCertificateFields(
  certificateId: number,
  fields: CertificateFieldsInput
): Promise<void> {
  await api.patch(`/certificates/${certificateId}/fields`, fields);
}

export async function overrideCertificateType(
  certificateId: number,
  certificateType: 'agreement' | 'recognition'
): Promise<void> {
  await api.post(`/certificates/${certificateId}/type`, { certificateType });
}

export async function generateCertificateDocument(
  certificateId: number
): Promise<{ fileUrl: string }> {
  const { data } = await api.post(`/certificates/${certificateId}/generate`);
  return data;
}

export async function markPrinted(certificateId: number): Promise<void> {
  await api.post(`/certificates/${certificateId}/printed`);
}
export async function markSigned(certificateId: number, uploadAssetId: number): Promise<void> {
  await api.post(`/certificates/${certificateId}/signed`, { uploadAssetId });
}
export async function markArchived(certificateId: number): Promise<void> {
  await api.post(`/certificates/${certificateId}/archived`);
}
export async function notifyApplicant(certificateId: number): Promise<void> {
  await api.post(`/certificates/${certificateId}/notify`);
}
export async function markCollected(certificateId: number): Promise<void> {
  await api.post(`/certificates/${certificateId}/collected`);
}

// STORAGE-0B - one shared upload helper (returns uploadAssetId).
export { uploadFile } from '../uploads';

// INSPECTION-V2H-H2C - M7 « Approbation documentaire » (DN / SU). Each command
// answers with the refreshed view.
export async function fetchM7Deliverables(requestId: string): Promise<M7DeliverablesView> {
  const { data } = await api.get(`/certificates/requests/${requestId}/deliverables`);
  return data;
}

export async function setM7Applicability(
  requestId: string,
  subject: M7ApplicabilitySubject,
  decision: { integratedInMpm: boolean; reason?: string }
): Promise<M7DeliverablesView> {
  const { data } = await api.patch(`/certificates/requests/${requestId}/deliverables/applicability/${subject}`, decision);
  return data;
}

export async function uploadM7Deliverable(
  requestId: string,
  type: M7DeliverableType,
  uploadAssetId: number
): Promise<M7DeliverablesView> {
  const { data } = await api.post(`/certificates/requests/${requestId}/deliverables/${type}/document`, { uploadAssetId });
  return data;
}

export async function finalizeM7Deliverable(requestId: string, type: M7DeliverableType): Promise<M7DeliverablesView> {
  const { data } = await api.post(`/certificates/requests/${requestId}/deliverables/${type}/finalize`);
  return data;
}
