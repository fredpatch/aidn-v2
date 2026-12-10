import { MailOpen, PackageCheck } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import type { M7ClosureView } from '../../../../lib/api/certificates.types';
import { useDossierReadOnly } from '../../components/DossierReadOnly';
import { formatDateTime } from '../helpers';
import { useCertificateLifecycle } from '../hooks/useCertificateLifecycle';
import type { CertificateView } from '../types';

/** INSPECTION-V2H-H2C / ANO-09 - « Invitation au retrait » and « Remise du
 *  certificat », before the closure courrier. The invitation is offered only
 *  on the server's `canInvite` (archived certificate, documentary approval
 *  finalized); the handover only on a notified certificate. The handover
 *  never closes M7: the closure courrier's signed return does. No role check
 *  grants either. */

export const INVITATION_GATE_NOTICE =
  'L’invitation au retrait sera disponible une fois le certificat archivé et l’approbation documentaire finalisée.';

interface Props {
  requestId: string | undefined;
  certificate: CertificateView;
  /** The server's M7 closure projection; null when unavailable to this viewer. */
  closure: M7ClosureView | null;
  /** Business wording of the server's delivery-readiness blockers. */
  blockers?: string[];
  setActionError: (message: string | null) => void;
}

export function InvitationCard({ requestId, certificate, closure, blockers = [], setActionError }: Props) {
  const { busy, advance } = useCertificateLifecycle(requestId, setActionError);
  const readOnly = useDossierReadOnly();
  const invited = certificate.status === 'notified' || certificate.status === 'collected';

  let body: React.ReactNode;
  if (invited) {
    body = (
      <div className="space-y-1 text-sm">
        <p className="font-medium text-anac-navy">Postulant invité au retrait</p>
        <p className="text-xs text-anac-muted">Invitation enregistrée le {formatDateTime(certificate.notifiedAt)}.</p>
        {closure?.invitationBasis === 'pre_h2' && (
          <p className="text-xs text-anac-muted">Invitation enregistrée selon le circuit antérieur.</p>
        )}
        {closure?.invitationBasis === 'closure_anomaly' && (
          <p className="text-xs text-anac-warning">
            Anomalie sur le courrier de clôture - invitation déjà enregistrée.
          </p>
        )}
      </div>
    );
  } else if (closure?.canInvite && !readOnly) {
    body = (
      <div className="space-y-2">
        <p className="text-xs text-anac-muted">
          L’approbation documentaire est finalisée : le postulant peut être invité à retirer son certificat.
        </p>
        <Button size="sm" onClick={() => advance(certificate.id, 'notify')} disabled={busy}>
          Inviter le postulant à retirer le certificat
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-1">
        <p className="text-xs text-anac-muted">{INVITATION_GATE_NOTICE}</p>
        {!readOnly && blockers.length > 0 && (
          <ul className="list-disc pl-5 text-xs text-anac-muted" aria-label="Conditions de l’invitation">
            {blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <section className="card space-y-3" aria-label="Invitation au retrait">
      <div className="flex items-center gap-2 text-sm font-medium text-anac-navy">
        <MailOpen size={16} aria-hidden="true" />
        <span>Invitation au retrait</span>
      </div>
      {body}
    </section>
  );
}

interface HandoverProps {
  requestId: string | undefined;
  certificate: CertificateView;
  /** M7 closed: by the closure courrier's signed return (or historically). */
  phaseClosed: boolean;
  setActionError: (message: string | null) => void;
}

export function HandoverCard({ requestId, certificate, phaseClosed, setActionError }: HandoverProps) {
  const { busy, advance } = useCertificateLifecycle(requestId, setActionError);
  const readOnly = useDossierReadOnly();

  let body: React.ReactNode;
  if (certificate.status === 'collected') {
    body = (
      <div className="space-y-1 text-sm">
        <p className="font-medium text-anac-success">Certificat remis le {formatDateTime(certificate.collectedAt)}</p>
        {phaseClosed ? (
          <>
            <p className="text-xs text-anac-muted">Phase de délivrance clôturée</p>
            <p className="text-xs text-anac-muted">Dossier terminé</p>
          </>
        ) : (
          <p className="text-xs text-anac-muted">Le courrier de clôture peut maintenant être traité.</p>
        )}
        {certificate.daysToDeliver !== null && (
          <p className="text-xs text-anac-muted">
            Délai de délivrance (paiement vers invitation) : {certificate.daysToDeliver} jour(s).
          </p>
        )}
        {certificate.daysToCollect !== null && (
          <p className="text-xs text-anac-muted">
            Délai de retrait (invitation vers remise) : {certificate.daysToCollect} jour(s).
          </p>
        )}
      </div>
    );
  } else if (certificate.status === 'notified' && !readOnly) {
    body = (
      <div className="space-y-2">
        <p className="text-xs text-anac-muted">
          Enregistrez la remise physique du certificat au postulant. Le courrier de clôture pourra ensuite être
          déposé.
        </p>
        <Button size="sm" onClick={() => advance(certificate.id, 'collected')} disabled={busy}>
          Enregistrer la remise du certificat
        </Button>
      </div>
    );
  } else {
    body = <p className="text-xs text-anac-muted">La remise sera possible après l’invitation du postulant.</p>;
  }

  return (
    <section className="card space-y-3" aria-label="Remise du certificat">
      <div className="flex items-center gap-2 text-sm font-medium text-anac-navy">
        <PackageCheck size={16} aria-hidden="true" />
        <span>Remise du certificat</span>
      </div>
      {body}
    </section>
  );
}
