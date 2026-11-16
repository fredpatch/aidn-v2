import type { PreliminaryWorkflow } from '../lib/api/preliminary-workflow.types';

/** Minimal server projection for tests which focus on shared dossier/closure UI. */
export function preliminaryWorkflowFixture(
  overrides: Partial<PreliminaryWorkflow> = {}
): PreliminaryWorkflow {
  return {
    request: { id: 42, status: 'in_progress' },
    phase: null,
    workflowStage: 'opening',
    nextAction: null,
    readiness: {
      ready: false,
      blockerCode: 'PHASE_NOT_OPEN',
      blockerMessage: 'La phase doit être ouverte.',
    },
    capabilities: {
      openPhase: false,
      scheduleOrientation: false,
      manageOrientation: false,
      uploadPreparedOrientationReport: false,
      finalizeOrientationReport: false,
      finalizePreliminaryReport: false,
      makeFormAvailable: false,
      editProposal: false,
      uploadProposalDocument: false,
      validateCi: false,
      sendProposalToDg: false,
      ensureDirectorDnCircuit: false,
      finalizeTeam: false,
      schedulePreliminary: false,
      managePreliminary: false,
      depositClosure: false,
    },
    orientation: null,
    orientationReport: null,
    preEvaluation: null,
    firstDgCircuit: null,
    directorDnCircuit: null,
    secondDgCircuit: null,
    teamProposal: null,
    ciValidation: null,
    legalDecision: null,
    finalTeam: null,
    preliminaryMeeting: null,
    closure: null,
    ...overrides,
  };
}
