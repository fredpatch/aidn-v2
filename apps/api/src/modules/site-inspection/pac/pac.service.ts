import { and, desc, eq, sql } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import { db, type DbTx } from '../../../shared/db/index.js';
import { applicants, documentVersions, inspectionFncPacSubmissions, inspectionFncs, inspectionResultPackages, phases, requests, uploadAssets } from '../../../shared/db/schema.js';
import { logAudit } from '../../auth/auth.service.js';
import { relocateDossierAssetAfterCommit } from '../../files/relocate-asset.js';
import { claimUploadAsset, linkLockedAsset, prepareUploadAttachment, versionValues } from '../../uploads/upload-attachment.js';
import { loadInspectionResultFacts, toInspectionResultEvidenceView } from '../result-evidence/result-evidence.facts.js';
import type { InspectionFncPacView } from '../result-evidence/result-evidence.types.js';
import { loadPacViewsByFnc } from './pac.facts.js';
import { parsePacSubmissionInput } from './pac.policy.js';
import { isDossierClosed } from '../../requests/dossier-open.js';

const PDF_ONLY = { acceptedMimeTypes: ['application/pdf'] as const };

async function pacView(tx: DbTx, fncId: number, canSubmit = true): Promise<InspectionFncPacView> {
  const view = (await loadPacViewsByFnc(tx, [fncId], canSubmit)).get(fncId);
  if (!view) throw new Error('INSPECTION_FNC_NOT_FOUND');
  return view;
}

export async function submitInspectionFncPac(fncId: number, applicantId: number, rawInput: unknown): Promise<{ pac: InspectionFncPacView }> {
  const input = parsePacSubmissionInput(rawInput);
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'applicant', applicantId }, PDF_ONLY);
  const command = await db.transaction(async tx => {
    const [located] = await tx.select({ phaseId: inspectionResultPackages.phaseId, packageId: inspectionResultPackages.id, requestId: phases.requestId })
      .from(inspectionFncs).innerJoin(inspectionResultPackages, eq(inspectionResultPackages.id, inspectionFncs.resultPackageId))
      .innerJoin(phases, eq(phases.id, inspectionResultPackages.phaseId)).where(eq(inspectionFncs.id, fncId));
    if (!located) throw new Error('INSPECTION_FNC_NOT_FOUND');
    const [request] = await tx.select().from(requests).where(eq(requests.id, located.requestId)).for('share');
    if (!request || request.applicantId !== applicantId) throw new Error('INSPECTION_FNC_NOT_FOUND');
    await assertInternalInspection(tx, located.phaseId);
    if (isDossierClosed(request.status)) throw new Error('DOSSIER_CLOSED');
    const [account] = await tx.select().from(applicants).where(eq(applicants.id, applicantId)).for('share');
    if (!account?.active || account.mustChangePassword) throw new Error('PAC_APPLICANT_INACTIVE');
    const [phase] = await tx.select().from(phases).where(eq(phases.id, located.phaseId)).for('update');
    const [resultPackage] = await tx.select().from(inspectionResultPackages).where(eq(inspectionResultPackages.id, located.packageId)).for('update');
    const [fnc] = await tx.select().from(inspectionFncs).where(eq(inspectionFncs.id, fncId)).for('update');
    if (!phase || !resultPackage || !fnc || fnc.resultPackageId !== resultPackage.id) throw new Error('INSPECTION_FNC_NOT_FOUND');
    const submissions = await tx.select().from(inspectionFncPacSubmissions).where(eq(inspectionFncPacSubmissions.fncId, fncId))
      .orderBy(desc(inspectionFncPacSubmissions.revisionNumber), desc(inspectionFncPacSubmissions.id)).for('update');
    const replay = submissions.find(row => row.clientSubmissionId === input.clientSubmissionId);
    if (replay) {
      const [binding] = await tx.select({ assetId: uploadAssets.id }).from(documentVersions).innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
        .where(and(eq(documentVersions.id, replay.documentVersionId), eq(uploadAssets.linkedOwnerType, 'inspection_fnc_pac'), eq(uploadAssets.linkedOwnerId, replay.id)));
      if (binding?.assetId !== attachment.assetId) throw new Error('PAC_SUBMISSION_REPLAY_CONFLICT');
      return { view: await pacView(tx, fncId), submissionId: replay.id, changed: false };
    }
    const facts = await loadInspectionResultFacts(tx, phase.id, { userId: 0 });
    const result = toInspectionResultEvidenceView(facts);
    if (phase.phaseCode !== 'M6' || phase.status !== 'open') throw new Error('PAC_PHASE_NOT_OPEN');
    if (facts?.hasM7) throw new Error('PAC_M7_EXISTS');
    if (!resultPackage.completedAt || !result?.completedAt) throw new Error('PAC_RESULT_NOT_COMPLETED');
    if (!result.completeness.complete) throw new Error('PAC_RESULT_INTEGRITY_BROKEN');
    const latest = submissions[0] ?? null;
    if ((latest?.id ?? null) !== input.expectedCurrentSubmissionId) throw new Error('PAC_SUBMISSION_STALE');
    if (latest && latest.reviewDecision !== 'revision_requested') throw new Error(latest.reviewDecision === 'accepted' ? 'PAC_ALREADY_ACCEPTED' : 'PAC_AWAITING_REVIEW');
    const sequenceRows = await tx.execute<{ id: number }>(sql`select nextval(pg_get_serial_sequence('inspection_fnc_pac_submissions','id'))::int as id`);
    const submissionId = sequenceRows.rows[0].id;
    const target = { ownerType: 'inspection_fnc_pac' as const, ownerId: submissionId };
    const claim = await claimUploadAsset(tx, attachment, target, PDF_ONLY);
    if (claim !== 'unlinked') throw new Error('PAC_SUBMISSION_REPLAY_CONFLICT');
    const [document] = await tx.insert(documentVersions).values(versionValues(attachment, target.ownerType, target.ownerId)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);
    const revisionNumber = (latest?.revisionNumber ?? 0) + 1;
    const [submission] = await tx.insert(inspectionFncPacSubmissions).values({ id: submissionId, fncId, revisionNumber, clientSubmissionId: input.clientSubmissionId, documentVersionId: document.id, submittedByApplicantId: applicantId }).returning();
    const view = await pacView(tx, fncId);
    if (view.currentSubmission?.id !== submission.id || view.integrityBlocker) throw new Error('PAC_DOCUMENT_INVALID');
    await logAudit({ applicantId, requestId: request.id, action: 'INSPECTION_FNC_PAC_SUBMITTED', module: 'M6', entityId: submission.id,
      details: { fncId, submissionId: submission.id, revisionNumber, submittedAt: submission.submittedAt } }, tx);
    return { view, submissionId: submission.id, changed: true };
  });
  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, { ownerType: 'inspection_fnc_pac', ownerId: command.submissionId });
  return { pac: command.view };
}
