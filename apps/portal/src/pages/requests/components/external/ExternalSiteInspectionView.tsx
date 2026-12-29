import { ExternalLink } from 'lucide-react';
import { usableInspectionUrl } from '@aidn/shared';
import type { SiteInspectionBundle } from '../../../../lib/api/requests.types';
import { PhaseSummaryCard } from '../../../../components/request/PhaseSummaryCard';
import { PhaseStep } from '../../../../components/request/PhaseStep';
import { SectionCard } from '../../../../components/request/SectionCard';
import { formatDate } from '../../../../lib/format';
import { SiteInspectionClosureCourrier } from '../SiteInspectionClosureCourrier';
import {
  EXTERNAL_DESCRIPTION,
  NO_APPLICATION_ADDRESS,
  buildExternalSiteInspectionPresentation,
  closureLabel,
  externalSteps,
  externalTreatmentLabel,
  officialClosureDate,
  treatmentDuration,
} from './externalSiteInspection';

/**
 * M6-EXT-06 - applicant monitoring of an externalized M6. It reads only the
 * applicant-safe 04D fields it names (phase dates, confirmation timestamp,
 * closure state, signed courrier): anything else in the payload is ignored.
 * No applicant action exists here, and none is offered.
 */
export function ExternalSiteInspectionView({ bundle }: { bundle: SiteInspectionBundle }) {
  const presentation = buildExternalSiteInspectionPresentation(bundle);
  const phaseClosed = bundle.phase?.status === 'closed';
  const closedOn = officialClosureDate(bundle);
  const applicationUrl = usableInspectionUrl(bundle.externalTracking?.applicationUrl);
  const rows: Array<[string, string]> = [
    ['Statut de la phase', phaseClosed ? 'Clôturée' : 'En cours'],
    ['Date d’ouverture', formatDate(bundle.phase?.openedAt)],
    ['Durée de traitement', treatmentDuration(bundle)],
    ...(closedOn ? [['Date de clôture officielle', formatDate(closedOn)] as [string, string]] : []),
    ['Traitement externe', externalTreatmentLabel(bundle)],
    ['Clôture de la phase', closureLabel(bundle)],
  ];

  return (
    <section className="space-y-4" aria-label="Phase - Démonstration / Inspection">
      <PhaseSummaryCard
        phaseLabel="Phase - Démonstration / Inspection"
        title={presentation.title}
        description={presentation.description}
        tone={presentation.tone}
        closed={phaseClosed}
      >
        {externalSteps(bundle).map((step) => (
          <PhaseStep key={step.label} label={step.label} detail={step.detail} state={step.state} />
        ))}
      </PhaseSummaryCard>

      <SectionCard icon={ExternalLink} title="Traitement externe de la phase">
        <p className="mt-3 text-sm text-anac-text">{EXTERNAL_DESCRIPTION}</p>
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
          {rows.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-anac-muted">{term}</dt>
              <dd className="font-medium text-anac-navy">{value}</dd>
            </div>
          ))}
        </dl>
        {/* M6-EXT-07A - inspection_portal_url, re-checked: an absent, placeholder
            or unsafe value stays informative and never becomes a link. */}
        {applicationUrl ? (
          <a
            href={applicationUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary mt-3 inline-flex rounded px-3 py-1.5 text-xs"
          >
            Accéder à l’application d’inspection
            <span className="sr-only"> (nouvel onglet)</span>
          </a>
        ) : (
          <p className="mt-3 text-xs text-anac-muted">{NO_APPLICATION_ADDRESS}</p>
        )}
      </SectionCard>

      <SiteInspectionClosureCourrier closureCourrier={bundle.closureCourrier} />
    </section>
  );
}
