import { FileBadge2, FileCheck2, PackageCheck } from 'lucide-react';
import FileLink from '../../../components/files/FileLink';
import { uploadFile } from '../../../lib/uploads';
import { formatDate } from '../../../lib/format';
import type { CertificatesBundle } from '../../../lib/api/requests.types';
import { fetchCertificatesBundle, submitCertificatesProof } from '../../../lib/api/requests.api';
import { usePhaseBundle } from '../hooks/usePhaseBundle';
import { PhaseLoadError } from '../../../components/request/PhaseLoadError';
import { PAYMENT_STATUS_LABELS, labelOf } from '../constants';
import { PhaseSummaryCard, type PhaseTone } from '../../../components/request/PhaseSummaryCard';
import { PhaseStep } from '../../../components/request/PhaseStep';
import { SectionCard } from '../../../components/request/SectionCard';
import { PaymentBlock } from '../../../components/request/PaymentBlock';
import { useApplicantActions } from '../../../hooks/useApplicantActions';
import { topPhaseAction } from '../../../lib/actions/selectors';

function simplifiedCertificateStatus(status: string | undefined): string {
  if (!status || ['in_preparation', 'printed', 'signed', 'archived'].includes(status)) {
    return 'in_preparation';
  }
  return status;
}

export function buildCertificatesPresentation(bundle: CertificatesBundle) {
  const phaseClosed = bundle.phase?.status === 'closed';
  const paymentValidated = bundle.payment?.status === 'validated';
  const simplifiedStatus = simplifiedCertificateStatus(bundle.certificate?.status);

  let title = 'Délivrance ouverte';
  let description = 'Cette phase couvre le paiement final, la préparation et le retrait du certificat.';
  let tone: PhaseTone = 'info';

  if (phaseClosed) {
    title = 'Certificat retiré';
    description = 'Le certificat a été retiré et le workflow est terminé.';
    tone = 'success';
  } else if (simplifiedStatus === 'collected') {
    // ANO-09 - handed over; the ANAC closes the phase with its closure
    // courrier (internal circuit): not yet « terminé ».
    title = 'Certificat retiré';
    description = 'Le certificat vous a été remis. L’ANAC finalise la clôture de la délivrance.';
    tone = 'success';
  } else if (simplifiedStatus === 'notified') {
    title = 'Certificat prêt au retrait';
    description = "Présentez-vous aux bureaux de l'ANAC pour retirer le certificat en personne.";
    // SESSION1-UX-1 - passive: the certificate_collection action adds the call to action.
    tone = 'info';
  } else if (!bundle.payment?.invoiceFileUrl) {
    title = 'Facture en préparation';
    description = "La facture finale sera disponible ici lorsqu'elle sera émise.";
  } else if (bundle.payment.status === 'awaiting_proof') {
    // D11 - the status decides, never rejectionReason.
    title = 'Facture disponible';
    description = 'La facture de cette phase est disponible.';
  } else if (bundle.payment.status === 'pending_validation') {
    title = 'Quittance transmise';
    description = 'Votre quittance a bien été transmise. Elle sera validée par le service Finance.';
  } else if (bundle.certificate) {
    title = 'Certificat en préparation';
    description = 'La DN prépare le certificat. Le portail indiquera quand il sera prêt au retrait.';
  }

  return { title, description, tone, paymentValidated, simplifiedStatus };
}

/** One line for the collapsed row of a closed phase. */
export function summarizeCertificates(bundle: CertificatesBundle): string {
  if (bundle.certificate?.collectedAt) return `Certificat retiré le ${formatDate(bundle.certificate.collectedAt)}`;
  return buildCertificatesPresentation(bundle).title;
}

export function CertificatesSection({ requestId }: { requestId: number }) {
  const { actions } = useApplicantActions();
  const { bundle, loadFailed, isFetching, retry, invalidate } = usePhaseBundle(requestId, 'M7', fetchCertificatesBundle);

  if (loadFailed) {
    return <PhaseLoadError phaseLabel="Délivrance du certificat" onRetry={retry} retrying={isFetching} />;
  }
  if (!bundle?.phase) return null;

  const phaseId = bundle.phase.id;
  const phaseClosed = bundle.phase.status === 'closed';
  const cert = bundle.certificate;
  const presentation = buildCertificatesPresentation(bundle);

  async function submitProof(file: File) {
    const uploaded = await uploadFile(file);
    await submitCertificatesProof(phaseId, requestId, uploaded.uploadAssetId);
    await invalidate();
  }

  return (
    <section className="space-y-4">
      <PhaseSummaryCard
        phaseLabel="Délivrance du certificat"
        title={presentation.title}
        description={presentation.description}
        tone={presentation.tone}
        action={topPhaseAction(actions ?? [], requestId, 'M7')}
        closed={phaseClosed}
      >
        <PhaseStep
          label="Paiement"
          detail={labelOf(PAYMENT_STATUS_LABELS, bundle.payment?.status, 'En attente')}
          state={presentation.paymentValidated ? 'done' : 'waiting'}
        />
        <PhaseStep
          label="Préparation"
          detail={cert ? 'Certificat créé' : 'En attente'}
          state={cert ? 'done' : 'waiting'}
        />
        <PhaseStep
          label="Retrait"
          detail={
            presentation.simplifiedStatus === 'notified'
              ? 'Prêt au retrait'
              : presentation.simplifiedStatus === 'collected'
                ? `Retiré le ${formatDate(cert?.collectedAt)}`
                : 'Pas encore disponible'
          }
          state={presentation.simplifiedStatus === 'collected' ? 'done' : 'waiting'}
        />
      </PhaseSummaryCard>

      {bundle.payment && !cert && (
        <PaymentBlock
          anchor="paiement-M7"
          title="Paiement final"
          payment={bundle.payment}
          waitingInvoiceText="En attente de la facture du service Finance."
          onSubmitProof={submitProof}
        />
      )}

      <SectionCard
        id="retrait"
        icon={presentation.simplifiedStatus === 'notified' ? PackageCheck : FileBadge2}
        iconClassName={presentation.simplifiedStatus === 'notified' ? 'text-anac-success' : undefined}
        title="Statut du certificat"
      >
        {presentation.simplifiedStatus === 'in_preparation' && (
          <p className="mt-3 text-sm text-anac-muted">
            Votre certificat est en préparation. Aucun téléchargement n&apos;est disponible sur le
            portail, le retrait se fait en personne.
          </p>
        )}
        {presentation.simplifiedStatus === 'notified' && (
          <div className="mt-3 rounded border border-anac-success/30 bg-anac-success/5 p-3">
            <p className="text-sm font-medium text-anac-navy">Certificat prêt au retrait</p>
            <p className="mt-1 text-xs text-anac-muted">
              Notification envoyée le {formatDate(cert?.notifiedAt)}. Merci de vous présenter aux
              bureaux de l&apos;ANAC pour le retrait.
            </p>
          </div>
        )}
        {presentation.simplifiedStatus === 'collected' && (
          <p className="mt-3 text-sm text-anac-success">
            Certificat retiré le {formatDate(cert?.collectedAt)}.
          </p>
        )}
      </SectionCard>

      <ReturnedDocuments bundle={bundle} />
    </section>
  );
}

/** INSPECTION-V2H-H2C - the M7 documents returned to the applicant: the
 *  finalized acceptance / approval letters and, once recorded, the DG-signed
 *  closure courrier. Never the certificate itself (collected in person). */
function ReturnedDocuments({ bundle }: { bundle: CertificatesBundle }) {
  const letters = bundle.approvalDocuments ?? [];
  const closure = bundle.closureDocument ?? null;
  if (!letters.length && !closure) return null;
  return (
    <SectionCard id="documents-delivrance" icon={FileCheck2} title="Documents d’acceptation et d’approbation">
      <ul className="mt-3 divide-y divide-anac-border">
        {letters.map((document) => (
          <DocumentRow key={document.type} label={document.label} date={document.finalizedAt} fileUrl={document.fileUrl} />
        ))}
        {closure && (
          <DocumentRow label="Courrier de clôture signé" date={closure.returnedAt} fileUrl={closure.fileUrl} />
        )}
      </ul>
    </SectionCard>
  );
}

function DocumentRow({ label, date, fileUrl }: { label: string; date: string; fileUrl: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2" aria-label={label}>
      <div>
        <p className="text-sm text-anac-navy">{label}</p>
        <p className="text-xs text-anac-muted">{formatDate(date)}</p>
      </div>
      <FileLink address={fileUrl} download className="text-sm text-anac-blue underline">
        Télécharger
      </FileLink>
    </li>
  );
}
