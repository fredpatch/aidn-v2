import type { PreliminaryBundle, PreliminaryMeeting } from '../../../lib/api/requests.types';
import type { PhaseTone } from '../../../components/request/PhaseSummaryCard';
import { formatDate } from '../../../lib/format';
import { labelOf, MEETING_STATUS_LABELS } from '../constants';
import { CLOSURE_IN_PROGRESS } from './closure-wording';

/** External presentation only: no internal workflow, actors or readiness inputs. */
export function orientationOf(bundle: PreliminaryBundle) {
  return bundle.orientation === undefined ? bundle.meeting : bundle.orientation;
}
function appointment(meeting: PreliminaryMeeting, label: string) {
  if (meeting.status === 'no_show')
    return {
      title: `${label} non tenue`,
      description: 'L’ANAC vous informera de la suite à donner.',
    };
  if (meeting.status === 'file_cancelled')
    return {
      title: `${label} annulée`,
      description: 'L’ANAC vous informera de la suite à donner.',
    };
  if (meeting.status === 'held')
    return {
      title: `${label} tenue`,
      description: 'Le suivi de votre dossier se poursuit auprès de l’ANAC.',
    };
  if (meeting.confirmationStatus === 'awaiting_dn')
    return {
      title: 'Nouvelle date proposée',
      description: 'Votre proposition de rendez-vous est en attente de réponse de l’ANAC.',
    };
  if (meeting.actions?.length)
    return {
      title: `${label} à confirmer`,
      description: 'Consultez le rendez-vous proposé et les réponses disponibles ci-dessous.',
    };
  return {
    title: `${label} programmée`,
    description: 'Consultez la date, le lieu et la confirmation du rendez-vous ci-dessous.',
  };
}
export function buildPreliminaryPresentation(bundle: PreliminaryBundle) {
  const tone: PhaseTone = bundle.phase?.status === 'closed' ? 'success' : 'info';
  if (bundle.phase?.status === 'closed')
    return {
      title: 'Phase préliminaire clôturée',
      description: 'Consultez les documents et les rendez-vous de cette phase.',
      tone,
    };
  if (bundle.phase?.closureInProgress) return { ...CLOSURE_IN_PROGRESS, tone };
  if (bundle.preliminaryMeeting)
    return { ...appointment(bundle.preliminaryMeeting, 'Réunion préliminaire finale'), tone };
  if (bundle.canSubmitDeclaration)
    return {
      title: 'Déclaration disponible',
      description: 'Le formulaire de pré-évaluation est disponible dans cette phase.',
      tone,
    };
  const orientation = orientationOf(bundle);
  if (orientation?.canSubmitSignedReport)
    return {
      title: 'Compte rendu disponible',
      description: 'Consultez le document à retourner signé et les actions disponibles ci-dessous.',
      tone,
    };
  if (bundle.evaluation?.submittedFileUrl)
    return {
      title: 'Traitement en cours par l’ANAC',
      description:
        'Votre déclaration a bien été transmise. Le suivi de votre dossier se poursuit auprès de l’ANAC.',
      tone,
    };
  if (orientation?.finalCrDocumentUrl)
    return {
      title: 'Compte rendu final disponible',
      description:
        'Le compte rendu final de votre réunion d’orientation est disponible ci-dessous.',
      tone,
    };
  if (orientation?.crDocumentUrl)
    return {
      title: 'Compte rendu disponible',
      description: 'Consultez le compte rendu de votre réunion d’orientation.',
      tone,
    };
  if (orientation) return { ...appointment(orientation, 'Réunion d’orientation'), tone };
  return {
    title: 'Réunion d’orientation à planifier',
    description:
      'L’ANAC vous proposera un rendez-vous. Aucune action n’est requise pour le moment.',
    tone: 'muted' as PhaseTone,
  };
}
export function summarizePreliminary(bundle: PreliminaryBundle): string {
  const rows = [
    { meeting: orientationOf(bundle), label: 'Orientation' },
    { meeting: bundle.preliminaryMeeting, label: 'Réunion préliminaire finale' },
  ];
  const parts = rows.flatMap(({ meeting, label }) =>
    meeting
      ? [
          `${label} : ${meeting.status === 'file_cancelled' ? 'réunion annulée' : labelOf(MEETING_STATUS_LABELS, meeting.status).toLowerCase()} (${formatDate(meeting.scheduledAt)})`,
        ]
      : []
  );
  if (bundle.evaluation?.submittedAt)
    parts.push(`déclaration transmise le ${formatDate(bundle.evaluation.submittedAt)}`);
  return parts.join(' · ') || 'Phase clôturée';
}
