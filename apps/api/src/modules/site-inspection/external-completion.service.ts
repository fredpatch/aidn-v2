import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, type DbTx, type DbExecutor } from '../../shared/db/index.js';
import { auditLogs, documentVersions, inspectionExternalTracking, inspectionM6Closures, phaseClosureCircuits, phases, requests, userRoles, users } from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import { lockAssignedDossierTeamMember } from '../dossier-teams/dossier-team-membership.js';
import { isDossierClosed } from '../requests/dossier-open.js';
import { resolveInspectionManagementMode } from './external-tracking.js';
import { notifyExternalM6 } from './external-notifications.js';
import { assertCompletionDate, parseConfirmation, parseRevocation } from './external-completion.policy.js';

const CONFIRMED = 'M6_EXTERNAL_COMPLETION_CONFIRMED';
const REVOKED = 'M6_EXTERNAL_COMPLETION_REVOKED';

export function canConfirmExternalCompletion(active: boolean, roles: readonly string[], assigned: boolean): boolean {
  return active && roles.some(role => role === 'SU' || role === 'dn_supervisor' || (role === 'dn_agent' && assigned));
}

/** Live final-team membership and live roles; the dossier is already locked. */
async function assertAuthority(tx: DbTx, requestId: number, userId: number) {
  const assigned = await lockAssignedDossierTeamMember(tx, requestId, userId);
  const [user] = await tx.select({ active: users.active }).from(users).where(eq(users.id, userId)).for('share');
  // Role replacement updates the user before commit. A plain MVCC read while
  // holding the user lock avoids a cycle with its role deletion locks.
  const roles = await tx.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId));
  if (!canConfirmExternalCompletion(user?.active === true, roles.map(row => row.role), assigned)) {
    throw new Error('EXTERNAL_COMPLETION_FORBIDDEN');
  }
}

/** 04C must use the same request -> phase -> tracking -> circuit order. */
async function lockContext(tx: DbTx, phaseId: number, userId: number) {
  const [located] = await tx.select({ requestId: phases.requestId }).from(phases).where(and(eq(phases.id, phaseId), eq(phases.phaseCode, 'M6')));
  if (!located) throw new Error('PHASE_NOT_FOUND');
  const [request] = await tx.select().from(requests).where(eq(requests.id, located.requestId)).for('share');
  const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId)).for('update');
  if (!phase || !request || phase.phaseCode !== 'M6') throw new Error('PHASE_NOT_FOUND');
  await assertAuthority(tx, request.id, userId);
  if (await resolveInspectionManagementMode(phaseId, tx) !== 'external') throw new Error('EXTERNAL_COMPLETION_MODE_REQUIRED');
  const [tracking] = await tx.select().from(inspectionExternalTracking).where(eq(inspectionExternalTracking.phaseId, phaseId)).for('update');
  if (isDossierClosed(request.status)) throw new Error('DOSSIER_CLOSED');
  if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
  const [m7] = await tx.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, request.id), eq(phases.phaseCode, 'M7')));
  if (m7) throw new Error('EXTERNAL_COMPLETION_M7_EXISTS');
  return { phase, tracking };
}

export async function hasExternalDepositEvidence(tx: DbExecutor, phase: typeof phases.$inferSelect): Promise<boolean> {
  const phaseId = phase.id;
  // Includes cancelled circuits and superseded documents, not just the active circuit.
  const [circuit] = await tx.select({ id: phaseClosureCircuits.id }).from(phaseClosureCircuits).where(eq(phaseClosureCircuits.phaseId, phaseId)).limit(1);
  const [attempt] = await tx.select({ id: inspectionM6Closures.id }).from(inspectionM6Closures).where(eq(inspectionM6Closures.phaseId, phaseId)).limit(1);
  const [document] = await tx.select({ id: documentVersions.id }).from(documentVersions).where(and(eq(documentVersions.ownerType, 'phase_closure_document'), eq(documentVersions.ownerId, phaseId))).limit(1);
  const [depositAudit] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.requestId, phase.requestId), eq(auditLogs.module, 'M6'), inArray(auditLogs.action, ['PHASE_CLOSURE_CREATED', 'INSPECTION_M6_CLOSURE_COURRIER_DEPOSITED']))).limit(1);
  return !!(circuit || attempt || document || depositAudit || phase.closureDocumentUrl);
}

async function assertNoDeposit(tx: DbTx, phase: typeof phases.$inferSelect): Promise<void> {
  if (await hasExternalDepositEvidence(tx, phase)) throw new Error('EXTERNAL_COMPLETION_COURRIER_DEPOSITED');
}

async function latestEvent(tx: DbExecutor, phaseId: number) {
  const [event] = await tx.select().from(auditLogs).where(and(eq(auditLogs.module, 'M6'), eq(auditLogs.entityId, phaseId), inArray(auditLogs.action, [CONFIRMED, REVOKED]))).orderBy(desc(auditLogs.id)).limit(1);
  return event;
}

export async function activeExternalConfirmation(executor: DbExecutor, phaseId: number, requestId: number) {
  const [tracking] = await executor.select().from(inspectionExternalTracking).where(eq(inspectionExternalTracking.phaseId, phaseId));
  const event = await latestEvent(executor, phaseId);
  const details = event?.details as Record<string, unknown> | null;
  if (!tracking?.confirmedAt || !tracking.confirmedByUserId || event?.action !== CONFIRMED || event.requestId !== requestId || event.userId !== tracking.confirmedByUserId ||
    details?.phaseId !== phaseId || details.managementMode !== 'external' || details.confirmedAt !== tracking.confirmedAt.toISOString() ||
    details.externalReference !== tracking.externalReference || details.externalCompletedOn !== tracking.externalCompletedOn || details.confirmationNote !== tracking.confirmationNote) return null;
  return event.id;
}

export async function confirmExternalCompletion(phaseId: number, userId: number, rawInput: unknown) {
  const metadata = parseConfirmation(rawInput);
  return db.transaction(async tx => {
    const { phase, tracking } = await lockContext(tx, phaseId, userId);
    await assertNoDeposit(tx, phase);
    if (tracking.confirmedAt) {
      const event = await latestEvent(tx, phaseId);
      if (event?.action !== CONFIRMED || tracking.confirmedByUserId !== userId || tracking.externalReference !== metadata.externalReference || tracking.externalCompletedOn !== metadata.externalCompletedOn || tracking.confirmationNote !== metadata.confirmationNote) throw new Error('EXTERNAL_COMPLETION_CONFLICT');
      return { phaseId, confirmationId: event.id, confirmedAt: tracking.confirmedAt, confirmedByUserId: userId, ...metadata };
    }
    const confirmedAt = new Date();
    assertCompletionDate(metadata.externalCompletedOn, phase.openedAt, confirmedAt);
    await tx.update(inspectionExternalTracking).set({ ...metadata, confirmedAt, confirmedByUserId: userId }).where(eq(inspectionExternalTracking.phaseId, phaseId));
    await logAudit({ userId, requestId: phase.requestId, entityId: phaseId, module: 'M6', action: CONFIRMED, details: { phaseId, managementMode: 'external', confirmedAt: confirmedAt.toISOString(), ...metadata } }, tx);
    const event = await latestEvent(tx, phaseId);
    if (!event || event.action !== CONFIRMED) throw new Error('EXTERNAL_COMPLETION_CONFLICT');
    // M6-EXT-07A - once per confirmation: the exact replay above returns first.
    await notifyExternalM6(tx, 'confirmed', phase.requestId);
    return { phaseId, confirmationId: event.id, confirmedAt, confirmedByUserId: userId, ...metadata };
  });
}

export async function revokeExternalCompletion(phaseId: number, userId: number, rawInput: unknown) {
  const { reason, expectedConfirmationId } = parseRevocation(rawInput);
  return db.transaction(async tx => {
    const { phase, tracking } = await lockContext(tx, phaseId, userId);
    await assertNoDeposit(tx, phase);
    const event = await latestEvent(tx, phaseId);
    if (!tracking.confirmedAt) {
      const details = event?.details as Record<string, unknown> | null;
      if (event?.action === REVOKED && event.userId === userId && details?.confirmationId === expectedConfirmationId && details.reason === reason) return { phaseId, confirmationId: null, confirmedAt: null };
      throw new Error('EXTERNAL_COMPLETION_NOT_CONFIRMED');
    }
    if (event?.action !== CONFIRMED || event.id !== expectedConfirmationId) throw new Error('EXTERNAL_COMPLETION_STALE');
    await tx.update(inspectionExternalTracking).set({ confirmedAt: null, confirmedByUserId: null, externalReference: null, externalCompletedOn: null, confirmationNote: null }).where(eq(inspectionExternalTracking.phaseId, phaseId));
    await logAudit({ userId, requestId: phase.requestId, entityId: phaseId, module: 'M6', action: REVOKED, details: {
      phaseId, managementMode: 'external', confirmationId: event.id, reason, revokedAt: new Date().toISOString(),
      previous: { confirmedAt: tracking.confirmedAt.toISOString(), confirmedByUserId: tracking.confirmedByUserId, externalReference: tracking.externalReference, externalCompletedOn: tracking.externalCompletedOn, confirmationNote: tracking.confirmationNote },
    } }, tx);
    // M6-EXT-07A - once per revocation: the exact replay above returns first.
    await notifyExternalM6(tx, 'revoked', phase.requestId);
    return { phaseId, confirmationId: null, confirmedAt: null };
  });
}
