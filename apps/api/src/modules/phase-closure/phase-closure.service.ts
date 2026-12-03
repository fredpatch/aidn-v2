import { and, desc, eq, ne } from 'drizzle-orm';
import type { PhaseClosureState, PhaseClosureStatus, PhaseClosureView } from '@aidn/shared';
import { db, type DbTx } from '../../shared/db/index.js';
import { documentVersions, phaseClosureCircuits, phases } from '../../shared/db/schema.js';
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
 *  Closing a phase never completes the dossier here: M7 / dossier completion
 *  belongs to the Delivery integration. */

type ClosureRow = typeof phaseClosureCircuits.$inferSelect;
type PhaseRow = typeof phases.$inferSelect;

function toPhaseClosureView(row: ClosureRow): PhaseClosureView {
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
async function lockClosureForMutation(tx: DbTx, closureId: number, allowClosed = false): Promise<ClosureRow> {
  const [context] = await tx.select({ requestId: phases.requestId, phaseId: phases.id, phaseCode: phases.phaseCode })
    .from(phaseClosureCircuits).innerJoin(phases, eq(phases.id, phaseClosureCircuits.phaseId))
    .where(eq(phaseClosureCircuits.id, closureId));
  if (!context) throw new Error('PHASE_CLOSURE_NOT_FOUND');
  if (context.phaseCode === 'M4') await lockFormalPhase(tx, context.requestId, !allowClosed, true);
  // E3 - a managed inspection M6 never progresses, closes or replays through a
  // generic courrier, historical circuits included (FB-24 owns managed closure).
  if (context.phaseCode === 'M6') await assertGenericM6ClosureAllowed(tx, context.phaseId);
  return lockClosure(tx, closureId);
}

export async function getPhaseClosure(phaseId: number): Promise<PhaseClosureView | null> {
  return (await getPhaseClosureState(phaseId)).closure;
}

/** WORKFLOW-FOUNDATION-1B - the phase pages' read: the courrier, and while
 *  none exists on an open phase, the readiness policy's answer (the pages
 *  never re-implement it). */
export async function getPhaseClosureState(phaseId: number): Promise<PhaseClosureState> {
  const [phase] = await db.select().from(phases).where(eq(phases.id, phaseId));
  if (!phase) throw new Error('PHASE_NOT_FOUND');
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
    if (context?.phaseCode === 'M6') await assertGenericM6ClosureAllowed(tx, phaseId);
    const phase = await lockPhase(tx, phaseId);
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    const [existing] = await tx.select().from(phaseClosureCircuits).where(and(eq(phaseClosureCircuits.phaseId, phaseId), ne(phaseClosureCircuits.status, 'cancelled')));
    if (existing) {
      if (existing.draftDocumentUrl === attachment.fileUrl) return { closure: existing, attached: false };
      throw new Error(phase.phaseCode === 'M4' ? 'FORMAL_CLOSURE_IN_PROGRESS' : 'PHASE_CLOSURE_ALREADY_EXISTS');
    }
    await assertPhaseReadyForClosure(tx, phase);
    if (phase.phaseCode === 'M4') await assertVerifiedFormalReturn(tx, phase.requestId);
    // Already on this phase's closure owner without a circuit: an old
    // closure file, never the draft of a new courrier.
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') throw new Error('UPLOAD_ASSET_ALREADY_LINKED');

    await trashCurrentVersions(tx, 'phase_closure_document', phaseId);
    await tx.insert(documentVersions).values(versionValues(attachment, 'phase_closure_document', phaseId));
    await linkLockedAsset(tx, attachment.assetId, target);

    const [created] = await tx
      .insert(phaseClosureCircuits)
      .values({ phaseId, requestId: phase.requestId, draftDocumentUrl: attachment.fileUrl, createdBy: actorUserId })
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        action: 'PHASE_CLOSURE_CREATED',
        module: phase.phaseCode,
        entityId: created.id,
        requestId: phase.requestId,
        details: auditDetails(phase),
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
    const closure = await lockClosureForMutation(tx, closureId);
    if (closure.status === 'cancelled') throw new Error('PHASE_CLOSURE_CANCELLED');
    await assertPhaseDossierOpen(tx, closure.phaseId);
    if (closure.status !== 'submitted') throw new Error('INVALID_PHASE_CLOSURE_TRANSITION');
    const [phase] = await tx.select().from(phases).where(eq(phases.id, closure.phaseId));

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
        details: auditDetails(phase),
      },
      tx
    );
    return row;
  });
  return toPhaseClosureView(updated);
}

/** The signed courrier comes back: one transaction records it, closes the
 *  phase (same timestamp, closure_document_url = signed return) and audits
 *  both. Retrying with the same file returns the closed circuit. */
export async function recordPhaseClosureReturn(
  closureId: number,
  actorUserId: number,
  attachment: PreparedAttachment
): Promise<PhaseClosureView> {
  const { closure, attached } = await db.transaction(async (tx) => {
    const locked = await lockClosureForMutation(tx, closureId, true);
    if (locked.status === 'cancelled') throw new Error('PHASE_CLOSURE_CANCELLED');
    await assertPhaseDossierOpen(tx, locked.phaseId);
    const phase = await lockPhase(tx, locked.phaseId);
    if (locked.status === 'signed_returned' && locked.signedDocumentUrl === attachment.fileUrl) {
      return { closure: locked, attached: false };
    }
    if (locked.status !== 'in_signature_circuit') throw new Error('INVALID_PHASE_CLOSURE_TRANSITION');
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    if (phase.phaseCode === 'M4') await assertPhaseReadyForClosure(tx, phase);

    const target = closureTarget(phase.id);
    // Already on this owner: the draft (or an old closure file) sent again
    // as the signed return.
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
    await trashCurrentVersions(tx, 'phase_closure_document', phase.id);
    await tx.insert(documentVersions).values(versionValues(attachment, 'phase_closure_document', phase.id));
    await linkLockedAsset(tx, attachment.assetId, target);

    const now = new Date();
    const [returned] = await tx
      .update(phaseClosureCircuits)
      .set({ status: 'signed_returned', signedAt: now, signedDocumentUrl: attachment.fileUrl, updatedAt: now })
      .where(eq(phaseClosureCircuits.id, closureId))
      .returning();
    await tx
      .update(phases)
      .set({ status: 'closed', closedAt: now, closureDocumentUrl: attachment.fileUrl })
      .where(eq(phases.id, phase.id));

    const details = auditDetails(phase);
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
    const closure = await lockClosureForMutation(tx, closureId, true);
    const phase = await lockPhase(tx, closure.phaseId);
    if (phase.phaseCode !== 'M4') throw new Error('PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED');
    if (closure.status === 'cancelled') return toPhaseClosureView(closure);
    if (closure.status === 'signed_returned' || phase.status !== 'open') throw new Error('PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED');
    const [cancelled] = await tx.update(phaseClosureCircuits).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(phaseClosureCircuits.id, closureId)).returning();
    await logAudit({ userId: actorUserId, action: 'FORMAL_CLOSURE_CANCELLED', module: 'M4', entityId: closureId,
      requestId: phase.requestId, details: { ...auditDetails(phase), reason: trimmed, previousStatus: closure.status } }, tx);
    return toPhaseClosureView(cancelled);
  });
}
