import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFormalMeetingAuthority, type FormalMeetingRow } from './formal-meeting-policy.js';

const row = (id: number, status: FormalMeetingRow['status']): FormalMeetingRow => ({ id, phaseId: 1, status, meetingType: 'formal' }) as FormalMeetingRow;
describe('formal meeting authority', () => {
  it('keeps a sole scheduled/held/no-show attempt authoritative', () => {
    for (const status of ['scheduled', 'held', 'no_show'] as const) assert.equal(resolveFormalMeetingAuthority([row(1, status)]).meeting?.id, 1);
  });
  it('never guesses between historical attempts', () => {
    assert.equal(resolveFormalMeetingAuthority([row(1, 'held'), row(2, 'scheduled')]).blockerCode, 'FORMAL_MEETING_RECOVERY_REQUIRED');
  });
  it('accepts an exact explicit decision preserving failed history', () => {
    assert.equal(resolveFormalMeetingAuthority([row(1, 'no_show'), row(2, 'scheduled')], { phaseId: 1, authoritativeMeetingId: 2, coveredMeetingIds: [1, 2], reason: 'replacement', recovery: false }).meeting?.id, 2);
  });
  it('refuses incomplete decisions and multiple scheduled rows', () => {
    for (const [status, ids] of [['no_show', [2]], ['scheduled', [1, 2]]] as const) {
      assert.equal(resolveFormalMeetingAuthority([row(1, status), row(2, 'scheduled')], { phaseId: 1, authoritativeMeetingId: 2, coveredMeetingIds: [...ids], reason: 'recovery', recovery: true }).blockerCode, 'FORMAL_MEETING_RECOVERY_REQUIRED');
    }
  });
  it('rescheduled rows are historical even if they are the only attempt', () => {
    assert.equal(resolveFormalMeetingAuthority([row(1, 'rescheduled')]).meeting, null);
  });
});
