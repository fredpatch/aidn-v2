import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../../../shared/db/index.js';
import { inspectionAuditPlans } from '../../../shared/db/schema.js';

export type InspectionAuditPlan = typeof inspectionAuditPlans.$inferSelect;

export async function loadCurrentAuditPlans(executor: DbExecutor, phaseIds: number[]): Promise<Map<number, InspectionAuditPlan>> {
  const current = new Map<number, InspectionAuditPlan>();
  if (!phaseIds.length) return current;
  const rows = await executor.select().from(inspectionAuditPlans)
    .where(and(inArray(inspectionAuditPlans.phaseId, phaseIds), isNull(inspectionAuditPlans.supersededAt)));
  for (const row of rows) {
    if (current.has(row.phaseId)) throw new Error('AUDIT_PLAN_INTEGRITY_CONFLICT');
    current.set(row.phaseId, row);
  }
  return current;
}

/** Explicit nonsuperseded authority; never choose an older valid/confirmed file. */
export async function loadCurrentAuditPlan(executor: DbExecutor, phaseId: number): Promise<InspectionAuditPlan | null> {
  const row = (await loadCurrentAuditPlans(executor, [phaseId])).get(phaseId);
  if (row) return row;
  const [history] = await executor.select({ id: inspectionAuditPlans.id }).from(inspectionAuditPlans)
    .where(eq(inspectionAuditPlans.phaseId, phaseId)).limit(1);
  if (history) throw new Error('AUDIT_PLAN_INTEGRITY_CONFLICT');
  return null;
}
