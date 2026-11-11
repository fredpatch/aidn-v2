import { and, desc, eq } from 'drizzle-orm';
import type { DbExecutor, DbTx } from '../../shared/db/index.js';
import { auditLogs, meetings, phases } from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';

export type FormalMeetingRow = typeof meetings.$inferSelect;
import { FORMAL_MEETING_AUTHORITY_ACTION, resolveFormalMeetingAuthority, type FormalMeetingAuthorityDecision } from './formal-meeting-authority.js';
export { FORMAL_MEETING_AUTHORITY_ACTION, resolveFormalMeetingAuthority, type FormalMeetingAuthorityDecision } from './formal-meeting-authority.js';

export async function loadAuthoritativeFormalMeeting(executor: DbExecutor, phaseId: number) {
  const rows = await executor.select().from(meetings).where(and(eq(meetings.phaseId, phaseId), eq(meetings.meetingType, 'formal')));
  const [audit] = await executor.select({ details: auditLogs.details }).from(auditLogs).where(and(eq(auditLogs.action, FORMAL_MEETING_AUTHORITY_ACTION), eq(auditLogs.entityId, phaseId), eq(auditLogs.module, 'M4'))).orderBy(desc(auditLogs.id)).limit(1);
  return resolveFormalMeetingAuthority(rows, audit?.details as FormalMeetingAuthorityDecision | null);
}

/** Caller holds request -> phase -> meeting locks. */
export async function assertAuthoritativeFormalMeeting(tx: DbTx, meetingId: number): Promise<void> {
  const [row] = await tx.select().from(meetings).where(eq(meetings.id, meetingId));
  if (!row) throw new Error('MEETING_NOT_FOUND');
  const authority = await loadAuthoritativeFormalMeeting(tx, row.phaseId);
  if (authority.blockerCode) throw new Error(authority.blockerCode);
  if (authority.meeting?.id !== meetingId) throw new Error('FORMAL_MEETING_NOT_AUTHORITATIVE');
}

/** Explicit creation/replacement/recovery; never called by reads. */
export async function recordFormalMeetingAuthority(tx: DbTx, phaseId: number, authoritativeMeetingId: number, actorUserId: number, reason: string, recovery = false): Promise<void> {
  const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId));
  if (phase?.phaseCode !== 'M4') return;
  const rows = await tx.select({ id: meetings.id }).from(meetings).where(and(eq(meetings.phaseId, phaseId), eq(meetings.meetingType, 'formal')));
  await logAudit({ userId: actorUserId, requestId: phase.requestId, action: FORMAL_MEETING_AUTHORITY_ACTION, module: 'M4', entityId: phaseId, details: { phaseId, authoritativeMeetingId, coveredMeetingIds: rows.map(row => row.id), reason, recovery } }, tx);
}
