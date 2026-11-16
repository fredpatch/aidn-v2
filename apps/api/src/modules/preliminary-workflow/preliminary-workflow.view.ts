import { db } from '../../shared/db/index.js';
import {
  loadPreliminaryArtifacts,
  type PreliminaryArtifacts,
  preliminaryReadinessBlocker,
} from './preliminary-workflow.facts.js';
import { READINESS_BLOCKER_MESSAGES } from '../phase-closure/phase-closure.policy.js';
import { isAwaitingApplicant, isAwaitingDn } from '../meetings/meeting-confirmation.js';
import type { NextActionOwner } from '@aidn/shared';
import { isDossierClosed } from '../requests/dossier-open.js';
const owners: Record<'supervisor' | 'applicant' | 'dg' | 'dn' | 'dj' | 'team', NextActionOwner> = {
  team: { kind: 'staff', label: 'Équipe DN', roles: ['dn_agent', 'dn_supervisor', 'SU'] },
  supervisor: { kind: 'staff', label: 'Chef de service', roles: ['dn_supervisor', 'SU'] },
  applicant: { kind: 'applicant', label: 'Postulant', roles: [] },
  dg: {
    kind: 'staff',
    label: 'Réception / Assistant DG',
    roles: ['reception', 'assistant_dg', 'SU'],
  },
  dn: { kind: 'staff', label: 'Assistante DN', roles: ['assistant_dn', 'SU'] },
  dj: { kind: 'staff', label: 'Assistante DJ', roles: ['assistant_dj', 'SU'] },
};
const actionLabels: Record<string, string> = {
  open_preliminary: 'Ouvrir la phase préliminaire',
  schedule_orientation: 'Planifier la réunion d’orientation',
  confirm_orientation: 'Confirmation de l’orientation attendue',
  answer_orientation_alternate: 'Traiter la contre-proposition d’orientation',
  hold_orientation: 'Tenir la réunion d’orientation',
  sign_orientation_report: 'Compte rendu d’orientation signé attendu',
  finalize_orientation_report: 'Déposer le CR final d’orientation',
  make_form_available: 'Mettre la pré-évaluation à disposition',
  submit_form: 'Déclaration de pré-évaluation attendue',
  process_first_dg: 'Traiter le premier circuit DG',
  create_pre_evaluation_dn: 'Créer le circuit pré-évaluation Directeur DN',
  process_pre_evaluation_dn: 'Traiter le circuit pré-évaluation Directeur DN',
  complete_proposal: 'Compléter la proposition d’équipe et son formulaire',
  record_ci_validation: 'Enregistrer la validation après consultation CI',
  send_proposal_to_dg: 'Transmettre la proposition validée au DG',
  process_second_dg: 'Traiter le second circuit DG',
  upload_decision: 'Déposer la Decision juridique',
  finalize_team: 'Officialiser l’équipe et le numéro d’agrément',
  schedule_preliminary: 'Planifier la réunion préliminaire',
  confirm_preliminary: 'Confirmation de la réunion préliminaire attendue',
  answer_preliminary_alternate: 'Traiter la contre-proposition préliminaire',
  hold_preliminary: 'Tenir la réunion préliminaire',
  upload_preliminary_report: 'Déposer le compte rendu préliminaire',
  sign_preliminary_report: 'Compte rendu préliminaire signé attendu',
  finalize_preliminary_report: 'Déposer le CR final préliminaire',
  process_closure: 'Traiter le courrier de clôture',
  deposit_closure: 'Déposer le courrier de clôture',
};
/** Domain availability only. HTTP role guards remain authoritative. */
function preliminaryCapabilities(f: PreliminaryArtifacts, closed: boolean, blocker: string | null) {
  const open = !closed && f.phase?.status === 'open';
  const orientationFinal = f.orientation?.status === 'held' && !!f.orientation.finalCrDocumentUrl;
  const returnsComplete =
    orientationFinal &&
    f.firstDgCircuit?.status === 'pending_review' &&
    f.directorDnCircuit?.status === 'pending_review';
  const proposalEditable =
    open && returnsComplete && !f.teamProposal?.ciValidatedAt && !f.legalDecision && !f.finalTeam;
  const proposalComplete =
    !!f.teamProposal?.memberIds.length &&
    !!f.teamProposal.proposedApprovalNumber.trim() &&
    !!f.teamProposal.proposalDocumentUrl;
  const decisionComplete =
    f.legalDecision?.status === 'decision_uploaded' && !!f.legalDecision.decisionDocumentUrl;
  const schedulable = (meeting: PreliminaryArtifacts['orientation']) =>
    !meeting || ['no_show', 'file_cancelled'].includes(meeting.status);
  return {
    openPhase: !closed && !f.phase && f.openingReady === true,
    scheduleOrientation: open && schedulable(f.orientation),
    manageOrientation: open && f.orientation?.status === 'scheduled',
    uploadPreparedOrientationReport:
      open &&
      f.orientation?.status === 'held' &&
      !f.orientation.signedCrDocumentUrl &&
      !f.orientation.finalCrDocumentUrl,
    finalizeOrientationReport:
      open && f.orientation?.status === 'held' && !f.orientation.finalCrDocumentUrl,
    makeFormAvailable:
      open &&
      orientationFinal &&
      !f.preEvaluation?.madeAvailableAt &&
      !f.preEvaluation?.submittedFileUrl,
    editProposal: proposalEditable,
    uploadProposalDocument: proposalEditable && !!f.teamProposal,
    validateCi:
      open &&
      returnsComplete &&
      proposalComplete &&
      f.teamProposal?.currentDocumentAvailable === true &&
      f.teamProposal.membersEligible === true &&
      !f.teamProposal?.ciValidatedAt &&
      !f.legalDecision &&
      !f.finalTeam,
    sendProposalToDg:
      open &&
      returnsComplete &&
      proposalComplete &&
      f.teamProposal?.currentDocumentAvailable === true &&
      !!f.teamProposal?.ciValidatedAt &&
      !f.secondDgCircuit &&
      !f.legalDecision &&
      !f.finalTeam,
    ensureDirectorDnCircuit:
      open &&
      orientationFinal &&
      f.firstDgCircuit?.status === 'pending_review' &&
      f.firstDgCircuit.currentDocumentAvailable === true &&
      !f.directorDnCircuit,
    finalizeTeam:
      open &&
      !!f.teamProposal &&
      decisionComplete &&
      f.legalDecision?.currentDocumentAvailable === true &&
      f.legalDecision?.proposalId === f.teamProposal.id &&
      !f.finalTeam,
    schedulePreliminary:
      open && !!f.finalTeam && decisionComplete && schedulable(f.preliminaryMeeting),
    managePreliminary: open && f.preliminaryMeeting?.status === 'scheduled',
    finalizePreliminaryReport:
      open &&
      f.preliminaryMeeting?.status === 'held' &&
      !f.preliminaryMeeting.finalCrDocumentUrl &&
      f.preliminaryReportEvidence?.prepared === true &&
      f.preliminaryReportEvidence.signed === true,
    depositClosure: open && blocker === null && !f.closure,
  };
}
export function derivePreliminaryWorkflow(f: PreliminaryArtifacts) {
  let stage = 'opening',
    key = 'open_preliminary',
    owner: keyof typeof owners = 'supervisor';
  const o = f.orientation,
    p = f.preliminaryMeeting;
  if (f.phase?.status === 'closed' || isDossierClosed(f.request.status)) {
    stage = 'closed';
    key = 'none';
  } else if (!f.phase) {
    /* M1 readiness is still enforced by the opening service. */
  } else if (!o || ['no_show', 'file_cancelled'].includes(o.status)) {
    stage = 'orientation';
    key = 'schedule_orientation';
  } else if (o.status === 'scheduled') {
    stage = 'orientation';
    key = isAwaitingApplicant(o)
      ? 'confirm_orientation'
      : isAwaitingDn(o)
        ? 'answer_orientation_alternate'
        : 'hold_orientation';
    owner = isAwaitingApplicant(o) ? 'applicant' : 'supervisor';
  } else if (!o.finalCrDocumentUrl) {
    stage = 'orientation_report';
    key =
      o.crDocumentUrl && !o.signedCrDocumentUrl
        ? 'sign_orientation_report'
        : 'finalize_orientation_report';
    owner = key === 'sign_orientation_report' ? 'applicant' : 'supervisor';
  } else if (!f.preEvaluation?.madeAvailableAt && !f.preEvaluation?.submittedFileUrl) {
    stage = 'pre_evaluation';
    key = 'make_form_available';
  } else if (!f.preEvaluation?.submittedFileUrl) {
    stage = 'pre_evaluation';
    key = 'submit_form';
    owner = 'applicant';
  } else if (f.firstDgCircuit?.status !== 'pending_review') {
    stage = 'first_dg';
    key = 'process_first_dg';
    owner = 'dg';
  } else if (f.directorDnCircuit?.status !== 'pending_review') {
    stage = 'director_dn';
    key = f.directorDnCircuit ? 'process_pre_evaluation_dn' : 'create_pre_evaluation_dn';
    owner = 'dn';
  } else if (!f.teamProposal?.proposalDocumentUrl || !f.teamProposal.memberIds.length) {
    stage = 'proposal';
    key = 'complete_proposal';
  } else if (!f.teamProposal.ciValidatedAt) {
    stage = 'ci_validation';
    key = 'record_ci_validation';
  } else if (!f.secondDgCircuit) {
    stage = 'second_dg';
    key = 'send_proposal_to_dg';
    owner = 'dn';
  } else if (f.secondDgCircuit.status !== 'pending_review') {
    stage = 'second_dg';
    key = 'process_second_dg';
    owner = 'dg';
  } else if (
    f.legalDecision?.status !== 'decision_uploaded' ||
    !f.legalDecision.decisionDocumentUrl
  ) {
    stage = 'legal_decision';
    key = 'upload_decision';
    owner = 'dj';
  } else if (!f.finalTeam?.approvalNumber.trim() || !f.finalTeam.memberIds.length) {
    stage = 'final_team';
    key = 'finalize_team';
  } else if (!p || ['no_show', 'file_cancelled'].includes(p.status)) {
    stage = 'preliminary_meeting';
    key = 'schedule_preliminary';
  } else if (p.status !== 'held') {
    stage = 'preliminary_meeting';
    key = isAwaitingApplicant(p)
      ? 'confirm_preliminary'
      : isAwaitingDn(p)
        ? 'answer_preliminary_alternate'
        : 'hold_preliminary';
    owner = isAwaitingApplicant(p) ? 'applicant' : 'supervisor';
  } else if (!p.finalCrDocumentUrl) {
    stage = 'preliminary_report';
    key = !p.crDocumentUrl
      ? 'upload_preliminary_report'
      : !p.signedCrDocumentUrl
        ? 'sign_preliminary_report'
        : 'finalize_preliminary_report';
    owner =
      key === 'upload_preliminary_report'
        ? 'team'
        : key === 'sign_preliminary_report'
          ? 'applicant'
          : 'supervisor';
  } else {
    stage = 'closure';
    key = f.closure ? 'process_closure' : 'deposit_closure';
    owner = f.closure ? 'dg' : 'supervisor';
  }
  const blockerCode = preliminaryReadinessBlocker(f);
  return {
    ...f,
    preliminaryMeeting: p
      ? {
          ...p,
          canUploadReport:
            stage !== 'closed' &&
            f.phase?.status === 'open' &&
            p.status === 'held' &&
            !p.signedCrDocumentUrl &&
            !p.finalCrDocumentUrl,
        }
      : null,
    readiness: {
      ready: blockerCode === null,
      blockerCode,
      blockerMessage: blockerCode ? READINESS_BLOCKER_MESSAGES[blockerCode] : null,
    },
    capabilities: preliminaryCapabilities(f, stage === 'closed', blockerCode),
    workflowStage: stage,
    nextAction: key === 'none' ? null : { key, label: actionLabels[key], owner: owners[owner] },
    orientationReport: o
      ? {
          prepared: o.crDocumentUrl,
          applicantSigned: o.signedCrDocumentUrl,
          final: o.finalCrDocumentUrl,
          onSiteFinalizationAllowed:
            stage !== 'closed' && o.status === 'held' && !o.finalCrDocumentUrl,
        }
      : null,
    ciValidation: f.teamProposal
      ? {
          validatedAt: f.teamProposal.ciValidatedAt,
          validatedBy: f.teamProposal.ciValidatedBy,
          validatedByName: f.teamProposal.ciValidatedByName ?? null,
        }
      : null,
  };
}
export async function getPreliminaryWorkflow(requestId: number) {
  return db.transaction(
    async (tx) => derivePreliminaryWorkflow(await loadPreliminaryArtifacts(requestId, tx)),
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
