import { and, eq } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import type { DbTx } from '../../../shared/db/index.js';
import { inspectionAuditPlans, payments } from '../../../shared/db/schema.js';

/** The existing payment serializes legacy planning with plan transmission.
 * The caller takes this lock BEFORE request/meeting locks. No C2 gate here. */
export async function assertIndependentInspectionSchedule(tx: DbTx, phaseId: number): Promise<void> {
  await assertInternalInspection(tx, phaseId);
  await tx.select({ id: payments.id }).from(payments).where(eq(payments.phaseId, phaseId)).for('update');
  const [plan] = await tx.select({ id: inspectionAuditPlans.id }).from(inspectionAuditPlans)
    .where(and(eq(inspectionAuditPlans.phaseId, phaseId))).limit(1);
  if (plan) throw new Error('AUDIT_PLAN_MANAGED_SCHEDULE');
}
