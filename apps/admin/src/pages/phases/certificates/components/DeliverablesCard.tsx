import { useState } from 'react';
import { AlertTriangle, FileCheck2 } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { Modal } from '../../../../components/ui/modal';
import FileLink from '../../../../components/files/FileLink';
import type {
  M7ApplicabilitySubject,
  M7DeliverableType,
  M7DeliverableView,
  M7DeliverablesView,
} from '../../../../lib/api/certificates.types';
import { formatDate } from '../helpers';

/** INSPECTION-V2H-H2C - « Approbation documentaire »: the eight M7 letters.
 *  Five are always required; the Quality Manual pair and the capability list
 *  depend on one business question each (« intégré au MPM ? »). Every action
 *  is offered only when the server's capability says so; nothing is derived
 *  here from raw statuses. */

export const FINALIZE_CONFIRMATION =
  'Ce courrier sera considéré comme définitif et sera mis à disposition du postulant. Il ne pourra plus être remplacé.';

const SUBJECTS: Array<{ subject: M7ApplicabilitySubject; question: string; types: M7DeliverableType[] }> = [
  {
    subject: 'quality_manual',
    question: 'Le Manuel Qualité est-il intégré au MPM ?',
    types: ['quality_manual_acceptance', 'quality_manual_approval'],
  },
  {
    subject: 'capability_list',
    question: 'La liste des capacités est-elle intégrée au MPM ?',
    types: ['capability_list_approval'],
  },
];

interface DeliverablesCardProps {
  view: M7DeliverablesView | null;
  /** M7 closed: a pre-H2 invitation is then history only. */
  phaseClosed?: boolean;
  loading: boolean;
  failed: boolean;
  busy: boolean;
  onSetApplicability: (subject: M7ApplicabilitySubject, integratedInMpm: boolean, reason?: string) => Promise<string | null>;
  onUpload: (type: M7DeliverableType, file: File) => Promise<string | null>;
  onFinalize: (type: M7DeliverableType) => Promise<string | null>;
}

export default function DeliverablesCard({
  view,
  phaseClosed = false,
  loading,
  failed,
  busy,
  onSetApplicability,
  onUpload,
  onFinalize,
}: DeliverablesCardProps) {
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<M7DeliverableView | null>(null);

  async function act(promise: Promise<string | null>): Promise<boolean> {
    setError(null);
    const failure = await promise;
    if (failure) setError(failure);
    return !failure;
  }

  let body: React.ReactNode;
  if (loading) body = <p className="text-sm text-anac-muted">Chargement des documents…</p>;
  else if (failed || !view) body = <p className="text-sm text-anac-muted">Documents indisponibles.</p>;
  else if (!view.available) body = <p className="text-sm text-anac-muted">Aucun document disponible.</p>;
  // Grandfathered (server invitationBasis): invited before the documentary
  // approval existed and M7 closed - history only. ANO-09: while M7 is open
  // the letters are still to produce, before the closure courrier.
  else if (view.closure.invitationBasis === 'pre_h2' && phaseClosed)
    body = (
      <p className="text-sm text-anac-muted">
        Invitation enregistrée selon le circuit antérieur : aucun courrier d’approbation documentaire n’a été suivi
        dans AIDN pour ce dossier.
      </p>
    );
  else {
    // Server projection: the finalized letters whose file is no longer intact.
    const unavailable = new Set(
      view.readiness.blockers.find((blocker) => blocker.code === 'M7_DELIVERABLE_FILE_INVALID')?.deliverableTypes ?? []
    );
    const byType = new Map(view.deliverables.map((row) => [row.type, row]));
    const rowProps = (row: M7DeliverableView) => ({
      row,
      busy,
      unavailable: unavailable.has(row.type),
      onUpload: (file: File) => act(onUpload(row.type, file)),
      onFinalize: () => setConfirming(row),
    });
    const required = view.deliverables.filter((row) => row.alwaysRequired);
    body = (
      <div className="space-y-4">
        <ul className="divide-y divide-anac-border rounded-lg border border-anac-border" aria-label="Courriers requis">
          {required.map((row) => (
            <DeliverableRow key={row.type} {...rowProps(row)} />
          ))}
        </ul>
        {SUBJECTS.map(({ subject, question, types }) => {
          const rows = types.map((type) => byType.get(type)).filter((row): row is M7DeliverableView => !!row);
          if (!rows.length) return null;
          return (
            <ApplicabilityGroup
              // Remounted on every server change: the form always starts from the recorded decision.
              key={`${subject}:${rows[0].applicability}:${rows[0].applicabilityReason ?? ''}`}
              question={question}
              rows={rows}
              busy={busy}
              onDecide={(integrated, reason) => act(onSetApplicability(subject, integrated, reason))}
            >
              <ul className="divide-y divide-anac-border rounded-lg border border-anac-border">
                {rows.map((row) => (
                  <DeliverableRow key={row.type} {...rowProps(row)} />
                ))}
              </ul>
            </ApplicabilityGroup>
          );
        })}
      </div>
    );
  }

  return (
    <section className="card space-y-3" aria-label="Approbation documentaire">
      <div className="flex items-center gap-2 text-sm font-medium text-anac-navy">
        <FileCheck2 size={16} aria-hidden="true" />
        <span>Approbation documentaire</span>
      </div>
      {error && !confirming && <p className="text-sm text-anac-danger">{error}</p>}
      {body}
      {confirming && (
        <Modal
          title="Valider et retourner au postulant"
          subtitle={confirming.label}
          onClose={() => {
            setConfirming(null);
            setError(null);
          }}
          footer={
            <>
              <Button type="button" variant="secondary" onClick={() => setConfirming(null)}>
                Annuler
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const target = confirming;
                  if (await act(onFinalize(target.type))) setConfirming(null);
                }}
              >
                Confirmer et retourner
              </Button>
            </>
          }
        >
          <p className="flex items-start gap-2 text-sm">
            <AlertTriangle size={16} className="mt-0.5 flex-shrink-0 text-anac-warning" aria-hidden="true" />
            <span>{FINALIZE_CONFIRMATION}</span>
          </p>
          {error && <p className="mt-2 text-sm text-anac-danger">{error}</p>}
        </Modal>
      )}
    </section>
  );
}

function ApplicabilityGroup({
  question,
  rows,
  busy,
  onDecide,
  children,
}: {
  question: string;
  rows: M7DeliverableView[];
  busy: boolean;
  onDecide: (integratedInMpm: boolean, reason?: string) => Promise<boolean>;
  children: React.ReactNode;
}) {
  // One decision per subject: the rows of a subject always move together.
  const current = rows[0].applicability;
  const decided: 'yes' | 'no' | null = current === 'not_applicable' ? 'yes' : current === 'required' ? 'no' : null;
  const editable = rows.every((row) => row.canSetApplicability);
  const [choice, setChoice] = useState<'yes' | 'no' | null>(decided);
  const [reason, setReason] = useState(decided === 'yes' ? rows[0].applicabilityReason ?? '' : '');
  const name = `applicability-${rows[0].type}`;
  const changed = choice !== null && (choice !== decided || (choice === 'yes' && reason.trim() !== (rows[0].applicabilityReason ?? '')));

  return (
    <fieldset className="space-y-2 rounded-lg border border-anac-border p-3">
      <legend className="px-1 text-sm font-medium text-anac-navy">{question}</legend>
      {editable ? (
        <div className="space-y-2">
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" name={name} checked={choice === 'yes'} onChange={() => setChoice('yes')} /> Oui
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name={name} checked={choice === 'no'} onChange={() => setChoice('no')} /> Non
            </label>
          </div>
          {choice === 'yes' && (
            <div className="space-y-1">
              <label className="label" htmlFor={`${name}-reason`}>
                Motif (interne, non visible du postulant)
              </label>
              <textarea
                id={`${name}-reason`}
                className="input min-h-[60px] w-full"
                maxLength={1000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || !changed || (choice === 'yes' && !reason.trim())}
            onClick={() => onDecide(choice === 'yes', choice === 'yes' ? reason.trim() : undefined)}
          >
            Enregistrer la décision
          </Button>
        </div>
      ) : (
        <p className="text-sm">
          {decided === 'yes' ? 'Oui' : decided === 'no' ? 'Non' : 'À préciser'}
        </p>
      )}
      {decided === 'yes' && rows[0].applicabilityReason && (
        <p className="text-xs text-anac-muted">Motif enregistré : {rows[0].applicabilityReason}</p>
      )}
      {children}
    </fieldset>
  );
}

function DeliverableRow({
  row,
  busy,
  unavailable,
  onUpload,
  onFinalize,
}: {
  row: M7DeliverableView;
  busy: boolean;
  unavailable: boolean;
  onUpload: (file: File) => Promise<boolean>;
  onFinalize: () => void;
}) {
  let status: string;
  let detail: React.ReactNode = null;
  if (row.applicability === null) status = 'Applicabilité à préciser';
  else if (row.applicability === 'not_applicable') status = 'Non applicable';
  else if (row.finalizedAt) {
    status = unavailable ? 'Document indisponible' : 'Retourné au postulant';
    detail = (
      <span className="flex flex-wrap items-center gap-3 text-xs text-anac-muted">
        <span>Retourné le {formatDate(row.finalizedAt)}</span>
        {!unavailable && (
          <FileLink address={row.fileUrl} download className="text-anac-sky underline">
            Télécharger
          </FileLink>
        )}
      </span>
    );
  } else if (row.hasDocument) {
    status = 'Document déposé';
    detail = (
      <FileLink address={row.fileUrl} className="text-xs text-anac-sky underline">
        Consulter le courrier déposé
      </FileLink>
    );
  } else status = 'Document attendu';

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 p-3" aria-label={row.label}>
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium text-anac-navy">{row.label}</p>
        <p className="flex flex-wrap items-center gap-2 text-xs">
          {row.alwaysRequired && (
            <span className="rounded bg-anac-info/10 px-1.5 py-0.5 font-medium text-anac-info">Requis</span>
          )}
          <span className={unavailable ? 'text-anac-danger' : 'text-anac-muted'}>{status}</span>
        </p>
        {detail}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {row.canUpload && (
          <UploadButton
            label={row.hasDocument ? 'Remplacer le courrier' : 'Déposer le courrier'}
            target={row.label}
            disabled={busy}
            onFile={onUpload}
          />
        )}
        {row.canFinalize && (
          <Button type="button" size="sm" disabled={busy} onClick={onFinalize}>
            Valider et retourner au postulant
          </Button>
        )}
      </div>
    </li>
  );
}

function UploadButton({
  label,
  target,
  disabled,
  onFile,
}: {
  label: string;
  target: string;
  disabled: boolean;
  onFile: (file: File) => Promise<boolean>;
}) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center rounded-md border border-anac-border bg-white px-3 py-1.5 text-xs font-medium text-anac-navy hover:bg-anac-gray ${disabled ? 'pointer-events-none opacity-50' : ''}`}
    >
      {label}
      <input
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label={`${label} - ${target}`}
        disabled={disabled}
        onChange={async (event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          if (file) await onFile(file);
          input.value = '';
        }}
      />
    </label>
  );
}
