export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  awaiting_invoice: 'En attente de facture',
  awaiting_proof: 'Facture envoyée - en attente de preuve de paiement',
  pending_validation: 'Preuve soumise - en attente de validation',
  validated: 'Paiement validé',
  rejected: 'Paiement rejeté',
};

export const PAYMENT_STATUS_TONES: Record<string, string> = {
  awaiting_invoice: 'bg-anac-muted/10 text-anac-muted',
  awaiting_proof: 'bg-anac-info/10 text-anac-info',
  pending_validation: 'bg-anac-warning/10 text-anac-warning',
  validated: 'bg-anac-success/10 text-anac-success',
  rejected: 'bg-anac-danger/10 text-anac-danger',
};

export const CERTIFICATE_STATUS_LABELS: Record<string, string> = {
  in_preparation: 'En préparation',
  printed: 'Imprimé',
  signed: 'Signé',
  archived: 'Archivé',
  notified: 'Postulant notifié',
  collected: 'Retiré',
};

export const CERTIFICATE_STATUS_TONES: Record<string, string> = {
  in_preparation: 'bg-anac-muted/10 text-anac-muted',
  printed: 'bg-anac-info/10 text-anac-info',
  signed: 'bg-anac-info/10 text-anac-info',
  archived: 'bg-anac-warning/10 text-anac-warning',
  notified: 'bg-anac-warning/10 text-anac-warning',
  collected: 'bg-anac-success/10 text-anac-success',
};

export const SCOPE_CATEGORY_LABELS: Record<string, string> = {
  aeronefs: "Maintenance d'aéronefs",
  moteurs: 'Maintenance des moteurs',
  composants: 'Maintenance de composants',
  specialisee: 'Maintenance spécialisée',
};


/** INSPECTION-V2H-H2C - the server's M7 readiness blocker codes, in business
 *  French (never shown raw). */
export const M7_BLOCKER_LABELS: Record<string, string> = {
  M7_NOT_OPEN: 'Phase de délivrance non ouverte',
  M7_PAYMENT_NOT_VALIDATED: 'Paiement non validé',
  M7_CERTIFICATE_NOT_ARCHIVED: 'Certificat non finalisé',
  M7_CERTIFICATE_SCAN_INVALID: 'Copie signée du certificat indisponible',
  M7_CERTIFICATE_NOT_COLLECTED: 'Le certificat doit avoir été remis au postulant avant le dépôt du courrier de clôture',
  M7_DELIVERABLE_APPLICABILITY_PENDING: 'Applicabilité de certains courriers à préciser',
  M7_DELIVERABLE_NOT_FINALIZED: 'Des courriers d’acceptation ou d’approbation restent à finaliser',
  M7_DELIVERABLE_FILE_INVALID: 'Un document finalisé est indisponible',
};

export function m7BlockerLabel(code: string): string {
  return M7_BLOCKER_LABELS[code] ?? 'Condition de clôture non remplie';
}

/** The M7 closure courrier states (GET deliverables `closure.state`). */
export const M7_CLOSURE_STATE_LABELS: Record<string, string> = {
  not_ready: 'Courrier de clôture non disponible',
  ready: 'Prêt pour le courrier de clôture',
  submitted: 'Courrier déposé',
  in_signature: 'En signature DG',
  signed_returned: 'Courrier signé reçu',
  anomaly: 'Anomalie de clôture',
};
