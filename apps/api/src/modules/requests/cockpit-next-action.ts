/** SESSION1-UX-1 §7.4 - Demandes cockpit next action: who must act next
 *  (typed owner), the operational state, and the D9 open-phase resolution.
 *  Pure: the service computes the facts from its batch rows (no N+1). Staff
 *  wording stays server-side; the applicant's own wording is the portal's (D2). */
import { OPERATIONAL_OWNERS, financeInvoiceLabel, type ApplicantAction, type NextActionOwner, type OperationalState } from '@aidn/shared';
import type { RequestCockpitPhase } from './requests.types.js';

/** SESSION1-COCKPIT-1 - single source in @aidn/shared (values unchanged). */
export const OWNERS = OPERATIONAL_OWNERS;

export function phaseHref(phaseCode: string, requestId: number): string {
  if (phaseCode === 'M3') return `/demandes/${requestId}/phase-preliminaire`;
  if (phaseCode === 'M4') return `/demandes/${requestId}/phase-formelle`;
  if (phaseCode === 'M5') return `/demandes/${requestId}/evaluation-approfondie`;
  if (phaseCode === 'M6') return `/demandes/${requestId}/demonstration-inspection`;
  return `/demandes/${requestId}/delivrance`;
}

export interface CockpitFacts {
  preliminaryWorkflow?: ReturnType<typeof import('../preliminary-workflow/preliminary-workflow.view.js').derivePreliminaryWorkflow>;
  requestId: number;
  /** FINANCE-LABELS-1 - names the invoice in the Finance actions. */
  requestType: string;
  /** Effective request status. */
  status: string;
  /** Intake DG circuit. */
  circuitStatus: string | null;
  dnCircuitStatus: string | null;
  /** isPreliminaryOpenable(status, dnCircuitStatus). */
  preliminaryOpenable: boolean;
  phases: RequestCockpitPhase[];
  /** This dossier's applicant actions, server order. */
  applicantActions: ApplicantAction[];
  /** A live M3/M4 meeting of the open phase awaits the DN (counter-proposal). */
  meetingAwaitingDn: boolean;
  /** Submitted M4 documents with no evaluation or a null verdict. */
  m5DocumentsAwaitingVerdict: number;
  openPhasePayment: { status: string; invoiceFileUrl: string | null } | null;
  m6VisitHeldWithoutVerdict: boolean;
  /** M4 letter circuit or M3 pre_evaluation circuit of the open phase. */
  openPhaseCircuitStatus: string | null;
  /** WORKFLOW-FOUNDATION-1B - the open M3/M4/M5 phase's closure courrier
   *  (submitted / in_signature_circuit), null when none. */
  openPhaseClosureStatus: string | null;
  /** No closure courrier yet and the readiness policy accepts one. */
  openPhaseClosureReady: boolean;
  /** Ambiguous historical formal meetings require an explicit staff decision. */
  formalRecoveryRequired?: boolean;
  formalGateMissing?: boolean;
  formalDnRequired?: boolean;
  formalDnCircuitStatus?: string | null;
  inspectionPlan?: { applicantStatus: string; applicantComment: string | null; evidenceValid: boolean } | null;
  inspectionInvoiceAllowed?: boolean;
  inspectionExecution?: { managedInspection: boolean; executionStage: string; allowed: boolean };
  externalM6?: boolean;
}

export interface CockpitNextAction {
  nextActionLabel: string;
  nextActionDescription: string;
  nextActionHref: string | null;
  nextActionTone: 'info' | 'warning' | 'success' | 'danger';
  nextActionState: OperationalState;
  nextActionOwner: NextActionOwner | null;
  canStartPreliminary: boolean;
}

/** Staff wording for "the applicant is awaited" - the portal wording is separate (D2). */
function awaitedFromApplicant(action: ApplicantAction): string {
  switch (action.key) {
    case 'respond_inspection_audit_plan':
      return 'Réponse au plan d’audit attendue du postulant.';
    case 'meeting_confirmation':
      return 'Confirmation du rendez-vous attendue du postulant.';
    case 'inspection_closure_cr_signature':
      return 'CR de clôture signé attendu du postulant.';
    case 'inspection_pac_submission':
      return (action.count ?? 0) > 1 ? `${action.count} PAC attendus du postulant.` : 'PAC attendu du postulant.';
    case 'preliminary_declaration':
      return 'Déclaration de pré-évaluation attendue du postulant.';
    case 'formal_letter':
      return 'Lettre officielle attendue du postulant.';
    case 'formal_missing_documents':
      return `${action.count ?? 0} pièce(s) attendue(s) du postulant.`;
    case 'payment_proof':
      return action.variant === 'after_rejection'
        ? `Nouvelle preuve de paiement attendue du postulant (${action.phaseCode}).`
        : `Preuve de paiement attendue du postulant (${action.phaseCode}).`;
    case 'document_correction':
      return `${action.count ?? 0} document(s) à corriger par le postulant.`;
    case 'certificate_collection':
      return 'Retrait du certificat attendu (en personne).';
    case 'signed_meeting_report':
      return 'Compte rendu signé attendu du postulant.';
  }
}

function result(
  label: string,
  description: string,
  href: string | null,
  tone: CockpitNextAction['nextActionTone'],
  state: OperationalState,
  owner: NextActionOwner | null,
  canStartPreliminary = false
): CockpitNextAction {
  return {
    nextActionLabel: label,
    nextActionDescription: description,
    nextActionHref: href,
    nextActionTone: tone,
    nextActionState: state,
    nextActionOwner: owner,
    canStartPreliminary,
  };
}

export function resolveCockpitNextAction(facts: CockpitFacts): CockpitNextAction {
  const { requestId, status, circuitStatus, dnCircuitStatus, preliminaryOpenable, phases } = facts;

  if (status === 'completed') {
    return result(
      'Workflow terminé',
      'Dossier clos : consultation et téléchargement uniquement.',
      phaseHref('M7', requestId),
      'success',
      'done',
      null
    );
  }
  if (status === 'rejected' || status === 'cancelled') {
    // D2 - K7: a closed dossier stays viewable. Link to the last phase that
    // was started (open or closed); none started (closed during the DG
    // circuit) means there is no phase page to open.
    const lastStarted = [...phases].reverse().find((phase) => phase.status !== 'not_started');
    return result(
      status === 'rejected' ? 'Dossier rejeté' : 'Dossier annulé',
      lastStarted
        ? 'Dossier clos : consultation et téléchargement uniquement.'
        : 'Dossier clos avant la phase préliminaire : aucune page de phase à consulter.',
      lastStarted?.href ?? null,
      'danger',
      'done',
      null
    );
  }
  if (circuitStatus === 'submitted') {
    return result(
      'Impression et mise en circuit DG',
      'Le dossier attend impression et mise en circuit DG.',
      null,
      'warning',
      'action_required',
      OWNERS.reception
    );
  }
  if (circuitStatus === 'in_signature_circuit') {
    return result(
      'Annotation du DG attendue',
      'Le dossier est dans le circuit DG, en attente de l’annotation du DG. La DN le suit en lecture seule.',
      null,
      'warning',
      'waiting',
      OWNERS.assistantDg
    );
  }
  if (circuitStatus === 'pending_review' && (status === 'submitted' || status === 'pending_review') && !preliminaryOpenable) {
    // The Directeur DN signs on paper (external); the next system step is the
    // Assistante DN's, hence the staff owner with the external actor described (§7.2).
    return dnCircuitStatus === 'in_signature_circuit'
      ? result(
          'En attente du retour du Directeur DN',
          'Le dossier est chez le Directeur DN (circuit papier). L’Assistante DN enregistrera le retour annoté.',
          null,
          'warning',
          'waiting',
          OWNERS.assistantDn
        )
      : result(
          'À transmettre au Directeur DN',
          'Annotation du DG reçue. L’Assistante DN doit transmettre le dossier au Directeur DN.',
          null,
          'warning',
          'action_required',
          OWNERS.assistantDn
        );
  }
  if (preliminaryOpenable) {
    return result(
      'Ouvrir la phase préliminaire',
      'L’annotation du Directeur DN est reçue. Le Chef de service peut ouvrir M3.',
      phaseHref('M3', requestId),
      'info',
      'action_required',
      OWNERS.dn,
      true
    );
  }

  const open = phases.find((phase) => phase.status === 'open');
  if (open) return resolveOpenPhase(open, facts);

  const lastClosed = [...phases].reverse().find((phase) => phase.status === 'closed');
  if (lastClosed) {
    if (lastClosed.phaseCode === 'M6' && facts.externalM6) return result(
      'Consulter la clôture M6', 'La DN vérifie la clôture officielle avant la délivrance.', lastClosed.href, 'info', 'information', OWNERS.dn
    );
    return result(
      'Ouvrir la phase suivante',
      'La dernière phase est clôturée. La DN peut poursuivre le circuit.',
      lastClosed.href,
      'info',
      'action_required',
      OWNERS.dn
    );
  }
  return result(
    'À vérifier',
    'Le dossier ne correspond pas encore à une action DN standard.',
    null,
    'warning',
    'information',
    OWNERS.dn
  );
}

/** D9 - first match per open phase. */
/** FINANCE-LABELS-1 - the action says what Finance must do; this says what
 *  the invoice is for (shared catalog). */
function invoiceOf(open: RequestCockpitPhase, facts: CockpitFacts): string {
  return financeInvoiceLabel({ phaseCode: open.phaseCode, requestType: facts.requestType });
}

function resolveOpenPhase(open: RequestCockpitPhase, facts: CockpitFacts): CockpitNextAction {
  const href = open.href;

  // WORKFLOW-FOUNDATION-1B - the business work is done; only the closure
  // courrier keeps the phase open.
  if (facts.openPhaseClosureStatus === 'submitted') {
    return result(
      'Courrier de clôture à mettre en circuit',
      'Le courrier de clôture de la phase est déposé : à imprimer puis mettre en circuit DG.',
      href,
      'warning',
      'action_required',
      OWNERS.reception
    );
  }
  if (facts.openPhaseClosureStatus === 'in_signature_circuit') {
    return result(
      'Retour DG du courrier de clôture attendu',
      'Le courrier de clôture est dans le circuit DG. La phase sera clôturée à son retour signé.',
      href,
      'warning',
      'waiting',
      OWNERS.assistantDg
    );
  }

  if (open.phaseCode === 'M6' && facts.externalM6) return result(
    'Suivi administratif M6', 'Le traitement de l’inspection est assuré par l’application externe.', href, 'info', 'information', OWNERS.dn
  );

  if (open.phaseCode === 'M4' && facts.formalRecoveryRequired) {
    return result('Réunion formelle à réconcilier', 'La DN doit sélectionner explicitement la tentative faisant autorité dans l’historique.', href, 'warning', 'action_required', OWNERS.dn);
  }

  // 0. DN work pending in parallel: the DN never reads « en attente » while it has something to do.
  if (open.phaseCode === 'M3' && facts.preliminaryWorkflow?.workflowStage !== 'closure') {
    const next = facts.preliminaryWorkflow?.nextAction;
    if (next) return result(next.label, next.label, href, 'info',
      next.owner.kind === 'applicant' ? 'waiting' : 'action_required', next.owner);
  }
  if (facts.meetingAwaitingDn) {
    return result(
      'Contre-proposition à traiter',
      'Le postulant a proposé une autre date. La DN doit l’accepter ou la refuser.',
      href,
      'info',
      'action_required',
      OWNERS.dn
    );
  }
  if (open.phaseCode === 'M5' && facts.m5DocumentsAwaitingVerdict > 0) {
    return result(
      `Évaluer ${facts.m5DocumentsAwaitingVerdict} document(s)`,
      'Des documents déposés ou redéposés attendent l’avis de la DN.',
      href,
      'info',
      'action_required',
      OWNERS.dn
    );
  }

  if (open.phaseCode === 'M4' && facts.formalGateMissing) {
    return result('En attente du postulant', 'Le formulaire DN-AIR-R2-3-F-E-010 obligatoire doit être déposé.', href, 'warning', 'waiting', OWNERS.applicant);
  }
  if (open.phaseCode === 'M4' && facts.formalDnRequired) {
    if (facts.formalDnCircuitStatus === 'in_signature_circuit') {
      return result('En attente du retour du Directeur DN', 'Le dossier formel est dans le circuit Directeur DN.', '/circuit-directeur-dn', 'warning', 'waiting', OWNERS.assistantDn);
    }
    return result('À transmettre au Directeur DN', 'Retour DG reçu. L’Assistante DN doit préparer et traiter le circuit Directeur DN.', '/circuit-directeur-dn', 'warning', 'action_required', OWNERS.assistantDn);
  }

  // 1. Applicant expected (the shared policy).
  if (open.phaseCode === 'M6' && facts.openPhasePayment?.status === 'awaiting_invoice' && facts.openPhasePayment.invoiceFileUrl === null) {
    const plan = facts.inspectionPlan;
    if (!plan) return result('Plan d’audit à transmettre', 'La DN doit transmettre un plan d’audit validé au postulant.', href, 'info', 'action_required', OWNERS.dn);
    if (!plan.evidenceValid) return result('Plan d’audit à vérifier', 'Le fichier du plan courant doit être rétabli avant de poursuivre.', href, 'warning', 'blocked', OWNERS.dn);
    if (plan.applicantStatus === 'revision_requested') return result('Plan d’audit à réviser', plan.applicantComment ?? 'Le postulant demande une nouvelle version validée du plan.', href, 'info', 'action_required', OWNERS.dn);
    if (plan.applicantStatus === 'pending_response') return result('En attente du postulant', 'Réponse au plan d’audit attendue du postulant.', href, 'warning', 'waiting', OWNERS.applicant);
    if (!facts.inspectionInvoiceAllowed) return result('Plan d’audit à vérifier', 'Les conditions de transmission de la facture ne sont pas réunies.', href, 'warning', 'blocked', OWNERS.dn);
  }
  const awaited = facts.applicantActions.find(
    (action) => action.phaseCode === open.phaseCode && action.key !== 'signed_meeting_report' && !(open.phaseCode === 'M4' && action.key === 'formal_missing_documents')
  );
  if (awaited) {
    return result('En attente du postulant', awaitedFromApplicant(awaited), href, 'warning', 'waiting', OWNERS.applicant);
  }

  // 2. Finance.
  if (facts.openPhasePayment && facts.openPhasePayment.invoiceFileUrl === null && (open.phaseCode !== 'M6' || facts.inspectionInvoiceAllowed === true)) {
    return result(
      'Facture à transmettre',
      `${invoiceOf(open, facts)} - La facture de la phase doit être émise par le service Finance.`,
      href,
      'warning',
      'action_required',
      OWNERS.finance
    );
  }
  if (facts.openPhasePayment?.status === 'pending_validation') {
    return result(
      'Preuve de paiement à valider',
      `${invoiceOf(open, facts)} - La preuve de paiement du postulant doit être validée par Finance.`,
      href,
      'warning',
      'action_required',
      OWNERS.finance
    );
  }

  // 3. Cellule Inspection.
  if (open.phaseCode === 'M6' && facts.inspectionExecution?.managedInspection) {
    const execution = facts.inspectionExecution;
    if (execution.executionStage === 'result_incomplete') return result('Inspection réalisée',
      'La réalisation est enregistrée. Le dossier de résultat sera constitué dans la suite du workflow.', href, 'info', 'waiting', OWNERS.dossierTeam);
    return result(execution.allowed ? 'Enregistrer l’inspection réalisée' : 'Inspection programmée',
      execution.allowed ? 'Un membre de l’équipe finale du dossier peut enregistrer la réalisation effective.' : 'Consultez les conditions de réalisation et l’équipe affectée au dossier.',
      href, 'info', execution.allowed ? 'action_required' : 'waiting', OWNERS.dossierTeam);
  }
  if (facts.m6VisitHeldWithoutVerdict) {
    return result(
      'Avis d’inspection attendu',
      'La visite est tenue. La Cellule Inspection doit rendre son avis.',
      href,
      'warning',
      'action_required',
      OWNERS.inspection
    );
  }

  // 4. DG circuits inside a phase (M4 letter, M3 declaration).
  if (facts.openPhaseCircuitStatus === 'submitted') {
    return result(
      'Impression et mise en circuit DG',
      'Le document de la phase attend impression et mise en circuit DG.',
      href,
      'warning',
      'action_required',
      OWNERS.reception
    );
  }
  if (facts.openPhaseCircuitStatus === 'in_signature_circuit' || facts.openPhaseCircuitStatus === 'signed') {
    return result(
      'Circuit DG en cours',
      'Le document de la phase est dans le circuit DG, en attente de l’annotation du DG.',
      href,
      'warning',
      'waiting',
      OWNERS.assistantDg
    );
  }

  // 5. Business work complete: the Chef de service deposits the closure courrier.
  if (facts.openPhaseClosureReady) {
    return result(
      'Courrier de clôture à déposer',
      'Les conditions de la phase sont réunies. Le Chef de service DN dépose le courrier de clôture.',
      href,
      'info',
      'action_required',
      OWNERS.dnSupervisor
    );
  }

  // 6. Otherwise the DN works the phase.
  return result(
    `Traiter ${open.label}`,
    'La DN poursuit le traitement de la phase ouverte.',
    href,
    'info',
    'action_required',
    OWNERS.dn
  );
}
