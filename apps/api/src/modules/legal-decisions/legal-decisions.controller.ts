import type { Request, Response } from 'express';
import { handleLegalDecisionError } from '../../shared/utils/error.js';
import {
  actorFromRequest,
  parseUploadAssetId,
  prepareUploadAttachment,
} from '../uploads/upload-attachment.js';
import { parseFinalTeam } from '../dossier-teams/dossier-teams.input.js';
import * as service from './legal-decisions.service.js';

function id(value: unknown, code: string) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > 2147483647) throw new Error(code);
  return parsed;
}
export async function list(_req: Request, res: Response): Promise<void> {
  try {
    res.json({ items: await service.listLegalDecisionTasks() });
  } catch (err) {
    handleLegalDecisionError(res, err);
  }
}
export async function read(req: Request, res: Response): Promise<void> {
  try {
    res.json({
      task: await service.getLegalDecisionTask(id(req.params.requestId, 'REQUEST_NOT_FOUND')),
    });
  } catch (err) {
    handleLegalDecisionError(res, err);
  }
}
export async function upload(req: Request, res: Response): Promise<void> {
  try {
    const taskId = id(req.params.taskId, 'LEGAL_TASK_NOT_FOUND');
    const attachment = await prepareUploadAttachment(
      parseUploadAssetId(req.body?.uploadAssetId),
      actorFromRequest(req)
    );
    res.json(await service.uploadLegalDecision(taskId, req.user!.userId, attachment));
  } catch (err) {
    handleLegalDecisionError(res, err);
  }
}
export async function finalize(req: Request, res: Response): Promise<void> {
  try {
    const input = parseFinalTeam(req.body);
    res
      .status(201)
      .json(
        await service.finalizeDossierTeam(
          id(req.params.requestId, 'REQUEST_NOT_FOUND'),
          req.user!.userId,
          input
        )
      );
  } catch (err) {
    handleLegalDecisionError(res, err);
  }
}
