import { eq } from 'drizzle-orm';
import { db, type DbExecutor } from '../../shared/db/index.js';
import { inspectionExternalTracking, phases } from '../../shared/db/schema.js';

export type InspectionManagementMode = 'internal' | 'external';

/** Mode is immutable after opening; shared callers scope this to M6. */
export async function assertInternalInspection(executor: DbExecutor, phaseId: number): Promise<void> {
  if (await resolveInspectionManagementMode(phaseId, executor) === 'external') throw new Error('EXTERNAL_INSPECTION_MUTATION_FORBIDDEN');
}

export async function resolveInspectionManagementMode(phaseId: number, executor: DbExecutor = db): Promise<InspectionManagementMode> {
  const [row] = await executor.select({ code: phases.phaseCode, trackingId: inspectionExternalTracking.phaseId })
    .from(phases)
    .leftJoin(inspectionExternalTracking, eq(inspectionExternalTracking.phaseId, phases.id))
    .where(eq(phases.id, phaseId));
  if (!row || row.code !== 'M6') throw new Error('PHASE_NOT_FOUND');
  return row.trackingId === null ? 'internal' : 'external';
}
