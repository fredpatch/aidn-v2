/** INSPECTION-V2H-H2A - pure « Approbation documentaire » rules. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALWAYS_REQUIRED_DELIVERABLES,
  M7_APPLICABILITY_SUBJECTS,
  M7_DELIVERABLE_LABELS,
  M7_DELIVERABLE_TYPES,
  decideApplicability,
  decideFinalize,
  decideUpload,
  initialApplicability,
  m7ClosureReadiness,
  m7DeliveryReadiness,
  mutabilityBlocker,
  parseApplicabilityInput,
  type DeliverableFacts,
  type M7DeliverableType,
  type M7ReadinessFacts,
} from './m7-deliverables.policy.js';

const facts = (type: M7DeliverableType, over: Partial<DeliverableFacts> = {}): DeliverableFacts => ({
  deliverableType: type, applicability: initialApplicability(type), applicabilityReason: null, hasDocument: false, finalized: false, ...over,
});

describe('M7 deliverable catalogue', () => {
  it('eight letters, one per role or document; SGS is one role with its business label', () => {
    assert.equal(M7_DELIVERABLE_TYPES.length, 8);
    assert.equal(new Set(M7_DELIVERABLE_TYPES).size, 8);
    assert.equal(M7_DELIVERABLE_LABELS.sms_manager_acceptance, 'Courrier d’acceptation du Responsable SGS');
    assert.equal(M7_DELIVERABLE_TYPES.filter((type) => /sms|security|securite/.test(type)).length, 1);
    for (const type of M7_DELIVERABLE_TYPES) assert.ok(M7_DELIVERABLE_LABELS[type].startsWith('Courrier d’'), type);
  });

  it('four personnel letters and the MPM start required; the conditional three start pending', () => {
    assert.deepEqual([...ALWAYS_REQUIRED_DELIVERABLES].sort(), ['maintenance_manager_acceptance', 'mpm_acceptance', 'quality_manager_acceptance', 'responsible_manager_acceptance', 'sms_manager_acceptance']);
    for (const type of ALWAYS_REQUIRED_DELIVERABLES) assert.equal(initialApplicability(type), 'required');
    for (const type of ['quality_manual_acceptance', 'quality_manual_approval', 'capability_list_approval'] as const) assert.equal(initialApplicability(type), null);
  });

  it('the Quality Manual pair shares one subject; the capability list has its own', () => {
    assert.deepEqual([...M7_APPLICABILITY_SUBJECTS.quality_manual], ['quality_manual_acceptance', 'quality_manual_approval']);
    assert.deepEqual([...M7_APPLICABILITY_SUBJECTS.capability_list], ['capability_list_approval']);
    const covered = Object.values(M7_APPLICABILITY_SUBJECTS).flat();
    for (const type of ALWAYS_REQUIRED_DELIVERABLES) assert.equal(covered.includes(type as never), false, type);
  });
});

describe('applicability input and decision', () => {
  it('integrated needs a trimmed reason; separate carries none', () => {
    assert.deepEqual(parseApplicabilityInput({ integratedInMpm: false, reason: 'ignored' }), { integratedInMpm: false, reason: null });
    assert.deepEqual(parseApplicabilityInput({ integratedInMpm: true, reason: '  Intégré au MPM chap. 2  ' }), { integratedInMpm: true, reason: 'Intégré au MPM chap. 2' });
    assert.throws(() => parseApplicabilityInput({ integratedInMpm: true, reason: '   ' }), { message: 'M7_APPLICABILITY_REASON_REQUIRED' });
    assert.throws(() => parseApplicabilityInput({ integratedInMpm: true }), { message: 'M7_APPLICABILITY_REASON_REQUIRED' });
    assert.throws(() => parseApplicabilityInput({ integratedInMpm: true, reason: 'x'.repeat(1001) }), { message: 'M7_APPLICABILITY_REASON_TOO_LONG' });
    assert.throws(() => parseApplicabilityInput({ integratedInMpm: 'yes' }), { message: 'M7_APPLICABILITY_INVALID' });
    assert.throws(() => parseApplicabilityInput(undefined), { message: 'M7_APPLICABILITY_INVALID' });
  });

  it('apply, exact replay, and refusal once a letter of the subject is finalized', () => {
    const pair = [facts('quality_manual_acceptance'), facts('quality_manual_approval')];
    assert.equal(decideApplicability(pair, { integratedInMpm: true, reason: 'Intégré' }), 'apply');
    const decided = pair.map((row) => ({ ...row, applicability: 'not_applicable' as const, applicabilityReason: 'Intégré' }));
    assert.equal(decideApplicability(decided, { integratedInMpm: true, reason: 'Intégré' }), 'replay');
    assert.equal(decideApplicability(decided, { integratedInMpm: true, reason: 'Autre motif' }), 'apply');
    const oneFinalized = [{ ...pair[0], applicability: 'required' as const, finalized: true, hasDocument: true }, { ...pair[1], applicability: 'required' as const }];
    assert.throws(() => decideApplicability(oneFinalized, { integratedInMpm: true, reason: 'x' }), { message: 'M7_DELIVERABLE_FINALIZED' });
    assert.throws(() => decideApplicability(oneFinalized, { integratedInMpm: false, reason: null }), { message: 'M7_DELIVERABLE_FINALIZED' });
  });
});

describe('upload and finalization', () => {
  it('upload needs a required, unfinalized letter', () => {
    assert.doesNotThrow(() => decideUpload(facts('mpm_acceptance')));
    assert.throws(() => decideUpload(facts('capability_list_approval')), { message: 'M7_DELIVERABLE_APPLICABILITY_PENDING' });
    assert.throws(() => decideUpload(facts('capability_list_approval', { applicability: 'not_applicable' })), { message: 'M7_DELIVERABLE_NOT_APPLICABLE' });
    assert.throws(() => decideUpload(facts('mpm_acceptance', { hasDocument: true, finalized: true })), { message: 'M7_DELIVERABLE_FINALIZED' });
  });

  it('finalization needs a required letter with a valid current PDF; a finalized letter replays', () => {
    assert.equal(decideFinalize(facts('mpm_acceptance', { hasDocument: true }), true), 'apply');
    assert.equal(decideFinalize(facts('mpm_acceptance', { hasDocument: true, finalized: true }), false), 'replay');
    assert.throws(() => decideFinalize(facts('mpm_acceptance'), false), { message: 'M7_DELIVERABLE_DOCUMENT_REQUIRED' });
    assert.throws(() => decideFinalize(facts('mpm_acceptance', { hasDocument: true }), false), { message: 'M7_DELIVERABLE_FILE_INVALID' });
    assert.throws(() => decideFinalize(facts('quality_manual_approval', { hasDocument: true }), true), { message: 'M7_DELIVERABLE_APPLICABILITY_PENDING' });
    assert.throws(() => decideFinalize(facts('quality_manual_approval', { applicability: 'not_applicable', hasDocument: true }), true), { message: 'M7_DELIVERABLE_NOT_APPLICABLE' });
  });

  it('mutability: open dossier, open M7, no closure courrier', () => {
    const open = { dossierOpen: true, phaseOpen: true, closureCircuitActive: false };
    assert.equal(mutabilityBlocker(open), null);
    assert.equal(mutabilityBlocker({ ...open, dossierOpen: false }), 'DOSSIER_CLOSED');
    assert.equal(mutabilityBlocker({ ...open, phaseOpen: false }), 'M7_PHASE_NOT_OPEN');
    assert.equal(mutabilityBlocker({ ...open, closureCircuitActive: true }), 'M7_DELIVERABLES_FROZEN');
  });
});

describe('M7 closure readiness', () => {
  const finalized = (type: M7DeliverableType) => ({ ...facts(type, { applicability: 'required', hasDocument: true, finalized: true }), currentFileValid: true });
  const COLLECTED_AT = new Date('2026-12-08T10:00:00Z');
  /** ANO-09 - closure-ready: the certificate is handed over. */
  const ready = (): M7ReadinessFacts => ({
    dossierOpen: true, phaseOpen: true, paymentValidated: true, certificateStatus: 'collected', certificateCollectedAt: COLLECTED_AT, certificateScanValid: true,
    deliverables: M7_DELIVERABLE_TYPES.map(finalized),
  });
  /** Invitation-ready: archived, not yet invited nor handed over. */
  const archived = (): M7ReadinessFacts => ({ ...ready(), certificateStatus: 'archived', certificateCollectedAt: null });
  const codes = (input: M7ReadinessFacts) => m7ClosureReadiness(input).blockers.map((blocker) => blocker.code);

  it('ready with every letter finalized and valid', () => {
    assert.deepEqual(m7ClosureReadiness(ready()), { ready: true, blockers: [] });
  });

  it('not-applicable conditional letters are not needed', () => {
    const input = ready();
    input.deliverables = input.deliverables.map((row) => ALWAYS_REQUIRED_DELIVERABLES.includes(row.deliverableType) ? row
      : { ...row, applicability: 'not_applicable' as const, applicabilityReason: 'Intégré', finalized: false, hasDocument: false, currentFileValid: false });
    assert.equal(m7ClosureReadiness(input).ready, true);
  });

  it('each missing condition is its own stable blocker', () => {
    assert.deepEqual(codes({ ...ready(), dossierOpen: false }), ['M7_NOT_OPEN']);
    assert.deepEqual(codes({ ...ready(), phaseOpen: false }), ['M7_NOT_OPEN']);
    assert.deepEqual(codes({ ...ready(), paymentValidated: false }), ['M7_PAYMENT_NOT_VALIDATED']);
    for (const status of ['in_preparation', 'printed', 'signed', null]) {
      assert.deepEqual(codes({ ...ready(), certificateStatus: status }), ['M7_CERTIFICATE_NOT_ARCHIVED', 'M7_CERTIFICATE_NOT_COLLECTED'], String(status));
    }
    assert.deepEqual(codes({ ...ready(), certificateScanValid: false }), ['M7_CERTIFICATE_SCAN_INVALID']);
  });

  it('ANO-09: the closure courrier needs the handover; the invitation (delivery readiness) does not', () => {
    for (const status of ['archived', 'notified']) {
      const input = { ...archived(), certificateStatus: status };
      assert.deepEqual(m7DeliveryReadiness(input), { ready: true, blockers: [] }, status);
      assert.deepEqual(codes(input), ['M7_CERTIFICATE_NOT_COLLECTED'], status);
    }
    assert.deepEqual(codes({ ...ready(), certificateCollectedAt: null }), ['M7_CERTIFICATE_NOT_COLLECTED'], 'status without the date');
    assert.deepEqual(m7DeliveryReadiness(ready()), { ready: true, blockers: [] }, 'collected is archived or later');
  });

  it('ANO-09: delivery readiness keeps every pre-closure blocker, never the handover one', () => {
    const delivery = (input: M7ReadinessFacts) => m7DeliveryReadiness(input).blockers.map((blocker) => blocker.code);
    assert.deepEqual(delivery({ ...archived(), paymentValidated: false }), ['M7_PAYMENT_NOT_VALIDATED']);
    assert.deepEqual(delivery({ ...archived(), certificateStatus: 'signed' }), ['M7_CERTIFICATE_NOT_ARCHIVED']);
    assert.deepEqual(delivery({ ...archived(), certificateScanValid: false }), ['M7_CERTIFICATE_SCAN_INVALID']);
    assert.deepEqual(delivery({ ...archived(), phaseOpen: false }), ['M7_NOT_OPEN']);
    const pending = { ...archived(), deliverables: archived().deliverables.map((row) => row.deliverableType === 'mpm_acceptance' ? { ...row, finalized: false } : row) };
    assert.deepEqual(m7DeliveryReadiness(pending).blockers, [{ code: 'M7_DELIVERABLE_NOT_FINALIZED', deliverableTypes: ['mpm_acceptance'] }]);
  });

  it('names the pending, unfinalized and broken letters', () => {
    const input = ready();
    input.deliverables = input.deliverables.map((row) => {
      if (row.deliverableType === 'capability_list_approval') return { ...row, applicability: null, finalized: false };
      if (row.deliverableType === 'mpm_acceptance') return { ...row, finalized: false };
      if (row.deliverableType === 'sms_manager_acceptance') return { ...row, currentFileValid: false };
      return row;
    });
    assert.deepEqual(m7ClosureReadiness(input).blockers, [
      { code: 'M7_DELIVERABLE_APPLICABILITY_PENDING', deliverableTypes: ['capability_list_approval'] },
      { code: 'M7_DELIVERABLE_NOT_FINALIZED', deliverableTypes: ['mpm_acceptance'] },
      { code: 'M7_DELIVERABLE_FILE_INVALID', deliverableTypes: ['sms_manager_acceptance'] },
    ]);
  });

  it('missing rows (never initialized) count as pending or unfinalized, never as done', () => {
    const result = m7DeliveryReadiness({ ...ready(), deliverables: [] });
    assert.equal(result.ready, false);
    assert.deepEqual(result.blockers.map((blocker) => [blocker.code, blocker.deliverableTypes?.length]), [
      ['M7_DELIVERABLE_APPLICABILITY_PENDING', 3],
      ['M7_DELIVERABLE_NOT_FINALIZED', 5],
    ]);
  });
});
