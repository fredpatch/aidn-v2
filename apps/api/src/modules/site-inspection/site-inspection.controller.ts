import { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../shared/db/index.js';
import { requests } from '../../shared/db/schema.js';
import * as inspectionService from './site-inspection.service.js';
import * as externalCompletion from './external-completion.service.js';
import { handleSiteInspectionError } from '../../shared/utils/error.js';
import {
  actorFromRequest,
  parseUploadAssetId,
  prepareUploadAttachment,
} from '../uploads/upload-attachment.js';
import { toApplicantSiteInspectionBundle } from './applicant-view.js';
import { parsePaymentRejection } from '../payments/payment-rejection-input.js';
import * as resultEvidenceService from './result-evidence/result-evidence.service.js';
import * as pacService from './pac/pac.service.js';
import * as pacReviewService from './pac/pac.review.service.js';
import * as m6ClosureService from './m6-closure/m6-closure.service.js';
import { toApplicantPacView } from './applicant-view.js';
import { assertInspectionOversightReader } from './oversight/oversight.access.js';
import { getInspectionOversightBundle, listInspectionOversight } from './oversight/oversight.service.js';

/** INSPECTION-V2G - GET /site-inspection/oversight: FB-25 cross-dossier
 *  read-only list. Authority is re-read from the database here, whatever the
 *  token still says. */
export async function getOversight(req: Request, res: Response): Promise<void> {
  try {
    await assertInspectionOversightReader(db, req.user!.userId);
    res.json(await listInspectionOversight());
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

async function checkApplicantOwnership(req: Request, requestId: number): Promise<boolean> {
  if (!req.applicant) return true;
  const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
  return !!request && request.applicantId === req.applicant.applicantId;
}

function positiveRouteId(value: unknown): number {
  if (typeof value !== 'string') throw new Error('RESULT_EVIDENCE_INPUT_INVALID');
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('RESULT_EVIDENCE_INPUT_INVALID');
  return id;
}

export async function openPhase(req: Request, res: Response): Promise<void> {
  try {
    const result = await inspectionService.openSiteInspectionPhase(
      Number(req.params.requestId),
      req.user!.userId
    );
    res.status(201).json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function confirmExternalCompletion(req: Request, res: Response): Promise<void> {
  try {
    res.json(await externalCompletion.confirmExternalCompletion(positiveRouteId(req.params.phaseId), req.user!.userId, req.body));
  } catch (error) { handleSiteInspectionError(res, error); }
}

export async function revokeExternalCompletion(req: Request, res: Response): Promise<void> {
  try {
    res.json(await externalCompletion.revokeExternalCompletion(positiveRouteId(req.params.phaseId), req.user!.userId, req.body));
  } catch (error) { handleSiteInspectionError(res, error); }
}

export async function getBundle(req: Request, res: Response): Promise<void> {
  try {
    const requestId = Number(req.params.requestId);
    if (!(await checkApplicantOwnership(req, requestId))) {
      res.status(404).json({ message: 'Demande introuvable.' });
      return;
    }
    const roles = req.user?.roles ?? [];
    const external = req.user ? await inspectionService.requestHasExternalM6(requestId) : false;
    const staffAudience = req.user ? await inspectionService.resolveInspectionReadAudience(requestId, req.user.userId, roles, external) : null;
    // INSPECTION-V2G - FB-25: the Cellule Inspection reads an explicit
    // whitelist, never the internal bundle with hidden parts. Staff only:
    // an applicant caller never has a staff audience.
    const oversight = staffAudience === 'oversight' && !external ? await getInspectionOversightBundle(requestId) : null;
    if (staffAudience === 'oversight' && !external && !oversight) throw new Error('SITE_VISIT_NOT_ASSIGNED');
    const audience = req.applicant ? 'applicant' : staffAudience === 'oversight' ? external ? 'other' : null : staffAudience ?? 'other';
    const bundle = audience ? await inspectionService.getBundleForRequest(requestId, audience, roles, req.user?.userId) : null;
    // An applicant never receives the "avis R3" nor the assigned R3 agent id
    // (enforced server-side, not just hidden in the UI): see applicant-view.ts.
    res.json(oversight ?? (bundle && (req.applicant ? toApplicantSiteInspectionBundle(bundle) : bundle)));
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function uploadInvoice(req: Request, res: Response): Promise<void> {
  try {
    const { uploadAssetId } = req.body ?? {};
    const attachment = await prepareUploadAttachment(parseUploadAssetId(uploadAssetId), actorFromRequest(req));
    const payment = await inspectionService.uploadInvoice(Number(req.params.phaseId), attachment, req.user!.userId);
    res.json(payment);
  } catch (error) {
    handleSiteInspectionError(res, error);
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
    const payment = await inspectionService.uploadPaymentProof(
      Number(req.params.phaseId),
      requestId,
      req.applicant!.applicantId,
      attachment
    );
    res.json(payment);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function validatePayment(req: Request, res: Response): Promise<void> {
  try {
    const payment = await inspectionService.validatePayment(
      Number(req.params.phaseId),
      req.user!.userId
    );
    res.json(payment);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function rejectPayment(req: Request, res: Response): Promise<void> {
  try {
    // K8 - action and trimmed reason checked before any lookup (400).
    const { rejectionAction, rejectionReason } = parsePaymentRejection(req.body);
    const payment = await inspectionService.rejectPayment(
      Number(req.params.phaseId),
      req.user!.userId,
      rejectionAction,
      rejectionReason
    );
    res.json(payment);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function scheduleSiteVisit(req: Request, res: Response): Promise<void> {
  try {
    const { r3AgentId, scheduledAt, location } = req.body ?? {};
    if (!r3AgentId || !scheduledAt) {
      res.status(400).json({ message: 'r3AgentId et scheduledAt sont requis.' });
      return;
    }
    const result = await inspectionService.scheduleSiteVisit({
      phaseId: Number(req.params.phaseId),
      r3AgentId: Number(r3AgentId),
      scheduledAt,
      location,
      actorUserId: req.user!.userId,
    });
    res.status(201).json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function markAssignedSiteVisitHeld(req: Request, res: Response): Promise<void> {
  try {
    const siteVisit = await inspectionService.markAssignedSiteVisitHeld(
      Number(req.params.meetingId),
      req.user!.userId,
      req.body,
      req.user!.roles
    );
    res.json(siteVisit);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function submitVerdict(req: Request, res: Response): Promise<void> {
  try {
    const { verdict, note } = req.body ?? {};
    if (!['compliant', 'non_compliant', 'compliant_with_reserves'].includes(verdict) || !note) {
      res.status(400).json({
        message:
          'verdict (compliant, non_compliant ou compliant_with_reserves) et note sont requis.',
      });
      return;
    }
    const inspection = await inspectionService.submitInspectionVerdict(
      Number(req.params.phaseId),
      req.user!.userId,
      verdict,
      note,
      req.user!.roles
    );
    res.status(201).json(inspection);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function getMyQueue(req: Request, res: Response): Promise<void> {
  try {
    const queue = await inspectionService.getMyQueue({ userId: req.user!.userId, roles: req.user!.roles });
    res.json(queue);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function recordSupervisionReport(req: Request, res: Response): Promise<void> {
  try {
    const result = await resultEvidenceService.recordSupervisionReport(
      positiveRouteId(req.params.phaseId),
      { userId: req.user!.userId },
      req.body
    );
    res.json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function createInspectionFnc(req: Request, res: Response): Promise<void> {
  try {
    const result = await resultEvidenceService.createInspectionFnc(
      positiveRouteId(req.params.phaseId),
      { userId: req.user!.userId },
      req.body
    );
    res.status(201).json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function updateInspectionFnc(req: Request, res: Response): Promise<void> {
  try {
    const result = await resultEvidenceService.updateInspectionFnc(
      positiveRouteId(req.params.fncId),
      { userId: req.user!.userId },
      req.body
    );
    res.json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function recordInspectionFncDocument(req: Request, res: Response): Promise<void> {
  try {
    const result = await resultEvidenceService.recordInspectionFncDocument(
      positiveRouteId(req.params.fncId),
      { userId: req.user!.userId },
      req.body
    );
    res.json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function recordClosureMeetingPreparedCr(req: Request, res: Response): Promise<void> {
  try {
    const result = await resultEvidenceService.recordClosureMeetingPreparedCr(
      positiveRouteId(req.params.phaseId),
      { userId: req.user!.userId },
      req.body
    );
    res.json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function recordApplicantClosureMeetingSignedReturn(req: Request, res: Response): Promise<void> {
  try {
    const result = await resultEvidenceService.recordApplicantClosureMeetingSignedReturn(
      positiveRouteId(req.params.phaseId),
      req.applicant!.applicantId,
      req.body
    );
    res.json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function submitInspectionFncPac(req: Request, res: Response): Promise<void> {
  try {
    const result = await pacService.submitInspectionFncPac(positiveRouteId(req.params.fncId), req.applicant!.applicantId, req.body);
    res.status(201).json({ pac: toApplicantPacView(result.pac) });
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

function m6ClosureRouteId(value: unknown): number {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('INSPECTION_M6_CLOSURE_INPUT_INVALID');
  return id;
}

export async function depositM6ClosureCourrier(req: Request, res: Response): Promise<void> {
  try {
    res.status(201).json(await m6ClosureService.depositM6ClosureCourrier(m6ClosureRouteId(req.params.requestId), { userId: req.user!.userId }, req.body));
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function cancelM6ClosureAttempt(req: Request, res: Response): Promise<void> {
  try {
    res.json(await m6ClosureService.cancelM6ClosureAttempt(m6ClosureRouteId(req.params.closureId), { userId: req.user!.userId }, req.body));
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function recoverLegacyM6ClosureCircuit(req: Request, res: Response): Promise<void> {
  try {
    res.json(await m6ClosureService.recoverLegacyM6ClosureCircuit(m6ClosureRouteId(req.params.circuitId), { userId: req.user!.userId }, req.body));
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}

export async function reviewPacSubmission(req: Request, res: Response): Promise<void> {
  try {
    const result = await pacReviewService.reviewPacSubmission(
      positiveRouteId(req.params.submissionId),
      { userId: req.user!.userId },
      req.body,
    );
    res.json(result);
  } catch (error) {
    handleSiteInspectionError(res, error);
  }
}
