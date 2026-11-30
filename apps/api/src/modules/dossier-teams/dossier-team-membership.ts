import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor, DbTx } from '../../shared/db/index.js';
import { dossierTeams, dossierTeamMembers, users } from '../../shared/db/schema.js';

/** Final persisted membership and active account only; independent of M3 and roles. */
export async function loadAssignedDossierTeamRequestIds(executor: DbExecutor, requestIds: number[], userId: number): Promise<Set<number>> {
  if (!requestIds.length) return new Set();
  const rows = await executor.select({ requestId: dossierTeams.requestId }).from(dossierTeams)
    .innerJoin(dossierTeamMembers, eq(dossierTeamMembers.teamId, dossierTeams.id))
    .innerJoin(users, eq(users.id, dossierTeamMembers.userId))
    .where(and(inArray(dossierTeams.requestId, requestIds), eq(users.id, userId), eq(users.active, true)));
  return new Set(rows.map(row => row.requestId));
}
export async function isAssignedDossierTeamMember(executor: DbExecutor, requestId: number, userId: number): Promise<boolean> {
  return (await loadAssignedDossierTeamRequestIds(executor, [requestId], userId)).has(requestId);
}
/** Request share lock must already be held; M3 finalization takes its update lock. */
export async function lockAssignedDossierTeamMember(tx: DbTx, requestId: number, userId: number): Promise<boolean> {
  const teams = await tx.select().from(dossierTeams).where(eq(dossierTeams.requestId, requestId)).orderBy(dossierTeams.id).for('share');
  if (!teams.length) return false;
  await tx.select().from(dossierTeamMembers).where(inArray(dossierTeamMembers.teamId, teams.map(team => team.id))).orderBy(dossierTeamMembers.id).for('share');
  await tx.select().from(users).where(eq(users.id, userId)).for('share');
  return isAssignedDossierTeamMember(tx, requestId, userId);
}
