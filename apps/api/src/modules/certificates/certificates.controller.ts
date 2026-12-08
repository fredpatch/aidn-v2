import { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../shared/db/index.js';
import { requests } from '../../shared/db/schema.js';
import * as certificatesService from './certificates.service.js';
import { handleCertificatesError } from '../../shared/utils/error.js';
import {
  actorFromRequest,
  parseUploadAssetId,
  prepareUploadAttachment,
} from '../uploads/upload-attachment.js';
import { parsePaymentRejection } from '../payments/payment-rejection-input.js';
import { toApplicantCertificateBundle } from './certificates.types.js';
import {
  finalizeM7Deliverable,
  getM7DeliverablesView,
  loadApplicantApprovalDocuments,
  loadApplicantClosureDocument,
  setM7Applicability,
  uploadM7Deliverable,
} from './deliverables/m7-deliverables.service.js';

async function checkApplicantOwnership(req: Request, requestId: number): Promise<boolean> {
  if (!req.applicant) return true;
  const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
  return !!request && request.applicantId === req.applicant.applicantId;
}

export async function openPhase(req: Request, res: Response): Promise<void> {
  try {
    const result = await certificatesService.openDeliveryPhase(
      Number(req.params.requestId),
      req.user!.userId
    );
    res.status(201).json(result);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function getBundle(req: Request, res: Response): Promise<void> {
  try {
    const requestId = Number(req.params.requestId);
    if (!(await checkApplicantOwnership(req, requestId))) {
      res.status(404).json({ message: 'Demande introuvable.' });
      return;
    }
    const bundle = await certificatesService.getBundleForRequest(requestId);
    // INSPECTION-V2H-H1 - the applicant gets the Portal projection only
    // (status and its own milestones); staff keep the full CertificateView.
    // INSPECTION-V2H-H2A - plus the letters returned to the applicant (finalized only).
    res.json(req.applicant
      ? {
          ...toApplicantCertificateBundle(bundle),
          approvalDocuments: await loadApplicantApprovalDocuments(requestId),
          // INSPECTION-V2H-H2B - the DG-signed M7 closure courrier, once recorded.
          closureDocument: await loadApplicantClosureDocument(requestId),
        }
      : bundle);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function uploadInvoice(req: Request, res: Response): Promise<void> {
  try {
    const { uploadAssetId } = req.body ?? {};
    const attachment = await prepareUploadAttachment(parseUploadAssetId(uploadAssetId), actorFromRequest(req));
    const payment = await certificatesService.uploadInvoice(Number(req.params.phaseId), attachment, req.user!.userId);
    res.json(payment);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function uploadProof(req: Request, res: Response): Promise<void> {
  try {
    const requestId = Number(req.params.requestId);
    if (!(await checkApplicantOwnership(req, requestId))) {
      res.status(404).json({ message: 'Demande introuvable.' });
      return;
    }
    const { uploadAssetId } = req.body ?? {};
    const attachment = await prepareUploadAttachment(parseUploadAssetId(uploadAssetId), actorFromRequest(req));
    const payment = await certificatesService.uploadPaymentProof(
      Number(req.params.phaseId),
      requestId,
      req.applicant!.applicantId,
      attachment
    );
    res.json(payment);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function validatePayment(req: Request, res: Response): Promise<void> {
  try {
    const result = await certificatesService.validatePayment(
      Number(req.params.phaseId),
      req.user!.userId
    );
    res.json(result);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function rejectPayment(req: Request, res: Response): Promise<void> {
  try {
    // K8 - action and trimmed reason checked before any lookup (400).
    const { rejectionAction, rejectionReason } = parsePaymentRejection(req.body);
    const payment = await certificatesService.rejectPayment(
      Number(req.params.phaseId),
      req.user!.userId,
      rejectionAction,
      rejectionReason
    );
    res.json(payment);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function updateFields(req: Request, res: Response): Promise<void> {
  try {
    const certificate = await certificatesService.updateCertificateFields(
      Number(req.params.certificateId),
      req.user!.userId,
      req.body ?? {}
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function overrideType(req: Request, res: Response): Promise<void> {
  try {
    const { certificateType } = req.body ?? {};
    if (!['agreement', 'recognition'].includes(certificateType)) {
      res.status(400).json({ message: "certificateType doit être 'agreement' ou 'recognition'." });
      return;
    }
    const certificate = await certificatesService.overrideCertificateType(
      Number(req.params.certificateId),
      req.user!.userId,
      certificateType
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function generateDocument(req: Request, res: Response): Promise<void> {
  try {
    const result = await certificatesService.generateCertificateDocument(
      Number(req.params.certificateId),
      req.user!.userId
    );
    res.json(result);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function printed(req: Request, res: Response): Promise<void> {
  try {
    const certificate = await certificatesService.markPrinted(
      Number(req.params.certificateId),
      req.user!.userId
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function signed(req: Request, res: Response): Promise<void> {
  try {
    const { uploadAssetId } = req.body ?? {};
    const attachment = await prepareUploadAttachment(parseUploadAssetId(uploadAssetId), actorFromRequest(req));
    const certificate = await certificatesService.markSigned(
      Number(req.params.certificateId),
      req.user!.userId,
      attachment
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function archived(req: Request, res: Response): Promise<void> {
  try {
    const certificate = await certificatesService.markArchived(
      Number(req.params.certificateId),
      req.user!.userId
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function notify(req: Request, res: Response): Promise<void> {
  try {
    const certificate = await certificatesService.notifyApplicant(
      Number(req.params.certificateId),
      req.user!.userId
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function collected(req: Request, res: Response): Promise<void> {
  try {
    const certificate = await certificatesService.markCollected(
      Number(req.params.certificateId),
      req.user!.userId
    );
    res.json(certificate);
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

// ── INSPECTION-V2H-H2A - M7 « Approbation documentaire » (DN / SU) ─────────

export async function getDeliverables(req: Request, res: Response): Promise<void> {
  try {
    res.json(await getM7DeliverablesView(Number(req.params.requestId)));
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function setApplicability(req: Request, res: Response): Promise<void> {
  try {
    const requestId = Number(req.params.requestId);
    await setM7Applicability(requestId, req.params.subject, req.body, { userId: req.user!.userId });
    res.json(await getM7DeliverablesView(requestId));
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function uploadDeliverable(req: Request, res: Response): Promise<void> {
  try {
    const requestId = Number(req.params.requestId);
    await uploadM7Deliverable(requestId, req.params.deliverableType, (req.body ?? {}).uploadAssetId, { userId: req.user!.userId });
    res.json(await getM7DeliverablesView(requestId));
  } catch (error) {
    handleCertificatesError(res, error);
  }
}

export async function finalizeDeliverable(req: Request, res: Response): Promise<void> {
  try {
    const requestId = Number(req.params.requestId);
    await finalizeM7Deliverable(requestId, req.params.deliverableType, { userId: req.user!.userId });
    res.json(await getM7DeliverablesView(requestId));
  } catch (error) {
    handleCertificatesError(res, error);
  }
}
