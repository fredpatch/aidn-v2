import { Router } from 'express';
import {
  authenticate,
  authenticateEither,
  requireApplicant,
  requireApplicantOrRole,
  requireRole,
} from '../../shared/guards/auth.middleware.js';
import * as evalController from './deep-evaluation.controller.js';
import { retiredDirectPhaseClose } from '../phase-closure/phase-closure.controller.js';

const router = Router();

// Bundle - both sides
router.get(
  '/by-request/:requestId',
  authenticateEither,
  requireApplicantOrRole('dn_agent', 'dn_supervisor', 's5_agent', 'SU'),
  evalController.getBundle
);

// Open M5 - DN/SU
router.post(
  '/requests/:requestId/start-deep-evaluation',
  authenticate,
  requireRole('dn_agent', 'dn_supervisor', 'SU'),
  evalController.openPhase
);

// Invoice - S5 or DN/SU upload
router.post(
  '/phases/:phaseId/invoice',
  authenticate,
  requireRole('s5_agent', 'SU'),
  evalController.uploadInvoice
);

// Proof of payment - either auth (portal = applicant, admin = staff on behalf)
router.post(
  '/phases/:phaseId/requests/:requestId/proof',
  authenticateEither,
  requireApplicant,
  evalController.uploadProof
);

// Validate/reject proof - S5 or DN/SU
router.post(
  '/phases/:phaseId/payment/validate',
  authenticate,
  requireRole('s5_agent', 'SU'),
  evalController.validatePayment
);
router.post(
  '/phases/:phaseId/payment/reject',
  authenticate,
  requireRole('s5_agent', 'SU'),
  evalController.rejectPayment
);

// Verdicts - DN only
router.patch(
  '/evaluations/:evaluationId/verdict',
  authenticate,
  requireRole('dn_agent', 'dn_supervisor', 'SU'),
  evalController.setVerdict
);

// Resubmit corrected doc - either auth
router.post(
  '/evaluations/:evaluationId/submit',
  authenticateEither,
  requireApplicant,
  evalController.submitMissingDocument
);

router.post(
  '/evaluations/:evaluationId/resubmit',
  authenticateEither,
  requireApplicant,
  evalController.resubmitDocument
);

// WORKFLOW-FOUNDATION-1B - retired: M5 closes only through its closure courrier.
router.post(
  '/phases/:phaseId/close',
  authenticate,
  requireRole('dn_agent', 'dn_supervisor', 'SU'),
  retiredDirectPhaseClose
);

export default router;
