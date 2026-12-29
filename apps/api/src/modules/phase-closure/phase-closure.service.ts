import { and, desc, eq, ne } from 'drizzle-orm';
import type { PhaseClosureState, PhaseClosureStatus, PhaseClosureView } from '@aidn/shared';
import { db, type DbTx } from '../../shared/db/index.js';
import { documentVersions, phaseClosureCircuits, phases, requests } from '../../shared/db/schema.js';
import { assertValidM7ClosurePdf, isCurrentValidM7ClosureDocument } from '../certificates/closure/m7-closure.trust.js';
import { completeM7 } from '../certificates/closure/m7-completion.js';

/** INSPECTION-V2H-H2B - the M7 courriers are PDFs only. */
const PDF_ONLY = { acceptedMimeTypes: ['application/pdf'] as const };
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../files/relocate-asset.js';
import { assertPhaseDossierOpen } from '../requests/dossier-open.js';
import { assertPhaseReadyForClosure, phaseClosureReadiness } from './phase-closure.policy.js';
import { lockFormalPhase } from '../formal-request/formal-phase-guard.js';
import { assertVerifiedFormalReturn } from '../formal-request/formal-letter-evidence.js';
import { resolveInspectionManagementMode } from '../site-inspection/external-tracking.js';
import { notifyExternalM6 } from '../site-inspection/external-notifications.js';
import { EXTERNAL_DEPOSIT_ROLES, EXTERNAL_DELIVERY_ROLES, EXTERNAL_SIGNATURE_ROLES, hasExternalRole, loadExternalReader, lockExternalClosure, assertExternalAttempt, assertExternalDraft, assertExternalClosurePdf, hasTrustedExternalClosure } from '../site-inspection/external-closure.policy.js';
import { assertGenericM6ClosureAllowed } from '../site-inspection/pac/m6-closure.guard.js';

/** WORKFLOW-FOUNDATION-1A - the one workflow that closes a phase: the
 *  closure courrier is deposited (business readiness checked), goes into the
 *  DG signature circuit, and its signed return closes the phase in the same
 *  transaction. phases.status stays open/closed; the courrier's progress
 *  lives in phase_closure_circuits. Both documents are versions of the
 *  phase_closure_document owner (id = phase id): the draft goes to the trash
 *  (history, never deleted) when the signed return becomes current, and
 *  phases.closure_document_url keeps pointing at the signed return.
 *
 *  Closing a phase never completes the dossier, except M7 (ANO-09): its
 *  signed return, recorded once the certificate is handed over, closes M7
 *  and completes the dossier (certificates/closure/m7-completion.ts). */

type ClosureRow = typeof phaseClosureCircuits.$inferSelect;
type PhaseRow = typeof phases.$inferSelect;

export function toPhaseClosureView(row: ClosureRow): PhaseClosureView {
  return {
    id: row.id,
    phaseId: row.phaseId,
    requestId: row.requestId,
    status: row.status as PhaseClosureStatus,
    draftDocumentUrl: row.draftDocumentUrl,
    signedDocumentUrl: row.signedDocumentUrl,
    submittedAt: row.submittedAt.toISOString(),
    signatureSentAt: row.signatureSentAt?.toISOString() ?? null,
    signedAt: row.signedAt?.toISOString() ?? null,
  };
}

const closureTarget = (phaseId: number): RelocationTarget => ({ ownerType: 'phase_closure_document', ownerId: phaseId });

const auditDetails = (phase: PhaseRow) => ({ phaseId: phase.id, phaseCode: phase.phaseCode, requestId: phase.requestId });

async function lockPhase(tx: DbTx, phaseId: number): Promise<PhaseRow> {
  const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId)).for('update');
  if (!phase) throw new Error('PHASE_NOT_FOUND');
  return phase;
}

async function lockClosure(tx: DbTx, closureId: number): Promise<ClosureRow> {
  const [closure] = await tx.select().from(phaseClosureCircuits).where(eq(phaseClosureCircuits.id, closureId)).for('update');
  if (!closure) throw new Error('PHASE_CLOSURE_NOT_FOUND');
  return closure;
}

/** M4 closure follows the same request → phase → artifact order as uploads
 * and meetings. Other phases retain their established locking behavior. */
async function lockClosureForMutation(
  tx: DbTx,
  closureId: number,
  actorUserId: number,
  roles: string[],
  allowClosed = false,
  m7RequestLock: 'share' | 'update' = 'share'
): Promise<{ closure: ClosureRow; confirmationId: number | null }> {
  const [context] = await tx.select({ requestId: phases.requestId, phaseId: phases.id, phaseCode: phases.phaseCode })
    .from(phaseClosureCircuits).innerJoin(phases, eq(phases.id, phaseClosureCircuits.phaseId))
    .where(eq(phaseClosureCircuits.id, closureId));
  if (!context) throw new Error('PHASE_CLOSURE_NOT_FOUND');
  if (context.phaseCode === 'M4') await lockFormalPhase(tx, context.requestId, !allowClosed, true);
  // E3 - a managed inspection M6 never progresses, closes or replays through a
  // generic courrier, historical circuits included (FB-24 owns managed closure).
  let confirmationId: number | null = null;
  if (context.phaseCode === 'M6') {
    if (await resolveInspectionManagementMode(context.phaseId, tx) === 'external') {
      await assertPhaseDossierOpen(tx, context.phaseId);
      const phase = await lockPhase(tx, context.phaseId);
      confirmationId = await lockExternalClosure(tx, phase, actorUserId, roles, allowClosed);
    } else await assertGenericM6ClosureAllowed(tx, context.phaseId);
  }
  // INSPECTION-V2H-H2B - M7 takes the H1 / H2A order: request (share), then
  // the M7 phase (update), then the circuit. Every certificate and deliverable
  // command holds the same M7 lock, so readiness read here cannot move.
  // ANO-09 - the signed return completes the dossier: it takes the request
  // FOR UPDATE directly (never a share lock upgraded later).
  if (context.phaseCode === 'M7') await lockM7ForClosure(tx, context.requestId, context.phaseId, m7RequestLock);
  return { closure: await lockClosure(tx, closureId), confirmationId };
}

async function lockM7ForClosure(tx: DbTx, requestId: number, phaseId: number, requestLock: 'share' | 'update'): Promise<PhaseRow> {
  await tx.select({ id: requests.id }).from(requests).where(eq(requests.id, requestId)).for(requestLock);
  return lockPhase(tx, phaseId);
}

/** M7: the circuit's current courrier (draft, then signed return) is still
 *  the phase's current closure document and an intact PDF. */
async function assertM7ClosureDocument(tx: DbTx, phaseId: number, fileUrl: string | null): Promise<void> {
  if (!(await isCurrentValidM7ClosureDocument(tx, phaseId, fileUrl))) throw new Error('M7_CLOSURE_FILE_INVALID');
}

export async function getPhaseClosure(phaseId: number): Promise<PhaseClosureView | null> {
  return (await getPhaseClosureState(phaseId)).closure;
}

/** WORKFLOW-FOUNDATION-1B - the phase pages' read: the courrier, and while
 *  none exists on an open phase, the readiness policy's answer (the pages
 *  never re-implement it). */
export async function getPhaseClosureState(phaseId: number, viewerId?: number): Promise<PhaseClosureState> {
  const [phase] = await db.select().from(phases).where(eq(phases.id, phaseId));
  if (!phase) throw new Error('PHASE_NOT_FOUND');
  if (viewerId !== undefined && phase.phaseCode === 'M6' && await resolveInspectionManagementMode(phase.id, db) === 'external') {
    const reader = await loadExternalReader(db, viewerId);
    if (!hasExternalRole(reader.active, reader.roles, [...EXTERNAL_DELIVERY_ROLES, ...EXTERNAL_SIGNATURE_ROLES])) throw new Error('EXTERNAL_CLOSURE_FORBIDDEN');
  }
  const circuits = await db.select().from(phaseClosureCircuits).where(eq(phaseClosureCircuits.phaseId, phaseId)).orderBy(desc(phaseClosureCircuits.id));
  const closure = circuits.find((row) => row.status !== 'cancelled');
  const open = phase.status === 'open';
  return {
    phaseId,
    phaseStatus: open ? 'open' : 'closed',
    closure: closure ? toPhaseClosureView(closure) : null,
    history: circuits.filter((row) => row.status === 'cancelled').map(toPhaseClosureView),
    readiness: open && !closure ? await phaseClosureReadiness(db, phase) : null,
  };
}

/** An open phase's courrier is on its way: deposited or in the DG circuit. */
export function isClosureInProgress(closure: Pick<PhaseClosureView, 'status'> | null | undefined): boolean {
  return closure?.status === 'submitted' || closure?.status === 'in_signature_circuit';
}

/** The same, for one phase (the phase bundles' neutral progress flag). */
export async function closureInProgress(phaseId: number): Promise<boolean> {
  const [row] = await db
    .select({ status: phaseClosureCircuits.status })
    .from(phaseClosureCircuits)
    .where(and(eq(phaseClosureCircuits.phaseId, phaseId), ne(phaseClosureCircuits.status, 'cancelled')));
  return isClosureInProgress(row);
}

/** DN deposits the closure courrier of a business-ready open phase. The
 *  phase stays open. Retrying with the same file returns the same circuit. */
export async function startPhaseClosure(
  phaseId: number,
  actorUserId: number,
  attachment: PreparedAttachment
): Promise<PhaseClosureView> {
  const target = closureTarget(phaseId);
  const { closure, attached } = await db.transaction(async (tx) => {
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    const [context] = await tx.select().from(phases).where(eq(phases.id, phaseId));
    if (context?.phaseCode === 'M4') await lockFormalPhase(tx, context.requestId, true, true);
    else await assertPhaseDossierOpen(tx, phaseId);
    // E3 - before any circuit replay: a managed M6 waits for FB-24.
    const phase = await lockPhase(tx, phaseId);
    let confirmationId: number | null = null;
    if (phase.phaseCode === 'M6') {
      if (await resolveInspectionManagementMode(phaseId, tx) === 'external') {
        confirmationId = await lockExternalClosure(tx, phase, actorUserId, EXTERNAL_DEPOSIT_ROLES);
      } else await assertGenericM6ClosureAllowed(tx, phaseId);
    }
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    const [existing] = await tx.select().from(phaseClosureCircuits).where(and(eq(phaseClosureCircuits.phaseId, phaseId), ne(phaseClosureCircuits.status, 'cancelled'))).for('update');
    if (existing) {
      if (existing.draftDocumentUrl === attachment.fileUrl) {
        if (confirmationId) {
          await assertExternalClosurePdf(tx, attachment, actorUserId);
          await assertExternalDraft(tx, phase, existing, confirmationId);
        }
        return { closure: existing, attached: false };
      }
      throw new Error(phase.phaseCode === 'M4' ? 'FORMAL_CLOSURE_IN_PROGRESS' : 'PHASE_CLOSURE_ALREADY_EXISTS');
    }
    await assertPhaseReadyForClosure(tx, phase);
    if (phase.phaseCode === 'M4') await assertVerifiedFormalReturn(tx, phase.requestId);
    // INSPECTION-V2H-H2B - the M7 courrier (DN-signed, prepared outside AIDN)
    // must be a real PDF; checked on the writing path only (after K7, the
    // phase state and the replay), so precedence and replays are unchanged.
    const isM7 = phase.phaseCode === 'M7';
    if (isM7) await assertValidM7ClosurePdf(tx, attachment.assetId);
    if (confirmationId) await assertExternalClosurePdf(tx, attachment, actorUserId);
    // Already on this phase's closure owner without a circuit: an old
    // closure file, never the draft of a new courrier.
    if ((await claimUploadAsset(tx, attachment, target, isM7 || confirmationId ? PDF_ONLY : {})) === 'attached_here') throw new Error('UPLOAD_ASSET_ALREADY_LINKED');

    await trashCurrentVersions(tx, 'phase_closure_document', phaseId);
    const [draft] = await tx.insert(documentVersions).values(versionValues(attachment, 'phase_closure_document', phaseId)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    const [created] = await tx
      .insert(phaseClosureCircuits)
      .values({ phaseId, requestId: phase.requestId, draftDocumentUrl: attachment.fileUrl, createdBy: actorUserId, ...(confirmationId ? { submittedAt: new Date() } : {}) })
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        action: 'PHASE_CLOSURE_CREATED',
        module: phase.phaseCode,
        entityId: created.id,
        requestId: phase.requestId,
        details: { ...auditDetails(phase), ...(confirmationId ? { confirmationId, closureId: created.id, draftDocumentVersionId: draft.id, draftDocumentUrl: attachment.fileUrl, submittedAt: created.submittedAt.toISOString() } : {}) },
      },
      tx
    );
    return { closure: created, attached: true };
  });

  if (attached) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return toPhaseClosureView(closure);
}

/** The courrier leaves for the DG signature circuit: submitted ->
 *  in_signature_circuit. The phase stays open. */
export async function markPhaseClosureInCircuit(closureId: number, actorUserId: number): Promise<PhaseClosureView> {
  const updated = await db.transaction(async (tx) => {
    const { closure, confirmationId } = await lockClosureForMutation(tx, closureId, actorUserId, EXTERNAL_SIGNATURE_ROLES);
    if (closure.status === 'cancelled') throw new Error('PHASE_CLOSURE_CANCELLED');
    await assertPhaseDossierOpen(tx, closure.phaseId);
    const [phase] = await tx.select().from(phases).where(eq(phases.id, closure.phaseId));
    // INSPECTION-V2H-H2B - M7: an exact replay writes nothing; the send
    // rechecks the M7 phase, H2A readiness and the deposited courrier itself.
    if (phase.phaseCode === 'M7') {
      if (closure.status === 'in_signature_circuit') return closure;
      if (closure.status !== 'submitted') throw new Error('INVALID_PHASE_CLOSURE_TRANSITION');
      if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
      await assertPhaseReadyForClosure(tx, phase);
      await assertM7ClosureDocument(tx, phase.id, closure.draftDocumentUrl);
    }
    if (closure.status !== 'submitted') throw new Error('INVALID_PHASE_CLOSURE_TRANSITION');

    const draftDocumentVersionId = confirmationId ? await assertExternalDraft(tx, phase, closure, confirmationId) : null;
    const now = new Date();
    const [row] = await tx
      .update(phaseClosureCircuits)
      .set({ status: 'in_signature_circuit', signatureSentAt: now, updatedAt: now })
      .where(eq(phaseClosureCircuits.id, closureId))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        action: 'PHASE_CLOSURE_SENT_TO_DG',
        module: phase.phaseCode,
        entityId: closureId,
        requestId: phase.requestId,
        details: { ...auditDetails(phase), ...(confirmationId ? { confirmationId, closureId, draftDocumentVersionId, signatureSentAt: now.toISOString() } : {}) },
      },
      tx
    );
    return row;
  });
  return toPhaseClosureView(updated);
}

/** The signed courrier comes back: one transaction records it, closes the
 *  phase (same timestamp, closure_document_url = signed return) and audits
 *  both. Retrying with the same file returns the closed circuit.
 *
 *  ANO-09 - M7: the courrier can only reach its signed return once the
 *  certificate is handed over (readiness rechecked here). The return then
 *  closes M7 and completes the dossier in this transaction (PHASE_CLOSURE_
 *  RETURNED, PHASE_CLOSED, REQUEST_COMPLETED). An exact replay writes
 *  nothing, even once the dossier is completed. */
export async function recordPhaseClosureReturn(
  closureId: number,
  actorUserId: number,
  attachment: PreparedAttachment
): Promise<PhaseClosureView> {
  const { closure, attached } = await db.transaction(async (tx) => {
    const { closure: locked, confirmationId } = await lockClosureForMutation(tx, closureId, actorUserId, EXTERNAL_SIGNATURE_ROLES, true, 'update');
    if (locked.status === 'cancelled') throw new Error('PHASE_CLOSURE_CANCELLED');
    const exactReplay = locked.status === 'signed_returned' && locked.signedDocumentUrl === attachment.fileUrl;
    // ANO-09 - the M7 return completes the dossier: its replay is answered
    // before the closed-dossier guard, under the same locks.
    const [m7Context] = await tx.select({ phaseCode: phases.phaseCode }).from(phases).where(eq(phases.id, locked.phaseId));
    if (exactReplay && m7Context?.phaseCode === 'M7') return { closure: locked, attached: false };
    await assertPhaseDossierOpen(tx, locked.phaseId);
    const phase = await lockPhase(tx, locked.phaseId);
    if (exactReplay) {
      if (confirmationId) {
        await assertExternalClosurePdf(tx, attachment, actorUserId);
        if (!(await hasTrustedExternalClosure(tx, phase))) throw new Error('EXTERNAL_CLOSURE_PROVENANCE_INVALID');
      }
      return { closure: locked, attached: false };
    }
    if (locked.status !== 'in_signature_circuit') throw new Error('INVALID_PHASE_CLOSURE_TRANSITION');
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    if (phase.phaseCode === 'M4') await assertPhaseReadyForClosure(tx, phase);
    if (phase.phaseCode === 'M7') {
      // Readiness holds through the signed return; afterwards the signed
      // courrier is the authoritative evidence.
      await assertPhaseReadyForClosure(tx, phase);
      await assertM7ClosureDocument(tx, phase.id, locked.draftDocumentUrl);
      // The DG-signed return is a real PDF too (writing path only, after the replay).
      await assertValidM7ClosurePdf(tx, attachment.assetId);
    }

    const draftDocumentVersionId = confirmationId ? await assertExternalDraft(tx, phase, locked, confirmationId) : null;
    if (confirmationId) await assertExternalClosurePdf(tx, attachment, actorUserId);
    const target = closureTarget(phase.id);
    // Already on this owner: the draft (or an old closure file) sent again
    // as the signed return.
    if ((await claimUploadAsset(tx, attachment, target, phase.phaseCode === 'M7' || confirmationId ? PDF_ONLY : {})) === 'attached_here') throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
    await trashCurrentVersions(tx, 'phase_closure_document', phase.id);
    const [signed] = await tx.insert(documentVersions).values(versionValues(attachment, 'phase_closure_document', phase.id)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    const now = new Date();
    const [returned] = await tx
      .update(phaseClosureCircuits)
      .set({ status: 'signed_returned', signedAt: now, signedDocumentUrl: attachment.fileUrl, updatedAt: now })
      .where(eq(phaseClosureCircuits.id, closureId))
      .returning();
    const details = { ...auditDetails(phase), ...(confirmationId ? { confirmationId, closureId, draftDocumentVersionId, signedDocumentVersionId: signed.id, signedDocumentUrl: attachment.fileUrl, closedAt: now.toISOString() } : {}) };
    if (phase.phaseCode === 'M7') {
      // Handover recorded (readiness above): the signed return ends M7.
      await logAudit(
        { userId: actorUserId, action: 'PHASE_CLOSURE_RETURNED', module: 'M7', entityId: closureId, requestId: phase.requestId, details },
        tx
      );
      await completeM7(tx, {
        phaseId: phase.id,
        requestId: phase.requestId,
        actorUserId,
        closureDocumentUrl: attachment.fileUrl,
        closureId,
        trigger: 'closure_signed_return',
        now,
      });
      return { closure: returned, attached: true };
    }
    const [closedPhase] = await tx
      .update(phases)
      .set({ status: 'closed', closedAt: now, closureDocumentUrl: attachment.fileUrl })
      .where(eq(phases.id, phase.id)).returning();

    await logAudit(
      {
        userId: actorUserId,
        action: 'PHASE_CLOSURE_RETURNED',
        module: phase.phaseCode,
        entityId: closureId,
        requestId: phase.requestId,
        details,
      },
      tx
    );
    await logAudit(
      {
        userId: actorUserId,
        action: 'PHASE_CLOSED',
        module: phase.phaseCode,
        entityId: phase.id,
        requestId: phase.requestId,
        details: { ...details, closureId },
      },
      tx
    );
    if (confirmationId && !(await hasTrustedExternalClosure(tx, closedPhase))) throw new Error('EXTERNAL_CLOSURE_PROVENANCE_INVALID');
    // M6-EXT-07A - official external M6 closure, once: the exact replay returns
    // above. Deposit, DG transmission and the return itself notify nothing
    // (generic courrier steps, handled from the Courriers inbox).
    if (confirmationId) await notifyExternalM6(tx, 'closed', phase.requestId);
    return { closure: returned, attached: true };
  });

  if (attached) await relocateDossierAssetAfterCommit(attachment.assetId, closureTarget(closure.phaseId));
  return toPhaseClosureView(closure);
}

/** Explicit M4 recovery: preserve all dates and evidence; the cancellation
 * reason/actor live in the dedicated audit. Only an unsigned attempt can end. */
export async function cancelPhaseClosure(closureId: number, actorUserId: number, reason: string): Promise<PhaseClosureView> {
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (!trimmed) throw new Error('PHASE_CLOSURE_CANCEL_REASON_REQUIRED');
  return db.transaction(async (tx) => {
    const { closure, confirmationId } = await lockClosureForMutation(tx, closureId, actorUserId, EXTERNAL_DEPOSIT_ROLES, true);
    const phase = await lockPhase(tx, closure.phaseId);
    // INSPECTION-V2H-H2B - M7 unsigned attempts may be cancelled too (M7 stays
    // open; finalized letters stay frozen). A signed return is irreversible.
    if (phase.phaseCode !== 'M4' && phase.phaseCode !== 'M7' && !confirmationId) throw new Error('PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED');
    if (closure.status === 'cancelled') return toPhaseClosureView(closure);
    if (closure.status === 'signed_returned' || phase.status !== 'open') throw new Error('PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED');
    if (phase.phaseCode === 'M7') await assertPhaseDossierOpen(tx, phase.id);
    const draftDocumentVersionId = confirmationId ? await assertExternalAttempt(tx, phase, closure, confirmationId) : null;
    const [cancelled] = await tx.update(phaseClosureCircuits).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(phaseClosureCircuits.id, closureId)).returning();
    await logAudit({ userId: actorUserId, action: phase.phaseCode === 'M4' ? 'FORMAL_CLOSURE_CANCELLED' : 'PHASE_CLOSURE_CANCELLED', module: phase.phaseCode, entityId: closureId,
      requestId: phase.requestId, details: { ...auditDetails(phase), reason: trimmed, previousStatus: closure.status, ...(confirmationId ? { confirmationId, closureId, draftDocumentVersionId } : {}) } }, tx);
    return toPhaseClosureView(cancelled);
  });
}
