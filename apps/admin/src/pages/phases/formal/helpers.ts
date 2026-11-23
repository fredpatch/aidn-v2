import type { NextActionOwner, OperationalState } from '@aidn/shared';
import type { ChecklistItem, FormalPhaseBundle } from './types';
import { OPERATIONAL_OWNERS } from '@aidn/shared';
import { APPLICANT_OWNER, ASSISTANT_DG_OWNER, DN_OWNER, RECEPTION_OWNER, scheduledMeetingState } from '../owners';

export function buildChecklist(bundle: FormalPhaseBundle): ChecklistItem[] {
  return [
    { label: 'Formulaire DN-AIR-R2-3-F-E-010 obligatoire déposé', done: !!bundle.gateSatisfied },
    { label: 'Retour du formulaire 010 vérifié', done: !!bundle.verifiedGateReturn },
    { label: 'Annotation du Directeur DN reçue', done: !!bundle.verifiedDnReturn },
    { label: 'Lettre de demande officielle facultative', done: !!bundle.letterCircuit, optional: true },
    { label: `Documents soumis (${bundle.completionRate}/11)`, done: bundle.completionRate === 11, optional: true },
    { label: 'Réunion formelle tenue', done: bundle.meeting?.status === 'held' },
    { label: 'Compte rendu préparé par la DN', done: !!bundle.meeting?.crDocumentUrl },
    { label: 'Compte rendu signé retourné', done: !!bundle.meeting?.signedCrDocumentUrl },
    { label: 'Compte rendu final', done: !!bundle.meeting?.finalCrDocumentUrl },
    { label: 'Phase clôturée', done: bundle.phase?.status === 'closed' },
  ];
}

export function canScheduleMeeting(bundle: FormalPhaseBundle | null): boolean {
  return bundle?.phase?.status === 'open' && bundle.canInviteFormalMeeting === true;
}

export function closureBlockReason(bundle: FormalPhaseBundle | null): string | null {
  if (!bundle || bundle.phase?.status === 'closed') return null;
  if (!bundle.verifiedGateReturn) return 'Le formulaire DN-AIR-R2-3-F-E-010 obligatoire doit revenir du circuit DG avec son document vérifié.';
  if (bundle.meeting?.status !== 'held') return 'La réunion formelle faisant autorité doit être tenue.';
  if (!bundle.meeting.crDocumentUrl) return 'Le compte rendu préparé par la DN est requis.';
  if (!bundle.meeting.signedCrDocumentUrl) return 'Le compte rendu signé par le postulant est requis.';
  if (!bundle.meeting.finalCrDocumentUrl) return 'Le compte rendu final de la réunion formelle est requis.';
  return null;
}

export interface FormalNextAction { title: string; description: string; state: OperationalState; owner: NextActionOwner }
export function formalNextAction(bundle: FormalPhaseBundle | null): FormalNextAction {
  const action = (title: string, description: string, owner = DN_OWNER, state: OperationalState = 'action_required'): FormalNextAction => ({ title, description, owner, state });
  if (!bundle?.phase) return action('Démarrer la phase', 'La demande formelle peut être ouverte après la clôture de la phase préliminaire.');
  if (bundle.phase.status === 'closed') return action('Phase clôturée', 'Cette phase est en consultation seule. Les pièces restent disponibles pour audit.', DN_OWNER, 'done');
  const meeting = bundle.meeting;
  if (meeting?.status === 'scheduled' && meeting.negotiation.confirmationStatus === 'awaiting_dn') return scheduledMeetingState(meeting, 'formelle');
  if (!bundle.gateSatisfied) return action('Formulaire 010 attendu', 'Le postulant doit déposer le formulaire DN-AIR-R2-3-F-E-010 obligatoire.', APPLICANT_OWNER, 'waiting');
  if (meeting?.status === 'scheduled' && meeting.negotiation.confirmationStatus === 'awaiting_applicant') return scheduledMeetingState(meeting, 'formelle');
  if (bundle.gateNeedsResubmission) return action('Formulaire 010 à redéposer', 'Le postulant doit redéposer le formulaire 010 pour le transmettre au circuit DG.', APPLICANT_OWNER, 'waiting');
  if (!bundle.verifiedGateReturn) {
    if (bundle.gateCircuit?.status === 'submitted') return action('Mise en signature attendue', 'Réception / assistant DG prend en charge le formulaire 010.', RECEPTION_OWNER);
    return action('Retour du formulaire 010 attendu', 'Le retour du circuit DG avec son document vérifié permettra la réunion formelle.', ASSISTANT_DG_OWNER, 'waiting');
  }
  if (!meeting && !bundle.verifiedDnReturn) return action(
    bundle.dnCircuit?.status === 'in_signature_circuit' ? 'Annotation du Directeur DN attendue' : 'Transmettre au Directeur DN',
    bundle.dnCircuit?.status === 'in_signature_circuit'
      ? 'L’Assistante DN attend le retour annoté du Directeur DN avant la planification.'
      : 'L’Assistante DN doit transmettre le retour DG dans le circuit Directeur DN.',
    OPERATIONAL_OWNERS.assistantDn,
    'waiting'
  );
  if (!meeting) return action('Réunion formelle à planifier', 'Planifier la réunion formelle après les retours vérifiés DG et Directeur DN.');
  if (meeting.status === 'scheduled') return scheduledMeetingState(meeting, 'formelle');
  if (meeting.status !== 'held') return action('Réunion formelle à tenir', 'Une réunion formelle tenue est requise avant la clôture.');
  if (!meeting.crDocumentUrl) return action('Compte rendu à préparer', 'Déposer le compte rendu préparé par la DN.');
  if (!meeting.signedCrDocumentUrl) return action('Compte rendu signé attendu', 'Le postulant doit retourner le compte rendu signé.', APPLICANT_OWNER, 'waiting');
  if (!meeting.finalCrDocumentUrl) return action('Compte rendu final à déposer', 'Finaliser le compte rendu après réception de la signature du postulant.');
  return action('Phase prête à clôturer', 'Le courrier de clôture de Phase II doit suivre son circuit et revenir signé.');
}
export function formatDate(value: string | null | undefined): string { return value ? new Date(value).toLocaleDateString('fr-FR') : '-'; }
export function formatDateTime(value: string | null | undefined): string { return value ? new Date(value).toLocaleString('fr-FR') : '-'; }
