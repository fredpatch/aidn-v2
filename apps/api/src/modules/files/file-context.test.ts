import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAssetContext, type AssetForContext, type FileContextStore } from './file-context.js';
import { canAccessFile } from './file-access.policy.js';

const REQUEST = { id: 1, applicantId: 7 };
const phases: Record<number, { requestId: number; phaseCode: string }> = {
  30: { requestId: 1, phaseCode: 'M3' },
  40: { requestId: 1, phaseCode: 'M4' },
  50: { requestId: 1, phaseCode: 'M5' },
  60: { requestId: 1, phaseCode: 'M6' },
  61: { requestId: 999, phaseCode: 'M6' }, // request missing
};

const store: FileContextStore = {
  async findInspectionAuditPlan() { return null; },
  async findInspectionResultEvidence() { return null; },
  async findInspectionPacSubmission() { return null; },
  async findInspectionM6ClosureCourrier() { return null; },
  async isFormalGateCircuitSource() { return false; },
  async findSignedPreliminaryClosure() { return null; },
  async findSignedM7Closure() { return null; },
  async findProposalRequest(id){return id===96?1:null;},
  async findLegalDecisionRequest(id) { return id === 95 ? 1 : null; },
  async findRequestApplicant(requestId) {
    return requestId === REQUEST.id ? REQUEST.applicantId : null;
  },
  async findDgCircuit(id) {
    if (id === 10) return { requestId: 1, entityType: 'formal_request_dn_annotation' };
    if (id === 8) return { requestId: 1, entityType: 'pre_evaluation_dn_annotation' };
    if (id === 9) return { requestId: 1, entityType: 'pre_evaluation_proposal' };
    if (id === 7) return { requestId: 1, entityType: 'dn_director_annotation' };
    return id === 5 ? { requestId: 1, entityType: 'intake_request' } : null;
  },
  async findPhase(id) {
    return phases[id] ?? null;
  },
  // WORKFLOW-FOUNDATION-1B - the M3 phase (30) has a closure courrier.
  async hasPhaseClosureCircuit(phaseId) {
    return phaseId === 30;
  },
  async findOwnerPhaseId(ownerType, id) {
    const table: Record<string, Record<number, number>> = {
      formal_request_document: { 11: 40 },
      preliminary_evaluation_form: { 12: 30 },
      payment_invoice: { 13: 50 },
      payment_proof: { 14: 60, 15: 61 },
      meeting_report: { 16: 40 },
      meeting_report_signed: { 17: 30 },
      orientation_report_final: {18:30},
    };
    return table[ownerType]?.[id] ?? null;
  },
  async findCertificateRequest(id) {
    return id === 70 ? 1 : null;
  },
  async findM7Deliverable(id, assetId) {
    return id === 75 ? { requestId: 1, finalized: assetId === 100, current: assetId !== 101 } : null;
  },
  async findTemplate(id) {
    return id === 80 ? { active: true, fileUrl: '/api/files/100' } : id === 81 ? { active: false, fileUrl: '/uploads/t/legacy.docx' } : null;
  },
  async reportExists(id) {
    return id === 90;
  },
};

function asset(overrides: Partial<AssetForContext>): AssetForContext {
  return {
    id: 100,
    storageKey: 't/current.docx',
    linkedOwnerType: null,
    linkedOwnerId: null,
    uploadedByUserId: null,
    uploadedByApplicantId: 7,
    ...overrides,
  };
}

describe('resolveAssetContext', () => {
  it('marks only a verified M4 slot source and checks its exact slot and asset IDs', async () => {
    const lookups: number[][] = [];
    const sourceStore: FileContextStore = {
      ...store,
      async isFormalGateCircuitSource(ownerId, assetId) {
        lookups.push([ownerId, assetId]);
        return ownerId === 11 && assetId === 100;
      },
    };
    const verified = await resolveAssetContext(asset({ linkedOwnerType: 'formal_request_document', linkedOwnerId: 11 }), sourceStore);
    assert.deepEqual(verified, {
      kind: 'dossier', ownerType: 'formal_request_document', requestId: 1, applicantId: 7,
      stage: 'M4', formalGateCircuitSource: true,
    });
    const stale = await resolveAssetContext(asset({ id: 101, linkedOwnerType: 'formal_request_document', linkedOwnerId: 11 }), sourceStore);
    assert.equal('formalGateCircuitSource' in stale, false);
    await resolveAssetContext(asset({ linkedOwnerType: 'meeting_report', linkedOwnerId: 16 }), sourceStore);
    await resolveAssetContext(asset({ linkedOwnerType: 'preliminary_evaluation_form', linkedOwnerId: 12 }), sourceStore);
    assert.deepEqual(lookups, [[11, 100], [11, 101]]);
    for (const role of ['reception', 'assistant_dg']) {
      assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, verified), true);
      assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, stale), false);
    }
  });
  it('PRELIM-V2A internal documents stay staff-only; DJ can read the returned second DG source',async()=>{
    const applicant={kind:'applicant' as const,applicantId:7};
    for(const [ownerType,ownerId] of [['dossier_team_proposal',96],['dg_circuit_document',8],['dg_circuit_document',9],['dg_circuit_document',10]] as const){
      const context=await resolveAssetContext(asset({linkedOwnerType:ownerType,linkedOwnerId:ownerId}),store);
      assert.equal(canAccessFile(applicant,context),false);
      assert.equal(canAccessFile({kind:'staff',userId:1,roles:['assistant_dn']},context),true);
      assert.equal(canAccessFile({kind:'staff',userId:1,roles:['s5_agent']},context),false);
      assert.equal(canAccessFile({kind:'staff',userId:1,roles:['assistant_dj']},context),ownerId===9);
    }
    const final=await resolveAssetContext(asset({linkedOwnerType:'orientation_report_final',linkedOwnerId:18}),store);
    assert.equal(final.kind==='dossier'&&final.stage,'M3');
    assert.equal(canAccessFile(applicant,final),true);
    assert.equal(canAccessFile({kind:'applicant',applicantId:8},final),false);
  });
  it('Formal DN original and returned assets use the internal DN audience', async () => {
    const context = await resolveAssetContext(asset({ linkedOwnerType: 'dg_circuit_document', linkedOwnerId: 10 }), store);
    assert.equal(context.kind === 'dossier' && context.stage, 'dn_annotation');
    for (const role of ['assistant_dn', 'dn_agent', 'dn_supervisor']) {
      assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, context), true);
    }
    for (const role of ['reception', 'assistant_dg', 'assistant_dj', 's5_agent']) {
      assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, context), false);
    }
    assert.equal(canAccessFile({ kind: 'applicant', applicantId: 7 }, context), false);
  });
  it('resolves a legal Decision through its task and keeps it internal', async () => {
    const context = await resolveAssetContext(asset({ linkedOwnerType: 'legal_decision', linkedOwnerId: 95 }), store);
    assert.deepEqual(context, { kind: 'dossier', ownerType: 'legal_decision', requestId: 1, applicantId: 7, stage: 'legal_decision' });
    assert.equal(canAccessFile({ kind: 'applicant', applicantId: 7 }, context), false);
    assert.equal(await resolveAssetContext(asset({ linkedOwnerType: 'legal_decision', linkedOwnerId: 999 }), store).then((c) => c.kind), 'unresolvable');
  });
  it('describes an unlinked upload by its uploader', async () => {
    assert.deepEqual(await resolveAssetContext(asset({}), store), {
      kind: 'unlinked',
      uploadedByUserId: null,
      uploadedByApplicantId: 7,
    });
  });

  it('resolves DG circuit documents to the dg_circuit stage', async () => {
    assert.deepEqual(await resolveAssetContext(asset({ linkedOwnerType: 'dg_circuit_document', linkedOwnerId: 5 }), store), {
      kind: 'dossier',
      ownerType: 'dg_circuit_document',
      requestId: 1,
      applicantId: 7,
      stage: 'dg_circuit',
    });
  });

  it('resolves a Directeur DN circuit document to the dn_annotation stage', async () => {
    assert.deepEqual(await resolveAssetContext(asset({ linkedOwnerType: 'dg_circuit_document', linkedOwnerId: 7 }), store), {
      kind: 'dossier',
      ownerType: 'dg_circuit_document',
      requestId: 1,
      applicantId: 7,
      stage: 'dn_annotation',
    });
  });

  it('resolves phase-owned documents to their phase code', async () => {
    const cases: Array<[string, number, string]> = [
      ['formal_request_document', 11, 'M4'],
      ['preliminary_evaluation_form', 12, 'M3'],
      ['payment_invoice', 13, 'M5'],
      ['payment_proof', 14, 'M6'],
      ['meeting_report', 16, 'M4'],
      ['meeting_report_signed', 17, 'M3'],
      ['phase_closure_document', 50, 'M5'],
    ];
    for (const [ownerType, ownerId, stage] of cases) {
      const context = await resolveAssetContext(asset({ linkedOwnerType: ownerType, linkedOwnerId: ownerId }), store);
      assert.deepEqual(context, { kind: 'dossier', ownerType, requestId: 1, applicantId: 7, stage }, ownerType);
    }
  });

  it('WORKFLOW-FOUNDATION-1B - a closure document of a phase with a closure courrier is flagged; others are not', async () => {
    assert.deepEqual(await resolveAssetContext(asset({ linkedOwnerType: 'phase_closure_document', linkedOwnerId: 30 }), store), {
      kind: 'dossier', ownerType: 'phase_closure_document', requestId: 1, applicantId: 7, stage: 'M3', closureCourrier: true,
    });
    const historical = await resolveAssetContext(asset({ linkedOwnerType: 'phase_closure_document', linkedOwnerId: 50 }), store);
    assert.equal('closureCourrier' in historical, false);
    // Another owner type of the same phase never gets the flag.
    const declaration = await resolveAssetContext(asset({ linkedOwnerType: 'preliminary_evaluation_form', linkedOwnerId: 12 }), store);
    assert.equal('closureCourrier' in declaration, false);
  });

  it('SESSION1-MEET-2 - both CR chains: owning applicant and the DN roles only', async () => {
    for (const [ownerType, ownerId] of [['meeting_report', 16], ['meeting_report_signed', 17]] as const) {
      const context = await resolveAssetContext(asset({ linkedOwnerType: ownerType, linkedOwnerId: ownerId }), store);
      assert.equal(canAccessFile({ kind: 'applicant', applicantId: 7 }, context), true, `${ownerType}: owner`);
      assert.equal(canAccessFile({ kind: 'applicant', applicantId: 8 }, context), false, `${ownerType}: other applicant`);
      for (const role of ['dn_agent', 'dn_supervisor', 'SU']) {
        assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, context), true, `${ownerType}: ${role}`);
      }
      for (const role of ['r3_agent', 's5_agent', 'reception', 'assistant_dg', 'assistant_dn']) {
        assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, context), false, `${ownerType}: ${role}`);
      }
    }
  });

  it('an owner type nobody mapped is unresolvable (fail-closed, SU only)', async () => {
    const context = await resolveAssetContext(asset({ linkedOwnerType: 'not_mapped_yet', linkedOwnerId: 17 }), store);
    assert.deepEqual(context, { kind: 'unresolvable' });
  });

  it('resolves certificates to M7', async () => {
    const context = await resolveAssetContext(asset({ linkedOwnerType: 'certificate_document', linkedOwnerId: 70 }), store);
    assert.equal(context.kind === 'dossier' && context.stage, 'M7');
  });

  it('INSPECTION-V2H-H2A - resolves an M7 letter to M7 with its currentness and finalization', async () => {
    const ctx = async (id: number) => resolveAssetContext(asset({ id, linkedOwnerType: 'm7_document_deliverable', linkedOwnerId: 75 }), store);
    const finalized = await ctx(100);
    assert.ok(finalized.kind === 'dossier');
    assert.deepEqual([finalized.stage, finalized.currentM7Deliverable, finalized.m7DeliverableFinalized], ['M7', true, true]);
    const replaced = await ctx(101);
    assert.ok(replaced.kind === 'dossier' && replaced.currentM7Deliverable === false);
    assert.deepEqual(await resolveAssetContext(asset({ linkedOwnerType: 'm7_document_deliverable', linkedOwnerId: 76 }), store), { kind: 'unresolvable' });
  });

  it('marks templates current when the template points at this asset (stable or legacy address)', async () => {
    assert.deepEqual(await resolveAssetContext(asset({ linkedOwnerType: 'document_template', linkedOwnerId: 80 }), store), {
      kind: 'template',
      active: true,
      isCurrent: true,
    });
    assert.deepEqual(
      await resolveAssetContext(asset({ id: 101, linkedOwnerType: 'document_template', linkedOwnerId: 80 }), store),
      { kind: 'template', active: true, isCurrent: false }
    );
    assert.deepEqual(
      await resolveAssetContext(asset({ id: 102, storageKey: 't/legacy.docx', linkedOwnerType: 'document_template', linkedOwnerId: 81 }), store),
      { kind: 'template', active: false, isCurrent: true }
    );
  });

  it('resolves reports', async () => {
    assert.deepEqual(await resolveAssetContext(asset({ linkedOwnerType: 'report', linkedOwnerId: 90 }), store), { kind: 'report' });
  });

  it('is unresolvable when any link in the chain is missing', async () => {
    const broken: Array<[string, number]> = [
      ['dg_circuit_document', 6],
      ['formal_request_document', 99],
      ['payment_proof', 15],
      ['phase_closure_document', 999],
      ['certificate_document', 71],
      ['document_template', 82],
      ['report', 91],
      ['something_new', 1],
    ];
    for (const [ownerType, ownerId] of broken) {
      assert.deepEqual(
        await resolveAssetContext(asset({ linkedOwnerType: ownerType, linkedOwnerId: ownerId }), store),
        { kind: 'unresolvable' },
        `${ownerType}:${ownerId}`
      );
    }
  });
});

it('inspection plan context requires exact pinned asset evidence before applying current-only access', async () => {
  const planStore: FileContextStore = {
    ...store,
    async findInspectionAuditPlan(ownerId, assetId) {
      return assetId === 100 && [201, 202].includes(ownerId) ? { phaseId: 60, current: ownerId === 202 } : null;
    },
  };
  for (const ownerId of [201, 202]) {
    const context = await resolveAssetContext(asset({ linkedOwnerType: 'inspection_audit_plan', linkedOwnerId: ownerId }), planStore);
    assert.equal(context.kind === 'dossier' && context.currentAuditPlan, ownerId === 202);
    assert.equal(canAccessFile({ kind: 'applicant', applicantId: 7 }, context), ownerId === 202);
    assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: ['dn_agent'] }, context), true);
  }
  assert.deepEqual(await resolveAssetContext(asset({ id: 101, linkedOwnerType: 'inspection_audit_plan', linkedOwnerId: 202 }), planStore), { kind: 'unresolvable' });
});
