import { useState } from 'react';
import { CreditCard } from 'lucide-react';
import {
  PaymentRejectionForm,
  type PaymentRejectionAction,
} from '../../../../components/common/PaymentRejectionForm';
import DocumentPreviewLink from '../../../../components/documents/DocumentPreviewLink';
import { Button } from '../../../../components/ui/button';
import { PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONES } from '../constants';
import { formatDate } from '../helpers';
import { usePaymentActions } from '../hooks/usePaymentActions';
import type { PaymentView } from '../types';
import PhaseStatusBadge from '../../preliminary/components/PhaseStatusBadge';
import { InvoicePurpose } from '../../components/InvoicePurpose';
import { ClosedDossierNote, useDossierReadOnly } from '../../components/DossierReadOnly';

const PAYMENT_LABEL = 'Paiement - Frais de démonstration/inspection';

interface PaymentCardProps {
  requestId: string | undefined;
  phaseId: number | undefined;
  payment: PaymentView | null;
  canManagePayment: boolean;
  canSendInvoice?: boolean;
  setActionError: (message: string | null) => void;
}

export default function PaymentCard({
  requestId,
  phaseId,
  payment,
  canManagePayment,
  canSendInvoice = false,
  setActionError,
}: PaymentCardProps) {
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);

  const [rejecting, setRejecting] = useState(false);

  // K7b - closed dossier: documents stay viewable, no payment action.
  const readOnly = useDossierReadOnly();
  const canAct = canManagePayment && !readOnly;

  const { busy, uploadInvoiceFile, validate, reject } = usePaymentActions(
    requestId,
    phaseId,
    setActionError
  );

  async function handleInvoiceUpload() {
    if (!invoiceFile) return;
    const ok = await uploadInvoiceFile(invoiceFile);
    if (ok) setInvoiceFile(null);
  }

  async function handleReject(action: PaymentRejectionAction, reason: string): Promise<boolean> {
    const ok = await reject(action, reason);
    if (ok) setRejecting(false);
    return ok;
  }

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard size={16} className="text-anac-navy" />
          <span className="font-medium text-sm">{PAYMENT_LABEL}</span>
        </div>
        {payment && (
          <PhaseStatusBadge
            status={payment.status}
            label={PAYMENT_STATUS_LABELS[payment.status] ?? payment.status}
            toneMap={PAYMENT_STATUS_TONES}
          />
        )}
      </div>

      <InvoicePurpose requestId={requestId} phaseCode="M6" />

      <div className="space-y-2">
        <p className="text-xs font-medium text-anac-navy">Facture</p>
        {!payment?.invoiceFileUrl ? (
          canAct && canSendInvoice ? (
            <div className="flex items-center gap-2">
              <input
                type="file"
                aria-label="Facture de démonstration/inspection"
                accept=".pdf,.doc,.docx"
                onChange={(e) => setInvoiceFile(e.target.files?.[0] ?? null)}
              />
              <Button size="sm" disabled={!invoiceFile || busy} onClick={handleInvoiceUpload}>
                Envoyer la facture
              </Button>
            </div>
          ) : readOnly ? (
            <ClosedDossierNote>Aucune facture envoyée - dossier clos.</ClosedDossierNote>
          ) : (
            <p className="text-anac-muted text-xs">{canAct ? 'La facturation nécessite la confirmation du plan d’audit courant par le postulant.' : 'La facture sera transmise par le service Finance lorsqu’elle sera disponible.'}</p>
          )
        ) : (
          <p className="text-xs text-anac-muted">
            Envoyée le {formatDate(payment.invoiceUploadedAt)} -{' '}
            <DocumentPreviewLink
              title="Facture demonstration/inspection"
              url={payment.invoiceFileUrl}
            />
          </p>
        )}
      </div>

      {payment?.invoiceFileUrl && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-anac-navy">Preuve de paiement (postulant)</p>
          {!payment.proofFileUrl ? (
            readOnly ? (
              <ClosedDossierNote>Aucune preuve de paiement déposée - dossier clos.</ClosedDossierNote>
            ) : (
              <p className="text-anac-muted text-xs">
                En attente - le postulant doit soumettre sa preuve de paiement via le portail.
              </p>
            )
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-anac-muted">
                Soumise le {formatDate(payment.proofUploadedAt)} -{' '}
                <DocumentPreviewLink
                  title="Preuve de paiement demonstration/inspection"
                  url={payment.proofFileUrl}
                />
              </p>

              {payment.status === 'pending_validation' && readOnly && (
                <ClosedDossierNote>Preuve non traitée - dossier clos.</ClosedDossierNote>
              )}

              {payment.status === 'pending_validation' && canAct && !rejecting && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={validate} disabled={busy}>
                    Valider le paiement
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setRejecting(true)}
                    disabled={busy}
                  >
                    Rejeter
                  </Button>
                </div>
              )}

              {payment.status === 'pending_validation' && canAct && rejecting && (
                <PaymentRejectionForm
                  paymentLabel={PAYMENT_LABEL}
                  busy={busy}
                  onReject={handleReject}
                  onCancel={() => setRejecting(false)}
                  setActionError={setActionError}
                />
              )}

              {payment.status === 'validated' && (
                <p className="text-anac-success text-xs">
                  Validé le {formatDate(payment.validatedAt)}.
                </p>
              )}

              {payment.status === 'awaiting_proof' && payment.rejectionReason && (
                <div className="text-xs space-y-1">
                  <p className="text-anac-danger">Preuve rejetée : {payment.rejectionReason}</p>
                  <p className="text-anac-muted">
                    En attente d&apos;une nouvelle preuve du postulant.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
