import { and, desc, eq, isNull } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import { db } from '../../../shared/db/index.js';
import {
  inspectionFncPacSubmissions,
  inspectionFncs,
  inspectionResultPackages,
  phases,
  requests,
} from '../../../shared/db/schema.js';
import { logAudit } from '../../auth/auth.service.js';
import { lockAssignedDossierTeamMember } from '../../dossier-teams/dossier-team-membership.js';
import { isDossierClosed } from '../../requests/dossier-open.js';
import { loadInspectionResultFacts, toInspectionResultEvidenceView } from '../result-evidence/result-evidence.facts.js';
import type { ResultEvidenceCommandResult } from '../result-evidence/result-evidence.types.js';
import { loadAuthoritativeResultEvidence } from '../m6-closure/m6-closure.facts.js';
import { loadPacViewsByFnc } from './pac.facts.js';
import { decidePacReview, parsePacReviewCommand } from './pac.review.policy.js';

type Actor = { userId: number };

export async function reviewPacSubmission(submissionId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const command = parsePacReviewCommand(rawInput);
  const [located] = await db.select({
    fncId: inspectionFncs.id,
    packageId: inspectionResultPackages.id,
    phaseId: phases.id,
    requestId: requests.id,
  }).from(inspectionFncPacSubmissions)
    .innerJoin(inspectionFncs, eq(inspectionFncs.id, inspectionFncPacSubmissions.fncId))
    .innerJoin(inspectionResultPackages, eq(inspectionResultPackages.id, inspectionFncs.resultPackageId))
    .innerJoin(phases, eq(phases.id, inspectionResultPackages.phaseId))
    .innerJoin(requests, eq(requests.id, phases.requestId))
    .where(eq(inspectionFncPacSubmissions.id, submissionId));
  if (!located) throw new Error('PAC_REVIEW_SUBMISSION_NOT_FOUND');

  return db.transaction(async tx => {
    await assertInternalInspection(tx, located.phaseId);
    const [request] = await tx.select().from(requests).where(eq(requests.id, located.requestId)).for('share');
    const [phase] = await tx.select().from(phases).where(eq(phases.id, located.phaseId)).for('update');
    const [resultPackage] = await tx.select().from(inspectionResultPackages).where(eq(inspectionResultPackages.id, located.packageId)).for('update');
    const member = request ? await lockAssignedDossierTeamMember(tx, request.id, actor.userId) : false;
    const [fnc] = await tx.select().from(inspectionFncs).where(eq(inspectionFncs.id, located.fncId)).for('update');
    const submissions = await tx.select().from(inspectionFncPacSubmissions)
      .where(eq(inspectionFncPacSubmissions.fncId, located.fncId))
      .orderBy(desc(inspectionFncPacSubmissions.revisionNumber), desc(inspectionFncPacSubmissions.id)).for('update');
    if (!request || !phase || !resultPackage || !fnc) throw new Error('PAC_REVIEW_SUBMISSION_NOT_FOUND');

    const facts = await loadInspectionResultFacts(tx, phase.id, actor);
    const baseView = toInspectionResultEvidenceView(facts);
    const target = submissions.find(row => row.id === submissionId) ?? null;
    const current = submissions[0] ?? null;
    const pacs = await loadPacViewsByFnc(tx, [fnc.id], false);
    const targetView = pacs.get(fnc.id)?.submissionHistory.find(row => row.id === submissionId) ?? null;
    const outcome = decidePacReview({
      actorUserId: actor.userId,
      activeFinalTeamMember: member,
      dossierOpen: !isDossierClosed(request.status),
      phaseCode: phase.phaseCode,
      phaseStatus: phase.status,
      hasM7: facts?.hasM7 ?? true,
      resultCompleted: !!resultPackage.completedAt,
      resultIntegrityValid: !!baseView?.completeness.complete,
      targetEvidenceValid: !!targetView?.file,
      targetSubmissionId: target?.id ?? null,
      currentSubmissionId: current?.id ?? null,
      targetReviewDecision: target?.reviewDecision ?? null,
      targetReviewReason: target?.reviewReason ?? null,
      targetReviewedByUserId: target?.reviewedByUserId ?? null,
    }, command);
    if (outcome.kind === 'deny') throw new Error(outcome.code);

    if (outcome.kind === 'apply') {
      const reviewedAt = new Date();
      const [updated] = await tx.update(inspectionFncPacSubmissions).set({
        reviewDecision: command.decision,
        reviewReason: command.reason,
        reviewedByUserId: actor.userId,
        reviewedAt,
      }).where(and(eq(inspectionFncPacSubmissions.id, submissionId), isNull(inspectionFncPacSubmissions.reviewDecision))).returning();
      if (!updated) throw new Error('PAC_REVIEW_ALREADY_REVIEWED');
      await logAudit({
        userId: actor.userId,
        requestId: request.id,
        action: 'INSPECTION_FNC_PAC_REVIEWED',
        module: 'M6',
        entityId: submissionId,
        details: { fncId: fnc.id, submissionId, decision: command.decision, reason: command.reason },
      }, tx);
    }

    return { resultEvidence: await loadAuthoritativeResultEvidence(tx, phase.id, actor) };
  });
}
