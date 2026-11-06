import { db } from '../../shared/db/index.js';
import {
  loadPreliminaryArtifacts,
  type PreliminaryArtifacts,
} from './preliminary-workflow.facts.js';
import { isAwaitingApplicant, isAwaitingDn } from '../meetings/meeting-confirmation.js';
import type { NextActionOwner } from '@aidn/shared';
const owners: Record<'supervisor' | 'applicant' | 'dg' | 'dn' | 'dj', NextActionOwner> = {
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
  process_closure: 'Traiter le courrier de clôture',
  deposit_closure: 'Déposer le courrier de clôture',
};
export function derivePreliminaryWorkflow(f: PreliminaryArtifacts) {
  let stage = 'opening',
    key = 'open_preliminary',
    owner: keyof typeof owners = 'supervisor';
  const o = f.orientation,
    p = f.preliminaryMeeting;
  if (
    f.phase?.status === 'closed' ||
    ['completed', 'cancelled', 'rejected'].includes(f.request.status)
  ) {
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
  } else {
    stage = 'closure';
    key = f.closure ? 'process_closure' : 'deposit_closure';
    owner = f.closure ? 'dg' : 'supervisor';
  }
  return {
    ...f,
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
      ? { validatedAt: f.teamProposal.ciValidatedAt, validatedBy: f.teamProposal.ciValidatedBy }
      : null,
  };
}
export async function getPreliminaryWorkflow(requestId: number) {
  return db.transaction(
    async (tx) => derivePreliminaryWorkflow(await loadPreliminaryArtifacts(requestId, tx)),
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
