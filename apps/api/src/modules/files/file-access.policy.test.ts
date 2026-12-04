import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileAddress, parseFileAddress } from '@aidn/shared';
import { canAccessFile, type FileActor, type FileContext } from './file-access.policy.js';

const staff = (...roles: string[]): FileActor => ({ kind: 'staff', userId: 10, roles });
const applicant = (applicantId: number): FileActor => ({ kind: 'applicant', applicantId });
const dossier = (stage: string, ownerType = 'formal_request_document', applicantId = 7): FileContext => ({
  kind: 'dossier',
  ownerType,
  requestId: 1,
  applicantId,
  stage,
});

describe('stable file address', () => {
  it('builds and parses /api/files/:id', () => {
    assert.equal(fileAddress(183), '/api/files/183');
    assert.equal(parseFileAddress('/api/files/183'), 183);
  });

  it('rejects anything else', () => {
    for (const value of ['', '/uploads/2026/x.pdf', '/api/files/', '/api/files/0', '/api/files/-1', '/api/files/1.5', '/api/files/12abc', '/api/files/1/content', 'https://x/api/files/1']) {
      assert.equal(parseFileAddress(value), null, value);
    }
  });
});

describe('canAccessFile', () => {
  it('limits the verified Form010 exception to reception and assistant DG on M4 slot assets', () => {
    const source: FileContext = { ...dossier('M4') as Extract<FileContext, { kind: 'dossier' }>, formalGateCircuitSource: true };
    for (const role of ['reception', 'assistant_dg']) {
      assert.equal(canAccessFile(staff(role), source), true);
      assert.equal(canAccessFile(staff(role), dossier('M4')), false);
      assert.equal(canAccessFile(staff(role), { ...source, ownerType: 'meeting_report' }), false);
      assert.equal(canAccessFile(staff(role), { ...source, stage: 'M3' }), false);
    }
    for (const role of ['assistant_dn', 'assistant_dj', 's5_agent', 'r3_agent']) {
      assert.equal(canAccessFile(staff(role), source), false, role);
    }
    assert.equal(canAccessFile(applicant(7), source), true);
    assert.equal(canAccessFile(applicant(8), source), false);
  });
  it('allows the owning applicant only the explicitly verified signed M3 closure asset', () => {
    const verified = { ...dossier('M3', 'phase_closure_document'), applicantSignedClosure: true } as FileContext;
    assert.equal(canAccessFile(applicant(7), verified), true);
    assert.equal(canAccessFile(applicant(8), verified), false);
    assert.equal(canAccessFile(applicant(7), dossier('M3', 'phase_closure_document')), false);
    for (const stage of ['M4', 'M5']) {
      assert.equal(canAccessFile(applicant(7), { ...dossier(stage, 'phase_closure_document'), applicantSignedClosure: true } as FileContext), false);
    }
  });
  it('legal Decision permits DJ and DN readers only; DJ gains no unrelated dossier access', () => {
    for (const role of ['assistant_dj', 'assistant_dn', 'dn_agent', 'dn_supervisor', 'SU']) assert.equal(canAccessFile(staff(role), dossier('legal_decision', 'legal_decision')), true, role);
    for (const role of ['reception', 'assistant_dg', 's5_agent', 'r3_agent']) assert.equal(canAccessFile(staff(role), dossier('legal_decision', 'legal_decision')), false, role);
    assert.equal(canAccessFile(applicant(7), dossier('legal_decision', 'legal_decision')), false);
    for (const stage of ['M3', 'M4', 'M5', 'M6', 'M7', 'dg_circuit', 'dn_annotation']) assert.equal(canAccessFile(staff('assistant_dj'), dossier(stage)), false, stage);
  });
  it('lets SU open everything, including unresolvable files', () => {
    for (const context of [dossier('M3'), { kind: 'report' } as FileContext, { kind: 'unresolvable' } as FileContext]) {
      assert.equal(canAccessFile(staff('SU'), context), true);
    }
  });

  it('limits unlinked uploads to their uploader', () => {
    const byStaff: FileContext = { kind: 'unlinked', uploadedByUserId: 10, uploadedByApplicantId: null };
    const byApplicant: FileContext = { kind: 'unlinked', uploadedByUserId: null, uploadedByApplicantId: 7 };
    assert.equal(canAccessFile(staff('dn_agent'), byStaff), true);
    assert.equal(canAccessFile({ kind: 'staff', userId: 11, roles: ['dn_agent'] }, byStaff), false);
    assert.equal(canAccessFile(applicant(7), byApplicant), true);
    assert.equal(canAccessFile(applicant(8), byApplicant), false);
    assert.equal(canAccessFile(applicant(10), byStaff), false, 'an applicant id never matches a staff id');
  });

  it('lets only the applicant who submitted the request open dossier files', () => {
    assert.equal(canAccessFile(applicant(7), dossier('M4')), true);
    assert.equal(canAccessFile(applicant(8), dossier('M4')), false);
  });

  it('keeps closure documents and certificates staff-only for applicants', () => {
    assert.equal(canAccessFile(applicant(7), dossier('M4', 'phase_closure_document')), false);
    assert.equal(canAccessFile(applicant(7), dossier('M7', 'certificate_document')), false);
  });

  it('WORKFLOW-FOUNDATION-1B - closure courrier: Reception / Assistant DG open it, only while a courrier exists', () => {
    const courrier: FileContext = { ...(dossier('M3', 'phase_closure_document') as Extract<FileContext, { kind: 'dossier' }>), closureCourrier: true };
    for (const role of ['reception', 'assistant_dg', 'dn_agent', 'dn_supervisor', 'SU']) {
      assert.equal(canAccessFile(staff(role), courrier), true, role);
    }
    // Unrelated staff and every applicant (even the dossier's own) stay out.
    for (const role of ['assistant_dn', 's5_agent', 'r3_agent']) assert.equal(canAccessFile(staff(role), courrier), false, role);
    assert.equal(canAccessFile(applicant(7), courrier), false);
    assert.equal(canAccessFile(applicant(8), courrier), false);
    // Historical closure files (no courrier): DN only, as before.
    const historical = dossier('M3', 'phase_closure_document');
    for (const role of ['reception', 'assistant_dg']) assert.equal(canAccessFile(staff(role), historical), false, role);
    assert.equal(canAccessFile(staff('dn_agent'), historical), true);
    // The flag never widens another owner type of the phase.
    const other: FileContext = { ...(dossier('M3') as Extract<FileContext, { kind: 'dossier' }>), closureCourrier: true };
    assert.equal(canAccessFile(staff('reception'), other), false);
  });

  it('gives each staff role exactly the stages it can read', () => {
    const matrix: Record<string, string[]> = {
      dg_circuit: ['reception', 'assistant_dg', 'dn_agent', 'dn_supervisor'],
      dn_annotation: ['assistant_dn', 'dn_agent', 'dn_supervisor'],
      M3: ['dn_agent', 'dn_supervisor'],
      M4: ['dn_agent', 'dn_supervisor'],
      M5: ['dn_agent', 'dn_supervisor', 's5_agent'],
      // INSPECTION-V2G - r3_agent no longer reads every generic M6 file (Finance documents included).
      M6: ['dn_agent', 'dn_supervisor', 's5_agent'],
      M7: ['dn_agent', 'dn_supervisor', 's5_agent'],
    };
    const roles = ['reception', 'assistant_dg', 'assistant_dn', 'dn_agent', 'dn_supervisor', 's5_agent', 'r3_agent'];
    for (const [stage, allowed] of Object.entries(matrix)) {
      for (const role of roles) {
        assert.equal(canAccessFile(staff(role), dossier(stage)), allowed.includes(role), `${role} on ${stage}`);
      }
    }
  });

  it('INSPECTION-V2H-H1 - certificate documents are DN / SU only; Finance keeps the M7 invoice and proof', () => {
    const certificate = dossier('M7', 'certificate_document');
    for (const role of ['dn_agent', 'dn_supervisor', 'SU']) assert.equal(canAccessFile(staff(role), certificate), true, role);
    for (const role of ['s5_agent', 'r3_agent', 'reception', 'assistant_dg', 'assistant_dn', 'assistant_dj']) {
      assert.equal(canAccessFile(staff(role), certificate), false, role);
    }
    assert.equal(canAccessFile(applicant(7), certificate), false, 'owning applicant');
    assert.equal(canAccessFile(applicant(8), certificate), false, 'foreign applicant');
    for (const ownerType of ['payment_invoice', 'payment_proof']) {
      const finance = dossier('M7', ownerType);
      assert.equal(canAccessFile(staff('s5_agent'), finance), true, ownerType);
      assert.equal(canAccessFile(staff('dn_agent'), finance), true, ownerType);
      assert.equal(canAccessFile(applicant(7), finance), true, ownerType);
      assert.equal(canAccessFile(applicant(8), finance), false, ownerType);
    }
  });

  it('INSPECTION-V2H-H2A - M7 letters: current version only; DN and SU; the owning applicant once returned; no M7 stage fallback', () => {
    const letter = (current: boolean, finalized: boolean, applicantId = 7): FileContext => ({ ...dossier('M7', 'm7_document_deliverable', applicantId), currentM7Deliverable: current, m7DeliverableFinalized: finalized } as FileContext);
    for (const finalized of [false, true]) {
      for (const role of ['dn_agent', 'dn_supervisor', 'SU']) assert.equal(canAccessFile(staff(role), letter(true, finalized)), true, role + finalized);
      for (const role of ['s5_agent', 'r3_agent', 'reception', 'assistant_dg', 'assistant_dn', 'assistant_dj']) {
        assert.equal(canAccessFile(staff(role), letter(true, finalized)), false, role + finalized);
      }
    }
    assert.equal(canAccessFile(applicant(7), letter(true, false)), false, 'uploaded, not returned');
    assert.equal(canAccessFile(applicant(7), letter(true, true)), true, 'returned');
    assert.equal(canAccessFile(applicant(8), letter(true, true)), false, 'foreign applicant');
    assert.equal(canAccessFile(applicant(7), letter(false, true)), false, 'replaced version');
    assert.equal(canAccessFile(staff('dn_agent'), letter(false, false)), false, 'replaced version, DN');
    assert.equal(canAccessFile(staff('SU'), letter(false, false)), true, 'SU maintenance');
  });

  it('INSPECTION-V2H-H2B - M7 closure courrier: DN, SU and courrier roles; the applicant only its signed return; never Finance or CI', () => {
    const courrier = (signed: boolean, applicantId = 7): FileContext => ({ ...dossier('M7', 'phase_closure_document', applicantId), closureCourrier: true, ...(signed ? { applicantSignedClosure: true } : {}) } as FileContext);
    for (const role of ['dn_agent', 'dn_supervisor', 'SU', 'reception', 'assistant_dg']) assert.equal(canAccessFile(staff(role), courrier(false)), true, role);
    for (const role of ['s5_agent', 'r3_agent', 'assistant_dn', 'assistant_dj']) {
      assert.equal(canAccessFile(staff(role), courrier(false)), false, role);
      assert.equal(canAccessFile(staff(role), courrier(true)), false, role);
    }
    assert.equal(canAccessFile(applicant(7), courrier(false)), false, 'draft');
    assert.equal(canAccessFile(applicant(7), courrier(true)), true, 'signed return');
    assert.equal(canAccessFile(applicant(8), courrier(true)), false, 'foreign applicant');
    const noCircuit = { ...dossier('M7', 'phase_closure_document'), closureCourrier: false } as FileContext;
    assert.equal(canAccessFile(staff('reception'), noCircuit), false);
    assert.equal(canAccessFile(staff('s5_agent'), noCircuit), false, 'no M7 stage fallback for Finance');
    // M5 keeps its stage rule (Finance included), unchanged.
    assert.equal(canAccessFile(staff('s5_agent'), dossier('M5', 'phase_closure_document')), true);
  });

  it('keeps the Directeur DN annotation internal: no applicant, no reception, SU yes', () => {
    const annotation = dossier('dn_annotation', 'dg_circuit_document');
    assert.equal(canAccessFile(applicant(7), annotation), false);
    assert.equal(canAccessFile(staff('reception'), annotation), false);
    assert.equal(canAccessFile(staff('assistant_dg'), annotation), false);
    assert.equal(canAccessFile(staff('assistant_dn'), annotation), true);
    assert.equal(canAccessFile(staff('dn_agent'), annotation), true);
    assert.equal(canAccessFile(staff('dn_supervisor'), annotation), true);
    assert.equal(canAccessFile(staff('SU'), annotation), true);
    // The DG circuit stays applicant-visible and out of reach for assistant_dn.
    const dg = dossier('dg_circuit', 'dg_circuit_document');
    assert.equal(canAccessFile(applicant(7), dg), true);
    assert.equal(canAccessFile(staff('assistant_dn'), dg), false);
  });

  it('opens current active templates to any authenticated user, history to DN only', () => {
    const current: FileContext = { kind: 'template', active: true, isCurrent: true };
    const past: FileContext = { kind: 'template', active: true, isCurrent: false };
    const inactive: FileContext = { kind: 'template', active: false, isCurrent: true };
    assert.equal(canAccessFile(applicant(99), current), true);
    assert.equal(canAccessFile(staff('reception'), current), true);
    for (const context of [past, inactive]) {
      assert.equal(canAccessFile(applicant(99), context), false);
      assert.equal(canAccessFile(staff('reception'), context), false);
      assert.equal(canAccessFile(staff('dn_agent'), context), true);
      assert.equal(canAccessFile(staff('dn_supervisor'), context), true);
    }
  });

  it('limits reports to dn_supervisor', () => {
    assert.equal(canAccessFile(staff('dn_supervisor'), { kind: 'report' }), true);
    assert.equal(canAccessFile(staff('dn_agent'), { kind: 'report' }), false);
    assert.equal(canAccessFile(applicant(7), { kind: 'report' }), false);
  });

  it('refuses unresolvable files to everyone but SU', () => {
    assert.equal(canAccessFile(staff('dn_supervisor'), { kind: 'unresolvable' }), false);
    assert.equal(canAccessFile(applicant(7), { kind: 'unresolvable' }), false);
  });

  it('refuses an unknown stage rather than guessing', () => {
    assert.equal(canAccessFile(staff('dn_agent'), dossier('M9')), false);
  });

  it('keeps D2 evidence internal to current evidence, final-team members and DN readers', () => {
    for (const ownerType of ['inspection_supervision_report', 'inspection_fnc']) {
      const current: FileContext = {
        ...dossier('M6', ownerType),
        currentResultEvidence: true,
        resultEvidenceMember: false,
      } as FileContext;
      const member: FileContext = { ...current, resultEvidenceMember: true } as FileContext;
      assert.equal(canAccessFile({ kind: 'staff', userId: 10, roles: ['reception'] }, member), true);
      assert.equal(canAccessFile(staff('dn_agent'), current), true);
      assert.equal(canAccessFile(staff('dn_supervisor'), current), true);
      assert.equal(canAccessFile(staff('s5_agent'), current), false);
      assert.equal(canAccessFile(staff('r3_agent'), current), false);
      assert.equal(canAccessFile({ kind: 'staff', userId: 10, roles: ['assistant_dn'] }, current), false);
      assert.equal(canAccessFile(applicant(7), member), false);
      assert.equal(canAccessFile(applicant(8), member), false);
      assert.equal(canAccessFile({ kind: 'staff', userId: 11, roles: ['reception'] }, { ...member, resultEvidenceMember: false } as FileContext), false);
      assert.equal(canAccessFile(staff('SU'), current), true, 'existing SU read support remains read-only');
      assert.equal(canAccessFile(staff('dn_agent'), { ...current, currentResultEvidence: false } as FileContext), false);
    }
  });

  it('gives the owning applicant only the current prepared CR before completion', () => {
    const prepared = {
      ...dossier('M6', 'inspection_closure_meeting_cr'),
      currentResultEvidence: true,
      preparedClosureForSignature: true,
      resultEvidenceCompleted: false,
    } as FileContext;
    assert.equal(canAccessFile(applicant(7), prepared), true);
    assert.equal(canAccessFile(applicant(8), prepared), false);
    assert.equal(canAccessFile(applicant(7), { ...prepared, currentResultEvidence: false } as FileContext), false);
    assert.equal(canAccessFile(applicant(7), { ...prepared, resultEvidenceCompleted: true } as FileContext), false);
    assert.equal(canAccessFile(applicant(7), {
      ...prepared, ownerType: 'inspection_closure_meeting_cr_signed', preparedClosureForSignature: false,
    } as FileContext), false);
  });

  it('publishes only current D2 evidence and the final signed CR after completion', () => {
    for (const ownerType of [
      'inspection_supervision_report', 'inspection_fnc', 'inspection_closure_meeting_cr_signed',
    ]) {
      const published = {
        ...dossier('M6', ownerType), currentResultEvidence: true, resultEvidenceCompleted: true,
        finalClosureCr: ownerType === 'inspection_closure_meeting_cr_signed',
      } as FileContext;
      assert.equal(canAccessFile(applicant(7), published), true, ownerType);
      assert.equal(canAccessFile(applicant(8), published), false, ownerType);
      assert.equal(canAccessFile(applicant(7), { ...published, resultEvidenceCompleted: false } as FileContext), false, ownerType);
    }
  });

  it('keeps every PAC revision readable only by its owner, final team and DN readers', () => {
    const pac = { ...dossier('M6', 'inspection_fnc_pac'), currentResultEvidence: true, resultEvidenceMember: false } as FileContext;
    assert.equal(canAccessFile(applicant(7), pac), true);
    assert.equal(canAccessFile(applicant(8), pac), false);
    assert.equal(canAccessFile({ kind: 'staff', userId: 10, roles: ['reception'] }, { ...pac, resultEvidenceMember: true } as FileContext), true);
    assert.equal(canAccessFile(staff('dn_agent'), pac), true);
    assert.equal(canAccessFile(staff('s5_agent'), pac), false);
    assert.equal(canAccessFile(staff('r3_agent'), pac), false);
  });
});

describe('INSPECTION-V2F-F2 - FB-24 closure courriers', () => {
  const courrier = (ownerType: string, flags: { active?: boolean; completed?: boolean; member?: boolean } = {}) => ({
    ...dossier('M6', ownerType),
    currentM6ClosureCourrier: true,
    m6ClosureAttemptActive: flags.active ?? false,
    m6ClosureCompleted: flags.completed ?? false,
    resultEvidenceMember: flags.member ?? false,
  });
  const OFFICIAL = 'inspection_m6_closure_courrier';
  const SIGNED = 'inspection_m6_closure_courrier_signed';

  it('the owning applicant reads only the signed return of a trusted closure', () => {
    assert.equal(canAccessFile(applicant(7), courrier(SIGNED, { completed: true })), true);
    assert.equal(canAccessFile(applicant(8), courrier(SIGNED, { completed: true })), false);
    assert.equal(canAccessFile(applicant(7), courrier(SIGNED, { completed: false })), false);
    assert.equal(canAccessFile(applicant(7), courrier(OFFICIAL, { completed: true })), false);
    assert.equal(canAccessFile(applicant(7), courrier(OFFICIAL, { active: true })), false);
  });

  it('Reception / Assistant DG: the official courrier while active, both once trusted; never other roles', () => {
    for (const role of ['reception', 'assistant_dg']) {
      assert.equal(canAccessFile(staff(role), courrier(OFFICIAL, { active: true })), true, role);
      assert.equal(canAccessFile(staff(role), courrier(SIGNED, { active: true })), false, role);
      assert.equal(canAccessFile(staff(role), courrier(OFFICIAL, { completed: true })), true, role);
      assert.equal(canAccessFile(staff(role), courrier(SIGNED, { completed: true })), true, role);
      assert.equal(canAccessFile(staff(role), courrier(OFFICIAL)), false, role);
    }
    for (const role of ['s5_agent', 'r3_agent', 'assistant_dn']) {
      assert.equal(canAccessFile(staff(role), courrier(SIGNED, { completed: true })), false, role);
    }
    assert.equal(canAccessFile(staff('r3_agent'), courrier(SIGNED, { completed: true, member: true })), true);
    assert.equal(canAccessFile(applicant(7), { ...courrier(SIGNED, { completed: true }), currentM6ClosureCourrier: false } as FileContext), false);
  });
});

describe('INSPECTION-V2G-G1 - Cellule Inspection oversight file grants', () => {
  // `oversightReader` is the database re-read; the token role alone never grants.
  const ci = staff('r3_agent');
  const reader = <T extends object>(context: T, oversightReader = true) => ({ ...context, oversightReader }) as unknown as FileContext;
  const OFFICIAL = 'inspection_m6_closure_courrier';
  const SIGNED = 'inspection_m6_closure_courrier_signed';
  const courrier = (ownerType: string, flags: { active?: boolean; completed?: boolean }) => ({
    ...dossier('M6', ownerType), currentM6ClosureCourrier: true,
    m6ClosureAttemptActive: flags.active ?? false, m6ClosureCompleted: flags.completed ?? false,
  });

  it('allows exactly the approved owners, each under its current/authoritative condition', () => {
    assert.equal(canAccessFile(ci, reader({ ...dossier('M6', 'inspection_audit_plan'), currentAuditPlan: true })), true);
    assert.equal(canAccessFile(ci, reader({ ...dossier('M6', 'inspection_audit_plan'), currentAuditPlan: false })), false, 'superseded plan');
    for (const ownerType of ['inspection_supervision_report', 'inspection_fnc']) {
      assert.equal(canAccessFile(ci, reader({ ...dossier('M6', ownerType), currentResultEvidence: true })), true, ownerType);
      assert.equal(canAccessFile(ci, reader({ ...dossier('M6', ownerType), currentResultEvidence: false })), false, ownerType);
    }
    assert.equal(canAccessFile(ci, reader({ ...dossier('M6', 'inspection_fnc_pac'), currentResultEvidence: true })), true, 'PAC current or history');
    const signedCr = { ...dossier('M6', 'inspection_closure_meeting_cr_signed'), currentResultEvidence: true, finalClosureCr: true };
    assert.equal(canAccessFile(ci, reader({ ...signedCr, resultEvidenceCompleted: true })), true);
    assert.equal(canAccessFile(ci, reader({ ...signedCr, resultEvidenceCompleted: false })), false, 'signed CR before completion');
    assert.equal(canAccessFile(ci, reader({ ...dossier('M6', 'inspection_closure_meeting_cr'), currentResultEvidence: true, preparedClosureForSignature: true, resultEvidenceCompleted: true })), false, 'prepared CR');
    assert.equal(canAccessFile(ci, reader(courrier(OFFICIAL, { active: true }))), true);
    assert.equal(canAccessFile(ci, reader(courrier(OFFICIAL, { completed: true }))), true);
    assert.equal(canAccessFile(ci, reader(courrier(SIGNED, { completed: true }))), true);
    assert.equal(canAccessFile(ci, reader(courrier(SIGNED, { active: true }))), false, 'signed before trusted completion');
    assert.equal(canAccessFile(ci, reader(courrier(OFFICIAL, {}))), false, 'cancelled attempt');
    assert.equal(canAccessFile(ci, reader({ ...courrier(SIGNED, { completed: true }), currentM6ClosureCourrier: false })), false);
  });

  it('denies Finance, generic closure, certificate and unrelated files even with live oversight', () => {
    for (const ownerType of ['payment_invoice', 'payment_proof', 'meeting_report', 'phase_closure_document']) {
      assert.equal(canAccessFile(ci, reader(dossier('M6', ownerType))), false, ownerType);
    }
    assert.equal(canAccessFile(ci, reader({ ...dossier('M6', 'phase_closure_document'), closureCourrier: true })), false);
    assert.equal(canAccessFile(ci, reader(dossier('M7', 'certificate_document'))), false);
    assert.equal(canAccessFile(ci, reader(dossier('M5', 'payment_invoice'))), false);
    assert.equal(canAccessFile(ci, reader(dossier('team_proposal', 'dossier_team_proposal'))), false);
  });

  it('the token role alone (no live oversight) opens no inspection owner', () => {
    for (const context of [
      { ...dossier('M6', 'inspection_audit_plan'), currentAuditPlan: true },
      { ...dossier('M6', 'inspection_fnc'), currentResultEvidence: true },
      { ...dossier('M6', 'inspection_fnc_pac'), currentResultEvidence: true },
      courrier(SIGNED, { completed: true }),
    ]) assert.equal(canAccessFile(ci, reader(context, false)), false);
  });
});
