import { eq, and, inArray, isNull } from 'drizzle-orm';
import { canApplicantResubmit } from '@aidn/shared';
import { db, type DbTx } from '../../shared/db/index.js';
import {
  phases,
  requests,
  payments,
  formalRequestDocuments,
  documentEvaluations,
  documentVersions,
  uploadAssets,
} from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit } from '../files/relocate-asset.js';
import type { RelocationTarget } from '../files/relocate-asset.js';
import { attachPaymentInvoice, attachPaymentProof } from '../payments/payment-documents.js';
import { SLOT_LABELS } from '../formal-request/formal-request.service.js';
import type {
  PaymentView,
  DocumentEvaluationView,
  DeepEvaluationBundle,
} from './deep-evaluation.types.js';
import { rejectPhasePayment, validatePhasePayment } from '../payments/payment-decisions.js';
import { assertDossierOpen, isDossierClosed } from '../requests/dossier-open.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { closureInProgress } from '../phase-closure/phase-closure.service.js';

function toPaymentView(row: typeof payments.$inferSelect): PaymentView {
  return {
    id: row.id,
    status: row.status,
    invoiceFileUrl: row.invoiceFileUrl,
    invoiceUploadedAt: row.invoiceUploadedAt,
    proofFileUrl: row.proofFileUrl,
    proofUploadedAt: row.proofUploadedAt,
    validatedAt: row.validatedAt,
    rejectionReason: row.rejectionReason,
    rejectionAction: row.rejectionAction,
  };
}

function toEvalView(
  evalRow: typeof documentEvaluations.$inferSelect | null,
  formalDoc: typeof formalRequestDocuments.$inferSelect
): DocumentEvaluationView {
  return {
    id: evalRow?.id ?? 0,
    formalRequestDocumentId: formalDoc.id,
    slot: formalDoc.slot,
    label: SLOT_LABELS[formalDoc.slot] ?? formalDoc.slot,
    currentFileUrl: evalRow?.resubmittedFileUrl ?? formalDoc.fileUrl,
    verdict: evalRow?.verdict ?? null,
    evaluatedAt: evalRow?.evaluatedAt ?? null,
    correctionDeadline: evalRow?.correctionDeadline ?? null,
    resubmittedFileUrl: evalRow?.resubmittedFileUrl ?? null,
    resubmittedAt: evalRow?.resubmittedAt ?? null,
  };
}

// ── Open M5 ───────────────────────────────────────────────────────────────
export async function openDeepEvaluationPhase(
  requestId: number,
  actorUserId: number
): Promise<{ id: number }> {
  // K7 - closed dossier: read-only (requests/dossier-open.ts).
  await assertDossierOpen(db, requestId);
  const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
  if (!request) throw new Error('REQUEST_NOT_FOUND');

  const [m4] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M4')));
  if (!m4 || m4.status !== 'closed') throw new Error('M4_NOT_CLOSED');

  const [existing] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M5')));
  if (existing) throw new Error('PHASE_ALREADY_OPEN');

  const [phase] = await db.insert(phases).values({ requestId, phaseCode: 'M5' }).returning();

  await db.insert(payments).values({ phaseId: phase.id });

  const m4Docs = await db
    .select()
    .from(formalRequestDocuments)
    .where(eq(formalRequestDocuments.phaseId, m4.id));

  if (m4Docs.length > 0) {
    await db
      .insert(documentEvaluations)
      .values(m4Docs.map((doc) => ({ formalRequestDocumentId: doc.id })));
  }

  await logAudit({
    userId: actorUserId,
    action: 'PHASE_OPENED',
    module: 'M5',
    entityId: phase.id,
    details: { requestId, phaseCode: 'M5' },
  });

  return { id: phase.id };
}

// ── Bundle ─────────────────────────────────────────────────────────────────
export async function getBundleForRequest(requestId: number): Promise<DeepEvaluationBundle> {
  const [phase] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M5')));

  if (!phase) {
    return {
      phase: null,
      payment: null,
      evaluations: [],
      completionRate: { total: 0, validated: 0, pending: 0, needsAction: 0 },
    };
  }

  const [payment] = await db.select().from(payments).where(eq(payments.phaseId, phase.id));

  const [m4] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M4')));

  let evaluations: DocumentEvaluationView[] = [];

  if (m4) {
    const m4Docs = await db
      .select()
      .from(formalRequestDocuments)
      .where(eq(formalRequestDocuments.phaseId, m4.id));

    if (m4Docs.length > 0) {
      const docIds = m4Docs.map((d) => d.id);

      const evalRows = await db
        .select()
        .from(documentEvaluations)
        .where(inArray(documentEvaluations.formalRequestDocumentId, docIds));

      const evalsByDocId = new Map(evalRows.map((ev) => [ev.formalRequestDocumentId, ev]));

      evaluations = m4Docs.map((doc) => toEvalView(evalsByDocId.get(doc.id) ?? null, doc));
    }
  }

  const validated = evaluations.filter((e) => e.verdict === 'validated').length;
  const needsAction = evaluations.filter(
    (e) => e.verdict === 'rejected' || e.verdict === 'needs_correction'
  ).length;
  const pending = evaluations.filter((e) => e.verdict === null).length;

  return {
    phase: {
      id: phase.id,
      status: phase.status,
      openedAt: phase.openedAt,
      closedAt: phase.closedAt,
      // WORKFLOW-FOUNDATION-1B - neutral progress for the portal (no circuit detail).
      closureInProgress: await closureInProgress(phase.id),
    },
    payment: payment ? toPaymentView(payment) : null,
    evaluations,
    completionRate: { total: evaluations.length, validated, pending, needsAction },
  };
}

// ── Invoice ────────────────────────────────────────────────────────────────
export async function uploadInvoice(
  phaseId: number,
  attachment: PreparedAttachment,
  actorUserId: number
): Promise<PaymentView> {
  return toPaymentView(await attachPaymentInvoice(phaseId, 'M5', attachment, actorUserId));
}

// ── Proof of payment ───────────────────────────────────────────────────────
export async function uploadPaymentProof(
  phaseId: number,
  requestId: number,
  applicantId: number,
  attachment: PreparedAttachment
): Promise<PaymentView> {
  return toPaymentView(await attachPaymentProof(phaseId, requestId, applicantId, 'M5', attachment));
}

// ── Validate / reject proof ────────────────────────────────────────────────
export async function validatePayment(phaseId: number, actorUserId: number): Promise<PaymentView> {
  // K5 - one transaction, row locked, phase checked to be M5.
  return toPaymentView(await validatePhasePayment({ phaseId, phaseCode: 'M5', actorUserId }));
}

export async function rejectPayment(
  phaseId: number,
  actorUserId: number,
  rejectionAction: 'request_new_proof' | 'reject_dossier',
  rejectionReason: string
): Promise<PaymentView> {
  // K4 - one transaction, row locked, phase checked to be M5.
  const updated = await rejectPhasePayment({ phaseId, phaseCode: 'M5', actorUserId, rejectionAction, rejectionReason });
  return toPaymentView(updated);
}

// ── Document evaluation ────────────────────────────────────────────────────
export async function setVerdict(
  evaluationId: number,
  verdict: 'validated' | 'rejected' | 'needs_correction',
  actorUserId: number,
  correctionDays?: number
): Promise<DocumentEvaluationView> {
  return db.transaction(async (tx) => {
    const { evalRow, formalDoc } = await lockEvaluationContext(tx, evaluationId);
    // All verdicts review a submitted document; missing slots remain pending.
    await assertCurrentSupportingEvidence(tx, formalDoc, evalRow);
    let correctionDeadline: Date | null = null;
    if (verdict !== 'validated' && correctionDays) {
      correctionDeadline = new Date();
      correctionDeadline.setDate(correctionDeadline.getDate() + correctionDays);
    }
    const [updated] = await tx.update(documentEvaluations).set({
      verdict, evaluatedBy: actorUserId, evaluatedAt: new Date(), correctionDeadline,
    }).where(eq(documentEvaluations.id, evaluationId)).returning();
    await logAudit({ userId: actorUserId, action: 'DOCUMENT_VERDICT_SET', module: 'M5',
      entityId: evaluationId, details: { verdict, slot: formalDoc.slot } }, tx);
    return toEvalView(updated, formalDoc);
  });
}

async function evaluationContext(evaluationId: number, executor: Pick<DbTx, 'select'> = db) {
  const [context] = await executor.select({ requestId: requests.id, applicantId: requests.applicantId,
    m4Id: phases.id, documentId: formalRequestDocuments.id })
    .from(documentEvaluations)
    .innerJoin(formalRequestDocuments, eq(formalRequestDocuments.id, documentEvaluations.formalRequestDocumentId))
    .innerJoin(phases, eq(phases.id, formalRequestDocuments.phaseId))
    .innerJoin(requests, eq(requests.id, phases.requestId))
    .where(and(eq(documentEvaluations.id, evaluationId), eq(phases.phaseCode, 'M4')));
  return context;
}

export async function assertApplicantEvaluationOwnership(evaluationId: number, applicantId: number): Promise<void> {
  const context = await evaluationContext(evaluationId);
  if (!context || context.applicantId !== applicantId) throw new Error('EVALUATION_NOT_FOUND');
}

/** Ownership precedes state. Lock order: request -> M4 -> M5 -> slot -> evaluation -> asset. */
async function lockEvaluationContext(tx: DbTx, evaluationId: number, applicantId?: number) {
  const context = await evaluationContext(evaluationId, tx);
  if (!context || (applicantId !== undefined && context.applicantId !== applicantId)) throw new Error('EVALUATION_NOT_FOUND');
  const [request] = await tx.select().from(requests).where(eq(requests.id, context.requestId)).for('update');
  if (!request || (applicantId !== undefined && request.applicantId !== applicantId)) throw new Error('EVALUATION_NOT_FOUND');
  if (isDossierClosed(request.status)) throw new Error('DOSSIER_CLOSED');
  const [m4] = await tx.select().from(phases).where(eq(phases.id, context.m4Id)).for('update');
  if (m4.status !== 'closed') throw new Error('M4_NOT_CLOSED');
  const [m5] = await tx.select().from(phases).where(and(eq(phases.requestId, context.requestId), eq(phases.phaseCode, 'M5'))).for('update');
  if (!m5 || m5.status !== 'open') throw new Error('M5_NOT_OPEN');
  const [formalDoc] = await tx.select().from(formalRequestDocuments).where(eq(formalRequestDocuments.id, context.documentId)).for('update');
  const [evalRow] = await tx.select().from(documentEvaluations).where(eq(documentEvaluations.id, evaluationId)).for('update');
  if (!formalDoc || !evalRow || evalRow.formalRequestDocumentId !== formalDoc.id) throw new Error('EVALUATION_NOT_FOUND');
  return { formalDoc, evalRow, requestId: request.id };
}

async function assertCurrentSupportingEvidence(tx: DbTx, doc: typeof formalRequestDocuments.$inferSelect, evaluation: typeof documentEvaluations.$inferSelect) {
  const expectedUrl = evaluation.resubmittedFileUrl ?? doc.fileUrl;
  if (doc.status !== 'submitted' || !expectedUrl) throw new Error('M5_SUPPORTING_EVIDENCE_REQUIRED');
  const current = await tx.select().from(documentVersions).where(and(
    eq(documentVersions.ownerType, 'formal_request_document'), eq(documentVersions.ownerId, doc.id),
    eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt),
  ));
  if (current.length !== 1 || current[0].fileUrl !== expectedUrl) throw new Error('M5_SUPPORTING_EVIDENCE_REQUIRED');
  const assets = await tx.select().from(uploadAssets).where(and(
    eq(uploadAssets.fileUrl, expectedUrl), eq(uploadAssets.linkedOwnerType, 'formal_request_document'),
    eq(uploadAssets.linkedOwnerId, doc.id), isNull(uploadAssets.orphanedAt),
  )).for('update');
  if (assets.length !== 1 || !storedFileExistsIn(UPLOADS_ROOT, assets[0].storageKey)) throw new Error('M5_SUPPORTING_EVIDENCE_REQUIRED');
}

/** First submission through M5, without reopening M4. Slot URL/date preserve
 * the first submission; a single current document version owns corrections. */
export async function submitMissingDocument(evaluationId: number, applicantId: number, attachment: PreparedAttachment): Promise<DocumentEvaluationView> {
  return attachEvaluationDocument(evaluationId, applicantId, attachment, true);
}

export async function resubmitDocument(evaluationId: number, applicantId: number, attachment: PreparedAttachment): Promise<DocumentEvaluationView> {
  return attachEvaluationDocument(evaluationId, applicantId, attachment, false);
}

async function attachEvaluationDocument(evaluationId: number, applicantId: number, attachment: PreparedAttachment, firstSubmission: boolean): Promise<DocumentEvaluationView> {
  let target: RelocationTarget | undefined;
  const { updated, formalDoc } = await db.transaction(async (tx) => {
    const context = await lockEvaluationContext(tx, evaluationId, applicantId);
    const { evalRow } = context;
    let { formalDoc } = context;
    if (attachment.actor.kind !== 'applicant' || attachment.actor.applicantId !== applicantId) throw new Error('UPLOAD_ASSET_NOT_OWNED');
    target = { ownerType: 'formal_request_document', ownerId: formalDoc.id };
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') {
      if ((evalRow.resubmittedFileUrl ?? formalDoc.fileUrl) !== attachment.fileUrl) throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
      return { updated: evalRow, formalDoc };
    }
    if (firstSubmission) {
      if (formalDoc.status !== 'missing' || formalDoc.fileUrl || evalRow.resubmittedFileUrl) throw new Error('SUPPORTING_DOCUMENT_ALREADY_SUBMITTED');
    } else if (formalDoc.status !== 'submitted' || !formalDoc.fileUrl || !canApplicantResubmit(evalRow)) {
      throw new Error('RESUBMISSION_NOT_ALLOWED');
    }
    const [asset] = await tx.select().from(uploadAssets).where(eq(uploadAssets.id, attachment.assetId));
    if (!asset || !storedFileExistsIn(UPLOADS_ROOT, asset.storageKey)) throw new Error('UPLOAD_FILE_MISSING');
    await trashCurrentVersions(tx, 'formal_request_document', formalDoc.id);
    await tx.insert(documentVersions).values(versionValues(attachment, 'formal_request_document', formalDoc.id));
    await linkLockedAsset(tx, attachment.assetId, target);
    const now = new Date();
    if (firstSubmission) {
      [formalDoc] = await tx.update(formalRequestDocuments).set({ status: 'submitted', fileUrl: attachment.fileUrl, submittedAt: now }).where(eq(formalRequestDocuments.id, formalDoc.id)).returning();
    }
    const [updated] = await tx.update(documentEvaluations).set({
      ...(firstSubmission ? {} : { resubmittedFileUrl: attachment.fileUrl, resubmittedAt: now }),
      verdict: null, evaluatedBy: null, evaluatedAt: null, correctionDeadline: null,
    }).where(eq(documentEvaluations.id, evaluationId)).returning();
    await logAudit({ action: firstSubmission ? 'FORMAL_DOCUMENT_SUBMITTED' : 'DOCUMENT_RESUBMITTED', module: 'M5',
      applicantId, requestId: context.requestId,
      entityId: firstSubmission ? formalDoc.id : evaluationId,
      details: { slot: formalDoc.slot, formalRequestDocumentId: formalDoc.id, firstSubmission } }, tx);
    return { updated, formalDoc };
  });
  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return toEvalView(updated, formalDoc);
}
