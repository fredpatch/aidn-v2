import type { DbExecutor } from '../../shared/db/index.js';
import { isAssignedDossierTeamMember } from '../dossier-teams/dossier-team-membership.js';

/** ANO-07 - who may operate a legacy (pre-V2, unmanaged) site visit: record
 *  it held, submit the legacy opinion. The Cellule Inspection (`r3_agent`)
 *  has read-only oversight (FB-25): neither the role nor the historical visit
 *  assignment grants a write on its own. The operational actor is the agent
 *  assigned to the visit who is also a current final dossier-team member, the
 *  same authority as the managed flow; an SU assigned to the visit keeps its
 *  existing right (D14). */
export function canOperateLegacySiteVisit(facts: { assignedToActor: boolean; actorIsSu: boolean; finalTeamMember: boolean }): boolean {
  return facts.assignedToActor && (facts.actorIsSu || facts.finalTeamMember);
}

/** Server re-read of the team fact; `assignedToActor` comes from the visit row. */
export async function isLegacySiteVisitOperator(
  executor: DbExecutor,
  input: { requestId: number; userId: number; assignedAgentId: number | null; roles: readonly string[] }
): Promise<boolean> {
  const assignedToActor = input.assignedAgentId === input.userId;
  const actorIsSu = input.roles.includes('SU');
  if (!assignedToActor) return false;
  if (actorIsSu) return true;
  return canOperateLegacySiteVisit({ assignedToActor, actorIsSu, finalTeamMember: await isAssignedDossierTeamMember(executor, input.requestId, input.userId) });
}
