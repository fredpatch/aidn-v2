/** INSPECTION-V2H-H1 - the one lock path of every M7 certificate command.
 *
 *  Order: request -> M7 phase -> certificate, the order of the M6 / FB-24
 *  guards (request, then phase) extended to the certificate. The request is
 *  read FOR SHARE, like the K7 dossier guard, except by the command that
 *  completes the dossier (FOR UPDATE, taken directly: never a share lock
 *  upgraded later). Every command decides from the rows returned here, read
 *  under the locks, never from an earlier read. */
import { and, eq } from 'drizzle-orm';
import type { DbTx } from '../../shared/db/index.js';
import { certificates, phases, requests } from '../../shared/db/schema.js';
import { isDossierClosed } from '../requests/dossier-open.js';

export interface LockedCertificate {
  request: typeof requests.$inferSelect;
  phase: typeof phases.$inferSelect | null;
  certificate: typeof certificates.$inferSelect;
}

export async function lockCertificateForTransition(
  tx: DbTx,
  certificateId: number,
  requestLock: 'share' | 'update' = 'share'
): Promise<LockedCertificate> {
  // request_id never changes: reading it unlocked only finds which rows to lock.
  const [target] = await tx
    .select({ requestId: certificates.requestId })
    .from(certificates)
    .where(eq(certificates.id, certificateId));
  if (!target) throw new Error('CERTIFICATE_NOT_FOUND');
  const [request] = await tx.select().from(requests).where(eq(requests.id, target.requestId)).for(requestLock);
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  const [phase] = await tx
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, target.requestId), eq(phases.phaseCode, 'M7')))
    .for('update');
  const [certificate] = await tx.select().from(certificates).where(eq(certificates.id, certificateId)).for('update');
  if (!certificate) throw new Error('CERTIFICATE_NOT_FOUND');
  return { request, phase: phase ?? null, certificate };
}

/** K7 - closed dossier: read-only, decided on the locked request row. */
export function assertLockedDossierOpen(locked: LockedCertificate): void {
  if (isDossierClosed(locked.request.status)) throw new Error('DOSSIER_CLOSED');
}
