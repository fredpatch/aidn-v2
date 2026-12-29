import { Router } from 'express';
import { INSPECTION_OVERSIGHT_ROLES } from '@aidn/shared';
import {
  authenticate,
  authenticateEither,
  authenticateApplicant,
  requireApplicant,
  requireRole,
} from '../../shared/guards/auth.middleware.js';
import * as inspectionController from './site-inspection.controller.js';
import * as auditPlanController from './audit-plan/audit-plan.controller.js';

const router = Router();

router.post('/phases/:phaseId/external-completion/confirm', authenticate, requireRole('dn_agent', 'dn_supervisor', 'SU'), inspectionController.confirmExternalCompletion);
router.post('/phases/:phaseId/external-completion/revoke', authenticate, requireRole('dn_agent', 'dn_supervisor', 'SU'), inspectionController.revokeExternalCompletion);

router.get('/requests/:requestId/primary-reference-candidates', authenticate, requireRole('dn_agent', 'dn_supervisor', 'SU'), auditPlanController.primaryReferenceCandidates);
router.post('/phases/:phaseId/audit-plans', authenticate, requireRole('dn_agent', 'dn_supervisor', 'SU'), auditPlanController.upload);
router.post('/audit-plans/:planId/confirm', authenticateApplicant, auditPlanController.confirm);
router.post('/audit-plans/:planId/request-revision', authenticateApplicant, auditPlanController.requestRevision);

// R3's own dossier queue - r3_agent only, scoped to their assigned visits
router.get(
  '/my-queue',
  authenticate,
  inspectionController.getMyQueue
);

// INSPECTION-V2G - FB-25 Cellule Inspection read-only oversight (every M6
// dossier). The role gate only filters; the controller re-reads the account
// and its roles from the database before serving anything.
router.get(
  '/oversight',
  authenticate,
  requireRole(...INSPECTION_OVERSIGHT_ROLES),
  inspectionController.getOversight
);

// Bundle - both sides
router.get(
  '/by-request/:requestId',
  authenticateEither,
  inspectionController.getBundle
);

// Open M6 - DN/SU
router.post(
  '/requests/:requestId/start-site-inspection',
  authenticate,
  requireRole('dn_agent', 'dn_supervisor', 'SU'),
  inspectionController.openPhase
);

// Invoice - S5 or DN/SU (identical to M5 per feasibility doc)
router.post(
  '/phases/:phaseId/invoice',
  authenticate,
  requireRole('s5_agent', 'SU'),
  inspectionController.uploadInvoice
);

// Proof of payment - either auth
router.post(
  '/phases/:phaseId/requests/:requestId/proof',
  authenticateEither,
  requireApplicant,
  inspectionController.uploadProof
);

// Validate/reject proof - S5 or DN/SU
router.post(
  '/phases/:phaseId/payment/validate',
  authenticate,
  requireRole('s5_agent', 'SU'),
  inspectionController.validatePayment
);
router.post(
  '/phases/:phaseId/payment/reject',
  authenticate,
  requireRole('s5_agent', 'SU'),
  inspectionController.rejectPayment
);

// Site visit scheduling - DN plans it, per feasibility doc (not R3)
router.post(
  '/phases/:phaseId/site-visit',
  authenticate,
  requireRole('dn_agent', 'dn_supervisor', 'SU'),
  inspectionController.scheduleSiteVisit
);

router.patch(
  '/site-visits/:meetingId/held',
  authenticate,
  inspectionController.markAssignedSiteVisitHeld
);

// D2 result evidence. Authorization is deliberately enforced by the business
// service from current final dossier-team membership, not from role labels.
router.post('/phases/:phaseId/supervision-report', authenticate, inspectionController.recordSupervisionReport);
router.post('/phases/:phaseId/fncs', authenticate, inspectionController.createInspectionFnc);
router.patch('/fncs/:fncId', authenticate, inspectionController.updateInspectionFnc);
router.post('/fncs/:fncId/document', authenticate, inspectionController.recordInspectionFncDocument);
router.post('/fncs/:fncId/pac-submissions', authenticateApplicant, inspectionController.submitInspectionFncPac);
router.post('/pac-submissions/:submissionId/review', authenticate, inspectionController.reviewPacSubmission);
router.post('/phases/:phaseId/closure-meeting-cr/report', authenticate, inspectionController.recordClosureMeetingPreparedCr);
// ANO-16 - the applicant (dossier owner) returns the signed closure-meeting CR;
// staff no longer record it.
router.post('/phases/:phaseId/closure-meeting-cr/signed-report', authenticateApplicant, inspectionController.recordApplicantClosureMeetingSignedReturn);
// INSPECTION-V2F-F1 - FB-24 managed M6 closure courrier. Authority is live
// final-team membership checked by the service, never a global role.
router.post('/requests/:requestId/m6-closure/courrier', authenticate, inspectionController.depositM6ClosureCourrier);
router.post('/m6-closures/:closureId/cancel', authenticate, inspectionController.cancelM6ClosureAttempt);
router.post('/m6-closure/legacy-circuits/:circuitId/cancel', authenticate, inspectionController.recoverLegacyM6ClosureCircuit);

// R3 verdict - R3 only, auto-closes the phase
router.post(
  '/phases/:phaseId/verdict',
  authenticate,
  requireRole('r3_agent', 'SU'),
  inspectionController.submitVerdict
);

export default router;
