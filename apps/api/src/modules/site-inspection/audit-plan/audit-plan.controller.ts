import type { Request, Response } from 'express';
import { handleSiteInspectionError } from '../../../shared/utils/error.js';
import { uploadRejection } from '../../uploads/upload-intake.js';
import { parseAuditPlanCommand, uploadAuditPlan } from './audit-plan.service.js';

export async function upload(req: Request, res: Response): Promise<void> {
  try {
    const command = parseAuditPlanCommand(Number(req.params.phaseId), req.body);
    res.status(201).json(await uploadAuditPlan(command, req.user!.userId));
  } catch (error) {
    const rejected = uploadRejection(error);
    if (rejected) { res.status(rejected.status).json(rejected); return; }
    handleSiteInspectionError(res, error);
  }
}
