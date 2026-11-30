import { and, asc, eq } from 'drizzle-orm';
import { db, type DbExecutor } from '../../../shared/db/index.js';
import { dossierTeamMembers, dossierTeams, users } from '../../../shared/db/schema.js';

/** Final persisted dossier team is the sole candidate source; roles/proposals are not membership. */
export async function loadPrimaryReferenceCandidates(requestId: number, executor: DbExecutor = db) {
  return executor.select({ id: users.id, fullName: users.fullName, employeeCode: users.employeeCode })
    .from(dossierTeams).innerJoin(dossierTeamMembers, eq(dossierTeamMembers.teamId, dossierTeams.id))
    .innerJoin(users, eq(users.id, dossierTeamMembers.userId))
    .where(and(eq(dossierTeams.requestId, requestId), eq(users.active, true)))
    .orderBy(asc(users.fullName), asc(users.id));
}
