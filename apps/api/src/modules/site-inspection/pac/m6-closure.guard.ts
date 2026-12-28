import { asc, eq, inArray, sql } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import type { DbTx } from '../../../shared/db/index.js';
import { inspectionFncPacSubmissions, inspectionFncs, inspectionResultPackages, phases, requests } from '../../../shared/db/schema.js';
import { isManagedInspection } from '../execution/execution.service.js';
import { loadM6ClosureWorkflowReadiness } from './pac.readiness.facts.js';
import type { PacReadinessView } from './pac.readiness.policy.js';

/** E3 - managed inspection M6 closes only through the FB-24 signed closure
 *  courrier (F2: m6-closure.service.ts recordManagedM6SignedReturn). No
 *  managed M6 is closed by the generic closure courrier (whatever its PAC
 *  readiness) and a managed M7 opens only from a trusted FB-24 closure.
 *  Truly legacy dossiers (no audit plan, no result
 *  package) keep their historical behavior. */

/** Generic M6 closure courrier: null (continue with the legacy rules) only
 *  for a non-managed dossier. Readiness never authorizes the generic path. */
export function decideGenericM6Closure(facts: { managed: boolean }): string | null {
  return facts.managed ? 'INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED' : null;
}

export interface DeliveryOpeningFacts {
  m6Status: string | null;
  managed: boolean;
  /** F2 - trusted FB-24 provenance (m6-closure.trust.ts hasTrustedManagedM6Closure).
   *  M6.status alone never counts for a managed dossier. */
  trustedManagedClosure: boolean;
}

export function decideDeliveryOpening(facts: DeliveryOpeningFacts): string | null {
  if (facts.m6Status !== 'closed') return 'M6_NOT_CLOSED';
  if (facts.managed && !facts.trustedManagedClosure) return 'INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED';
  return null;
}

/** Locks request (share) -> M6 phase (update) and re-reads managed state in
 *  the caller's transaction. Audit plans and result packages are created
 *  under the same phase lock, so the answer cannot change before commit. */
export async function lockManagedM6Phase(tx: DbTx, phaseId: number): Promise<{ phase: typeof phases.$inferSelect; managed: boolean }> {
  const [context] = await tx.select({ requestId: phases.requestId }).from(phases).where(eq(phases.id, phaseId));
  if (!context) throw new Error('PHASE_NOT_FOUND');
  await tx.select({ id: requests.id }).from(requests).where(eq(requests.id, context.requestId)).for('share');
  const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId)).for('update');
  if (!phase) throw new Error('PHASE_NOT_FOUND');
  return { phase, managed: await isManagedInspection(tx, phaseId) };
}

/** Guard for every generic closure-courrier mutation of an M6 phase. */
export async function assertGenericM6ClosureAllowed(tx: DbTx, phaseId: number): Promise<void> {
  await assertInternalInspection(tx, phaseId);
  const code = decideGenericM6Closure(await lockManagedM6Phase(tx, phaseId));
  if (code) throw new Error(code);
}

/** Transactional readiness for a mutation that depends on it (the future
 *  FB-24 entry): locks request -> M6 phase -> result package -> FNCs -> PAC
 *  submissions (the E1/E2 order) and re-evaluates the authoritative aggregate.
 *  Read paths use the unlocked bundle/queue projection instead. */
export async function lockM6ClosureWorkflowReadiness(tx: DbTx, phaseId: number): Promise<{ phase: typeof phases.$inferSelect; managed: boolean; readiness: PacReadinessView | null }> {
  await assertInternalInspection(tx, phaseId);
  const { phase, managed } = await lockManagedM6Phase(tx, phaseId);
  if (!managed) return { phase, managed, readiness: null };
  const packages = await tx.select({ id: inspectionResultPackages.id }).from(inspectionResultPackages)
    .where(eq(inspectionResultPackages.phaseId, phaseId)).orderBy(asc(inspectionResultPackages.id)).for('share');
  const packageIds = packages.map(row => row.id);
  const fncs = await tx.select({ id: inspectionFncs.id }).from(inspectionFncs)
    .where(packageIds.length ? inArray(inspectionFncs.resultPackageId, packageIds) : sql`false`).orderBy(asc(inspectionFncs.id)).for('share');
  const fncIds = fncs.map(row => row.id);
  await tx.select({ id: inspectionFncPacSubmissions.id }).from(inspectionFncPacSubmissions)
    .where(fncIds.length ? inArray(inspectionFncPacSubmissions.fncId, fncIds) : sql`false`)
    .orderBy(asc(inspectionFncPacSubmissions.fncId), asc(inspectionFncPacSubmissions.id)).for('share');
  return { phase, managed, readiness: await loadM6ClosureWorkflowReadiness(tx, phaseId) };
}
