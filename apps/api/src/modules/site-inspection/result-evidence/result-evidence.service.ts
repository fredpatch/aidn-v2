import { and, eq, isNull, sql } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import { db, type DbTx } from '../../../shared/db/index.js';
import {
  applicants,
  auditLogs,
  documentVersions,
  inspectionAuditPlans,
  inspectionFncs,
  inspectionResultPackages,
  meetings,
  phases,
  requests,
  uploadAssets,
} from '../../../shared/db/schema.js';
import { logAudit } from '../../auth/auth.service.js';
import { lockAssignedDossierTeamMember } from '../../dossier-teams/dossier-team-membership.js';
import { relocateDossierAssetAfterCommit } from '../../files/relocate-asset.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  prepareUploadAttachment,
  trashCurrentVersionsForBusinessService,
  versionValues,
  type PreparedAttachment,
} from '../../uploads/upload-attachment.js';
import {
  loadInspectionResultFacts,
  toInspectionResultEvidenceView,
  type InspectionResultFacts,
} from './result-evidence.facts.js';
import {
  decideResultEvidenceMutation,
  parseCreateFncInput,
  parseClosurePreparedInput,
  parseClosureSignedInput,
  parseFncDocumentInput,
  parseSupervisionInput,
  parseUpdateFncInput,
  type CreateFncInput,
  type FncDocumentInput,
} from './result-evidence.policy.js';
import type { InspectionResultEvidenceView, ResultEvidenceCommandResult } from './result-evidence.types.js';

const PDF_ONLY = { acceptedMimeTypes: ['application/pdf'] as const };
type Actor = { userId: number };
type ResultOwner =
  | 'inspection_supervision_report'
  | 'inspection_fnc'
  | 'inspection_closure_meeting_cr'
  | 'inspection_closure_meeting_cr_signed';

async function initialPhaseForFnc(fncId: number): Promise<number> {
  const [row] = await db.select({ phaseId: inspectionResultPackages.phaseId }).from(inspectionFncs)
    .innerJoin(inspectionResultPackages, eq(inspectionResultPackages.id, inspectionFncs.resultPackageId))
    .where(eq(inspectionFncs.id, fncId));
  if (!row) throw new Error('INSPECTION_FNC_NOT_FOUND');
  return row.phaseId;
}

async function lockOwnerEvidence(tx: DbTx, ownerType: ResultOwner, ownerId: number) {
  const rows = await tx.select().from(documentVersions).where(and(
    eq(documentVersions.ownerType, ownerType),
    eq(documentVersions.ownerId, ownerId),
  )).orderBy(documentVersions.id).for('update');
  for (const row of rows) {
    await tx.select({ id: uploadAssets.id }).from(uploadAssets)
      .where(eq(uploadAssets.fileUrl, row.fileUrl)).orderBy(uploadAssets.id).for('update');
  }
  return rows;
}

/** Dossier row (share) then phase row (update), in the established lock order. */
async function lockDossierContext(tx: DbTx, phaseId: number) {
  const [context] = await tx.select({ phase: phases, request: requests }).from(phases)
    .innerJoin(requests, eq(requests.id, phases.requestId))
    .where(eq(phases.id, phaseId)).for('share', { of: requests });
  if (!context) throw new Error('RESULT_EVIDENCE_PHASE_NOT_FOUND');
  await tx.select().from(phases).where(eq(phases.id, phaseId)).for('update');
  return context;
}

/** Package (update), then the actor lock (staff membership), then the plan,
 *  visit and package-level evidence rows - the same order for every actor. */
async function lockPackageRows(tx: DbTx, phaseId: number, lockActor: () => Promise<unknown>): Promise<void> {
  const [resultPackage] = await tx.select().from(inspectionResultPackages)
    .where(eq(inspectionResultPackages.phaseId, phaseId)).for('update');
  await lockActor();
  if (resultPackage) {
    await tx.select().from(inspectionAuditPlans).where(eq(inspectionAuditPlans.id, resultPackage.auditPlanId)).for('share');
    await tx.select().from(meetings).where(eq(meetings.id, resultPackage.siteVisitId)).for('share');
    await lockOwnerEvidence(tx, 'inspection_supervision_report', resultPackage.id);
    await lockOwnerEvidence(tx, 'inspection_closure_meeting_cr', resultPackage.id);
    await lockOwnerEvidence(tx, 'inspection_closure_meeting_cr_signed', resultPackage.id);
  }
}

async function lockContext(
  tx: DbTx,
  phaseId: number,
  actor: Actor,
  options: { allowCompletedReplay?: boolean } = {}
): Promise<InspectionResultFacts> {
  const context = await lockDossierContext(tx, phaseId);
  if (context.phase.phaseCode === 'M6') await assertInternalInspection(tx, phaseId);
  await lockPackageRows(tx, phaseId, () => lockAssignedDossierTeamMember(tx, context.request.id, actor.userId));
  const facts = await loadInspectionResultFacts(tx, phaseId, actor);
  if (!facts) throw new Error('RESULT_EVIDENCE_PHASE_NOT_FOUND');
  if (facts.mutationBlocker
    && !(options.allowCompletedReplay && facts.mutationBlocker === 'RESULT_EVIDENCE_PACKAGE_COMPLETED')) {
    throw new Error(facts.mutationBlocker);
  }
  return facts;
}

function assertRevision(facts: InspectionResultFacts, expectedRevision: number): void {
  if (facts.resultPackage?.revision !== expectedRevision) throw new Error('RESULT_EVIDENCE_STALE');
}

async function incrementRevision(tx: DbTx, packageId: number, expectedRevision: number): Promise<number> {
  const [row] = await tx.update(inspectionResultPackages)
    .set({ revision: sql`${inspectionResultPackages.revision} + 1` })
    .where(and(eq(inspectionResultPackages.id, packageId), eq(inspectionResultPackages.revision, expectedRevision)))
    .returning({ revision: inspectionResultPackages.revision });
  if (!row) throw new Error('RESULT_EVIDENCE_STALE');
  return row.revision;
}

async function resultView(tx: DbTx, phaseId: number, actor: Actor): Promise<InspectionResultEvidenceView> {
  const view = toInspectionResultEvidenceView(await loadInspectionResultFacts(tx, phaseId, actor));
  if (!view) throw new Error('RESULT_EVIDENCE_PACKAGE_REQUIRED');
  return view;
}

/** ANO-16 - who caused the completion: a staff member or the applicant whose
 *  signed return was the last missing piece. Never a fabricated user id. */
type CompletionActor = { userId: number } | { applicantId: number };
const STAFF_READER = { userId: 0 } as const; // membership is irrelevant to completeness

async function completePackageIfReady(tx: DbTx, phaseId: number, actor: CompletionActor): Promise<void> {
  const facts = await loadInspectionResultFacts(tx, phaseId, 'userId' in actor ? actor : STAFF_READER);
  const view = toInspectionResultEvidenceView(facts);
  if (!facts?.resultPackage || !view || facts.resultPackage.completedAt !== null || !view.completeness.complete) return;
  const [completed] = await tx.update(inspectionResultPackages)
    .set({ completedAt: sql`CURRENT_TIMESTAMP` })
    .where(and(
      eq(inspectionResultPackages.id, facts.resultPackage.id),
      isNull(inspectionResultPackages.completedAt),
    ))
    .returning({ completedAt: inspectionResultPackages.completedAt });
  if (!completed) return;
  await logAudit({
    ...('userId' in actor ? { userId: actor.userId } : { applicantId: actor.applicantId }),
    requestId: facts.request.id,
    module: 'M6',
    action: 'INSPECTION_RESULT_PACKAGE_COMPLETED',
    entityId: facts.resultPackage.id,
    details: {
      packageId: facts.resultPackage.id,
      revision: facts.resultPackage.revision,
      supervisionDocumentVersionId: view.supervisionReport.documentVersionId,
      closurePreparedVersionId: view.closureMeetingReport.prepared.documentVersionId,
      closureSignedVersionId: view.closureMeetingReport.signed.documentVersionId,
      fncs: view.fncs.map(fnc => ({ id: fnc.id, documentVersionId: fnc.documentVersionId })),
      completedAt: completed.completedAt,
      completedBy: 'userId' in actor ? 'staff' : 'applicant',
    },
  }, tx);
}

async function auditDetails(tx: DbTx, action: string, entityId: number): Promise<Array<Record<string, unknown>>> {
  const rows = await tx.select({ details: auditLogs.details }).from(auditLogs)
    .where(and(eq(auditLogs.action, action), eq(auditLogs.entityId, entityId)));
  return rows.map(row => row.details as Record<string, unknown> | null).filter((value): value is Record<string, unknown> => !!value);
}

function exactCommand(details: Record<string, unknown>, expected: Record<string, unknown>): boolean {
  return Object.entries(expected).every(([key, value]) => details[key] === value);
}

async function currentOwnerDocument(tx: DbTx, ownerType: ResultOwner, ownerId: number) {
  const rows = await tx.select().from(documentVersions)
    .where(and(
      eq(documentVersions.ownerType, ownerType),
      eq(documentVersions.ownerId, ownerId),
      eq(documentVersions.isCurrent, true),
      isNull(documentVersions.trashedAt),
    ));
  if (rows.length !== 1) return null;
  const [asset] = await tx.select().from(uploadAssets).where(eq(uploadAssets.fileUrl, rows[0].fileUrl));
  return { document: rows[0], asset: asset ?? null };
}

async function attachDocument(tx: DbTx, ownerType: ResultOwner, ownerId: number, attachment: PreparedAttachment) {
  const target = { ownerType, ownerId } as const;
  const claim = await claimUploadAsset(tx, attachment, target, PDF_ONLY);
  if (claim !== 'unlinked') throw new Error('RESULT_EVIDENCE_STALE');
  await trashCurrentVersionsForBusinessService(tx, ownerType, ownerId);
  const [document] = await tx.insert(documentVersions).values(versionValues(attachment, ownerType, ownerId)).returning();
  await linkLockedAsset(tx, attachment.assetId, target);
  return document;
}

export async function recordSupervisionReport(phaseId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const input = parseSupervisionInput(rawInput);
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'staff', userId: actor.userId }, PDF_ONLY);
  const command = await db.transaction(async tx => {
    const facts = await lockContext(tx, phaseId, actor);
    const resultPackage = facts.resultPackage!;
    const current = await currentOwnerDocument(tx, 'inspection_supervision_report', resultPackage.id);
    const replayDetails = {
      uploadAssetId: input.uploadAssetId,
      expectedRevision: input.expectedRevision,
      expectedDocumentVersionId: input.expectedDocumentVersionId,
    };
    if (current?.asset?.id === attachment.assetId) {
      const events = [
        ...await auditDetails(tx, 'INSPECTION_SUPERVISION_REPORT_RECORDED', resultPackage.id),
        ...await auditDetails(tx, 'INSPECTION_SUPERVISION_REPORT_REPLACED', resultPackage.id),
      ];
      if (events.some(details => exactCommand(details, replayDetails))) return { view: await resultView(tx, phaseId, actor), changed: false };
      throw new Error('RESULT_EVIDENCE_STALE');
    }
    assertRevision(facts, input.expectedRevision);
    if ((current?.document.id ?? null) !== input.expectedDocumentVersionId) throw new Error('RESULT_EVIDENCE_DOCUMENT_STALE');
    const document = await attachDocument(tx, 'inspection_supervision_report', resultPackage.id, attachment);
    const nextRevision = await incrementRevision(tx, resultPackage.id, input.expectedRevision);
    await logAudit({
      userId: actor.userId,
      requestId: facts.request.id,
      module: 'M6',
      action: current ? 'INSPECTION_SUPERVISION_REPORT_REPLACED' : 'INSPECTION_SUPERVISION_REPORT_RECORDED',
      entityId: resultPackage.id,
      details: { ...replayDetails, packageId: resultPackage.id, documentVersionId: document.id, revision: nextRevision },
    }, tx);
    await completePackageIfReady(tx, phaseId, actor);
    const view = await resultView(tx, phaseId, actor);
    if (!view.supervisionReport.present || view.supervisionReport.documentVersionId !== document.id) throw new Error('RESULT_EVIDENCE_DOCUMENT_INVALID');
    return { view, changed: true };
  });
  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, { ownerType: 'inspection_supervision_report', ownerId: command.view.packageId });
  return { resultEvidence: command.view };
}

function normalizedCreation(input: CreateFncInput) {
  return {
    clientCreationId: input.clientCreationId,
    businessReference: input.businessReference ?? null,
    description: input.description,
    uploadAssetId: input.uploadAssetId ?? null,
  };
}

function creationAuditReplay(input: CreateFncInput) {
  return {
    clientCreationId: input.clientCreationId,
    businessReference: input.businessReference ?? null,
    uploadAssetId: input.uploadAssetId ?? null,
  };
}

export async function createInspectionFnc(phaseId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const input = parseCreateFncInput(rawInput);
  const attachment = input.uploadAssetId === undefined ? null
    : await prepareUploadAttachment(input.uploadAssetId, { kind: 'staff', userId: actor.userId }, PDF_ONLY);
  const command = await db.transaction(async tx => {
    const facts = await lockContext(tx, phaseId, actor);
    const resultPackage = facts.resultPackage!;
    const [existing] = await tx.select().from(inspectionFncs).where(and(
      eq(inspectionFncs.resultPackageId, resultPackage.id),
      eq(inspectionFncs.clientCreationId, input.clientCreationId),
    )).for('update');
    const replay = normalizedCreation(input);
    const replayAudit = creationAuditReplay(input);
    if (existing) {
      const events = await auditDetails(tx, 'INSPECTION_FNC_CREATED', existing.id);
      if (existing.businessReference === replay.businessReference && existing.description === replay.description
        && events.some(details => exactCommand(details, replayAudit))) {
        return { view: await resultView(tx, phaseId, actor), fncId: existing.id, changed: false };
      }
      throw new Error('RESULT_EVIDENCE_CREATION_REPLAY_CONFLICT');
    }
    assertRevision(facts, input.expectedRevision);
    const [fnc] = await tx.insert(inspectionFncs).values({
      resultPackageId: resultPackage.id,
      clientCreationId: input.clientCreationId,
      businessReference: input.businessReference ?? null,
      description: input.description,
      createdByUserId: actor.userId,
    }).returning();
    let documentVersionId: number | null = null;
    if (attachment) {
      const document = await attachDocument(tx, 'inspection_fnc', fnc.id, attachment);
      documentVersionId = document.id;
      await tx.update(inspectionFncs).set({ documentVersionId }).where(eq(inspectionFncs.id, fnc.id));
    }
    const nextRevision = await incrementRevision(tx, resultPackage.id, input.expectedRevision);
    await logAudit({
      userId: actor.userId,
      requestId: facts.request.id,
      module: 'M6',
      action: 'INSPECTION_FNC_CREATED',
      entityId: fnc.id,
      details: { ...replayAudit, fncId: fnc.id, packageId: resultPackage.id, documentVersionId, revision: nextRevision },
    }, tx);
    await completePackageIfReady(tx, phaseId, actor);
    const view = await resultView(tx, phaseId, actor);
    const created = view.fncs.find(row => row.id === fnc.id);
    if (!created || (attachment && !created.hasDocument)) throw new Error('RESULT_EVIDENCE_DOCUMENT_INVALID');
    return { view, fncId: fnc.id, changed: true };
  });
  if (command.changed && attachment) await relocateDossierAssetAfterCommit(attachment.assetId, { ownerType: 'inspection_fnc', ownerId: command.fncId });
  return { resultEvidence: command.view };
}

export async function updateInspectionFnc(fncId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const input = parseUpdateFncInput(rawInput);
  const phaseId = await initialPhaseForFnc(fncId);
  return db.transaction(async tx => {
    const facts = await lockContext(tx, phaseId, actor);
    const [fnc] = await tx.select().from(inspectionFncs).where(eq(inspectionFncs.id, fncId)).for('update');
    if (!fnc || fnc.resultPackageId !== facts.resultPackage!.id) throw new Error('INSPECTION_FNC_NOT_FOUND');
    if (fnc.businessReference === (input.businessReference ?? null) && fnc.description === input.description) {
      const events = await auditDetails(tx, 'INSPECTION_FNC_UPDATED', fnc.id);
      if (events.some(details => exactCommand(details, { expectedRevision: input.expectedRevision, businessReference: input.businessReference ?? null }))) {
        return { resultEvidence: await resultView(tx, phaseId, actor) };
      }
    }
    assertRevision(facts, input.expectedRevision);
    await tx.update(inspectionFncs).set({ businessReference: input.businessReference ?? null, description: input.description }).where(eq(inspectionFncs.id, fnc.id));
    const nextRevision = await incrementRevision(tx, facts.resultPackage!.id, input.expectedRevision);
    await logAudit({
      userId: actor.userId, requestId: facts.request.id, module: 'M6', action: 'INSPECTION_FNC_UPDATED', entityId: fnc.id,
      details: { fncId: fnc.id, packageId: facts.resultPackage!.id, expectedRevision: input.expectedRevision, businessReference: input.businessReference ?? null, revision: nextRevision },
    }, tx);
    await completePackageIfReady(tx, phaseId, actor);
    return { resultEvidence: await resultView(tx, phaseId, actor) };
  });
}

export async function recordInspectionFncDocument(fncId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const input: FncDocumentInput = parseFncDocumentInput(rawInput);
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'staff', userId: actor.userId }, PDF_ONLY);
  const phaseId = await initialPhaseForFnc(fncId);
  const command = await db.transaction(async tx => {
    const facts = await lockContext(tx, phaseId, actor);
    const [fnc] = await tx.select().from(inspectionFncs).where(eq(inspectionFncs.id, fncId)).for('update');
    if (!fnc || fnc.resultPackageId !== facts.resultPackage!.id) throw new Error('INSPECTION_FNC_NOT_FOUND');
    await lockOwnerEvidence(tx, 'inspection_fnc', fnc.id);
    const current = await currentOwnerDocument(tx, 'inspection_fnc', fnc.id);
    const replayDetails = { uploadAssetId: input.uploadAssetId, expectedRevision: input.expectedRevision, expectedDocumentVersionId: input.expectedDocumentVersionId };
    if (current?.asset?.id === attachment.assetId) {
      const events = [
        ...await auditDetails(tx, 'INSPECTION_FNC_DOCUMENT_RECORDED', fnc.id),
        ...await auditDetails(tx, 'INSPECTION_FNC_DOCUMENT_REPLACED', fnc.id),
      ];
      if (events.some(details => exactCommand(details, replayDetails))) return { view: await resultView(tx, phaseId, actor), changed: false };
      throw new Error('RESULT_EVIDENCE_STALE');
    }
    assertRevision(facts, input.expectedRevision);
    if ((current?.document.id ?? null) !== input.expectedDocumentVersionId || fnc.documentVersionId !== input.expectedDocumentVersionId) {
      throw new Error('RESULT_EVIDENCE_DOCUMENT_STALE');
    }
    const document = await attachDocument(tx, 'inspection_fnc', fnc.id, attachment);
    await tx.update(inspectionFncs).set({ documentVersionId: document.id }).where(eq(inspectionFncs.id, fnc.id));
    const nextRevision = await incrementRevision(tx, facts.resultPackage!.id, input.expectedRevision);
    await logAudit({
      userId: actor.userId,
      requestId: facts.request.id,
      module: 'M6',
      action: current ? 'INSPECTION_FNC_DOCUMENT_REPLACED' : 'INSPECTION_FNC_DOCUMENT_RECORDED',
      entityId: fnc.id,
      details: { ...replayDetails, fncId: fnc.id, packageId: facts.resultPackage!.id, documentVersionId: document.id, revision: nextRevision },
    }, tx);
    await completePackageIfReady(tx, phaseId, actor);
    const view = await resultView(tx, phaseId, actor);
    if (view.fncs.find(row => row.id === fnc.id)?.document?.documentVersionId !== document.id) throw new Error('RESULT_EVIDENCE_DOCUMENT_INVALID');
    return { view, changed: true };
  });
  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, { ownerType: 'inspection_fnc', ownerId: fncId });
  return { resultEvidence: command.view };
}

export async function recordClosureMeetingPreparedCr(
  phaseId: number,
  actor: Actor,
  rawInput: unknown
): Promise<ResultEvidenceCommandResult> {
  const input = parseClosurePreparedInput(rawInput);
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'staff', userId: actor.userId }, PDF_ONLY);
  const command = await db.transaction(async tx => {
    const facts = await lockContext(tx, phaseId, actor, { allowCompletedReplay: true });
    const resultPackage = facts.resultPackage!;
    const current = await currentOwnerDocument(tx, 'inspection_closure_meeting_cr', resultPackage.id);
    const replayDetails = {
      uploadAssetId: input.uploadAssetId,
      expectedRevision: input.expectedRevision,
      expectedDocumentVersionId: input.expectedDocumentVersionId,
    };
    if (current?.asset?.id === attachment.assetId
      && resultPackage.closurePreparedDocumentVersionId === current.document.id) {
      const events = await auditDetails(tx, 'INSPECTION_CLOSURE_CR_TRANSMITTED', resultPackage.id);
      if (events.some(details => exactCommand(details, replayDetails))) {
        return { view: await resultView(tx, phaseId, actor), changed: false };
      }
      throw new Error('RESULT_EVIDENCE_STALE');
    }
    if (facts.mutationBlocker) throw new Error(facts.mutationBlocker);
    if (resultPackage.closureSignedDocumentVersionId !== null) throw new Error('RESULT_EVIDENCE_CLOSURE_CR_FROZEN');
    assertRevision(facts, input.expectedRevision);
    if ((current?.document.id ?? null) !== input.expectedDocumentVersionId
      || resultPackage.closurePreparedDocumentVersionId !== input.expectedDocumentVersionId) {
      throw new Error('RESULT_EVIDENCE_DOCUMENT_STALE');
    }
    const document = await attachDocument(tx, 'inspection_closure_meeting_cr', resultPackage.id, attachment);
    await tx.update(inspectionResultPackages)
      .set({ closurePreparedDocumentVersionId: document.id })
      .where(eq(inspectionResultPackages.id, resultPackage.id));
    const nextRevision = await incrementRevision(tx, resultPackage.id, input.expectedRevision);
    await logAudit({
      userId: actor.userId,
      requestId: facts.request.id,
      module: 'M6',
      action: 'INSPECTION_CLOSURE_CR_TRANSMITTED',
      entityId: resultPackage.id,
      details: { ...replayDetails, packageId: resultPackage.id, preparedDocumentVersionId: document.id, revision: nextRevision },
    }, tx);
    await completePackageIfReady(tx, phaseId, actor);
    const view = await resultView(tx, phaseId, actor);
    if (view.closureMeetingReport.prepared.documentVersionId !== document.id
      || !view.closureMeetingReport.prepared.present) throw new Error('RESULT_EVIDENCE_DOCUMENT_INVALID');
    return { view, changed: true };
  });
  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, {
    ownerType: 'inspection_closure_meeting_cr', ownerId: command.view.packageId,
  });
  return { resultEvidence: command.view };
}

/** ANO-16 - what an applicant's signed return tells the portal: never the
 *  internal result-evidence view (team, capabilities, FNC internals). */
export interface ApplicantClosureSignedReturnResult {
  signedReturned: true;
  resultCompleted: boolean;
}

const SIGNED_BY_APPLICANT_ACTION = 'INSPECTION_CLOSURE_CR_SIGNED_RETURNED_BY_APPLICANT';

/** ANO-16 - the dossier owner returns the prepared closure-meeting CR signed.
 *  Same gates as staff result evidence (open dossier, open managed M6, held
 *  visit, coherent package, no M7, package not completed), but ownership of
 *  the dossier replaces final-team membership. The applicant comes from
 *  authentication only; the upload is pinned to the exact prepared version. */
export async function recordApplicantClosureMeetingSignedReturn(
  phaseId: number,
  applicantId: number,
  rawInput: unknown
): Promise<ApplicantClosureSignedReturnResult> {
  const input = parseClosureSignedInput(rawInput);
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'applicant', applicantId }, PDF_ONLY);
  const command = await db.transaction(async tx => {
    const context = await lockDossierContext(tx, phaseId);
    // A foreign dossier is indistinguishable from a missing one.
    if (context.request.applicantId !== applicantId) throw new Error('RESULT_EVIDENCE_PHASE_NOT_FOUND');
    if (context.phase.phaseCode === 'M6') await assertInternalInspection(tx, phaseId);
    await lockPackageRows(tx, phaseId, async () => {
      const [account] = await tx.select().from(applicants).where(eq(applicants.id, applicantId)).for('share');
      if (!account?.active || account.mustChangePassword) throw new Error('RESULT_EVIDENCE_APPLICANT_INACTIVE');
    });
    const facts = await loadInspectionResultFacts(tx, phaseId, STAFF_READER);
    if (!facts) throw new Error('RESULT_EVIDENCE_PHASE_NOT_FOUND');
    const resultPackage = facts.resultPackage;
    const current = resultPackage ? await currentOwnerDocument(tx, 'inspection_closure_meeting_cr_signed', resultPackage.id) : null;
    const replayDetails = { applicantId, uploadAssetId: input.uploadAssetId, expectedPreparedDocumentVersionId: input.expectedPreparedDocumentVersionId };
    if (resultPackage && current?.asset?.id === attachment.assetId
      && resultPackage.closureSignedDocumentVersionId === current.document.id) {
      const events = await auditDetails(tx, SIGNED_BY_APPLICANT_ACTION, resultPackage.id);
      if (events.some(details => exactCommand(details, replayDetails))) {
        return { changed: false, packageId: resultPackage.id, completed: resultPackage.completedAt !== null };
      }
      throw new Error('RESULT_EVIDENCE_CLOSURE_CR_FINAL');
    }
    const blocker = decideResultEvidenceMutation({
      dossierStatus: facts.request.status,
      phaseCode: facts.phase.phaseCode,
      phaseStatus: facts.phase.status,
      hasM7: facts.hasM7,
      managedInspection: !!resultPackage || !!facts.plan,
      packageExists: !!resultPackage,
      packageCoherent: facts.packageCoherent,
      visitStatus: facts.visit?.status,
      member: true, // dossier ownership, checked above, is the applicant's authority
      completedAt: resultPackage?.completedAt ?? null,
    });
    if (blocker) throw new Error(blocker);
    const pkg = resultPackage!;
    if (pkg.closureSignedDocumentVersionId !== null) throw new Error('RESULT_EVIDENCE_CLOSURE_CR_FINAL');
    if (pkg.closurePreparedDocumentVersionId === null) throw new Error('RESULT_EVIDENCE_CLOSURE_PREPARED_REQUIRED');
    if (pkg.closurePreparedDocumentVersionId !== input.expectedPreparedDocumentVersionId) throw new Error('RESULT_EVIDENCE_DOCUMENT_STALE');
    if (!facts.closurePreparedDocument) throw new Error('RESULT_EVIDENCE_DOCUMENT_INVALID');
    if (facts.closurePreparedDocument.assetId === attachment.assetId) throw new Error('RESULT_EVIDENCE_CLOSURE_CR_DISTINCT_REQUIRED');
    const document = await attachDocument(tx, 'inspection_closure_meeting_cr_signed', pkg.id, attachment);
    await tx.update(inspectionResultPackages)
      .set({ closureSignedDocumentVersionId: document.id })
      .where(eq(inspectionResultPackages.id, pkg.id));
    const nextRevision = await incrementRevision(tx, pkg.id, pkg.revision);
    const details = { ...replayDetails, packageId: pkg.id, preparedDocumentVersionId: input.expectedPreparedDocumentVersionId, signedDocumentVersionId: document.id, revision: nextRevision };
    await logAudit({ applicantId, requestId: facts.request.id, module: 'M6', action: SIGNED_BY_APPLICANT_ACTION, entityId: pkg.id, details }, tx);
    await logAudit({ applicantId, requestId: facts.request.id, module: 'M6', action: 'INSPECTION_CLOSURE_CR_FINALIZED', entityId: pkg.id, details }, tx);
    await completePackageIfReady(tx, phaseId, { applicantId });
    const view = await resultView(tx, phaseId, STAFF_READER);
    if (view.closureMeetingReport.signed.documentVersionId !== document.id
      || !view.closureMeetingReport.signed.present) throw new Error('RESULT_EVIDENCE_DOCUMENT_INVALID');
    return { changed: true, packageId: pkg.id, completed: view.completedAt !== null };
  });
  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, {
    ownerType: 'inspection_closure_meeting_cr_signed', ownerId: command.packageId,
  });
  return { signedReturned: true, resultCompleted: command.completed };
}
