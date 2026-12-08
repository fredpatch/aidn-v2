/** INSPECTION-V2G-G1 - FB-25 Cellule Inspection oversight authority.
 *
 *  Authority is re-read from the database on every oversight path (list,
 *  dossier bundle, file read and grant use): `users.active` plus `user_roles`.
 *  A JWT that still carries `r3_agent` after the role was removed, or after
 *  the account was deactivated, grants nothing. Oversight is read-only: no
 *  mutation policy ever reads it, so it can never become operational
 *  authority or dossier ownership. */
import { and, eq } from 'drizzle-orm';
import { INSPECTION_OVERSIGHT_ROLES } from '@aidn/shared';
import type { DbExecutor } from '../../../shared/db/index.js';
import { phases, userRoles, users } from '../../../shared/db/schema.js';

export interface InspectionOversightReader {
  userId: number;
  active: boolean;
  hasR3Agent: boolean;
  isSU: boolean;
  canViewInspectionOversight: boolean;
}

/** Pure decision over the re-read account facts. */
export function toInspectionOversightReader(userId: number, account: { active: boolean } | null, roles: readonly string[]): InspectionOversightReader {
  const active = account?.active === true;
  const hasR3Agent = roles.includes('r3_agent');
  const isSU = roles.includes('SU');
  return {
    userId,
    active,
    hasR3Agent,
    isSU,
    canViewInspectionOversight: active && roles.some(role => (INSPECTION_OVERSIGHT_ROLES as readonly string[]).includes(role)),
  };
}

export async function loadInspectionOversightReader(executor: DbExecutor, userId: number): Promise<InspectionOversightReader> {
  if (!Number.isSafeInteger(userId) || userId <= 0) return toInspectionOversightReader(userId, null, []);
  const [account] = await executor.select({ active: users.active }).from(users).where(eq(users.id, userId));
  const roles = account
    ? (await executor.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId))).map(row => row.role as string)
    : [];
  return toInspectionOversightReader(userId, account ?? null, roles);
}

/** Dossier-level rule: live oversight authority and an M6 phase on the
 *  request. No team membership, visit assignment or applicant ownership. */
export function canReadManagedInspectionAsOversight(reader: InspectionOversightReader, dossier: { hasM6Phase: boolean }): boolean {
  return reader.canViewInspectionOversight && dossier.hasM6Phase;
}

export async function requestHasM6Phase(executor: DbExecutor, requestId: number): Promise<boolean> {
  const [row] = await executor.select({ id: phases.id }).from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M6'))).limit(1);
  return !!row;
}

export async function assertInspectionOversightReader(executor: DbExecutor, userId: number): Promise<InspectionOversightReader> {
  const reader = await loadInspectionOversightReader(executor, userId);
  if (!reader.canViewInspectionOversight) throw new Error('INSPECTION_OVERSIGHT_FORBIDDEN');
  return reader;
}
