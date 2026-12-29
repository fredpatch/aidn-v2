import { formatCalendarDuration } from '@aidn/shared';
import type { SiteInspectionBundle } from '../../../../lib/api/requests.types';
import type { StepState } from '../../../../components/request/PhaseStep';
import type { PhasePresentation } from '../../progress';
import { formatDate } from '../../../../lib/format';

/** M6-EXT-06 - the single mode boundary of the applicant M6 view. */
export function isExternalSiteInspection(bundle: SiteInspectionBundle | null | undefined): boolean {
  return bundle?.managementMode === 'external';
}

export const EXTERNAL_DESCRIPTION =
  'Les activités d’inspection sont réalisées sur une application dédiée. Le suivi administratif et la clôture de la phase restent assurés par l’ANAC dans AIDN.';

export const NO_APPLICATION_ADDRESS = 'L’adresse de l’application d’inspection n’est pas disponible dans AIDN.';

/** Official closure: only the trusted signed courrier the server returns,
 *  never the declared external completion date. */
export function officialClosureDate(bundle: SiteInspectionBundle): string | null {
  return bundle.closureCourrier?.state === 'closed' ? bundle.closureCourrier.closedAt : null;
}

function isClosedPhase(bundle: SiteInspectionBundle): boolean {
  return bundle.phase?.status === 'closed';
}

/** The ANAC is finalizing the closure without a document to show: the
 *  applicant gets a neutral wording, no anomaly detail. */
function closureFinalizing(bundle: SiteInspectionBundle): boolean {
  if (officialClosureDate(bundle)) return false;
  return bundle.externalTracking?.closureState === 'anomaly' || isClosedPhase(bundle);
}

function externalCompleted(bundle: SiteInspectionBundle): boolean {
  return !!bundle.externalTracking?.confirmedAt || !!officialClosureDate(bundle);
}

/** From the server phase dates: opening to closure, or to now while open. */
export function treatmentDuration(bundle: SiteInspectionBundle, now: number = Date.now()): string {
  const openedAt = bundle.phase?.openedAt;
  if (!openedAt) return '-';
  const start = new Date(openedAt).getTime();
  const closedAt = isClosedPhase(bundle) ? bundle.phase?.closedAt : null;
  if (isClosedPhase(bundle) && !closedAt) return '-';
  const end = closedAt ? new Date(closedAt).getTime() : now;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '-';
  return formatCalendarDuration((end - start) / 86_400_000);
}

export function externalTreatmentLabel(bundle: SiteInspectionBundle): string {
  const confirmedAt = bundle.externalTracking?.confirmedAt;
  if (confirmedAt) return `Terminé administrativement le ${formatDate(confirmedAt)}`;
  return externalCompleted(bundle) ? 'Terminé administrativement' : 'En cours sur l’application dédiée';
}

export function closureLabel(bundle: SiteInspectionBundle): string {
  if (officialClosureDate(bundle)) return 'Clôture officielle effectuée';
  if (bundle.closureCourrier?.state === 'in_progress') return 'Courrier de clôture en cours de signature';
  if (closureFinalizing(bundle)) return 'En cours de finalisation par l’ANAC';
  return 'Non commencée';
}

export interface ExternalStep { label: string; detail: string; state: StepState }

export function externalSteps(bundle: SiteInspectionBundle): ExternalStep[] {
  const closedOn = officialClosureDate(bundle);
  const completed = externalCompleted(bundle);
  const courrierPending = bundle.closureCourrier?.state === 'in_progress' || closureFinalizing(bundle);
  return [
    { label: 'Phase ouverte', detail: formatDate(bundle.phase?.openedAt), state: 'done' },
    { label: 'Traitement externe en cours', detail: completed ? 'Terminé' : 'Sur l’application dédiée', state: completed ? 'done' : 'current' },
    {
      label: 'Traitement externe terminé administrativement',
      detail: bundle.externalTracking?.confirmedAt ? formatDate(bundle.externalTracking.confirmedAt) : completed ? 'Terminé' : 'À venir',
      state: completed ? 'done' : 'waiting',
    },
    {
      label: 'Courrier de clôture',
      detail: closedOn ? 'Signé' : courrierPending ? 'En cours à l’ANAC' : 'À venir',
      state: closedOn ? 'done' : courrierPending ? 'current' : 'waiting',
    },
    { label: 'Phase officiellement clôturée', detail: closedOn ? formatDate(closedOn) : 'À venir', state: closedOn ? 'done' : 'waiting' },
  ];
}

export function buildExternalSiteInspectionPresentation(bundle: SiteInspectionBundle): PhasePresentation {
  if (officialClosureDate(bundle)) {
    return { title: 'Phase officiellement clôturée', description: 'Le courrier de clôture signé est disponible.', tone: 'success' };
  }
  if (bundle.closureCourrier?.state === 'in_progress') {
    return { title: 'Clôture de la phase en cours', description: 'Le courrier de clôture est en cours de signature à l’ANAC.', tone: 'info' };
  }
  if (closureFinalizing(bundle)) {
    return { title: 'Clôture de la phase en cours', description: 'L’ANAC finalise la clôture officielle de la phase.', tone: 'info' };
  }
  if (externalCompleted(bundle)) {
    return { title: 'Traitement externe terminé', description: 'L’ANAC prépare la clôture officielle de la phase.', tone: 'info' };
  }
  return { title: 'Traitement externe en cours', description: 'Les activités d’inspection sont réalisées sur une application dédiée.', tone: 'info' };
}

/** One line for the collapsed row of a closed phase. */
export function summarizeExternalSiteInspection(bundle: SiteInspectionBundle): string {
  const closedOn = officialClosureDate(bundle);
  return closedOn ? `Traitement externe · clôture officielle le ${formatDate(closedOn)}` : 'Traitement externe';
}
