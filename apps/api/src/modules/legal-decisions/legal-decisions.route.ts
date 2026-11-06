import { Router } from 'express';
import { authenticate, requireRole } from '../../shared/guards/auth.middleware.js';
import * as controller from './legal-decisions.controller.js';
const router = Router();
router.get('/', authenticate, requireRole('assistant_dj', 'SU'), controller.list);
router.get(
  '/requests/:requestId',
  authenticate,
  requireRole('assistant_dj', 'assistant_dn', 'dn_agent', 'dn_supervisor', 'SU'),
  controller.read
);
router.post(
  '/:taskId/decision',
  authenticate,
  requireRole('assistant_dj', 'SU'),
  controller.upload
);
// Intentionally no task-opening route: future Preliminary V2 is the caller.
export default router;
