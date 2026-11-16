import { useState } from 'react';
import { useHashScroll } from '../../../lib/useHashScroll';
import { CalendarClock, FileText, Hourglass, CheckCircle2 } from 'lucide-react';
import { apiErrorMessage } from '../../../lib/axios';
import { notify } from '../../../lib/notify';
import {
  fetchPreliminaryBundle,
  submitPreliminaryDeclaration,
  uploadFile,
} from '../../../lib/api/requests.api';
import type {
  PreliminaryMeeting,
  PreliminaryMeetingHistory,
} from '../../../lib/api/requests.types';
import { ReadOnlyProvider, useReadOnly } from '../../../components/request/ReadOnlyContext';
import { usePhaseBundle } from '../hooks/usePhaseBundle';
import { PhaseLoadError } from '../../../components/request/PhaseLoadError';
import { MEETING_STATUS_LABELS, labelOf } from '../constants';
import { formatDate, formatDateTime } from '../../../lib/format';
import FileLink from '../../../components/files/FileLink';
import { FileDropzone } from '../../../components/files/FileDropzone';
import { PhaseSummaryCard } from '../../../components/request/PhaseSummaryCard';
import { SectionCard } from '../../../components/request/SectionCard';
import { MeetingDetails } from '../../../components/request/MeetingDetails';
import {
  MeetingConfirmationPanel,
  meetingConfirmationAnchor,
  usesConfirmationPanel,
} from '../../../components/meetings/MeetingConfirmationPanel';
import {
  MeetingReportPanel,
  showsReportPanel,
} from '../../../components/meetings/MeetingReportPanel';
import { useApplicantActions } from '../../../hooks/useApplicantActions';
import { topPhaseAction } from '../../../lib/actions/selectors';
import { buildPreliminaryPresentation, orientationOf } from './preliminary-presentation';

export { buildPreliminaryPresentation, summarizePreliminary } from './preliminary-presentation';

export function PreliminaryPhaseSection({ requestId }: { requestId: number }) {
  const inheritedReadOnly = useReadOnly();
  const [file, setFile] = useState<File | null>(null),
    [submitting, setSubmitting] = useState(false),
    [error, setError] = useState<string | null>(null);
  const { actions } = useApplicantActions();
  const { bundle, isLoading, loadFailed, isFetching, retry, invalidate } = usePhaseBundle(
    requestId,
    'M3',
    fetchPreliminaryBundle
  );
  if (isLoading)
    return <p className="text-xs text-anac-muted">Chargement de la phase préliminaire...</p>;
  if (loadFailed)
    return <PhaseLoadError phaseLabel="Phase préliminaire" onRetry={retry} retrying={isFetching} />;
  if (!bundle?.phase) return null;
  const phaseClosed = bundle.phase.status === 'closed',
    readOnly = inheritedReadOnly || phaseClosed;
  const presentation = buildPreliminaryPresentation(bundle),
    orientation = orientationOf(bundle),
    evaluation = bundle.evaluation;
  const canSubmit = !readOnly && bundle.canSubmitDeclaration === true;
  async function submit() {
    if (!file || !canSubmit || submitting || !bundle?.phase) return;
    setSubmitting(true);
    setError(null);
    try {
      const uploaded = await uploadFile(file);
      await submitPreliminaryDeclaration(bundle.phase.id, uploaded.uploadAssetId);
      setFile(null);
      await invalidate();
      notify.success('Déclaration transmise.');
    } catch (err) {
      const message = apiErrorMessage(err, 'Impossible de transmettre la déclaration.');
      setError(message);
      notify.error(message);
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <ReadOnlyProvider readOnly={readOnly}>
      <section className="min-w-0 space-y-4" aria-label="Phase préliminaire">
        <PhaseSummaryCard
          phaseLabel="Phase préliminaire"
          title={presentation.title}
          description={presentation.description}
          tone={presentation.tone}
          closed={phaseClosed}
          action={readOnly ? undefined : topPhaseAction(actions ?? [], requestId, 'M3')}
        >
          {null}
        </PhaseSummaryCard>
        <ExternalMeeting
          title="Réunion d’orientation"
          meeting={orientation}
          history={bundle.meetingHistory?.orientation}
        />
        <section aria-label="Déclaration de pré-évaluation">
          <SectionCard id="declaration" icon={FileText} title="Déclaration de pré-évaluation">
            <div className="mt-3 space-y-3 text-sm">
              {!evaluation?.madeAvailableAt ? (
                <p className="text-anac-muted">
                  L’ANAC mettra le formulaire à votre disposition ici.
                </p>
              ) : (
                <>
                  {evaluation.templateFileUrl && (
                    <FileLink
                      address={evaluation.templateFileUrl}
                      download
                      className="btn-secondary inline-flex max-w-full rounded px-3 py-2 text-left text-xs"
                    >
                      Télécharger le formulaire
                    </FileLink>
                  )}
                  {evaluation.returnDeadline && (
                    <p className="text-anac-muted">
                      Retour attendu avant le {formatDate(evaluation.returnDeadline)}.
                    </p>
                  )}
                </>
              )}
              {evaluation?.submittedFileUrl && (
                <div className="space-y-2 rounded border border-anac-success/30 bg-anac-success/5 p-3">
                  <p className="font-medium text-anac-navy">Déclaration transmise</p>
                  {evaluation.submittedAt && (
                    <p className="text-xs text-anac-muted">
                      Transmise le {formatDate(evaluation.submittedAt)}.
                    </p>
                  )}
                  <FileLink
                    address={evaluation.submittedFileUrl}
                    className="btn-secondary inline-flex rounded px-3 py-2 text-xs"
                  >
                    Consulter ma déclaration
                  </FileLink>
                </div>
              )}
              {canSubmit && (
                <div className="rounded border border-dashed border-anac-border p-3">
                  <FileDropzone
                    label="Déclaration renseignée"
                    file={file}
                    onFileChange={setFile}
                    disabled={submitting}
                  />
                  <button
                    type="button"
                    className="btn-primary mt-3 max-w-full rounded px-3 py-2 text-left text-sm"
                    onClick={() => void submit()}
                    disabled={submitting || !file}
                  >
                    {submitting ? 'Transmission...' : 'Téléverser la déclaration renseignée'}
                  </button>
                </div>
              )}
              {error && (
                <p role="alert" className="text-anac-danger">
                  {error}
                </p>
              )}
            </div>
          </SectionCard>
        </section>
        <section aria-label="Traitement par l’ANAC">
          <SectionCard icon={Hourglass} title="Traitement par l’ANAC">
            <p className="mt-3 text-sm text-anac-muted">
              {phaseClosed
                ? 'Le traitement de cette phase est terminé.'
                : evaluation?.submittedFileUrl
                  ? 'Votre déclaration a bien été transmise. Le suivi de votre dossier se poursuit auprès de l’ANAC.'
                  : 'Vous serez informé ici des documents disponibles et des actions attendues.'}
            </p>
          </SectionCard>
        </section>
        <ExternalMeeting
          title="Réunion préliminaire finale"
          meeting={bundle.preliminaryMeeting ?? null}
          history={bundle.meetingHistory?.preliminary}
        />
        <section aria-label="Clôture de la phase">
          <SectionCard icon={CheckCircle2} title="Clôture de la phase">
            <p className="mt-3 text-sm font-medium text-anac-navy">
              {phaseClosed
                ? 'Phase préliminaire clôturée'
                : bundle.phase.closureInProgress
                  ? 'Clôture en cours'
                  : 'Phase préliminaire en cours'}
            </p>
            <p className="mt-1 text-sm text-anac-muted">
              {phaseClosed
                ? 'Les documents de cette phase restent consultables.'
                : 'L’ANAC vous informera de la clôture officielle de cette phase.'}
            </p>
            {phaseClosed && bundle.signedClosureDocument?.fileUrl && (
              <div className="mt-3 space-y-2 rounded border border-anac-success/30 bg-anac-success/5 p-3 text-sm">
                <p className="font-medium text-anac-navy">Courrier de clôture de la phase préliminaire</p>
                <p className="text-anac-muted">Retour signé disponible</p>
                <div className="flex flex-wrap gap-2">
                  <FileLink address={bundle.signedClosureDocument.fileUrl} className="btn-secondary rounded px-3 py-2 text-xs">
                    Consulter le courrier de clôture
                  </FileLink>
                  <FileLink address={bundle.signedClosureDocument.fileUrl} download className="btn-secondary rounded px-3 py-2 text-xs">
                    Télécharger le courrier de clôture
                  </FileLink>
                </div>
              </div>
            )}
          </SectionCard>
        </section>
      </section>
    </ReadOnlyProvider>
  );
}

function ExternalMeeting({
  title,
  meeting,
  history = [],
}: {
  title: string;
  meeting: PreliminaryMeeting | null;
  history?: PreliminaryMeetingHistory[];
}) {
  const readOnly = useReadOnly();
  const currentAnchor = meeting ? meetingConfirmationAnchor(meeting.id) : '';
  const confirmationPanel = meeting ? usesConfirmationPanel(meeting) : false;
  useHashScroll(confirmationPanel ? '' : currentAnchor);
  return (
    <section aria-label={title}>
      <SectionCard icon={CalendarClock} title={title}>
        {!meeting ? (
          <p className="mt-3 text-sm text-anac-muted">
            Le rendez-vous sera affiché ici dès qu’il sera proposé par l’ANAC.
          </p>
        ) : (
          <div id={confirmationPanel ? undefined : currentAnchor} className="scroll-mt-4">
            {history.length > 0 && (
              <p className="mt-3 text-sm font-medium text-anac-navy">Rendez-vous actuel</p>
            )}
            {confirmationPanel ? (
              <MeetingConfirmationPanel meeting={meeting} readOnly={readOnly} />
            ) : (
              <>
                <MeetingDetails
                  meeting={meeting}
                  statusLabel={meeting.status === 'file_cancelled' ? 'Réunion annulée' : undefined}
                />
                <p className="mt-1 text-xs text-anac-muted">
                  {meeting.confirmationStatus === 'confirmed'
                    ? 'Rendez-vous confirmé'
                    : meeting.confirmationStatus === 'awaiting_dn'
                      ? 'Votre proposition attend une réponse.'
                      : meeting.confirmationStatus === 'awaiting_applicant'
                        ? 'Confirmation attendue'
                        : 'Confirmation non requise'}
                </p>
              </>
            )}
            {showsReportPanel(meeting) && (
              <MeetingReportPanel
                readOnly={readOnly}
                meeting={{
                  ...meeting,
                  meetingType: title === 'Réunion d’orientation' ? 'orientation' : 'preliminary',
                }}
              />
            )}
          </div>
        )}
        {history.length > 0 && (
          <details className="mt-3 border-t border-anac-border pt-3 text-sm">
            <summary className="cursor-pointer text-anac-muted">
              Historique des propositions
            </summary>
            <ul className="mt-2 space-y-2">
              {history.map((item) => (
                <HistoricalMeeting key={item.id} item={item} />
              ))}
            </ul>
          </details>
        )}
      </SectionCard>
    </section>
  );
}

function HistoricalMeeting({ item }: { item: PreliminaryMeetingHistory }) {
  const anchor = meetingConfirmationAnchor(item.id);
  useHashScroll(anchor);
  return (
    <li id={anchor} className="scroll-mt-4 text-anac-muted">
      {formatDateTime(item.scheduledAt)} ·{' '}
      {item.status === 'file_cancelled'
        ? 'Réunion annulée'
        : labelOf(MEETING_STATUS_LABELS, item.status)}
      {item.location ? ` · ${item.location}` : ''}
    </li>
  );
}
