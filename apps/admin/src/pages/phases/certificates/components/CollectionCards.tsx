import { MailOpen, PackageCheck } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import type { M7ClosureView } from '../../../../lib/api/certificates.types';
import { useDossierReadOnly } from '../../components/DossierReadOnly';
import { formatDateTime } from '../helpers';
import { useCertificateLifecycle } from '../hooks/useCertificateLifecycle';
import type { CertificateView } from '../types';

/** INSPECTION-V2H-H2C - « Invitation au retrait » and « Remise du
 *  certificat »: the last two M7 steps. The invitation is offered only on the
 *  server's `canInvite` (trusted signed closure courrier); the handover only
 *  on a notified certificate. No role check grants either. */

export const INVITATION_GATE_NOTICE =
  'L’invitation au retrait sera disponible après réception du courrier de clôture signé.';

interface Props {
  requestId: string | undefined;
  certificate: CertificateView;
  /** The server's M7 closure projection; null when unavailable to this viewer. */
  closure: M7ClosureView | null;
  setActionError: (message: string | null) => void;
}

export function InvitationCard({ requestId, certificate, closure, setActionError }: Props) {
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
          Le courrier de clôture signé est reçu : le postulant peut être invité à retirer son certificat.
        </p>
        <Button size="sm" onClick={() => advance(certificate.id, 'notify')} disabled={busy}>
          Inviter le postulant à retirer le certificat
        </Button>
      </div>
    );
  } else {
    body = <p className="text-xs text-anac-muted">{INVITATION_GATE_NOTICE}</p>;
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

export function HandoverCard({ requestId, certificate, setActionError }: Omit<Props, 'closure'>) {
  const { busy, advance } = useCertificateLifecycle(requestId, setActionError);
  const readOnly = useDossierReadOnly();

  let body: React.ReactNode;
  if (certificate.status === 'collected') {
    body = (
      <div className="space-y-1 text-sm">
        <p className="font-medium text-anac-success">Certificat remis le {formatDateTime(certificate.collectedAt)}</p>
        <p className="text-xs text-anac-muted">Phase de délivrance clôturée</p>
        <p className="text-xs text-anac-muted">Dossier terminé</p>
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
          Le postulant retire le certificat en personne. Enregistrez la remise : la phase de délivrance
          sera clôturée et le dossier terminé.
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
