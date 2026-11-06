import { Router, type Request, type Response } from 'express';
import { authenticate, requireRole } from '../../shared/guards/auth.middleware.js';
import { handlePreliminaryWorkflowError } from '../../shared/utils/error.js';
import {
  actorFromRequest,
  parseUploadAssetId,
  prepareUploadAttachment,
} from '../uploads/upload-attachment.js';
import * as service from './preliminary-workflow.service.js';
import { getPreliminaryWorkflow } from './preliminary-workflow.view.js';
import { ensurePreEvaluationDnCircuit } from './preliminary-circuits.js';
const router = Router();
const id = (value: unknown) => {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0 || n > 2147483647) throw new Error('REQUEST_NOT_FOUND');
  return n;
};
router.post(
  '/requests/:requestId/ensure-director-dn-circuit',
  authenticate,
  requireRole('assistant_dn', 'SU'),
  async (req: Request, res: Response) => {
    try {
      res.json(await ensurePreEvaluationDnCircuit(id(req.params.requestId), req.user!.userId));
    } catch (e) {
      handlePreliminaryWorkflowError(res, e);
    }
  }
);
router.get(
  '/requests/:requestId',
  authenticate,
  requireRole('dn_agent', 'dn_supervisor', 'assistant_dn', 'SU'),
  async (req: Request, res: Response) => {
    try {
      res.json(await getPreliminaryWorkflow(id(req.params.requestId)));
    } catch (e) {
      handlePreliminaryWorkflowError(res, e);
    }
  }
);
router.post(
  '/meetings/:meetingId/final-report',
  authenticate,
  requireRole('dn_supervisor', 'SU'),
  async (req: Request, res: Response) => {
    try {
      const meetingId = id(req.params.meetingId);
      const file = await prepareUploadAttachment(
        parseUploadAssetId(req.body?.uploadAssetId),
        actorFromRequest(req)
      );
      res.json(await service.finalizeOrientationReport(meetingId, req.user!.userId, file));
    } catch (e) {
      handlePreliminaryWorkflowError(res, e);
    }
  }
);
router.post(
  '/requests/:requestId/proposal-document',
  authenticate,
  requireRole('dn_supervisor', 'SU'),
  async (req: Request, res: Response) => {
    try {
      const requestId = id(req.params.requestId);
      const file = await prepareUploadAttachment(
        parseUploadAssetId(req.body?.uploadAssetId),
        actorFromRequest(req)
      );
      res.json(await service.uploadProposalDocument(requestId, req.user!.userId, file));
    } catch (e) {
      handlePreliminaryWorkflowError(res, e);
    }
  }
);
router.post(
  '/requests/:requestId/ci-validation',
  authenticate,
  requireRole('dn_supervisor', 'SU'),
  async (req: Request, res: Response) => {
    try {
      res.json(
        await service.recordProposalCiValidation(id(req.params.requestId), req.user!.userId)
      );
    } catch (e) {
      handlePreliminaryWorkflowError(res, e);
    }
  }
);
router.post(
  '/requests/:requestId/send-proposal-to-dg',
  authenticate,
  requireRole('assistant_dn', 'SU'),
  async (req: Request, res: Response) => {
    try {
      res.json(await service.sendValidatedProposalToDg(id(req.params.requestId), req.user!.userId));
    } catch (e) {
      handlePreliminaryWorkflowError(res, e);
    }
  }
);
export default router;
