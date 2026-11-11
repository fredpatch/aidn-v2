/** Pure authority rules shared by workflow commands, projections and read-only
 * diagnostics. This module must not import the application's DB singleton. */
export interface FormalMeetingAuthorityDecision {
  phaseId: number;
  authoritativeMeetingId: number;
  coveredMeetingIds: number[];
  reason: string;
  recovery: boolean;
}
export const FORMAL_MEETING_AUTHORITY_ACTION = 'FORMAL_MEETING_AUTHORITY_SELECTED';

/** Dates describe appointments, never authority. Ambiguous legacy attempts
 * require a staff decision covering the complete, unchanged history. */
export function resolveFormalMeetingAuthority<T extends { id: number; phaseId: number; meetingType: string; status: string }>(rows: T[], decision?: FormalMeetingAuthorityDecision | null): { meeting: T | null; blockerCode: string | null } {
  const candidates = rows.filter(row => row.status !== 'rescheduled');
  if (candidates.length <= 1) return { meeting: candidates[0] ?? null, blockerCode: null };
  const ids = rows.map(row => row.id).sort((a, b) => a - b);
  const covered = Array.isArray(decision?.coveredMeetingIds) ? [...decision.coveredMeetingIds].sort((a, b) => a - b) : [];
  const selected = candidates.find(row => row.id === decision?.authoritativeMeetingId);
  if (selected && decision?.phaseId === selected.phaseId && ids.length === covered.length && ids.every((id, index) => id === covered[index]) && !candidates.some(row => row.id !== selected.id && row.status === 'scheduled')) {
    return { meeting: selected, blockerCode: null };
  }
  return { meeting: null, blockerCode: 'FORMAL_MEETING_RECOVERY_REQUIRED' };
}
