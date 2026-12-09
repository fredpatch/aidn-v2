/** INSPECTION-V2G-G2 - FB-25 « Pilotage des inspections » wording. Pure
 *  presentation of the server projection: every stage, count, PAC aggregate
 *  and closure state comes from GET /site-inspection/oversight as is. Nothing
 *  here derives a lifecycle state or an authority. */
import { OMA_REQUEST_TYPE_LABELS } from '@aidn/shared';
import type {
  InspectionOversightBucket,
  InspectionOversightClosureState,
  InspectionOversightCounts,
  InspectionOversightItem,
  InspectionOversightPac,
  InspectionOversightPaymentMilestone,
  InspectionOversightStage,
  OperationalState,
} from '@aidn/shared';
import type { CockpitMetric } from '../../../components/cockpit/CockpitMetrics';

export const OVERSIGHT_TITLE = 'Pilotage des inspections';
export const OVERSIGHT_SUBTITLE = 'Suivi en lecture seule des dossiers en phase d’inspection';
/** ANO-04 - the Cellule Inspection follows inspections, it does not own
 *  « missions »: name of the legacy queue view (`?vue=missions`) for oversight readers. */
export const OVERSIGHT_HISTORY_TITLE = 'Historique des inspections suivies';
export const ANOMALY_NOTICE = 'Anomalie de clôture - à signaler à la DN';
export const DOCUMENT_UNAVAILABLE = 'Document indisponible';

export const STAGE_LABELS: Record<InspectionOversightStage, string> = {
  planning: 'Planification',
  awaiting_payment: 'Paiement en attente',
  scheduled: 'Inspection planifiée',
  performed: 'Inspection réalisée',
  pac_in_progress: 'PAC en cours',
  ready_for_closure: 'Prêt pour clôture',
  closure_in_signature: 'Circuit de clôture',
  closed: 'Phase clôturée',
  anomaly: 'Anomalie de clôture',
  legacy: 'Inspection historique',
};

/** Callout tone of a stage (presentation only). */
export const STAGE_STATES: Record<InspectionOversightStage, OperationalState> = {
  planning: 'information',
  awaiting_payment: 'information',
  scheduled: 'information',
  performed: 'information',
  pac_in_progress: 'information',
  ready_for_closure: 'information',
  closure_in_signature: 'information',
  closed: 'done',
  anomaly: 'blocked',
  legacy: 'information',
};

export const STAGE_DESCRIPTIONS: Record<InspectionOversightStage, string> = {
  planning: 'Le plan d’audit est en préparation ou attend la réponse du postulant.',
  awaiting_payment: 'La facturation ou la validation du paiement est en cours.',
  scheduled: 'Le paiement est validé ; l’inspection sur site est planifiée.',
  performed: 'L’inspection est réalisée ; le dossier de résultat est en cours de constitution.',
  pac_in_progress: 'Le résultat est complet ; des PAC restent à soumettre, à réviser ou à valider.',
  ready_for_closure: 'Tous les PAC requis sont acceptés ; le courrier de clôture peut être déposé par l’équipe.',
  closure_in_signature: 'Le courrier de clôture M6 suit le circuit de signature DG.',
  closed: 'Le courrier de clôture signé est reçu ; la phase M6 est clôturée.',
  anomaly: ANOMALY_NOTICE,
  legacy: 'Inspection menée avant le circuit actuel : seules les données existantes sont affichées.',
};

export const PAYMENT_MILESTONE_LABELS: Record<InspectionOversightPaymentMilestone, string> = {
  awaiting_invoice: 'Facture à émettre',
  awaiting_proof: 'Preuve de paiement attendue',
  proof_to_validate: 'Preuve à valider',
  validated: 'Paiement validé',
  rejected: 'Paiement rejeté',
};

export const AUDIT_PLAN_STATE_LABELS = {
  sent: 'Transmis au postulant',
  confirmed: 'Confirmé par le postulant',
  revision_requested: 'Révision demandée',
} as const;

export const VISIT_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Planifiée',
  held: 'Tenue',
  no_show: 'Non tenue',
  rescheduled: 'Reportée',
  file_cancelled: 'Annulée',
};

export const PHASE_STATUS_LABELS: Record<string, string> = { open: 'Phase ouverte', closed: 'Phase clôturée' };

export const PAC_STATE_LABELS = {
  awaiting_submission: 'PAC attendu',
  submitted: 'En attente de validation',
  revision_requested: 'Révision demandée',
  accepted: 'Accepté',
} as const;

/** WORKSHOP-R1B - canonical dossier-type labels (shared). */
export const REQUEST_TYPE_LABELS: Readonly<Record<string, string>> = OMA_REQUEST_TYPE_LABELS;

/** FB-24 closure wording from the server state and circuit status. */
export function closureLabel(closure: { state: InspectionOversightClosureState; circuitStatus: string | null } | null): string | null {
  if (!closure) return null;
  switch (closure.state) {
    case 'ready_for_courrier': return 'Prêt pour clôture';
    case 'awaiting_dg_signature': return closure.circuitStatus === 'in_signature_circuit' ? 'En signature DG' : 'Courrier déposé';
    case 'closed': return 'Phase clôturée';
    case 'anomaly': return ANOMALY_NOTICE;
    default: return null;
  }
}

/** « PAC acceptés : 1 / 3 » plus the non-zero detail counts. */
export function pacSummary(pac: InspectionOversightPac | null, fncCount: number): { headline: string; details: string[] } | null {
  if (!pac || fncCount === 0) return null;
  const details = [
    pac.revisionRequested ? `${pac.revisionRequested} en révision` : null,
    pac.awaitingReview ? `${pac.awaitingReview} en attente de validation` : null,
    pac.awaitingSubmission ? `${pac.awaitingSubmission} à soumettre` : null,
  ].filter((value): value is string => value !== null);
  return { headline: `PAC acceptés : ${pac.accepted} / ${fncCount}`, details };
}

export type OversightTab = InspectionOversightBucket | 'all';

const TABS: Array<{ key: OversightTab; label: string }> = [
  { key: 'inProgress', label: 'En cours' },
  { key: 'pacInProgress', label: 'PAC en cours' },
  { key: 'readyForClosure', label: 'Prêt pour clôture' },
  { key: 'closureCircuit', label: 'Circuit de clôture' },
  { key: 'closed', label: 'Clôturés' },
  { key: 'anomalies', label: 'Anomalies' },
  { key: 'all', label: 'Tous' },
];

/** Tabs with the server counts; « Anomalies » only when the server counts some.
 *  Legacy dossiers sit in « Tous » (badge), no extra category. */
export function oversightTabs(counts: InspectionOversightCounts): Array<{ key: OversightTab; label: string; count: number }> {
  return TABS.filter(tab => tab.key !== 'anomalies' || counts.anomalies > 0)
    .map(tab => ({ ...tab, count: counts[tab.key] }));
}

export const OVERSIGHT_TAB_KEYS: OversightTab[] = TABS.map(tab => tab.key);

export function oversightMetrics(counts: InspectionOversightCounts): CockpitMetric[] {
  const metrics: CockpitMetric[] = [
    { key: 'inProgress', label: 'inspections en cours', value: counts.inProgress, tone: 'info' },
    { key: 'pacInProgress', label: 'PAC en cours', value: counts.pacInProgress, tone: 'warning' },
    { key: 'readyForClosure', label: 'prêts pour clôture', value: counts.readyForClosure, tone: 'success' },
    { key: 'closureCircuit', label: 'en circuit de clôture', value: counts.closureCircuit, tone: 'info' },
    { key: 'closed', label: 'M6 clôturés', value: counts.closed, tone: 'neutral' },
  ];
  if (counts.anomalies > 0) metrics.push({ key: 'anomalies', label: 'anomalies', value: counts.anomalies, tone: 'danger' });
  return metrics;
}

export type OversightRowItem = InspectionOversightItem;

export function formatDay(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleDateString('fr-FR') : '-';
}
