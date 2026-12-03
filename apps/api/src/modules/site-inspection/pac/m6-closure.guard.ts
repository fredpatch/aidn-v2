import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbTx } from '../../../shared/db/index.js';
import { inspectionFncPacSubmissions, inspectionFncs, inspectionResultPackages, phases, requests } from '../../../shared/db/schema.js';
import { isManagedInspection } from '../execution/execution.service.js';
import { loadM6ClosureWorkflowReadiness } from './pac.readiness.facts.js';
import type { PacReadinessView } from './pac.readiness.policy.js';

/** E3 - managed inspection M6 closes only through the FB-24 signed closure
 *  courrier, which is not implemented yet. Until it exists, no managed M6 is
 *  closed by the generic closure courrier (whatever its PAC readiness) and no
 *  managed M7 opens from a closed M6, since no trusted managed closure
 *  provenance exists. Truly legacy dossiers (no audit plan, no result
 *  package) keep their historical behavior. */

/** Generic M6 closure courrier: null (continue with the legacy rules) only
 *  for a non-managed dossier. Readiness never authorizes the generic path. */
export function decideGenericM6Closure(facts: { managed: boolean }): string | null {
  return facts.managed ? 'INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED' : null;
}

export interface DeliveryOpeningFacts {
  m6Status: string | null;
  managed: boolean;
  /** Provenance of a managed M6 closure through FB-24. No such record exists
   *  before FB-24, so this is always false today; M6.status alone never
   *  counts for a managed dossier. */
  trustedManagedClosure: boolean;
}

export function decideDeliveryOpening(facts: DeliveryOpeningFacts): string | null {
  if (facts.m6Status !== 'closed') return 'M6_NOT_CLOSED';
  if (facts.managed && !facts.trustedManagedClosure) return 'INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED';
  return null;
}

/** FB-24 will provide the managed closure record. Never inferred from
 *  phases.status, closed_at or a generic closure circuit. */
export function hasTrustedManagedM6Closure(): boolean {
  return false;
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
  const code = decideGenericM6Closure(await lockManagedM6Phase(tx, phaseId));
  if (code) throw new Error(code);
}

/** Transactional readiness for a mutation that depends on it (the future
 *  FB-24 entry): locks request -> M6 phase -> result package -> FNCs -> PAC
 *  submissions (the E1/E2 order) and re-evaluates the authoritative aggregate.
 *  Read paths use the unlocked bundle/queue projection instead. */
export async function lockM6ClosureWorkflowReadiness(tx: DbTx, phaseId: number): Promise<{ phase: typeof phases.$inferSelect; managed: boolean; readiness: PacReadinessView | null }> {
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
