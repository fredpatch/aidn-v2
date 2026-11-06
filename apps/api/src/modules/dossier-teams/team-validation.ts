import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbTx } from '../../shared/db/index.js';
import { phases, requests, users, userRoles } from '../../shared/db/schema.js';
import { assertDossierOpen } from '../requests/dossier-open.js';

/** Shared lock order for proposal, legal task and finalization commands. */
export async function lockOpenPreliminary(tx: DbTx, requestId: number) {
  const [request] = await tx
    .select({ id: requests.id })
    .from(requests)
    .where(eq(requests.id, requestId))
    .for('update');
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  await assertDossierOpen(tx, requestId);
  const [phase] = await tx
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M3')))
    .for('update');
  if (!phase || phase.status !== 'open') throw new Error('PRELIMINARY_NOT_OPEN');
  return phase;
}

export async function assertEligibleTeamMembers(tx: DbTx, memberIds: number[]) {
  // User share locks protect active status. Role reads stay non-locking to
  // avoid inversion against updateUserRoles (roles first, then user update).
  const candidates = await tx
    .select({ id: users.id, active: users.active })
    .from(users)
    .where(inArray(users.id, memberIds))
    .orderBy(asc(users.id))
    .for('share');
  const roles = await tx
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .where(
      and(
        inArray(userRoles.userId, memberIds),
        inArray(userRoles.role, ['dn_agent', 'dn_supervisor'])
      )
    )
    .orderBy(asc(userRoles.userId), asc(userRoles.id));
  const eligible = new Set(roles.map((r) => r.userId));
  if (
    candidates.length !== memberIds.length ||
    candidates.some((u) => !u.active || !eligible.has(u.id))
  )
    throw new Error('TEAM_MEMBER_INELIGIBLE');
}
