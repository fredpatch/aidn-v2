import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ExternalLink, MailCheck } from 'lucide-react';
import { usableInspectionUrl } from '@aidn/shared';
import { Button, buttonVariants } from '../../../../components/ui/button';
import { Modal } from '../../../../components/ui/modal';
import { PhaseClosureCard } from '../../../../components/phase-closure/PhaseClosureCard';
import { usePhaseClosure } from '../../../../components/phase-closure/usePhaseClosure';
import type { ExternalAdministrativeCapabilities, ExternalTrackingView, SiteInspectionBundle } from '../../../../lib/api/site-inspection.types';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import WorkflowCockpit from '../../components/WorkflowCockpit';
import { formatDate } from '../helpers';
import {
  CLOSURE_STATE_LABELS,
  EXTERNAL_DESCRIPTION,
  externalChecklist,
  externalNextAction,
  formatCalendarDay,
  treatmentDuration,
} from './externalM6';
import { useExternalM6Actions } from './useExternalM6Actions';

type ExternalBundle = SiteInspectionBundle & { externalTracking: ExternalTrackingView; phase: NonNullable<SiteInspectionBundle['phase']> };

type Dialog = 'confirm' | 'revoke' | 'cancel';

/** M6-EXT-05 - « Démonstration / Inspection » treated in the dedicated
 *  inspection application: administrative monitoring, confirmation of the
 *  end of treatment and the official closure courrier. No operational
 *  inspection component is rendered here; every action follows a server
 *  capability of the 04D projection. */
export default function ExternalInspectionWorkspace({ bundle, requestId, dossierClosed }: {
  bundle: ExternalBundle;
  requestId: string | undefined;
  dossierClosed: boolean;
}) {
  const navigate = useNavigate();
  const { phase, externalTracking: tracking } = bundle;
  const can: Partial<ExternalAdministrativeCapabilities> = bundle.capabilities ?? {};
  // Only the DN / DG-circuit readers get capabilities (and may read the
  // generic closure state); Finance and oversight readers monitor only.
  const administrative = bundle.capabilities !== undefined;
  const closure = usePhaseClosure(
    administrative ? phase.id : undefined,
    requestId ? queryKeys.siteInspection.bundle(requestId) : queryKeys.siteInspection.all
  );
  const actions = useExternalM6Actions(requestId, phase.id);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const next = externalNextAction(bundle);
  const closed = phase.status === 'closed';
  const action = {
    ...next,
    ...(next.state === 'done' && can.canOpenM7 === true && requestId
      ? { primaryAction: { label: 'Accéder à la phase de délivrance', onClick: () => navigate(`/demandes/${requestId}/delivrance`) } }
      : {}),
  };
  const keyInfo = [
    { label: 'Statut', value: closed ? 'Clôturée' : 'En cours', tone: closed ? 'success' : 'default' },
    { label: "Date d'ouverture", value: formatDate(phase.openedAt) },
    { label: 'Durée de traitement', value: treatmentDuration(phase) },
    ...(closed && phase.closedAt ? [{ label: 'Date de clôture officielle', value: formatDate(phase.closedAt) }] : []),
  ] as const;

  return (
    <WorkflowCockpit
      requestId={requestId}
      currentCode="M6"
      title="Phase - Démonstration / Inspection"
      phaseStatus={phase.status}
      onBack={() => navigate(requestId ? `/demandes?id=${requestId}` : '/demandes')}
      checklistTitle="Checklist - suivi administratif"
      checklist={externalChecklist(tracking)}
      action={action}
      keyInfo={keyInfo}
    >
      <div className="space-y-4">
        <ExternalTreatmentCard
          tracking={tracking}
          canConfirm={!dossierClosed && can.canConfirmExternalCompletion === true}
          canRevoke={!dossierClosed && can.canRevokeExternalCompletion === true && typeof tracking.confirmationId === 'number'}
          busy={actions.busy}
          onConfirm={() => setDialog('confirm')}
          onRevoke={() => setDialog('revoke')}
        />

        {tracking.closureState === 'anomaly' ? (
          <ClosureNotice title="Anomalie de clôture" tone="danger">
            La clôture enregistrée pour cette phase est incohérente ou son courrier signé n’est plus intègre. Signalez-la à l’administrateur.
          </ClosureNotice>
        ) : administrative ? (
          <div className="space-y-2">
            <PhaseClosureCard
              // The server's proven current circuit (04D), never another attempt.
              state={closure.state && { ...closure.state, closure: tracking.closure ?? null, history: undefined }}
              dossierClosed={dossierClosed}
              depositing={closure.depositing}
              onDeposit={closure.depositCourrier}
              depositAvailable={can.canDeposit === true}
            />
            {!dossierClosed && (can.canSendToDg === true || can.canRecordSignedReturn === true) && (
              <div className="card flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-anac-muted">
                  {can.canSendToDg === true
                    ? 'La mise en circuit DG du courrier de clôture se fait depuis la corbeille Courriers.'
                    : 'Le retour du courrier signé DG s’enregistre depuis la corbeille Courriers.'}
                </p>
                <Button type="button" size="sm" variant="secondary" onClick={() => navigate('/courriers')}>
                  Ouvrir les courriers
                </Button>
              </div>
            )}
            {!dossierClosed && can.canCancel === true && tracking.closure && (
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="secondary" disabled={actions.busy} onClick={() => setDialog('cancel')}>
                  Annuler le courrier de clôture
                </Button>
              </div>
            )}
          </div>
        ) : (
          <ClosureNotice title="Courrier de clôture">{CLOSURE_STATE_LABELS[tracking.closureState]}</ClosureNotice>
        )}
      </div>

      {dialog === 'confirm' && (
        <ConfirmCompletionDialog busy={actions.busy} onClose={() => setDialog(null)} onSubmit={actions.confirm} />
      )}
      {dialog === 'revoke' && typeof tracking.confirmationId === 'number' && (
        <ReasonDialog
          title="Révoquer la confirmation"
          description="La fin du traitement ne sera plus confirmée. Le courrier de clôture ne pourra pas être déposé avant une nouvelle confirmation."
          label="Motif de la révocation"
          required="Le motif de la révocation est obligatoire."
          submitLabel="Confirmer la révocation"
          busy={actions.busy}
          onClose={() => setDialog(null)}
          // Pinned to the server's active confirmation, read when the dialog was opened.
          onSubmit={(reason) => actions.revoke(reason, tracking.confirmationId as number)}
        />
      )}
      {dialog === 'cancel' && tracking.closure && (
        <ReasonDialog
          title="Annuler le courrier de clôture"
          description="Le courrier déposé reste conservé dans l’historique. Un nouveau courrier pourra ensuite être déposé."
          label="Motif de l’annulation"
          required="Le motif de l’annulation est obligatoire."
          submitLabel="Confirmer l’annulation"
          busy={actions.busy}
          onClose={() => setDialog(null)}
          onSubmit={(reason) => actions.cancelClosure(tracking.closure!.id, reason)}
        />
      )}
    </WorkflowCockpit>
  );
}

function ExternalTreatmentCard({ tracking, canConfirm, canRevoke, busy, onConfirm, onRevoke }: {
  tracking: ExternalTrackingView;
  canConfirm: boolean;
  canRevoke: boolean;
  busy: boolean;
  onConfirm: () => void;
  onRevoke: () => void;
}) {
  // Restricted fields are absent for readers the server does not grant them
  // to: a row is shown only for a value the server actually sent.
  const rows: Array<[string, ReactNode]> = [
    ['Statut de la confirmation', tracking.confirmedAt ? 'Fin de traitement confirmée' : 'Fin de traitement non confirmée'],
  ];
  if (tracking.confirmedAt) rows.push(['Date de confirmation', formatDate(tracking.confirmedAt)]);
  if (tracking.externalReference) rows.push(['Référence du dossier externe', tracking.externalReference]);
  if (tracking.externalCompletedOn) rows.push(['Date de fin du traitement externe', formatCalendarDay(tracking.externalCompletedOn)]);
  if (tracking.confirmationNote) rows.push(['Observation', <span key="note" className="whitespace-pre-line">{tracking.confirmationNote}</span>]);
  rows.push(['Circuit de clôture', CLOSURE_STATE_LABELS[tracking.closureState]]);
  if (tracking.officialClosureTrusted) rows.push(['Clôture officielle', 'Clôture officielle vérifiée']);
  const applicationUrl = usableInspectionUrl(tracking.applicationUrl);

  return (
    <section className="card space-y-3" aria-label="Traitement externe de la phase">
      <div className="flex items-center gap-2 text-sm font-medium text-anac-navy">
        <ExternalLink size={16} aria-hidden="true" />
        <h2>Traitement externe de la phase</h2>
      </div>
      <p className="text-sm text-anac-muted">{EXTERNAL_DESCRIPTION}</p>
      <div className="flex flex-wrap items-center gap-2">
        {/* M6-EXT-07A - the server sends the staff address (inspection_admin_url)
            only when configured; it is re-checked here, so an absent, placeholder
            or unsafe value stays informative and never becomes a link. */}
        {applicationUrl ? (
          <a
            href={applicationUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            Accéder à l’application Inspection
            <span className="sr-only"> (nouvel onglet)</span>
          </a>
        ) : (
          <>
            <Button type="button" size="sm" variant="secondary" disabled aria-describedby="external-app-note">
              Accéder à l’application Inspection
            </Button>
            <span id="external-app-note" className="text-xs text-anac-muted">
              Adresse de l’application non configurée dans AIDN.
            </span>
          </>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-anac-muted">{label}</dt>
            <dd className="text-anac-navy">{value}</dd>
          </div>
        ))}
      </dl>
      {(canConfirm || canRevoke) && (
        <div className="flex flex-wrap gap-2">
          {canConfirm && (
            <Button type="button" size="sm" disabled={busy} onClick={onConfirm}>
              Confirmer la fin du traitement
            </Button>
          )}
          {canRevoke && (
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onRevoke}>
              Révoquer la confirmation
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function ClosureNotice({ title, tone, children }: { title: string; tone?: 'danger'; children: ReactNode }) {
  return (
    <section className="card space-y-2" aria-label="Courrier de clôture">
      <div className="flex items-center gap-2 text-sm font-medium text-anac-navy">
        {tone === 'danger' ? <AlertTriangle size={16} className="text-anac-danger" aria-hidden="true" /> : <MailCheck size={16} aria-hidden="true" />}
        <span>{title}</span>
      </div>
      <p className={tone === 'danger' ? 'text-sm text-anac-danger' : 'text-sm text-anac-muted'}>{children}</p>
    </section>
  );
}

function ConfirmCompletionDialog({ busy, onClose, onSubmit }: {
  busy: boolean;
  onClose: () => void;
  onSubmit: (command: { externalReference?: string; externalCompletedOn?: string; confirmationNote?: string }) => Promise<string | null>;
}) {
  const [reference, setReference] = useState('');
  const [completedOn, setCompletedOn] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const close = () => { if (!busy) onClose(); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    // Every field is optional: empty ones are not sent.
    const command = {
      ...(reference.trim() ? { externalReference: reference.trim() } : {}),
      ...(completedOn ? { externalCompletedOn: completedOn } : {}),
      ...(note.trim() ? { confirmationNote: note.trim() } : {}),
    };
    const failure = await onSubmit(command);
    if (failure) setError(failure);
    else onClose();
  }

  return (
    <Modal title="Confirmer la fin du traitement" onClose={close}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-anac-text">
          Confirmez que toutes les activités d’inspection réalisées sur l’application dédiée sont terminées. Les champs sont facultatifs.
        </p>
        <label className="block text-sm font-medium text-anac-navy">
          Référence du dossier externe
          <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={100} className="input mt-2 w-full" />
        </label>
        <label className="block text-sm font-medium text-anac-navy">
          Date de fin du traitement externe
          <input type="date" value={completedOn} onChange={(event) => setCompletedOn(event.target.value)} className="input mt-2 w-full" />
        </label>
        <label className="block text-sm font-medium text-anac-navy">
          Observation
          <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={4000} rows={4} className="input mt-2 h-auto w-full py-2" />
        </label>
        {error && <p role="alert" className="text-sm text-anac-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>Retour</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Confirmation...' : 'Confirmer la fin du traitement'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ReasonDialog({ title, description, label, required, submitLabel, busy, onClose, onSubmit }: {
  title: string;
  description: string;
  label: string;
  required: string;
  submitLabel: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<string | null>;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const close = () => { if (!busy) onClose(); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = reason.trim();
    if (!normalized) { setError(required); return; }
    setError(null);
    const failure = await onSubmit(normalized);
    if (failure) setError(failure);
    else onClose();
  }

  return (
    <Modal title={title} onClose={close}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-sm text-anac-text">{description}</p>
        <label className="block text-sm font-medium text-anac-navy">
          {label}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={2000}
            rows={4}
            required
            aria-invalid={error === required}
            className="input mt-2 h-auto w-full py-2"
          />
        </label>
        {error && <p role="alert" className="text-sm text-anac-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>Retour</Button>
          <Button type="submit" disabled={busy}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}
