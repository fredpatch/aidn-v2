import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { derivePreliminaryWorkflow } from './preliminary-workflow.view.js';
import type { PreliminaryArtifacts } from './preliminary-workflow.facts.js';
import * as artifactFacts from './preliminary-workflow.facts.js';

function facts(overrides: Partial<PreliminaryArtifacts> = {}): PreliminaryArtifacts {
  return {
    request: { id: 1, status: 'in_progress' },
    phase: { id: 10, status: 'open' },
    orientation: null,
    preliminaryMeeting: null,
    preEvaluation: null,
    firstDgCircuit: null,
    directorDnCircuit: null,
    secondDgCircuit: null,
    teamProposal: null,
    legalDecision: null,
    finalTeam: null,
    closure: null,
    ...overrides,
  } as PreliminaryArtifacts;
}
const held = {
  id: 20,
  status: 'held',
  finalCrDocumentUrl: '/api/files/1',
  signedCrDocumentUrl: null,
} as NonNullable<PreliminaryArtifacts['orientation']>;
const returned = { status: 'pending_review', fileUrl: '/api/files/2' } as NonNullable<
  PreliminaryArtifacts['firstDgCircuit']
>;

describe('PRELIM-V2B domain availability', () => {
  it('retires publication availability once the preliminary form was made available', () => {
    assert.equal(
      derivePreliminaryWorkflow(facts({ orientation: held })).capabilities.makeFormAvailable,
      true
    );
    assert.equal(
      derivePreliminaryWorkflow(
        facts({
          orientation: held,
          preEvaluation: { madeAvailableAt: new Date(), submittedFileUrl: null } as NonNullable<
            PreliminaryArtifacts['preEvaluation']
          >,
        })
      ).capabilities.makeFormAvailable,
      false
    );
  });
  it('offers the final preliminary report only while held, open and unfrozen', () => {
    const meeting = { ...held, meetingType: 'preliminary' as const, finalCrDocumentUrl: null };
    const available = (overrides: Partial<PreliminaryArtifacts> = {}) =>
      derivePreliminaryWorkflow(facts({ preliminaryMeeting: meeting, ...overrides }))
        .preliminaryMeeting?.canUploadReport;
    assert.equal(available(), true);
    assert.equal(
      available({ preliminaryMeeting: { ...meeting, crDocumentUrl: '/api/files/7' } }),
      true
    );
    assert.equal(available({ preliminaryMeeting: { ...meeting, status: 'scheduled' } }), false);
    assert.equal(
      available({ preliminaryMeeting: { ...meeting, signedCrDocumentUrl: '/api/files/8' } }),
      false
    );
    assert.equal(
      available({ preliminaryMeeting: { ...meeting, finalCrDocumentUrl: '/api/files/9' } }),
      false
    );
    assert.equal(
      available({ phase: { id: 10, status: 'closed' } } as Partial<PreliminaryArtifacts>),
      false
    );
    assert.equal(
      available({ request: { id: 1, status: 'cancelled' } } as Partial<PreliminaryArtifacts>),
      false
    );
  });
  it('marks proposal documents invalidated only after a previous version was trashed and its URL cleared', () => {
    assert.equal(artifactFacts.proposalDocumentInvalidated(null, []), false);
    assert.equal(
      artifactFacts.proposalDocumentInvalidated(null, [
        { isCurrent: false, trashedAt: new Date() },
      ]),
      true
    );
    assert.equal(
      artifactFacts.proposalDocumentInvalidated('/api/files/9', [
        { isCurrent: false, trashedAt: new Date() },
      ]),
      false
    );
    assert.equal(
      artifactFacts.proposalDocumentInvalidated(null, [{ isCurrent: true, trashedAt: null }]),
      false
    );
  });
  it('freezes prepared report uploads after applicant signature or finalization, while allowing on-site finalization after applicant signature', () => {
    const signed = derivePreliminaryWorkflow(
      facts({
        orientation: { ...held, finalCrDocumentUrl: null, signedCrDocumentUrl: '/api/files/4' },
      })
    );
    assert.equal(signed.capabilities.uploadPreparedOrientationReport, false);
    assert.equal(signed.capabilities.finalizeOrientationReport, true);
    assert.equal(
      derivePreliminaryWorkflow(facts({ orientation: held })).capabilities
        .uploadPreparedOrientationReport,
      false
    );
  });
  it('opens only when the authoritative intake DN readiness permits it and M3 does not exist', () => {
    assert.equal(
      derivePreliminaryWorkflow(facts({ phase: null, openingReady: true })).capabilities.openPhase,
      true
    );
    assert.equal(
      derivePreliminaryWorkflow(facts({ phase: null, openingReady: false })).capabilities.openPhase,
      false
    );
    assert.equal(
      derivePreliminaryWorkflow(facts({ openingReady: true })).capabilities.openPhase,
      false
    );
  });
  it('requires the legal decision and final team before preliminary scheduling', () => {
    const team = { id: 40, memberIds: [4], approvalNumber: 'FINAL' } as NonNullable<
      PreliminaryArtifacts['finalTeam']
    >;
    const legal = {
      id: 50,
      proposalId: 30,
      status: 'decision_uploaded',
      decisionDocumentUrl: '/api/files/5',
    } as NonNullable<PreliminaryArtifacts['legalDecision']>;
    assert.equal(
      derivePreliminaryWorkflow(facts({ finalTeam: team })).capabilities.schedulePreliminary,
      false
    );
    assert.equal(
      derivePreliminaryWorkflow(facts({ legalDecision: legal })).capabilities.schedulePreliminary,
      false
    );
    assert.equal(
      derivePreliminaryWorkflow(facts({ finalTeam: team, legalDecision: legal })).capabilities
        .schedulePreliminary,
      true
    );
    assert.equal(
      derivePreliminaryWorkflow(
        facts({
          finalTeam: team,
          legalDecision: legal,
          preliminaryMeeting: { ...held, status: 'scheduled' },
        })
      ).capabilities.managePreliminary,
      true
    );
  });
  it('exposes readiness refusal and schedules orientation independently of the next-action label', () => {
    const model = derivePreliminaryWorkflow(facts());
    assert.deepEqual(model.readiness, {
      ready: false,
      blockerCode: 'ORIENTATION_NOT_HELD',
      blockerMessage: 'La réunion d’orientation doit être tenue.',
    });
    assert.equal(model.capabilities.scheduleOrientation, true);
    assert.equal(model.capabilities.manageOrientation, false);
    assert.equal(model.capabilities.depositClosure, false);
  });
  it('allows on-site finalization even when a prepared report is awaiting applicant signature', () => {
    const model = derivePreliminaryWorkflow(
      facts({ orientation: { ...held, finalCrDocumentUrl: null, crDocumentUrl: '/api/files/3' } })
    );
    assert.equal(model.nextAction?.key, 'sign_orientation_report');
    assert.equal(model.capabilities.finalizeOrientationReport, true);
    assert.equal(model.capabilities.uploadPreparedOrientationReport, true);
  });
  it('allows proposal correction only after both returns and freezes it at CI or legal transmission', () => {
    const base = facts({
      orientation: held,
      firstDgCircuit: returned,
      directorDnCircuit: returned,
      teamProposal: {
        id: 30,
        memberIds: [4],
        proposedApprovalNumber: 'A',
        proposalDocumentUrl: '/api/files/3',
        currentDocumentAvailable: true,
        membersEligible: true,
        ciValidatedAt: null,
      } as NonNullable<PreliminaryArtifacts['teamProposal']>,
    });
    const model = derivePreliminaryWorkflow(base);
    assert.equal(model.capabilities.editProposal, true);
    assert.equal(model.capabilities.uploadProposalDocument, true);
    assert.equal(model.capabilities.validateCi, true);
    assert.equal(model.capabilities.sendProposalToDg, false);
    const validated = derivePreliminaryWorkflow({
      ...base,
      teamProposal: { ...base.teamProposal!, ciValidatedAt: new Date() },
    });
    assert.equal(validated.capabilities.editProposal, false);
    assert.equal(validated.capabilities.uploadProposalDocument, false);
    assert.equal(validated.capabilities.sendProposalToDg, true);
    assert.equal(
      derivePreliminaryWorkflow({ ...base, directorDnCircuit: null }).capabilities.editProposal,
      false
    );
    assert.equal(
      derivePreliminaryWorkflow({
        ...base,
        legalDecision: { id: 1 } as NonNullable<PreliminaryArtifacts['legalDecision']>,
      }).capabilities.editProposal,
      false
    );
  });
  it('permits scheduling again after absence or cancellation but only manages a scheduled meeting', () => {
    for (const status of ['no_show', 'file_cancelled', 'held', 'scheduled'] as const) {
      const model = derivePreliminaryWorkflow(facts({ orientation: { ...held, status } }));
      assert.equal(
        model.capabilities.scheduleOrientation,
        ['no_show', 'file_cancelled'].includes(status)
      );
      assert.equal(model.capabilities.manageOrientation, status === 'scheduled');
    }
  });
  it('offers legacy DN recovery only when the first returned circuit has a usable current file', () => {
    const base = facts({
      orientation: held,
      firstDgCircuit: { ...returned, currentDocumentAvailable: true },
    });
    assert.equal(derivePreliminaryWorkflow(base).capabilities.ensureDirectorDnCircuit, true);
    assert.equal(
      derivePreliminaryWorkflow({
        ...base,
        firstDgCircuit: { ...returned, currentDocumentAvailable: false },
      }).capabilities.ensureDirectorDnCircuit,
      false
    );
    assert.equal(
      derivePreliminaryWorkflow({ ...base, directorDnCircuit: returned }).capabilities
        .ensureDirectorDnCircuit,
      false
    );
  });
  it('keeps every command unavailable for closed phases and closed dossiers with legacy artifacts', () => {
    for (const f of [
      facts({ phase: { id: 10, status: 'closed' } as PreliminaryArtifacts['phase'] }),
      ...['completed', 'cancelled', 'rejected'].map((status) =>
        facts({ request: { id: 1, status } })
      ),
    ]) {
      const model = derivePreliminaryWorkflow(f);
      assert.ok(Object.values(model.capabilities).every((value) => value === false));
      assert.equal(model.nextAction, null);
    }
  });
});

it('requires real prepared and signed evidence before preliminary finalization', () => {
  const preliminaryMeeting = {
    ...held,
    meetingType: 'preliminary',
    finalCrDocumentUrl: null,
    crDocumentUrl: '/api/files/7',
    signedCrDocumentUrl: '/api/files/8',
  } as NonNullable<PreliminaryArtifacts['preliminaryMeeting']>;
  const model = (proof = false) =>
    derivePreliminaryWorkflow(
      facts({
        preliminaryMeeting,
        preliminaryReportEvidence: { prepared: proof, signed: proof, final: false },
      })
    );
  assert.equal(model().capabilities.finalizePreliminaryReport, false);
  assert.equal(model(true).capabilities.finalizePreliminaryReport, true);
  assert.equal(
    derivePreliminaryWorkflow(
      facts({
        preliminaryMeeting: { ...preliminaryMeeting, finalCrDocumentUrl: '/api/files/9' },
        preliminaryReportEvidence: { prepared: true, signed: true, final: true },
      })
    ).capabilities.finalizePreliminaryReport,
    false
  );
});

it('explains the final preliminary CR blocker and assigns each report step to its actor', () => {
  const complete = facts({
    orientation: held,
    preEvaluation: { submittedFileUrl: '/api/files/1' },
    firstDgCircuit: returned,
    directorDnCircuit: returned,
    teamProposal: {
      memberIds: [4],
      proposedApprovalNumber: 'A',
      proposalDocumentUrl: '/api/files/2',
      ciValidatedAt: new Date(),
    },
    secondDgCircuit: returned,
    legalDecision: { status: 'decision_uploaded', decisionDocumentUrl: '/api/files/3' },
    finalTeam: { memberIds: [4], approvalNumber: 'A' },
    preliminaryMeeting: { ...held, finalCrDocumentUrl: null, crDocumentUrl: null },
  } as Partial<PreliminaryArtifacts>);
  const model = derivePreliminaryWorkflow(complete);
  assert.equal(model.readiness.blockerCode, 'PRELIMINARY_FINAL_REPORT_REQUIRED');
  assert.equal(
    model.readiness.blockerMessage,
    'Le CR final de la réunion préliminaire est requis.'
  );
  assert.equal(model.nextAction?.label, 'Déposer le compte rendu préliminaire');
  assert.equal(model.nextAction?.owner.label, 'Équipe DN');
});
