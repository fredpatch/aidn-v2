import { InspectionAuditPlanCard } from './InspectionAuditPlanCard';
import { ClipboardCheck, FileSignature, MapPinned, Stamp } from 'lucide-react';
import { uploadFile } from '../../../lib/uploads';
import { formatDate, formatDateTime } from '../../../lib/format';
import type { SiteInspectionBundle } from '../../../lib/api/requests.types';
import { fetchSiteInspectionBundle, submitClosureMeetingSignedReport, submitInspectionFncPac, submitSiteInspectionProof } from '../../../lib/api/requests.api';
import { usePhaseBundle } from '../hooks/usePhaseBundle';
import { PhaseLoadError } from '../../../components/request/PhaseLoadError';
import { MEETING_STATUS_LABELS, PAYMENT_STATUS_LABELS, labelOf } from '../constants';
import { PhaseSummaryCard, type PhaseTone } from '../../../components/request/PhaseSummaryCard';
import { PhaseStep } from '../../../components/request/PhaseStep';
import { SectionCard } from '../../../components/request/SectionCard';
import { PaymentBlock } from '../../../components/request/PaymentBlock';
import { useApplicantActions } from '../../../hooks/useApplicantActions';
import { topPhaseAction } from '../../../lib/actions/selectors';
import { MeetingDetails } from '../../../components/request/MeetingDetails';
import FileLink from '../../../components/files/FileLink';
import { useState } from 'react';
import { apiErrorMessage } from '../../../lib/axios';
import type { ApplicantPacView } from '../../../lib/api/requests.types';
import { expectsPacSubmission } from '@aidn/shared';
import { createClientId } from '../../../lib/client-id';

export function buildSiteInspectionPresentation(bundle: SiteInspectionBundle) {
  const phaseClosed = bundle.phase?.status === 'closed';
  const paymentValidated = bundle.payment?.status === 'validated';
  const visitHeld = bundle.siteVisit?.status === 'held';

  let title = 'Démonstration / inspection ouverte';
  let description = "Cette phase organise la visite sur site et l'avis technique interne.";
  let tone: PhaseTone = 'info';

  if (phaseClosed) {
    title = 'Démonstration / inspection terminée';
    description = "La visite et l'avis interne ont été traités.";
    tone = 'success';
  } else if (bundle.planningStage === 'plan_required') {
    title = 'Plan d’audit en préparation';
    description = 'La DN transmettra ici le plan d’audit validé.';
  } else if (bundle.planningStage === 'awaiting_applicant_response') {
    title = 'Plan d’audit à examiner';
    description = 'Consultez le plan transmis et les réponses disponibles ci-dessous.';
  } else if (bundle.planningStage === 'revision_requested') {
    title = 'Révision du plan demandée';
    description = 'Votre demande a été transmise à la DN.';
  } else if (!bundle.payment?.invoiceFileUrl) {
    title = 'Facture en préparation';
    description = "La facture de cette phase sera disponible ici lorsqu'elle sera émise.";
  } else if (bundle.payment.status === 'awaiting_proof') {
    // SESSION1-UX-1 / D11 - passive; the payment_proof action carries the call to action.
    title = 'Facture disponible';
    description = 'La facture de cette phase est disponible.';
  } else if (bundle.payment.status === 'pending_validation') {
    title = 'Quittance transmise';
    description = 'Votre quittance a bien été transmise. Elle sera validée par le service Finance.';
  } else if (!bundle.siteVisit) {
    title = 'Visite en préparation';
    description = "La DN planifie la visite sur site avec l'équipe technique.";
  } else if (!visitHeld) {
    title = 'Visite sur site planifiée';
    description = 'Consultez les informations de visite et préparez votre équipe.';
  }

  return { title, description, tone, paymentValidated, visitHeld };
}

function PacSubmissionBlock({ fncId, initial, invalidate }: { fncId: number; initial?: ApplicantPacView; invalidate: () => Promise<unknown> }) {
  const empty: ApplicantPacView = { fncId, pacState: 'awaiting_submission', currentSubmission: null, submissionHistory: [], submissionCount: 0, canApplicantSubmitPac: true, integrityBlocker: null };
  const [pac, setPac] = useState(initial ?? empty);
  const [pending, setPending] = useState<{ uploadAssetId: number; clientSubmissionId: string; expectedCurrentSubmissionId: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(command: NonNullable<typeof pending>) {
    setBusy(true); setError(null);
    try { setPac(await submitInspectionFncPac(fncId, command)); setPending(null); await invalidate(); }
    catch (cause) { setPending(command); setError(apiErrorMessage(cause, 'Impossible de soumettre le PAC.')); }
    finally { setBusy(false); }
  }
  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const uploaded = await uploadFile(file, 'site-inspection-pac');
      const command = { uploadAssetId: uploaded.uploadAssetId, clientSubmissionId: createClientId(), expectedCurrentSubmissionId: pac.currentSubmission?.id ?? null };
      setPending(command); await send(command);
    } catch (cause) { setError(apiErrorMessage(cause, 'Impossible de téléverser le PAC.')); setBusy(false); }
  }
  const current = pac.currentSubmission;
  return <div className="mt-3 border-t border-anac-border pt-3">
    {pac.pacState === 'awaiting_submission' && <p className="text-sm font-semibold text-amber-800">PAC requis</p>}
    {pac.pacState === 'submitted' && <p className="text-sm font-semibold text-anac-blue">PAC soumis, en attente d’examen</p>}
    {pac.pacState === 'revision_requested' && <p className="text-sm font-semibold text-amber-800">Révision demandée</p>}
    {pac.pacState === 'accepted' && <p className="text-sm font-semibold text-anac-success">PAC accepté</p>}
    {current && <p className="mt-1 text-xs text-anac-muted">Révision {current.revisionNumber} · {formatDateTime(current.submittedAt)}</p>}
    {current?.file && <FileLink address={current.file.fileUrl} download className="mt-1 text-sm text-anac-blue underline">Télécharger le PAC révision {current.revisionNumber}</FileLink>}
    {pac.submissionHistory.length > 0 && <ul className="mt-2 space-y-2 text-xs text-anac-muted" aria-label="Historique des PAC">{pac.submissionHistory.map(item => <li key={item.id}>
      <p>Révision {item.revisionNumber} · Soumise le {formatDateTime(item.submittedAt)}{item.file && <> · <FileLink address={item.file.fileUrl} download>Télécharger</FileLink></>}</p>
      <p>{item.reviewDecision === null ? 'Examen en attente' : item.reviewDecision === 'accepted' ? `Acceptée le ${formatDateTime(item.reviewedAt!)}` : `Révision demandée le ${formatDateTime(item.reviewedAt!)}`}</p>
      {item.reviewReason && <p>Motif: {item.reviewReason}</p>}
    </li>)}</ul>}
    {error && <p role="alert" className="mt-2 text-sm text-anac-danger">{error}</p>}
    {pending && error && <button type="button" className="mt-2 text-sm text-anac-blue underline" disabled={busy} onClick={() => void send(pending)}>Réessayer la soumission</button>}
    {pac.canApplicantSubmitPac && !pending && <label className="mt-2 inline-block cursor-pointer text-sm font-medium text-anac-blue underline">{pac.pacState === 'revision_requested' ? 'Soumettre une nouvelle version' : 'Soumettre un PAC'}<input className="sr-only" type="file" accept="application/pdf" aria-label={pac.pacState === 'revision_requested' ? 'Nouvelle version du PAC' : 'PDF du PAC'} disabled={busy} onChange={event => void choose(event.target.files?.[0])} /></label>}
  </div>;
}

/** ANO-14 - aggregate PAC guidance above the FNC list, from the server PAC
 *  states (the per-FNC cards below stay the only submission UI). */
export function PacGuidance({ states }: { states: ReadonlyArray<ApplicantPacView['pacState']> }) {
  if (states.length === 0) return null;
  const toSubmit = states.filter(expectsPacSubmission).length;
  const revision = states.includes('revision_requested');
  const waiting = states.includes('submitted');
  if (toSubmit > 0) {
    return <div role="note" aria-label="Avancement des PAC" className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <p className="font-semibold">PAC à soumettre : {toSubmit}</p>
      {revision && <p className="mt-1 font-medium">Révision du PAC requise</p>}
      <p className="mt-1 text-xs">La clôture de la phase ne pourra commencer qu’après l’acceptation de tous les PAC requis.</p>
    </div>;
  }
  if (waiting) {
    return <p role="note" aria-label="Avancement des PAC" className="mt-2 rounded-md bg-anac-sky/10 px-3 py-2 text-sm font-medium text-anac-blue">PAC soumis - en attente d’examen par l’ANAC</p>;
  }
  return <p role="note" aria-label="Avancement des PAC" className="mt-2 rounded-md bg-anac-success/5 px-3 py-2 text-sm font-medium text-anac-success">Tous les PAC sont acceptés.</p>;
}

/** ANO-16 - the applicant deposits the signed closure-meeting CR, pinned to
 *  the prepared version it downloaded. No idempotency key: the API replays an
 *  exact retry from the asset and the pin. */
function ClosureCrSignedUpload({ phaseId, preparedDocumentVersionId, invalidate }: { phaseId: number; preparedDocumentVersionId: number; invalidate: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const uploaded = await uploadFile(file, 'site-inspection');
      await submitClosureMeetingSignedReport(phaseId, { uploadAssetId: uploaded.uploadAssetId, expectedPreparedDocumentVersionId: preparedDocumentVersionId });
      await invalidate();
    } catch (cause) {
      setError(apiErrorMessage(cause, 'Impossible de déposer le CR signé.'));
    } finally { setBusy(false); }
  }
  return <>
    <label className={`btn-primary cursor-pointer rounded px-3 py-2 text-xs ${busy ? 'pointer-events-none opacity-60' : ''}`}>
      {busy ? 'Dépôt en cours...' : 'Déposer le CR signé'}
      <input className="sr-only" type="file" accept="application/pdf" aria-label="PDF du CR de clôture signé" disabled={busy} onChange={event => void choose(event.target.files?.[0])} />
    </label>
    {error && <p role="alert" className="w-full text-sm text-anac-danger">{error}</p>}
  </>;
}

/** One line for the collapsed row of a closed phase. */
export function summarizeSiteInspection(bundle: SiteInspectionBundle): string {
  const parts: string[] = [];
  if (bundle.siteVisit) {
    parts.push(`Visite : ${labelOf(MEETING_STATUS_LABELS, bundle.siteVisit.status).toLowerCase()} (${formatDate(bundle.siteVisit.scheduledAt)})`);
  }
  parts.push(labelOf(PAYMENT_STATUS_LABELS, bundle.payment?.status, 'Paiement en attente').toLowerCase());
  return parts.join(' · ');
}

export function SiteInspectionSection({ requestId }: { requestId: number }) {
  const { actions } = useApplicantActions();
  const { bundle, loadFailed, isFetching, retry, invalidate } = usePhaseBundle(requestId, 'M6', fetchSiteInspectionBundle);

  if (loadFailed) {
    return <PhaseLoadError phaseLabel="Démonstration / inspection" onRetry={retry} retrying={isFetching} />;
  }
  if (!bundle?.phase) return null;

  const phaseId = bundle.phase.id;
  const phaseClosed = bundle.phase.status === 'closed';
  const presentation = buildSiteInspectionPresentation(bundle);

  async function submitProof(file: File) {
    const uploaded = await uploadFile(file);
    await submitSiteInspectionProof(phaseId, requestId, uploaded.uploadAssetId);
    await invalidate();
  }

  return (
    <section className="space-y-4">
      <PhaseSummaryCard
        phaseLabel="Démonstration / inspection"
        title={presentation.title}
        description={presentation.description}
        tone={presentation.tone}
        action={topPhaseAction(actions ?? [], requestId, 'M6')}
        closed={phaseClosed}
      >
        <PhaseStep
          label="Paiement"
          detail={labelOf(PAYMENT_STATUS_LABELS, bundle.payment?.status, 'En attente')}
          state={presentation.paymentValidated ? 'done' : 'waiting'}
        />
        <PhaseStep
          label="Visite"
          detail={bundle.siteVisit ? formatDateTime(bundle.siteVisit.scheduledAt) : 'À planifier'}
          state={bundle.siteVisit ? 'done' : 'waiting'}
        />
        <PhaseStep
          label="Avis interne"
          detail={phaseClosed ? 'Traité' : 'Réservé à la DN'}
          state={phaseClosed ? 'done' : 'waiting'}
        />
      </PhaseSummaryCard>

      {bundle.currentAuditPlan && <InspectionAuditPlanCard plan={bundle.currentAuditPlan} capabilities={bundle.capabilities} readOnly={phaseClosed} refresh={invalidate} />}

      {bundle.payment && (
        <PaymentBlock
          anchor="paiement-M6"
          payment={bundle.payment}
          waitingInvoiceText="En attente de la facture du service Finance."
          onSubmitProof={submitProof}
        />
      )}

      {bundle.closureMeetingCrToSign && !bundle.resultDossier && (
        <SectionCard id="cr-cloture-m6" icon={FileSignature} title="CR de réunion de clôture à signer" className="border-anac-blue/30">
          {bundle.closureMeetingCrSignature?.signedReturned ? (
            <p className="mt-3 text-sm text-anac-text">
              Votre CR signé a bien été transmis. L’ANAC finalise le résultat de l’inspection.
            </p>
          ) : (
            <p className="mt-3 text-sm text-anac-text">
              Téléchargez le compte rendu, signez-le puis déposez la version signée.
            </p>
          )}
          <p className="mt-1 text-xs text-anac-muted">{bundle.closureMeetingCrToSign.originalName}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <FileLink address={bundle.closureMeetingCrToSign.fileUrl} download className="btn-secondary rounded px-3 py-2 text-xs">
              Télécharger le CR à signer
            </FileLink>
            {bundle.closureMeetingCrSignature?.canSubmitSignedReturn && !phaseClosed && (
              <ClosureCrSignedUpload
                phaseId={phaseId}
                preparedDocumentVersionId={bundle.closureMeetingCrSignature.preparedDocumentVersionId}
                invalidate={invalidate}
              />
            )}
          </div>
        </SectionCard>
      )}

      {bundle.resultDossier && (
        <SectionCard id="pac" icon={ClipboardCheck} title="Résultat de l’inspection" className="border-anac-success/30">
          <p className="mt-3 text-sm text-anac-text">
            Le dossier de résultat complet est disponible.{bundle.closureCourrier?.state === 'closed' ? ' La phase est clôturée.' : ' La phase demeure en cours.'}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-anac-border p-3">
              <p className="text-sm font-semibold text-anac-navy">Rapport de supervision</p>
              <p className="mt-1 text-xs text-anac-muted">{bundle.resultDossier.supervisionReport.originalName}</p>
              <FileLink address={bundle.resultDossier.supervisionReport.fileUrl} download className="mt-2 text-sm text-anac-blue underline">Télécharger le rapport</FileLink>
            </div>
            <div className="rounded-md border border-anac-border p-3">
              <p className="text-sm font-semibold text-anac-navy">CR de clôture final signé</p>
              <p className="mt-1 text-xs text-anac-muted">{bundle.resultDossier.closureMeetingReport.originalName}</p>
              <FileLink address={bundle.resultDossier.closureMeetingReport.fileUrl} download className="mt-2 text-sm text-anac-blue underline">Télécharger le CR final signé</FileLink>
            </div>
          </div>
          <div className="mt-4">
            <p className="text-sm font-semibold text-anac-navy">Fiches de non-conformité</p>
            <PacGuidance states={bundle.resultDossier.fncs.map(fnc => fnc.pac?.pacState ?? 'awaiting_submission')} />
            {bundle.resultDossier.fncs.length === 0 ? (
              <p className="mt-2 rounded-md bg-anac-success/5 px-3 py-2 text-sm text-anac-text">0 FNC : Aucune non-conformité relevée</p>
            ) : (
              <div className="mt-2 space-y-2">
                {bundle.resultDossier.fncs.map((fnc, index) => (
                  <article key={fnc.id} className="rounded-md border border-anac-border p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-anac-muted">FNC {index + 1}</p>
                    {fnc.businessReference && <p className="mt-1 text-sm font-semibold text-anac-navy">{fnc.businessReference}</p>}
                    <p className="mt-1 whitespace-pre-wrap text-sm text-anac-text">{fnc.description}</p>
                    <FileLink address={fnc.file.fileUrl} download className="mt-2 text-sm text-anac-blue underline">Télécharger le PDF FNC {index + 1}</FileLink>
                    <PacSubmissionBlock fncId={fnc.id} initial={fnc.pac} invalidate={invalidate} />
                  </article>
                ))}
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {bundle.closureCourrier?.state === 'in_progress' && (
        <SectionCard icon={Stamp} title="Clôture en cours">
          <p className="mt-3 text-sm text-anac-text">
            Le courrier de clôture de la phase est en cours de signature à l&apos;ANAC. Il sera disponible ici une fois signé.
          </p>
        </SectionCard>
      )}

      {bundle.closureCourrier?.state === 'closed' && (
        <SectionCard icon={Stamp} title="Courrier de clôture signé" className="border-anac-success/30">
          <p className="mt-3 text-sm font-semibold text-anac-success">Phase clôturée</p>
          <p className="mt-1 text-xs text-anac-muted">
            Clôturée le {new Date(bundle.closureCourrier.closedAt).toLocaleDateString('fr-FR')} · {bundle.closureCourrier.signedCourrier.originalName}
          </p>
          <FileLink address={bundle.closureCourrier.signedCourrier.fileUrl} download className="mt-2 inline-block text-sm text-anac-blue underline">
            Télécharger le courrier de clôture signé
          </FileLink>
        </SectionCard>
      )}

      <SectionCard icon={MapPinned} title="Visite sur site">
        {!bundle.siteVisit ? (
          <p className="mt-3 text-sm text-anac-muted">
            La visite sera affichée ici une fois planifiée par l&apos;ANAC.
          </p>
        ) : (
          <MeetingDetails meeting={bundle.siteVisit} />
        )}
        <p className="mt-3 text-xs text-anac-muted">
          L&apos;avis technique interne n&apos;est pas publié dans le portail postulant.
        </p>
      </SectionCard>
    </section>
  );
}
