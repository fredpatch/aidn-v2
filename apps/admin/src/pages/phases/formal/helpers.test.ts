import { describe, expect, it } from 'vitest';
import { buildChecklist, canScheduleMeeting, closureBlockReason, formalNextAction } from './helpers';
import type { FormalPhaseBundle } from './types';
import { CONFIRMED_NEGOTIATION } from '../../../test/meetingFixtures';
import { APPLICANT_OWNER, ASSISTANT_DG_OWNER, DN_OWNER, RECEPTION_OWNER } from '../owners';
const bundle = (over: Partial<FormalPhaseBundle> = {}): FormalPhaseBundle => ({
  phase: { id: 1, status: 'open', openedAt: '2026-01-01', closedAt: null },
  letterCircuit: null, gateCircuit: null, gateSatisfied: true, verifiedGateReturn: true,
  verifiedDnReturn: true, canInviteFormalMeeting: true,
  documents: [], completionRate: 1,
  meeting: { id: 3, scheduledAt: '2026-02-01', location: null, status: 'held', crDocumentUrl: '/api/files/1', crUploadedAt: null, signedCrDocumentUrl: '/api/files/2', signedCrUploadedAt: null, finalCrDocumentUrl: '/api/files/3', finalCrUploadedAt: null, negotiation: CONFIRMED_NEGOTIATION },
  ...over,
});
describe('Formal workshop requirements', () => {
  it('waits for real Director DN completion after DG return, including historical recovery', () => {
    for (const status of [null, 'submitted', 'in_signature_circuit']) {
      const b = bundle({ meeting: null, verifiedDnReturn: false, canInviteFormalMeeting: false,
        dnCircuit: status ? { id: 8, status, fileUrl: null, signedAt: null, dnAgentId: null, currentVersionUploadedAt: null, versionCount: 0, hasPreviousVersions: false } : null });
      expect(canScheduleMeeting(b)).toBe(false);
      expect(formalNextAction(b).owner.roles).toEqual(['assistant_dn', 'SU']);
      expect(formalNextAction(b).description).toContain('Directeur DN');
    }
    expect(canScheduleMeeting(bundle({ meeting: null }))).toBe(true);
  });
  it('assigns historical Form010 resubmission to the applicant rather than DG', () => {
    const state = formalNextAction(bundle({ gateNeedsResubmission: true, verifiedGateReturn: false }));
    expect(state.owner).toEqual(APPLICANT_OWNER);
    expect(state.title).toBe('Formulaire 010 à redéposer');
  });
  it('keeps DN counter-proposals before applicant and circuit follow-up', () => {
    const b = bundle({ gateSatisfied: false, verifiedGateReturn: false });
    b.meeting = { ...b.meeting!, status: 'scheduled', negotiation: { ...CONFIRMED_NEGOTIATION, confirmationStatus: 'awaiting_dn' } };
    const action = formalNextAction(b);
    expect(action.title).toBe('Contre-proposition à traiter');
    expect(action.owner).toEqual(DN_OWNER);
    expect(action.state).toBe('action_required');
  });
  it('keeps applicant appointment confirmation before the DG circuit', () => {
    const b = bundle({ verifiedGateReturn: false });
    b.meeting = { ...b.meeting!, status: 'scheduled', negotiation: { ...CONFIRMED_NEGOTIATION, confirmationStatus: 'awaiting_applicant' } };
    const action = formalNextAction(b);
    expect(action.title).toBe('Confirmation du rendez-vous attendue');
    expect(action.owner).toEqual(APPLICANT_OWNER);
    expect(action.state).toBe('waiting');
  });
  it('confirmed appointments still require the DN to record the outcome', () => {
    const b = bundle(); b.meeting = { ...b.meeting!, status: 'scheduled' };
    expect(formalNextAction(b).title).toBe('Réunion formelle à résoudre');
  });
  it('routes Form010 circuit work to Reception or Assistant DG despite missing supporting files', () => {
    for (const status of ['submitted', 'in_signature_circuit', 'signed']) {
      const b = bundle({ verifiedGateReturn: false, gateCircuit: { id: 1, status, fileUrl: null, signedAt: null, dnAgentId: null, currentVersionUploadedAt: null, versionCount: 0, hasPreviousVersions: false } });
      const action = formalNextAction(b);
      expect(action.owner).toEqual(status === 'submitted' ? RECEPTION_OWNER : ASSISTANT_DG_OWNER);
      expect(action.state).toBe(status === 'submitted' ? 'action_required' : 'waiting');
    }
  });
  it('a phase not started remains an action for the DN', () => {
    expect(formalNextAction(null).owner).toEqual(DN_OWNER);
    expect(formalNextAction(null).state).toBe('action_required');
  });
  it('Form010 return permits scheduling without the optional letter or complete checklist', () => {
    expect(canScheduleMeeting(bundle())).toBe(true);
    expect(closureBlockReason(bundle())).toBeNull();
    expect(formalNextAction(bundle()).title).toBe('Phase prête à clôturer');
  });
  it('the optional letter cannot replace Form010 return proof', () => {
    expect(canScheduleMeeting(bundle({ verifiedGateReturn: false, canInviteFormalMeeting: false }))).toBe(false);
    expect(closureBlockReason(bundle({ verifiedGateReturn: false }))).toContain('010');
    expect(formalNextAction(bundle({ gateSatisfied: false, verifiedGateReturn: false })).title).toContain('010');
  });
  it('held, prepared, signed and final reports are mandatory readiness steps', () => {
    for (const field of ['crDocumentUrl', 'signedCrDocumentUrl', 'finalCrDocumentUrl'] as const) {
      const b = bundle(); b.meeting = { ...b.meeting!, [field]: null };
      expect(closureBlockReason(b)).not.toBeNull();
      expect(formalNextAction(b).title).not.toBe('Phase prête à clôturer');
    }
    const b = bundle(); b.meeting = { ...b.meeting!, status: 'no_show' };
    expect(closureBlockReason(b)).not.toBeNull();
  });
  it('closed historical phases stay read only and CR checklist steps are required', () => {
    const b = bundle();
    expect(buildChecklist(b).filter((row) => row.label.includes('rendu')).every((row) => !row.optional)).toBe(true);
    expect(formalNextAction({ ...b, phase: { ...b.phase!, status: 'closed' } }).state).toBe('done');
  });
});
