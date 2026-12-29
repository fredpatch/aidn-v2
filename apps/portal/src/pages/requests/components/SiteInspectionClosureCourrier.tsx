import { Stamp } from 'lucide-react';
import type { SiteInspectionBundle } from '../../../lib/api/requests.types';
import { SectionCard } from '../../../components/request/SectionCard';
import FileLink from '../../../components/files/FileLink';

/** FB-24 closure courrier, applicant-safe: « in progress » carries no
 *  document, and only the trusted DG-signed courrier of a closed phase is
 *  downloadable. Shared by the internal and the external M6 views. */
export function SiteInspectionClosureCourrier({ closureCourrier }: { closureCourrier: SiteInspectionBundle['closureCourrier'] }) {
  if (closureCourrier?.state === 'in_progress') {
    return (
      <SectionCard icon={Stamp} title="Clôture en cours">
        <p className="mt-3 text-sm text-anac-text">
          Le courrier de clôture de la phase est en cours de signature à l&apos;ANAC. Il sera disponible ici une fois signé.
        </p>
      </SectionCard>
    );
  }
  if (closureCourrier?.state === 'closed') {
    return (
      <SectionCard icon={Stamp} title="Courrier de clôture signé" className="border-anac-success/30">
        <p className="mt-3 text-sm font-semibold text-anac-success">Phase clôturée</p>
        <p className="mt-1 text-xs text-anac-muted">
          Clôturée le {new Date(closureCourrier.closedAt).toLocaleDateString('fr-FR')} · {closureCourrier.signedCourrier.originalName}
        </p>
        <FileLink address={closureCourrier.signedCourrier.fileUrl} download className="mt-2 inline-block text-sm text-anac-blue underline">
          Télécharger le courrier de clôture signé
        </FileLink>
      </SectionCard>
    );
  }
  return null;
}
