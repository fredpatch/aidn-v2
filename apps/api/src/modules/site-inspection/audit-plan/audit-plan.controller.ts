import type { Request, Response } from 'express';
import { handleSiteInspectionError } from '../../../shared/utils/error.js';
import { uploadRejection } from '../../uploads/upload-intake.js';
import { parseAuditPlanCommand, uploadAuditPlan } from './audit-plan.service.js';
import { respondToAuditPlan } from './audit-plan.response.js';
import { loadPrimaryReferenceCandidates } from './primary-reference.service.js';

export async function primaryReferenceCandidates(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.requestId);
  if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ message: 'Dossier invalide.' }); return; }
  try { res.json(await loadPrimaryReferenceCandidates(id)); }
  catch (error) { handleSiteInspectionError(res, error); }
}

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

async function respond(req: Request, res: Response, action: 'confirm' | 'request_revision'): Promise<void> {
  try { res.json(await respondToAuditPlan(Number(req.params.planId), req.body, action, req.applicant!.applicantId)); }
  catch (error) { handleSiteInspectionError(res, error); }
}
export const confirm = (req: Request, res: Response): Promise<void> => respond(req, res, 'confirm');
export const requestRevision = (req: Request, res: Response): Promise<void> => respond(req, res, 'request_revision');
