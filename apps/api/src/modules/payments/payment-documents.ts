/** STORAGE-0B - invoice (S5) and proof of payment (applicant) attachment,
 *  shared by the M5 / M6 / M7 payment steps, which were three identical
 *  copies. Each runs in one transaction: payment row locked, then the upload
 *  asset, then version + payment update + link + audit. */
import { eq } from 'drizzle-orm';
import { canApplicantUploadProof } from '@aidn/shared';
import { db, type DbTx } from '../../shared/db/index.js';
import { documentVersions, payments, phases, requests } from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../files/relocate-asset.js';
import { assertDossierOpen } from '../requests/dossier-open.js';
import { assertInspectionFirstInvoice } from '../site-inspection/audit-plan/audit-plan.invoice.js';
import { assertInternalInspection } from '../site-inspection/external-tracking.js';

export type PaymentPhaseCode = 'M5' | 'M6' | 'M7';
type PaymentRow = typeof payments.$inferSelect;

/** The payment of a phase of the expected kind, locked. An endpoint of one
 *  module cannot reach another module's payment. */
export async function lockPhasePayment(
  tx: DbTx,
  phaseId: number,
  phaseCode: PaymentPhaseCode
): Promise<{ payment: PaymentRow; requestId: number }> {
  const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId));
  if (!phase || phase.phaseCode !== phaseCode) throw new Error('PAYMENT_NOT_FOUND');
  if (phaseCode === 'M6') await assertInternalInspection(tx, phaseId);
  const [payment] = await tx.select().from(payments).where(eq(payments.phaseId, phaseId)).for('update');
  if (!payment) throw new Error('PAYMENT_NOT_FOUND');
  return { payment, requestId: phase.requestId };
}

/** INVOICE-REUPLOAD-STATUS - a validated or rejected payment's invoice is
 *  immutable: rejected before any asset/version/business mutation (not even
 *  the upload-asset lock), so a 409 here leaves the DB, upload_assets link
 *  and audit log completely untouched. Every other status allows
 *  replacement; the only status-sensitive behavior left is whether a
 *  not-yet-validated proof survives the replacement (it never does, since
 *  the system has no way to tell a cosmetic PDF fix from a materially
 *  different invoice - see payment-documents.ts's design note). */
export async function attachPaymentInvoice(
  phaseId: number,
  phaseCode: PaymentPhaseCode,
  attachment: PreparedAttachment,
  actorUserId: number
): Promise<PaymentRow> {
  let target: RelocationTarget | undefined;
  const result = await db.transaction(async (tx) => {
    const { payment, requestId } = await lockPhasePayment(tx, phaseId, phaseCode);
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    await assertDossierOpen(tx, requestId);
    if (payment.status === 'validated') throw new Error('PAYMENT_ALREADY_VALIDATED');
    if (payment.status === 'rejected') throw new Error('PAYMENT_REJECTED_IMMUTABLE');
    const inspectionDecision = phaseCode === 'M6' ? await assertInspectionFirstInvoice(tx, phaseId, payment) : null;

    target = { ownerType: 'payment_invoice', ownerId: payment.id };
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') return payment;

    const previousStatus = payment.status;
    const replacedExistingInvoice = previousStatus !== 'awaiting_invoice';
    const invalidatedExistingProof = previousStatus === 'pending_validation';

    // VERSION-CURRENT-DISCIPLINE - a re-uploaded invoice must supersede the
    // previous one, never coexist as a second current row.
    await trashCurrentVersions(tx, 'payment_invoice', payment.id);
    await tx.insert(documentVersions).values(versionValues(attachment, 'payment_invoice', payment.id));
    await linkLockedAsset(tx, attachment.assetId, target);

    // A proof submitted against the invoice being replaced can no longer be
    // trusted to match it (the system has no structured way to tell a
    // cosmetic correction from a materially different invoice) - it is
    // trashed, never deleted, and the applicant must resubmit.
    if (invalidatedExistingProof) {
      await trashCurrentVersions(tx, 'payment_proof', payment.id);
    }

    const [updated] = await tx
      .update(payments)
      .set({
        invoiceFileUrl: attachment.fileUrl,
        invoiceUploadedAt: new Date(),
        status: 'awaiting_proof',
        ...(invalidatedExistingProof ? { proofFileUrl: null, proofUploadedAt: null } : {}),
      })
      .where(eq(payments.id, payment.id))
      .returning();

    await logAudit(
      {
        userId: actorUserId,
        action: 'INVOICE_UPLOADED',
        module: phaseCode,
        entityId: payment.id,
        details: { replacedExistingInvoice, previousStatus, invalidatedExistingProof,
          ...(inspectionDecision ? { planId: inspectionDecision.planId, versionNumber: inspectionDecision.versionNumber,
            documentVersionId: inspectionDecision.documentVersionId, respondedAt: inspectionDecision.respondedAt?.toISOString() } : {}) },
      },
      tx
    );
    return updated;
  });

  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return result;
}

/** The phase must belong to the request in the URL, and that request to the
 *  applicant (D6) - otherwise "not found", never someone else's payment. */
export async function attachPaymentProof(
  phaseId: number,
  requestId: number,
  applicantId: number,
  phaseCode: PaymentPhaseCode,
  attachment: PreparedAttachment
): Promise<PaymentRow> {
  let target: RelocationTarget | undefined;
  const result = await db.transaction(async (tx) => {
    if (phaseCode === 'M6') {
      const [owned] = await tx.select({ requestId: phases.requestId, applicantId: requests.applicantId })
        .from(phases).innerJoin(requests, eq(requests.id, phases.requestId)).where(eq(phases.id, phaseId));
      if (!owned || owned.requestId !== requestId || owned.applicantId !== applicantId) throw new Error('PAYMENT_NOT_FOUND');
    }
    const { payment, requestId: phaseRequestId } = await lockPhasePayment(tx, phaseId, phaseCode);
    const [request] = await tx.select().from(requests).where(eq(requests.id, phaseRequestId));
    if (phaseRequestId !== requestId || !request || request.applicantId !== applicantId) {
      throw new Error('PAYMENT_NOT_FOUND');
    }
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    await assertDossierOpen(tx, requestId);

    target = { ownerType: 'payment_proof', ownerId: payment.id };
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') return payment;
    if (!canApplicantUploadProof(payment)) {
      throw new Error(payment.invoiceFileUrl ? 'PAYMENT_ALREADY_VALIDATED' : 'INVOICE_NOT_UPLOADED');
    }

    // VERSION-CURRENT-DISCIPLINE - a re-uploaded proof must supersede the
    // previous one, never coexist as a second current row.
    await trashCurrentVersions(tx, 'payment_proof', payment.id);
    await tx.insert(documentVersions).values(versionValues(attachment, 'payment_proof', payment.id));
    await linkLockedAsset(tx, attachment.assetId, target);

    const [updated] = await tx
      .update(payments)
      .set({ proofFileUrl: attachment.fileUrl, proofUploadedAt: new Date(), status: 'pending_validation' })
      .where(eq(payments.id, payment.id))
      .returning();

    await logAudit({ action: 'PAYMENT_PROOF_UPLOADED', module: phaseCode, entityId: payment.id }, tx);
    return updated;
  });

  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return result;
}
