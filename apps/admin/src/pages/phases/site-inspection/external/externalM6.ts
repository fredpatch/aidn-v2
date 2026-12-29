import { formatCalendarDuration, OPERATIONAL_OWNERS, type NextActionOwner, type OperationalState } from '@aidn/shared';
import type { ExternalAdministrativeCapabilities, ExternalClosureState, ExternalTrackingView, SiteInspectionBundle } from '../../../../lib/api/site-inspection.types';
import type { ChecklistItem } from '../types';

/** M6-EXT-05 - display helpers of an external M6 (administrative monitoring).
 *  Every state comes from the server projection (04D); nothing here decides
 *  an authorization or a transition. */

export const EXTERNAL_DESCRIPTION =
  'Les activités d’inspection sont réalisées sur l’application dédiée. Le suivi administratif et la clôture de la phase restent assurés dans AIDN.';
export const CONFIRM_NEXT_ACTION =
  'Confirmer la fin du traitement de l’inspection lorsque toutes les activités externes sont terminées.';

export const CLOSURE_STATE_LABELS: Record<ExternalClosureState, string> = {
  not_started: 'Courrier de clôture non déposé',
  submitted: 'Courrier de clôture déposé',
  in_signature_circuit: 'En circuit DG',
  cancelled: 'Courrier de clôture annulé',
  closed: 'Courrier signé DG reçu',
  anomaly: 'Anomalie de clôture',
};

export function isExternalBundle(bundle: SiteInspectionBundle | null | undefined): bundle is SiteInspectionBundle & { externalTracking: ExternalTrackingView } {
  return bundle?.managementMode === 'external' && !!bundle.externalTracking;
}

/** « 20/12/2026 » for a calendar day (AAAA-MM-JJ), with no time-zone shift. */
export function formatCalendarDay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

/** Treatment duration from the server's phase dates: opening to official
 *  closure, or to now while the phase is open. Never the declared external
 *  completion date. */
export function treatmentDuration(phase: { openedAt: string; closedAt: string | null }, now = Date.now()): string {
  const start = new Date(phase.openedAt).getTime();
  const end = phase.closedAt ? new Date(phase.closedAt).getTime() : now;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '-';
  return formatCalendarDuration((end - start) / 86_400_000);
}

const pastCourrier = (state: ExternalClosureState) => state === 'submitted' || state === 'in_signature_circuit' || state === 'closed';

export function externalChecklist(tracking: ExternalTrackingView): ChecklistItem[] {
  const confirmed = tracking.confirmedAt !== null || tracking.closureState === 'closed';
  return [
    { label: 'Phase ouverte', done: true },
    { label: 'Traitement externe en cours', done: true },
    { label: 'Fin de traitement confirmée', done: confirmed },
    { label: 'Courrier de clôture', done: pastCourrier(tracking.closureState) },
    { label: 'Retour du courrier signé DG', done: tracking.closureState === 'closed' },
  ];
}

export interface ExternalNextAction {
  title: string;
  description: string;
  state: OperationalState;
  owner: NextActionOwner;
  /** Server capability of the viewer for this step (never a role check). */
  canAct: boolean;
}

export function externalNextAction(bundle: SiteInspectionBundle & { externalTracking: ExternalTrackingView }): ExternalNextAction {
  const tracking = bundle.externalTracking;
  const can: Partial<ExternalAdministrativeCapabilities> = bundle.capabilities ?? {};
  const step = (title: string, description: string, owner: NextActionOwner, capability: boolean | undefined): ExternalNextAction => ({
    title, description, owner, canAct: capability === true, state: capability === true ? 'action_required' : 'waiting',
  });
  if (tracking.closureState === 'anomaly') {
    return { title: 'Anomalie de clôture', description: 'La clôture de la phase est incohérente. Signalez-la à l’administrateur.', state: 'blocked', owner: OPERATIONAL_OWNERS.dn, canAct: false };
  }
  if (tracking.closureState === 'closed') {
    return {
      title: 'Phase clôturée',
      description: can.canOpenM7 === true ? 'Clôture officielle enregistrée. La phase de délivrance peut être ouverte.' : 'Clôture officielle enregistrée.',
      state: 'done', owner: OPERATIONAL_OWNERS.dn, canAct: can.canOpenM7 === true,
    };
  }
  if (tracking.confirmedAt === null) return step('Confirmer la fin du traitement', CONFIRM_NEXT_ACTION, OPERATIONAL_OWNERS.dn, can.canConfirmExternalCompletion);
  if (tracking.closureState === 'submitted') return step('Mise en circuit DG', 'Le courrier de clôture est déposé : la Réception le met en circuit DG.', OPERATIONAL_OWNERS.reception, can.canSendToDg);
  if (tracking.closureState === 'in_signature_circuit') return step('Retour du courrier signé DG', 'Le courrier est en circuit DG : retour signé attendu.', OPERATIONAL_OWNERS.reception, can.canRecordSignedReturn);
  return step('Courrier de clôture à déposer', 'La fin du traitement est confirmée. Le Chef de service DN dépose le courrier de clôture officiel.', OPERATIONAL_OWNERS.dnSupervisor, can.canDeposit);
}
