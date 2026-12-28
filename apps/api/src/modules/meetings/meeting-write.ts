/** SESSION1-MEET-1 - transactional building blocks shared by every meeting
 *  write (schedule, reschedule, status, report, negotiation).
 *
 *  M3 locks the dossier and open phase FOR UPDATE, then the meeting, sharing
 *  the order of the proposal/circuit commands. Other phases retain the K7
 *  dossier FOR SHARE guard followed by the meeting FOR UPDATE.
 *  A replacement row is always inserted BEFORE the old one is released, so a
 *  slot conflict rolls the whole transaction back and the original meeting
 *  keeps its slot. */
import { and, eq, gte, lt, ne } from 'drizzle-orm';
import { assertInternalInspection } from '../site-inspection/external-tracking.js';
import type { DbTx } from '../../shared/db/index.js';
import { meetings, phases, requests } from '../../shared/db/schema.js';
import { assertMeetingDossierOpen } from '../requests/dossier-open.js';
import { lockOpenPreliminary } from '../dossier-teams/team-validation.js';
import { lockFormalPhase } from '../formal-request/formal-phase-guard.js';
import { assertAuthoritativeFormalMeeting } from '../formal-request/formal-meeting-policy.js';

export type MeetingRow = typeof meetings.$inferSelect;
export type NewMeetingRow = typeof meetings.$inferInsert;

function isUniqueViolation(error: unknown): boolean {
  const pgCode = (error as { code?: string })?.code;
  const causeCode = (error as { cause?: { code?: string } })?.cause?.code;
  return pgCode === '23505' || causeCode === '23505';
}

export function parseSlot(value: string): Date {
  const slot = new Date(value);
  if (Number.isNaN(slot.getTime())) throw new Error('MEETING_INVALID_DATE');
  return slot;
}

/** K7 guard + row lock. MEETING_NOT_FOUND when the id does not exist. */
export async function lockMeeting(tx: DbTx, meetingId: number): Promise<MeetingRow> {
  const [context]=await tx.select({requestId:phases.requestId,phaseCode:phases.phaseCode}).from(meetings).innerJoin(phases,eq(phases.id,meetings.phaseId)).where(eq(meetings.id,meetingId));
  if(!context)throw new Error('MEETING_NOT_FOUND');
  if (context.phaseCode === 'M3') await lockOpenPreliminary(tx, context.requestId);
  else if (context.phaseCode === 'M4') await lockFormalPhase(tx, context.requestId);
  else await assertMeetingDossierOpen(tx, meetingId);
  const [meeting] = await tx.select().from(meetings).where(eq(meetings.id, meetingId)).for('update');
  if (!meeting) throw new Error('MEETING_NOT_FOUND');
  if (context.phaseCode === 'M6') await assertInternalInspection(tx, meeting.phaseId);
  if (context.phaseCode === 'M4' && meeting.meetingType === 'formal') await assertAuthoritativeFormalMeeting(tx, meetingId);
  return meeting;
}

/** MEETINGS-IDOR - an applicant write on a meeting (SESSION1-MEET-1 commands,
 *  SESSION1-MEET-2 signed report). Ownership (meeting -> phase -> request ->
 *  applicant) is checked first, so another applicant's meeting is a 404
 *  whatever its dossier state; then the usual dossier guard and row lock. */
export async function lockOwnedMeeting(tx: DbTx, meetingId: number, applicantId: number): Promise<MeetingRow> {
  const [owned] = await tx
    .select({ id: meetings.id })
    .from(meetings)
    .innerJoin(phases, eq(phases.id, meetings.phaseId))
    .innerJoin(requests, eq(requests.id, phases.requestId))
    .where(and(eq(meetings.id, meetingId), eq(requests.applicantId, applicantId)));
  if (!owned) throw new Error('MEETING_NOT_FOUND');
  return lockMeeting(tx, meetingId);
}

/** Insert one meeting; the partial unique index (agent, slot) on scheduled
 *  rows becomes MEETING_SLOT_CONFLICT and aborts the caller's transaction. */
export async function insertMeetingRow(tx: DbTx, values: NewMeetingRow): Promise<MeetingRow> {
  try {
    const [meeting] = await tx.insert(meetings).values(values).returning();
    return meeting;
  } catch (error) {
    if (isUniqueViolation(error)) throw new Error('MEETING_SLOT_CONFLICT');
    throw error;
  }
}

/** Audit module of a meeting = its phase (M3, M4 or M6), never hard-coded. */
export async function phaseCodeOf(tx: DbTx, phaseId: number): Promise<string> {
  const [phase] = await tx.select({ phaseCode: phases.phaseCode }).from(phases).where(eq(phases.id, phaseId));
  if (!phase) throw new Error('PHASE_NOT_FOUND');
  return phase.phaseCode;
}

/** Soft overlap (M10): the agent already has another live meeting that day.
 *  Every scheduled row counts, confirmed or not - it holds the agenda. */
export async function hasSameDayMeeting(
  tx: DbTx,
  dnAgentId: number,
  scheduledAt: Date,
  excludeMeetingId?: number
): Promise<boolean> {
  const dayStart = new Date(scheduledAt.getFullYear(), scheduledAt.getMonth(), scheduledAt.getDate());
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const conditions = [
    eq(meetings.dnAgentId, dnAgentId),
    gte(meetings.scheduledAt, dayStart),
    lt(meetings.scheduledAt, dayEnd),
    eq(meetings.status, 'scheduled'),
  ];
  if (excludeMeetingId !== undefined) conditions.push(ne(meetings.id, excludeMeetingId));
  const rows = await tx.select({ id: meetings.id }).from(meetings).where(and(...conditions)).limit(1);
  return rows.length > 0;
}
