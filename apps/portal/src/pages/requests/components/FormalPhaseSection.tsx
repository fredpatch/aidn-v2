import { useState } from 'react';
import { CalendarClock, CheckCircle2, Circle, ClipboardList, FileCheck2, FileText, UploadCloud } from 'lucide-react';
import { apiErrorMessage } from '../../../lib/axios';
import { notify } from '../../../lib/notify';
import {
  fetchFormalBundle,
  submitFormalDocument,
  submitFormalLetter,
  uploadFile,
} from '../../../lib/api/requests.api';
import type { FormalBundle, FormalDoc } from '../../../lib/api/requests.types';
import { ReadOnlyProvider, useReadOnly } from '../../../components/request/ReadOnlyContext';
import { usePhaseBundle } from '../hooks/usePhaseBundle';
import { PhaseLoadError } from '../../../components/request/PhaseLoadError';
import { MEETING_STATUS_LABELS, labelOf } from '../constants';
import { formatDate, formatDateTime } from '../../../lib/format';
import FileLink from '../../../components/files/FileLink';
import { FileDropzone, TEXT_DOCUMENT_ACCEPT } from '../../../components/files/FileDropzone';
import { PhaseSummaryCard, type PhaseTone } from '../../../components/request/PhaseSummaryCard';
import { PhaseStep, stepState } from '../../../components/request/PhaseStep';
import { SectionCard } from '../../../components/request/SectionCard';
import { MeetingDetails } from '../../../components/request/MeetingDetails';
import { MeetingConfirmationPanel, usesConfirmationPanel } from '../../../components/meetings/MeetingConfirmationPanel';
import { MeetingReportPanel, showsReportPanel } from '../../../components/meetings/MeetingReportPanel';
import { useApplicantActions } from '../../../hooks/useApplicantActions';
import { topPhaseAction } from '../../../lib/actions/selectors';
import { CLOSURE_IN_PROGRESS } from './closure-wording';

function letterLabel(status: string | undefined): string {
  if (!status) return 'À déposer';
  return (
    {
      submitted: 'Lettre reçue, en circuit de signature',
      in_signature_circuit: 'Lettre en signature',
      signed: 'Lettre signée, transmission en cours',
      pending_review: 'Retour signé reçu par la DN',
    }[status] ?? 'Statut inconnu'
  );
}

export function buildFormalPresentation(bundle: FormalBundle) {
  const phaseClosed = bundle.phase?.status === 'closed';
  const gateDone = bundle.gateSatisfied === true;
  const returned = bundle.verifiedGateReturn === true;
  const meetingDone = bundle.meeting?.status === 'held' && !!bundle.meeting.finalCrDocumentUrl;
  let title = 'Demande formelle ouverte';
  let description = 'Le formulaire DN-AIR-R2-3-F-E-010 est obligatoire. La lettre officielle est facultative.';
  let tone: PhaseTone = 'info';
  if (phaseClosed) {
    title = 'Demande formelle clôturée';
    description = 'Le traitement de cette phase est terminé. Les documents restent consultables.';
    tone = 'success';
  } else if (bundle.phase?.closureInProgress) {
    title = CLOSURE_IN_PROGRESS.title;
    description = CLOSURE_IN_PROGRESS.description;
  } else if (bundle.gateNeedsResubmission) {
    title = 'Formulaire à redéposer';
    description = 'Veuillez redéposer le formulaire DN-AIR-R2-3-F-E-010 pour sa transmission dans le circuit de signature. La version précédente reste conservée.';
  } else if (!gateDone) {
    title = 'Formulaire obligatoire';
    description = 'Le formulaire DN-AIR-R2-3-F-E-010 doit être déposé pour poursuivre la demande formelle.';
  } else if (!returned) {
    title = 'Formulaire transmis';
    description = 'Votre formulaire suit le circuit de signature de l’ANAC. La DN poursuivra ensuite le traitement de votre dossier.';
  } else if (!bundle.verifiedDnReturn && !bundle.meeting) {
    title = 'Traitement par la DN';
    description = 'Le retour du formulaire a été reçu. Le traitement se poursuit auprès de la DN avant la proposition de rendez-vous.';
  } else if (bundle.meeting?.status === 'scheduled' && bundle.meeting.confirmationStatus === 'awaiting_applicant') {
    title = 'Rendez-vous proposé';
    description = 'La DN vous a proposé un rendez-vous pour la réunion formelle.';
  } else if (bundle.meeting?.status === 'scheduled' && bundle.meeting.confirmationStatus === 'awaiting_dn') {
    title = 'Nouvelle date proposée';
    description = 'Votre proposition est en attente de validation par la DN.';
  } else if (bundle.meeting?.status === 'scheduled') {
    title = 'Réunion formelle planifiée';
    description = 'Consultez votre invitation et présentez-vous au rendez-vous indiqué.';
  } else if (bundle.meeting?.status === 'held' && !bundle.meeting.finalCrDocumentUrl) {
    title = bundle.meeting.signedCrDocumentUrl ? 'Compte rendu signé transmis' : 'Compte rendu de la réunion formelle';
    description = bundle.meeting.signedCrDocumentUrl
      ? 'La DN prépare le compte rendu final.'
      : bundle.meeting.crDocumentUrl
        ? 'Le compte rendu préparé par la DN est disponible. Après signature, transmettez votre copie signée.'
        : 'Le compte rendu sera mis à disposition par la DN.';
  } else if (!meetingDone) {
    title = 'Réunion formelle';
    description = 'La DN vous proposera une date de réunion formelle.';
  } else {
    title = 'Compte rendu final disponible';
    description = 'Le traitement de votre dossier se poursuit auprès de l’ANAC.';
    tone = 'success';
  }
  return {
    title, description, tone,
    steps: [
      { key: 'form010', label: 'Formulaire DN-AIR-R2-3-F-E-010', detail: gateDone ? 'Document obligatoire déposé' : 'Document obligatoire à déposer', state: stepState(gateDone || phaseClosed, !gateDone && !phaseClosed) },
      { key: 'gateCircuit', label: 'Circuit du formulaire', detail: returned ? 'Retour signé reçu' : 'En attente du retour signé', state: stepState(returned || phaseClosed, gateDone && !returned && !phaseClosed) },
      { key: 'dn', label: 'Traitement par la DN', detail: bundle.verifiedDnReturn ? 'Traitement terminé' : 'Traitement en cours', state: stepState(bundle.verifiedDnReturn === true || phaseClosed, returned && !bundle.verifiedDnReturn && !phaseClosed) },
      { key: 'meeting', label: 'Réunion formelle et compte rendu', detail: bundle.meeting ? labelOf(MEETING_STATUS_LABELS, bundle.meeting.status) + ' - ' + formatDateTime(bundle.meeting.scheduledAt) : 'En attente de planification', state: stepState(meetingDone || phaseClosed, bundle.verifiedDnReturn === true && !meetingDone && !phaseClosed) },
    ],
  };
}

/** One line for the collapsed row of a closed phase. */
export function summarizeFormal(bundle: FormalBundle): string {
  const parts = [bundle.gateSatisfied ? 'Formulaire 010 déposé' : 'Formulaire 010 absent', `${bundle.completionRate}/11 pièces`];
  if (bundle.meeting) {
    parts.push(`réunion : ${labelOf(MEETING_STATUS_LABELS, bundle.meeting.status).toLowerCase()} (${formatDate(bundle.meeting.scheduledAt)})`);
  }
  return parts.join(' · ');
}

export function FormalPhaseSection({ requestId }: { requestId: number }) {
  const inheritedReadOnly = useReadOnly();
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [slotFiles, setSlotFiles] = useState<Record<string, File>>({});
  const [letterFile, setLetterFile] = useState<File | null>(null);
  const [submittingLetter, setSubmittingLetter] = useState(false);
  const [submittingDoc, setSubmittingDoc] = useState(false);
  const { actions } = useApplicantActions();
  const { bundle, isLoading, loadFailed, isFetching, retry, invalidate } = usePhaseBundle(
    requestId,
    'M4',
    fetchFormalBundle,
  );

  const readOnly = inheritedReadOnly || bundle?.phase?.status === 'closed' || bundle?.phase?.closureInProgress === true;

  if (isLoading) {
    return (
      <p className="text-xs text-anac-muted">Chargement de la demande formelle...</p>
    );
  }
  if (loadFailed) {
    return <PhaseLoadError phaseLabel="Demande formelle" onRetry={retry} retrying={isFetching} />;
  }

  if (!bundle?.phase) return null;

  async function handleSubmitLetter() {
    if (!letterFile) {
      notify.warning('Merci de joindre votre lettre de demande officielle.');
      return;
    }

    setSubmittingLetter(true);
    try {
      const uploaded = await uploadFile(letterFile);
      await submitFormalLetter(requestId, uploaded.uploadAssetId);
      notify.success('Lettre de demande soumise.');
      setLetterFile(null);
      await invalidate();
    } catch (err) {
      notify.error(apiErrorMessage(err, 'Impossible de soumettre la lettre.'));
    } finally {
      setSubmittingLetter(false);
    }
  }

  async function handleSubmitDocument(slot: string) {
    const file = slotFiles[slot];
    if (!file) return;

    setSubmittingDoc(true);
    try {
      const uploaded = await uploadFile(file);
      await submitFormalDocument(requestId, slot, uploaded.uploadAssetId);
      notify.success('Document soumis.');
      setUploadingSlot(null);
      setSlotFiles((prev) => {
        const next = { ...prev };
        delete next[slot];
        return next;
      });
      await invalidate();
    } catch (err) {
      notify.error(apiErrorMessage(err, 'Impossible de soumettre le document.'));
    } finally {
      setSubmittingDoc(false);
    }
  }

  const phaseClosed = bundle.phase.status === 'closed';
  const presentation = buildFormalPresentation(bundle);
  const missingDocs = bundle.documents.filter((doc) => doc.status === 'missing');
  const submittedDocs = bundle.documents.filter((doc) => doc.status === 'submitted');

  return (
    <ReadOnlyProvider readOnly={readOnly}><section className="space-y-4">
      <PhaseSummaryCard
        phaseLabel="Demande formelle"
        title={presentation.title}
        description={presentation.description}
        tone={presentation.tone}
        action={topPhaseAction(actions ?? [], requestId, 'M4')}
        closed={phaseClosed}
      >
        {presentation.steps.map((step) => (
          <PhaseStep key={step.key} label={step.label} detail={step.detail} state={step.state} />
        ))}
      </PhaseSummaryCard>

      {bundle.gateNeedsResubmission && !readOnly && bundle.documents.filter(doc => doc.slot === 'form_dn_air_r2_3_f_e_010').map(doc => (
        <FormalDocumentRow
          key={doc.slot}
          doc={doc}
          uploadingSlot={uploadingSlot}
          selectedFile={slotFiles[doc.slot]}
          submitting={submittingDoc}
          onOpenUpload={() => setUploadingSlot(doc.slot)}
          onCancel={() => setUploadingSlot(null)}
          onFile={(file) => setSlotFiles(prev => {
            const next = { ...prev };
            if (file) next[doc.slot] = file;
            else delete next[doc.slot];
            return next;
          })}
          onSubmit={() => handleSubmitDocument(doc.slot)}
        />
      ))}

      <div className="grid gap-3 md:grid-cols-2">
        <SectionCard id="lettre" icon={FileText} title="Lettre de demande officielle - facultative">

          {!bundle.letterCircuit && readOnly ? (
            <p className="mt-3 text-sm text-anac-muted">Aucune lettre déposée.</p>
          ) : !bundle.letterCircuit ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-anac-muted">
                Joignez votre lettre officielle de demande d&apos;agrément OMA.
              </p>
              <FileDropzone
                label="Déposer la lettre officielle"
                accept={TEXT_DOCUMENT_ACCEPT}
                file={letterFile}
                onFileChange={setLetterFile}
                disabled={submittingLetter}
              />
              <button
                type="button"
                className="btn-primary inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs"
                onClick={handleSubmitLetter}
                disabled={submittingLetter || !letterFile}
              >
                <UploadCloud size={13} aria-hidden="true" />
                {submittingLetter ? 'Envoi...' : 'Soumettre la lettre'}
              </button>
            </div>
          ) : (
            <div className="mt-3 rounded border border-anac-success/30 bg-anac-success/5 p-3">
              <div className="flex items-start gap-2">
                <FileCheck2 size={16} className="mt-0.5 text-anac-success" aria-hidden="true" />
                <div>
                  <p className="text-sm font-medium text-anac-navy">
                    {letterLabel(bundle.letterCircuit.status)}
                  </p>
                  {bundle.letterCircuit.fileUrl && (
                    <FileLink
                      address={bundle.letterCircuit.fileUrl}
                      className="text-xs text-anac-blue underline"
                    >
                      Voir le fichier
                    </FileLink>
                  )}
                </div>
              </div>
            </div>
          )}
        </SectionCard>

        <SectionCard icon={CalendarClock} title="Réunion formelle">

          {!bundle.meeting ? (
            <p className="mt-3 text-sm text-anac-muted">
              {bundle.verifiedGateReturn
                ? 'La réunion sera planifiée par la DN lorsque le dossier sera suffisamment avancé.'
                : 'La réunion sera planifiée après le retour signé du formulaire DN-AIR-R2-3-F-E-010.'}
            </p>
          ) : usesConfirmationPanel(bundle.meeting) ? (
            <MeetingConfirmationPanel meeting={bundle.meeting} />
          ) : (
            <MeetingDetails meeting={bundle.meeting} />
          )}
          {bundle.meeting && showsReportPanel({ ...bundle.meeting, meetingType: 'formal' }) && (
            <MeetingReportPanel meeting={{ ...bundle.meeting, meetingType: 'formal' }} readOnly={readOnly} />
          )}
        </SectionCard>
      </div>

      <SectionCard
        id="pieces"
        icon={ClipboardList}
        title="Pièces du dossier formel"
        aside={
          <span
            className={`rounded px-2 py-0.5 text-[11px] font-medium ${
              bundle.completionRate === 11
                ? 'bg-anac-success/10 text-anac-success'
                : 'bg-anac-warning/10 text-anac-warning'
            }`}
          >
            {bundle.completionRate}/11 déposées
          </span>
        }
      >

        {missingDocs.length > 0 && (
          <div className="mt-3 space-y-2">
            <p className="text-xs font-medium text-anac-navy">
              À déposer ({missingDocs.length})
            </p>
            {missingDocs.map((doc) => (
              <FormalDocumentRow
                key={doc.slot}
                doc={doc}
                uploadingSlot={uploadingSlot}
                selectedFile={slotFiles[doc.slot]}
                submitting={submittingDoc}
                onOpenUpload={() => setUploadingSlot(doc.slot)}
                onCancel={() => {
                  setUploadingSlot(null);
                  setSlotFiles((prev) => {
                    const next = { ...prev };
                    delete next[doc.slot];
                    return next;
                  });
                }}
                onFile={(file) =>
                  setSlotFiles((prev) => {
                    const next = { ...prev };
                    if (file) next[doc.slot] = file;
                    else delete next[doc.slot];
                    return next;
                  })
                }
                onSubmit={() => handleSubmitDocument(doc.slot)}
              />
            ))}
          </div>
        )}

        {submittedDocs.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-xs font-medium text-anac-navy">
              Déjà déposées ({submittedDocs.length})
            </p>
            {submittedDocs.map((doc) => (
              <div key={doc.slot} className="rounded border border-anac-success/20 p-2.5">
                <div className="flex items-start gap-2">
                  <CheckCircle2
                    size={14}
                    className="mt-0.5 flex-shrink-0 text-anac-success"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs leading-tight text-anac-navy">{doc.label} {doc.slot === 'form_dn_air_r2_3_f_e_010' && <span className="font-semibold">Obligatoire</span>}</p>
                    {doc.fileUrl && (
                      <FileLink
                        address={doc.fileUrl}
                        className="text-[10px] text-anac-blue underline"
                      >
                        Voir le fichier
                      </FileLink>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </section></ReadOnlyProvider>
  );
}

function FormalDocumentRow({
  doc,
  uploadingSlot,
  selectedFile,
  submitting,
  onOpenUpload,
  onCancel,
  onFile,
  onSubmit,
}: {
  doc: FormalDoc;
  uploadingSlot: string | null;
  selectedFile: File | undefined;
  submitting: boolean;
  onOpenUpload: () => void;
  onCancel: () => void;
  onFile: (file: File | null) => void;
  onSubmit: () => void;
}) {
  const readOnly = useReadOnly();
  const isUploading = uploadingSlot === doc.slot;

  return (
    <div className="rounded border border-anac-border p-2.5">
      <div className="flex items-start gap-2">
        <Circle size={14} className="mt-0.5 flex-shrink-0 text-anac-muted/50" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-xs leading-tight text-anac-navy">{doc.label} {doc.slot === 'form_dn_air_r2_3_f_e_010' && <span className="font-semibold">Obligatoire</span>}</p>
        </div>
        {!isUploading && !readOnly && (
          <button
            type="button"
            className="flex-shrink-0 text-[10px] text-anac-blue underline"
            onClick={onOpenUpload}
          >
            {doc.status === 'submitted' ? 'Redéposer le formulaire 010' : 'Joindre'}
          </button>
        )}
      </div>

      {isUploading && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
          <div className="min-w-0 flex-1 basis-56">
            <FileDropzone
              compact
              label={`Fichier pour « ${doc.label} »`}
              file={selectedFile ?? null}
              onFileChange={onFile}
              disabled={submitting}
            />
          </div>
          <button
            type="button"
            className="btn-primary rounded px-2 py-1 text-[10px]"
            disabled={!selectedFile || submitting}
            onClick={onSubmit}
          >
            {submitting ? 'Envoi...' : 'Soumettre'}
          </button>
          <button
            type="button"
            className="btn-secondary rounded px-2 py-1 text-[10px]"
            onClick={onCancel}
          >
            Annuler
          </button>
        </div>
      )}
    </div>
  );
}
