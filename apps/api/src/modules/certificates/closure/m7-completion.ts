/** ANO-09 - the one place M7 closes and the dossier completes.
 *
 *  M7 ends when both halves of its end are done: the certificate physically
 *  handed over (collected) and the closure courrier's DG-signed return
 *  recorded. In the validated order the signed return comes last, so it
 *  completes M7 (phase-closure recordPhaseClosureReturn). The handover only
 *  completes M7 for a legacy dossier whose courrier was already signed
 *  before the handover (the former H2B order), never on its own.
 *
 *  The caller holds the request FOR UPDATE, then the M7 phase FOR UPDATE (the
 *  H1 / H2B order), and writes this in the transaction that records the
 *  second half. Phase closed, request completed and both audits share one
 *  timestamp; any failure rolls all of it back. */
import { and, eq, notInArray } from 'drizzle-orm';
import type { DbTx } from '../../../shared/db/index.js';
import { phases, requests } from '../../../shared/db/schema.js';
import { logAudit } from '../../auth/auth.service.js';

export interface M7CompletionInput {
  phaseId: number;
  requestId: number;
  actorUserId: number;
  /** The DG-signed closure courrier, kept as the phase's closure document. */
  closureDocumentUrl: string | null;
  closureId: number;
  trigger: 'closure_signed_return' | 'handover_after_signed_closure';
  now?: Date;
}

export async function completeM7(tx: DbTx, input: M7CompletionInput): Promise<void> {
  const now = input.now ?? new Date();
  const [closed] = await tx
    .update(phases)
    .set({ status: 'closed', closedAt: now, closureDocumentUrl: input.closureDocumentUrl })
    .where(and(eq(phases.id, input.phaseId), eq(phases.phaseCode, 'M7'), eq(phases.status, 'open')))
    .returning({ id: phases.id });
  if (!closed) throw new Error('PHASE_ALREADY_CLOSED');
  const [completed] = await tx
    .update(requests)
    .set({ status: 'completed', updatedAt: now })
    .where(and(eq(requests.id, input.requestId), notInArray(requests.status, ['completed', 'cancelled', 'rejected'])))
    .returning({ id: requests.id });
  if (!completed) throw new Error('DOSSIER_CLOSED');

  await logAudit(
    {
      userId: input.actorUserId,
      action: 'PHASE_CLOSED',
      module: 'M7',
      entityId: input.phaseId,
      requestId: input.requestId,
      details: { phaseId: input.phaseId, phaseCode: 'M7', requestId: input.requestId, closureId: input.closureId, trigger: input.trigger },
    },
    tx
  );
  await logAudit(
    {
      userId: input.actorUserId,
      action: 'REQUEST_COMPLETED',
      module: 'M7',
      entityId: input.requestId,
      requestId: input.requestId,
      details: { trigger: input.trigger },
    },
    tx
  );
}
