import { OPERATIONAL_OWNERS } from '@aidn/shared';
import type { ChecklistItem, CertificateBundle } from './types';
import type { M7DeliverablesView } from '../../../lib/api/certificates.types';
import type { PhaseWorkflowSummaryState } from '../components/workflow-state';
import { ASSISTANT_DG_OWNER, DN_OWNER, FINANCE_OWNER, RECEPTION_OWNER, paymentPendingState } from '../owners';
import { m7BlockerLabel } from './constants';

const INVITATION_GATE = 'L’invitation au retrait sera disponible après réception du courrier de clôture signé.';

/** INSPECTION-V2H-H2C - `m7` is the server's delivery view (DN / SU): the
 *  documentary approval and the closure courrier are read from it, never
 *  re-derived. A grandfathered (pre-H2) invitation has neither. */
export function buildChecklist(bundle: CertificateBundle, m7?: M7DeliverablesView | null): ChecklistItem[] {
  const { payment, certificate } = bundle;
  const preH2 = m7?.closure.invitationBasis === 'pre_h2';
  const lettersDone =
    !!m7?.available && !m7.readiness.blockers.some((blocker) => blocker.code.startsWith('M7_DELIVERABLE_'));
  const closureSigned =
    m7?.closure.state === 'signed_returned' || m7?.closure.invitationBasis === 'trusted_closure';
  return [
    { label: 'Facture envoyée au postulant', done: !!payment?.invoiceFileUrl },
    { label: 'Preuve de paiement soumise', done: !!payment?.proofFileUrl },
    { label: 'Paiement validé (certificat créé)', done: payment?.status === 'validated' },
    { label: 'Champs du certificat renseignés', done: !!certificate?.effectiveApprovalNumber && !certificate.approvalNumberMismatch },
    { label: 'Document généré', done: (certificate?.status ?? 'in_preparation') !== 'in_preparation' },
    { label: 'Imprimé', done: !!certificate?.printedAt },
    { label: 'Retour signé enregistré', done: !!certificate?.signedAt && !!certificate?.signedFileUrl },
    { label: 'Archivé', done: !!certificate?.archivedAt },
    { label: 'Approbation documentaire finalisée', done: lettersDone, optional: preH2 },
    { label: 'Courrier de clôture signé reçu', done: closureSigned, optional: preH2 },
    { label: 'Postulant invité au retrait', done: !!certificate?.notifiedAt },
    { label: 'Certificat remis (phase clôturée, dossier terminé)', done: !!certificate?.collectedAt },
  ];
}

export function certificateWorkflowSummary(
  bundle: CertificateBundle,
  m7?: M7DeliverablesView | null
): PhaseWorkflowSummaryState {
  const phaseStatus = bundle.phase?.status ?? 'open';
  const certificate = bundle.certificate;
  const paymentLabel =
    bundle.payment?.status === 'validated'
      ? 'Validé'
      : bundle.payment?.proofFileUrl
        ? 'À valider'
        : bundle.payment?.invoiceFileUrl
          ? 'Preuve attendue'
          : 'Facture attendue';
  const certificateLabel = certificate?.reference ?? 'Non créé';
  const lifecycleLabel = !certificate
    ? 'Non démarré'
    : certificate.collectedAt
      ? 'Retiré'
      : certificate.notifiedAt
        ? 'Postulant invité'
        : certificate.archivedAt
          ? 'Archivé'
          : certificate.signedAt
            ? 'Retour signé'
            : certificate.printedAt
              ? 'Imprimé'
              : certificate.status === 'in_preparation'
                ? 'En préparation'
                : certificate.status;

  const metrics = [
    { label: 'Paiement', value: paymentLabel },
    { label: 'Certificat', value: certificateLabel },
    { label: 'Cycle', value: lifecycleLabel },
  ];

  if (phaseStatus === 'closed') {
    return {
      title: 'Phase clôturée',
      description: 'Le cycle de délivrance est terminé et reste disponible pour audit.',
      state: 'done',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (!bundle.payment?.invoiceFileUrl) {
    return {
      title: 'Facture à envoyer',
      description: 'Finance envoie la facture avant la création du certificat.',
      state: 'action_required',
      owner: FINANCE_OWNER,
      phaseStatus,
      blockReason: 'Le certificat est créé après validation du paiement.',
      metrics,
    };
  }

  if (bundle.payment.status !== 'validated') {
    return {
      ...paymentPendingState(bundle.payment, 'Finance valide la preuve de paiement pour créer ou poursuivre le certificat.'),
      phaseStatus,
      blockReason: 'La délivrance ne peut pas avancer tant que le paiement n’est pas validé.',
      metrics,
    };
  }

  if (!certificate) {
    return {
      title: 'Certificat à créer',
      description: 'Le certificat sera créé après validation du paiement.',
      state: 'information',
      owner: FINANCE_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (certificate.status === 'in_preparation' && certificate.approvalNumberMismatch) {
    return {
      title: 'Numéro d’agrément à aligner',
      description: 'Le numéro enregistré sur le certificat diffère du numéro d’agrément validé pour ce dossier.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (!certificate.effectiveApprovalNumber || !certificate.scopeDetails) {
    return {
      title: 'Champs du certificat à compléter',
      description: 'Renseigner les références administratives et le périmètre avant génération.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (certificate.status === 'in_preparation') {
    return {
      title: 'Document à générer',
      description: 'Générer le document de certificat après vérification des champs.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (!certificate.printedAt) {
    return {
      title: 'Certificat à imprimer',
      description: 'Marquer le certificat comme imprimé lorsque le document physique est produit.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (!certificate.signedAt || !certificate.signedFileUrl) {
    return {
      title: 'Retour signé à enregistrer',
      description: 'Scanner le certificat retourné signé avant archivage.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (!certificate.archivedAt) {
    return {
      title: 'Archivage à effectuer',
      description: 'Archiver le certificat signé avant notification du postulant.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  if (!certificate.notifiedAt) {
    // Server projection only: the closure courrier state and canInvite.
    if (!m7) {
      return {
        title: 'Suivi de la délivrance indisponible',
        description: 'L’état de l’approbation documentaire et du courrier de clôture n’est pas disponible.',
        state: 'information',
        owner: DN_OWNER,
        phaseStatus,
        blockReason: INVITATION_GATE,
        metrics,
      };
    }
    const closure = m7.closure;
    if (closure.canInvite) {
      return {
        title: 'Postulant à inviter au retrait',
        description: 'Le courrier de clôture signé est reçu : inviter le postulant à retirer le certificat.',
        state: 'action_required',
        owner: DN_OWNER,
        phaseStatus,
        metrics,
      };
    }
    if (closure.state === 'anomaly') {
      return {
        title: 'Anomalie du courrier de clôture',
        description: 'Le courrier de clôture signé enregistré est indisponible ou n’est plus intègre.',
        state: 'blocked',
        owner: DN_OWNER,
        phaseStatus,
        blockReason: INVITATION_GATE,
        metrics,
      };
    }
    if (closure.state === 'in_signature') {
      return {
        title: 'Retour DG du courrier de clôture attendu',
        description: 'Le courrier de clôture est en signature DG. La phase reste ouverte jusqu’à la remise du certificat.',
        state: 'waiting',
        owner: ASSISTANT_DG_OWNER,
        phaseStatus,
        blockReason: INVITATION_GATE,
        metrics,
      };
    }
    if (closure.state === 'signed_returned') {
      return {
        title: 'Courrier de clôture signé reçu',
        description: 'La phase reste ouverte jusqu’à la remise physique du certificat.',
        state: 'information',
        owner: DN_OWNER,
        phaseStatus,
        metrics,
      };
    }
    if (closure.state === 'submitted') {
      return {
        title: 'Courrier de clôture à mettre en circuit',
        description: 'Le courrier de clôture est déposé : la Réception l’envoie au circuit DG.',
        state: 'action_required',
        owner: RECEPTION_OWNER,
        phaseStatus,
        blockReason: INVITATION_GATE,
        metrics,
      };
    }
    if (closure.state === 'ready') {
      return {
        title: 'Courrier de clôture à déposer',
        description: 'L’approbation documentaire est complète. Le Chef de service DN dépose le courrier de clôture signé.',
        state: 'action_required',
        owner: OPERATIONAL_OWNERS.dnSupervisor,
        phaseStatus,
        blockReason: INVITATION_GATE,
        metrics,
      };
    }
    const first = m7.readiness.blockers[0];
    return {
      title: 'Approbation documentaire à finaliser',
      description: first
        ? `${m7BlockerLabel(first.code)}.`
        : 'Déposer, valider et retourner les courriers d’acceptation et d’approbation, puis déposer le courrier de clôture.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      blockReason: INVITATION_GATE,
      metrics,
    };
  }

  // Ruling (SESSION1-UX-1 final review, kept on purpose): the phase page shows
  // the collection as DN work - the DN records it here - while the Demandes
  // cockpit says « En attente du postulant » (retrait en personne).
  if (!certificate.collectedAt) {
    return {
      title: 'Remise du certificat à enregistrer',
      description: 'Enregistrer la remise du certificat au postulant : la phase de délivrance sera clôturée et le dossier terminé.',
      state: 'action_required',
      owner: DN_OWNER,
      phaseStatus,
      metrics,
    };
  }

  return {
    title: 'Délivrance terminée',
    description: 'Certificat remis au postulant : phase de délivrance clôturée, dossier terminé.',
    state: 'done',
    owner: DN_OWNER,
    phaseStatus,
    metrics,
  };
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('fr-FR');
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '-';
  return new Date(value).toLocaleString('fr-FR');
}

/** yyyy-MM-dd for <input type="date"> from an ISO datetime string. */
export function toDateInputValue(value: string | null | undefined): string {
  if (!value) return '';
  return value.slice(0, 10);
}
