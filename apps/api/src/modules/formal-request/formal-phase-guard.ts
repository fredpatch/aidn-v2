import { and, eq, inArray } from 'drizzle-orm';
import type { DbTx } from '../../shared/db/index.js';
import { phaseClosureCircuits, phases, requests } from '../../shared/db/schema.js';
import { assertDossierOpen } from '../requests/dossier-open.js';

/** M4 writes and closure share this order: request UPDATE → M4 phase UPDATE
 * → business artifact → asset/version. Always call inside the write transaction.
 * requireOpen=false is reserved for validating an already committed replay or
 * the closure return; new mutations must still refuse a closed phase. */
export async function lockFormalPhase(tx: DbTx, requestId: number, requireOpen = true, allowClosure = false) {
  const [request] = await tx.select({ id: requests.id }).from(requests)
    .where(eq(requests.id, requestId)).for('update');
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  await assertDossierOpen(tx, requestId);
  const [phase] = await tx.select().from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M4'))).for('update');
  if (!phase) throw new Error('PHASE_NOT_FOUND');
  if (requireOpen && phase.status !== 'open') throw new Error('FORMAL_PHASE_NOT_OPEN');
  if (!allowClosure && requireOpen) await assertFormalWorkflowUnfrozen(tx, phase.id);
  return phase;
}

/** Call only while request/phase locks are held. Cancelled attempts are history;
 * the active unsigned attempt freezes all substantive M4 commands. */
export async function assertFormalWorkflowUnfrozen(tx: DbTx, phaseId: number): Promise<void> {
  const [closure] = await tx.select({ id: phaseClosureCircuits.id }).from(phaseClosureCircuits)
    .where(and(eq(phaseClosureCircuits.phaseId, phaseId), inArray(phaseClosureCircuits.status, ['submitted', 'in_signature_circuit'])));
  if (closure) throw new Error('FORMAL_WORKFLOW_FROZEN');
}
