import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPLICANT_ACTION_PRIORITY } from '@aidn/shared';
import { ACTION_ANCHORS, buildApplicantActions, orderApplicantActions } from './applicant-actions.policy.js';
import type { ApplicantActionRows } from './applicant-actions.rows.js';

const NOW = new Date('2026-10-15T08:00:00Z');
const H = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * H);

const rows = (over: Partial<ApplicantActionRows> = {}): ApplicantActionRows => ({
  phases: [], meetings: [], forms: [], formalDocuments: [], circuits: [], payments: [], evaluations: [], certificates: [],
  ...over,
});
const phase = (id: number, requestId: number, code: string, status = 'open', reference = 'DEM-A', requestStatus = 'in_progress') => ({
  id, requestId, requestReference: reference, requestStatus, phaseCode: code, status,
});
const meeting = (over: Partial<ApplicantActionRows['meetings'][number]> = {}) => ({
  id: 12, phaseId: 3, meetingType: 'orientation', status: 'scheduled', confirmationStatus: 'awaiting_applicant',
  scheduledAt: at(240), crDocumentUrl: null as string | null, signedCrDocumentUrl: null as string | null, ...over,
});
const payment = (over: Partial<ApplicantActionRows['payments'][number]> = {}) => ({
  id: 7, phaseId: 5, status: 'awaiting_proof', invoiceFileUrl: '/api/files/1' as string | null, rejectionReason: null as string | null, ...over,
});
const evaluation = (over: Partial<ApplicantActionRows['evaluations'][number]> = {}) => ({
  id: 1, requestId: 1, formalRequestDocumentId: 1, verdict: 'needs_correction' as string | null, correctionDeadline: null as Date | null, ...over,
});
const docs = (phaseId: number, missing: number, total = 11) =>
  Array.from({ length: total }, (_, i) => ({ id: phaseId * 100 + i, phaseId, status: i < missing ? 'missing' : 'submitted' }));

describe('buildApplicantActions', () => {
  it('offers the pinned current audit plan only while pending, evidenced and open', () => {
    const plan = { planId: 71, phaseId: 6, documentVersionId: 81, applicantStatus: 'pending_response', applicantComment: null, evidenceValid: true };
    const data = rows({ phases: [phase(6, 1, 'M6')], inspectionPlans: [plan] });
    const out = buildApplicantActions(data, NOW);
    assert.deepEqual(out.map(a => [a.key, a.planId, a.documentVersionId, a.anchor]), [['respond_inspection_audit_plan', 71, 81, 'plan-audit']]);
    for (const applicantStatus of ['confirmed', 'revision_requested']) assert.deepEqual(buildApplicantActions({ ...data, inspectionPlans: [{ ...plan, applicantStatus }] }, NOW), []);
    assert.deepEqual(buildApplicantActions({ ...data, inspectionPlans: [{ ...plan, evidenceValid: false }] }, NOW), []);
    assert.deepEqual(buildApplicantActions({ ...data, phases: [phase(6, 1, 'M6', 'closed')] }, NOW), []);
    assert.deepEqual(buildApplicantActions({ ...data, phases: [phase(6, 1, 'M6', 'open', 'DEM-A', 'completed')] }, NOW), []);
    assert.deepEqual(buildApplicantActions({ ...data, phases: [...data.phases, phase(7, 1, 'M7')] }, NOW), []);
  });
  describe('ANO-16 inspection_closure_cr_signature', () => {
    type Pkg = NonNullable<ApplicantActionRows['inspectionPackages']>[number];
    const pkg = (over: Partial<Pkg> = {}): Pkg => ({ phaseId: 6, packageId: 60, preparedCr: true, signedCr: false, completed: false, ...over });
    const crActions = (data: ApplicantActionRows) => buildApplicantActions(data, NOW).filter(a => a.key === 'inspection_closure_cr_signature');
    const m6 = (inspectionPackages: Pkg[], extra: Partial<ApplicantActionRows> = {}) => rows({ phases: [phase(6, 1, 'M6')], inspectionPackages, ...extra });

    it('prepared CR without signed return: one action, M6, stable anchor cr-cloture-m6', () => {
      const out = crActions(m6([pkg()]));
      assert.deepEqual(out.map(a => [a.id, a.requestId, a.phaseCode, a.anchor, a.count, a.dueAt]), [['inspection_closure_cr_signature:1:60', 1, 'M6', 'cr-cloture-m6', undefined, null]]);
      assert.equal(ACTION_ANCHORS.closureCrSignature, 'cr-cloture-m6');
    });
    it('signed return present, no prepared CR, or completed package: no action', () => {
      assert.deepEqual(crActions(m6([pkg({ signedCr: true })])), []);
      assert.deepEqual(crActions(m6([pkg({ preparedCr: false })])), []);
      assert.deepEqual(crActions(m6([pkg({ completed: true, signedCr: true })])), []);
      assert.deepEqual(crActions(m6([])), []);
    });
    it('closed M6, closed dossier or existing M7: no action', () => {
      assert.deepEqual(crActions(m6([pkg()], { phases: [phase(6, 1, 'M6', 'closed')] })), []);
      assert.deepEqual(crActions(m6([pkg()], { phases: [phase(6, 1, 'M6', 'open', 'DEM-A', 'cancelled')] })), []);
      assert.deepEqual(crActions(m6([pkg()], { phases: [phase(6, 1, 'M6'), phase(7, 1, 'M7')] })), []);
    });
    it("another dossier's package never yields this dossier's action", () => {
      const out = crActions(rows({ phases: [phase(6, 1, 'M6'), phase(16, 2, 'M6', 'open', 'DEM-B')], inspectionPackages: [pkg({ phaseId: 16, packageId: 61 })] }));
      assert.deepEqual(out.map(a => a.requestId), [2]);
    });
    it('orders before PAC submission (65 < 70), both blocking', () => {
      assert.ok(APPLICANT_ACTION_PRIORITY.inspection_closure_cr_signature < APPLICANT_ACTION_PRIORITY.inspection_pac_submission);
      assert.ok(APPLICANT_ACTION_PRIORITY.inspection_closure_cr_signature < 80);
      const out = buildApplicantActions(rows({
        phases: [phase(6, 1, 'M6', 'open', 'DEM-A'), phase(16, 2, 'M6', 'open', 'DEM-0')],
        inspectionPackages: [pkg({ phaseId: 16, packageId: 61 })],
        pacFncs: [{ phaseId: 6, fncId: 31, pacState: 'awaiting_submission' }],
      }), NOW);
      assert.deepEqual(out.map(a => a.key), ['inspection_closure_cr_signature', 'inspection_pac_submission']);
    });
  });

  describe('ANO-14 inspection_pac_submission', () => {
    type Pac = NonNullable<ApplicantActionRows['pacFncs']>[number];
    const pac = (fncId: number, pacState: Pac['pacState'], phaseId = 6): Pac => ({ phaseId, fncId, pacState });
    const m6 = (pacFncs: Pac[], extra: Partial<ApplicantActionRows> = {}) => rows({ phases: [phase(6, 1, 'M6')], pacFncs, ...extra });
    const pacActions = (data: ApplicantActionRows) => buildApplicantActions(data, NOW).filter(a => a.key === 'inspection_pac_submission');

    it('completed result with one missing PAC: one action, M6, anchor pac, count 1, blocking priority', () => {
      const [only, ...rest] = pacActions(m6([pac(31, 'awaiting_submission')]));
      assert.deepEqual(rest, []);
      assert.deepEqual([only.id, only.requestId, only.phaseCode, only.anchor, only.count, only.dueAt, only.urgent],
        ['inspection_pac_submission:1:6', 1, 'M6', 'pac', 1, null, false]);
      assert.ok(only.priority < 80);
    });
    it('missing and revision-requested PACs aggregate into one action with count=2', () => {
      const out = pacActions(m6([pac(31, 'awaiting_submission'), pac(32, 'revision_requested'), pac(33, 'accepted'), pac(34, 'submitted')]));
      assert.equal(out.length, 1);
      assert.equal(out[0].count, 2);
    });
    it('submitted (awaiting review) and accepted PACs never produce an action', () => {
      assert.deepEqual(pacActions(m6([pac(31, 'submitted')])), []);
      assert.deepEqual(pacActions(m6([pac(31, 'accepted'), pac(32, 'submitted')])), []);
    });
    it('zero FNC (or no completed result) produces no action', () => {
      assert.deepEqual(pacActions(m6([])), []);
      assert.deepEqual(pacActions(rows({ phases: [phase(6, 1, 'M6')] })), []);
    });
    it('closed M6, closed dossier or an existing M7: no action', () => {
      const due = [pac(31, 'awaiting_submission')];
      assert.deepEqual(pacActions(m6(due, { phases: [phase(6, 1, 'M6', 'closed')] })), []);
      assert.deepEqual(pacActions(m6(due, { phases: [phase(6, 1, 'M6', 'open', 'DEM-A', 'completed')] })), []);
      assert.deepEqual(pacActions(m6(due, { phases: [phase(6, 1, 'M6'), phase(7, 1, 'M7')] })), []);
    });
    it("FNCs of another dossier's M6 never count for this dossier", () => {
      const out = pacActions(rows({
        phases: [phase(6, 1, 'M6'), phase(16, 2, 'M6', 'open', 'DEM-B')],
        pacFncs: [pac(31, 'awaiting_submission', 6), pac(41, 'revision_requested', 16), pac(42, 'awaiting_submission', 16)],
      }));
      assert.deepEqual(out.map(a => [a.requestId, a.count]), [[1, 1], [2, 2]]);
    });
  });

  it('M4 confirmation remains in parallel with missing pieces, but frozen and closed M4 have no writes', () => {
    const data = rows({ phases: [phase(4, 1, 'M4')], meetings: [meeting({ phaseId: 4, meetingType: 'formal' })], formalDocuments: docs(4, 11) });
    assert.deepEqual(buildApplicantActions(data, NOW).map(a => a.key), ['meeting_confirmation', 'formal_missing_documents']);
    for (const status of ['submitted', 'in_signature_circuit']) {
      assert.deepEqual(buildApplicantActions({ ...data, closures: [{ phaseId: 4, status }] }, NOW), []);
    }
    assert.deepEqual(buildApplicantActions({ ...data, phases: [phase(4, 1, 'M4', 'closed')] }, NOW), []);
  });

  it('ambiguous historical M4 meeting IDs never advertise a confirmation or report mutation', () => {
    const data = rows({ phases: [phase(4, 1, 'M4')], meetings: [meeting({ phaseId: 4, meetingType: 'formal' }), meeting({ id: 13, phaseId: 4, meetingType: 'formal', status: 'held', crDocumentUrl: '/history' })] });
    assert.equal(buildApplicantActions(data, NOW).some(a => ['meeting_confirmation', 'signed_meeting_report'].includes(a.key)), false);
    const out = buildApplicantActions({ ...data, formalMeetingAuthorities: [{ phaseId: 4, authoritativeMeetingId: 12, coveredMeetingIds: [12, 13], reason: 'Staff selection', recovery: true }] }, NOW);
    assert.equal(out.filter(a => a.key === 'meeting_confirmation').length, 1);
    assert.equal(out.some(a => a.key === 'signed_meeting_report'), false);
  });

  it('actual missing M4 slots become a legitimate M5 first-submission follow-up', () => {
    const out = buildApplicantActions(rows({ phases: [phase(4, 1, 'M4', 'closed'), phase(5, 1, 'M5')], formalDocuments: docs(4, 3, 7) }), NOW);
    assert.deepEqual(out.map(a => [a.key, a.phaseCode, a.count]), [['formal_missing_documents', 'M5', 3]]);
  });
  it('meeting awaiting the applicant: one action, anchor rendez-vous-<id>, dueAt = scheduledAt', () => {
    const out = buildApplicantActions(rows({ phases: [phase(3, 1, 'M3')], meetings: [meeting()] }), NOW);
    assert.deepEqual(out, [{
      id: 'meeting_confirmation:1:12', key: 'meeting_confirmation', requestId: 1, requestReference: 'DEM-A',
      phaseCode: 'M3', priority: 10, urgent: false, anchor: 'rendez-vous-12', dueAt: at(240).toISOString(),
    }]);
  });

  it('past unanswered meeting stays listed and is urgent', () => {
    const out = buildApplicantActions(rows({ phases: [phase(3, 1, 'M3')], meetings: [meeting({ scheduledAt: at(-48) })] }), NOW);
    assert.equal(out.length, 1);
    assert.equal(out[0].key, 'meeting_confirmation');
    assert.equal(out[0].urgent, true);
  });

  it('site visit (M6) never yields a confirmation or a signed report', () => {
    const m = meeting({ meetingType: 'site_visit', phaseId: 6, confirmationStatus: 'not_required', status: 'held', crDocumentUrl: '/x' });
    const m2 = meeting({ id: 13, meetingType: 'site_visit', phaseId: 6, confirmationStatus: 'awaiting_applicant' });
    assert.deepEqual(buildApplicantActions(rows({ phases: [phase(6, 1, 'M6')], meetings: [m, m2] }), NOW), []);
  });

  it('signed report: orientation on an open M3, anchor compte-rendu-<id>, no dueAt; closed M3 has no action', () => {
    const m = meeting({ status: 'held', confirmationStatus: 'confirmed', crDocumentUrl: '/api/files/9' });
    const out = buildApplicantActions(rows({ phases: [phase(3, 1, 'M3', 'open')], meetings: [m] }), NOW);
    assert.deepEqual(buildApplicantActions(rows({ phases: [phase(3, 1, 'M3', 'closed')], meetings: [m] }), NOW), []);
    assert.deepEqual(out.map((a) => [a.key, a.id, a.anchor, a.dueAt, a.urgent, a.priority]),
      [['signed_meeting_report', 'signed_meeting_report:1:12', 'compte-rendu-12', null, false, 80]]);
  });

  it('declaration: dueAt = returnDeadline; urgent inside 72 h; not urgent at 73 h', () => {
    const build = (h: number) => buildApplicantActions(rows({
      phases: [phase(3, 1, 'M3')],
      forms: [{ id: 4, phaseId: 3, madeAvailableAt: at(-1), submittedFileUrl: null, returnDeadline: at(h) }],
    }), NOW);
    const a = build(72);
    assert.deepEqual([a[0].key, a[0].id, a[0].anchor, a[0].dueAt, a[0].urgent],
      ['preliminary_declaration', 'preliminary_declaration:1:4', 'declaration', at(72).toISOString(), true]);
    assert.equal(build(73)[0].urgent, false);
  });

  it('optional letter does not generate an action; supporting pieces retain their informational count', () => {
    const p = phase(4, 1, 'M4');
    const a = buildApplicantActions(rows({ phases: [p], formalDocuments: docs(4, 11) }), NOW);
    assert.deepEqual(a.map((x) => [x.key, x.count, x.anchor]), [
      ['formal_missing_documents', 11, 'pieces'],
    ]);
    const b = buildApplicantActions(rows({
      phases: [p], formalDocuments: docs(4, 10),
      circuits: [{ id: 1, requestId: 1, entityType: 'formal_request_letter', status: 'submitted' }],
    }), NOW);
    assert.deepEqual(b.map((x) => [x.key, x.count]), [['formal_missing_documents', 10]]);
  });

  it('payment: awaiting_proof → action; after a rejection → variant; pending_validation / validated → none', () => {
    const p = phase(5, 1, 'M5');
    const one = (pay: ReturnType<typeof payment>) => buildApplicantActions(rows({ phases: [p], payments: [pay] }), NOW);
    const plain = one(payment());
    assert.deepEqual([plain[0].key, plain[0].id, plain[0].anchor, plain[0].variant], ['payment_proof', 'payment_proof:1:7', 'paiement-M5', undefined]);
    assert.equal(one(payment({ rejectionReason: 'illisible' }))[0].variant, 'after_rejection');
    assert.deepEqual(one(payment({ status: 'pending_validation' })), []);
    assert.deepEqual(one(payment({ status: 'validated', rejectionReason: 'old' })), []);
  });

  it('corrections: count and earliest correctionDeadline; M5 closed → none', () => {
    const evals = [
      evaluation({ id: 1, correctionDeadline: at(200) }),
      evaluation({ id: 2, verdict: 'rejected', correctionDeadline: at(100) }),
      evaluation({ id: 3, verdict: 'validated', correctionDeadline: at(10) }),
    ];
    const a = buildApplicantActions(rows({ phases: [phase(5, 1, 'M5')], evaluations: evals }), NOW);
    assert.deepEqual([a[0].key, a[0].count, a[0].dueAt, a[0].anchor, a[0].id],
      ['document_correction', 2, at(100).toISOString(), 'corrections', 'document_correction:1:5']);
    assert.deepEqual(buildApplicantActions(rows({ phases: [phase(5, 1, 'M5', 'closed')], evaluations: evals }), NOW), []);
  });

  it('certificate notified → certificate_collection, priority 90', () => {
    const a = buildApplicantActions(rows({
      phases: [phase(7, 1, 'M7')], certificates: [{ id: 2, requestId: 1, status: 'notified' }],
    }), NOW);
    assert.deepEqual(a.map((x) => [x.key, x.priority, x.phaseCode, x.anchor]), [['certificate_collection', 90, 'M7', 'retrait']]);
  });

  it('rows of a closed dossier yield no action at all', () => {
    for (const status of ['rejected', 'completed', 'cancelled']) {
      const out = buildApplicantActions(rows({
        phases: [phase(3, 1, 'M3', 'open', 'DEM-A', status), phase(4, 1, 'M4', 'open', 'DEM-A', status), phase(5, 1, 'M5', 'open', 'DEM-A', status)],
        meetings: [meeting()],
        payments: [payment()],
        formalDocuments: docs(4, 3),
        evaluations: [evaluation()],
      }), NOW);
      assert.deepEqual(out, [], status);
    }
  });

  it('ordering: urgent first by dueAt, then base priority, then reference, then id', () => {
    const phs = [phase(3, 1, 'M3'), phase(5, 1, 'M5'), phase(15, 2, 'M5', 'open', 'DEM-B'), phase(25, 3, 'M5', 'open', 'DEM-A')];
    const out = buildApplicantActions(rows({
      phases: phs,
      meetings: [meeting({ scheduledAt: at(240) })],
      payments: [payment({ id: 8, phaseId: 15 }), payment({ id: 9, phaseId: 25 })],
      evaluations: [evaluation({ requestId: 1, correctionDeadline: at(24) })],
    }), NOW);
    assert.deepEqual(out.map((a) => a.id), [
      'document_correction:1:5', // urgent
      'meeting_confirmation:1:12', // prio 10
      'payment_proof:3:9', // prio 20, DEM-A
      'payment_proof:2:8', // DEM-B
    ]);
    const mix = buildApplicantActions(rows({
      phases: [phase(3, 1, 'M3'), phase(5, 1, 'M5')],
      meetings: [meeting({ scheduledAt: at(240) })],
      evaluations: [evaluation({ correctionDeadline: at(21 * 24) })],
    }), NOW);
    assert.deepEqual(mix.map((a) => a.key), ['meeting_confirmation', 'document_correction']);
  });

  it('urgent payment-less correction precedes a no-dueAt payment proof', () => {
    const out = buildApplicantActions(rows({
      phases: [phase(5, 1, 'M5'), phase(15, 2, 'M5', 'open', 'DEM-0')],
      payments: [payment({ id: 8, phaseId: 15 })],
      evaluations: [evaluation({ requestId: 1, correctionDeadline: at(24) })],
    }), NOW);
    assert.deepEqual(out.map((a) => a.key), ['document_correction', 'payment_proof']);
  });

  it('ids are unique and two meetings of one dossier give two rows', () => {
    const out = buildApplicantActions(rows({
      phases: [phase(3, 1, 'M3'), phase(4, 1, 'M4')],
      meetings: [meeting({ id: 12 }), meeting({ id: 13, phaseId: 4, meetingType: 'formal' })],
    }), NOW);
    assert.equal(out.filter((a) => a.key === 'meeting_confirmation').length, 2);
    assert.equal(new Set(out.map((a) => a.id)).size, out.length);
  });
});

describe('orderApplicantActions / anchors', () => {
  it('returns a new array', () => {
    const input = [] as ReturnType<typeof buildApplicantActions>;
    assert.notEqual(orderApplicantActions(input), input);
  });
  const mk = (id: string, over: Partial<ReturnType<typeof buildApplicantActions>[number]> = {}) => ({
    id, key: 'payment_proof' as const, requestId: 1, requestReference: 'DEM-A', phaseCode: 'M5' as const,
    priority: 20, urgent: false, anchor: 'x', dueAt: null as string | null, ...over,
  });
  it('urgent actions with the same dueAt are ordered by base priority', () => {
    const due = at(10).toISOString();
    const out = orderApplicantActions([
      mk('a', { urgent: true, dueAt: due, priority: 30 }),
      mk('b', { urgent: true, dueAt: due, priority: 10 }),
    ]);
    assert.deepEqual(out.map((x) => x.id), ['b', 'a']);
  });
  it('non-urgent, equal priority: dated before undated; undated fall back to reference then id', () => {
    const out = orderApplicantActions([
      mk('u2', { requestReference: 'DEM-A' }),
      mk('u0', { requestReference: 'DEM-B' }),
      mk('z-dated', { requestReference: 'DEM-Z', dueAt: at(500).toISOString() }),
      mk('u1', { requestReference: 'DEM-A' }),
    ]);
    assert.deepEqual(out.map((x) => x.id), ['z-dated', 'u1', 'u2', 'u0']);
  });
  it('anchors', () => {
    assert.equal(ACTION_ANCHORS.meeting(12), 'rendez-vous-12');
    assert.equal(ACTION_ANCHORS.signedReport(12), 'compte-rendu-12');
    assert.equal(ACTION_ANCHORS.payment('M5'), 'paiement-M5');
    assert.equal(ACTION_ANCHORS.pac, 'pac');
  });
});
