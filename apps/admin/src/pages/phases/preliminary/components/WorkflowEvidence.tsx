import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../../../components/ui/button';
import FileLink from '../../../../components/files/FileLink';
import DocumentPreviewLink from '../../../../components/documents/DocumentPreviewLink';
import type { DossierTeamMember } from '../../../../lib/api/dossier-teams.api';
import type { WorkflowCircuit } from '../../../../lib/api/preliminary-workflow.types';

export function formatWorkflowDate(value: string | null | undefined) {
  return value
    ? new Date(value).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Non renseigné';
}
export function BusinessSection({
  title,
  id,
  children,
}: {
  title: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="card scroll-mt-6 space-y-4">
      <h2
        id={`${id}-title`}
        className="border-b border-anac-border pb-2 text-base font-semibold text-anac-navy"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}
export function DocumentEvidence({
  label,
  address,
  date,
  authoritative = false,
  viewLabel,
  downloadLabel,
  canRead = true,
}: {
  label: string;
  address?: string | null;
  date?: string | null;
  authoritative?: boolean;
  viewLabel?: string;
  downloadLabel?: string;
  canRead?: boolean;
}) {
  return (
    <div
      className={`space-y-2 rounded border p-3 ${authoritative ? 'border-anac-blue/30 bg-anac-blue/5' : 'border-anac-border'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-anac-navy">{label}</p>
        <span className="text-xs text-anac-muted">
          {address ? (authoritative ? 'Résultat faisant foi' : 'Disponible') : 'Non déposé'}
        </span>
      </div>
      {address && canRead && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {date && <span className="text-anac-muted">{formatWorkflowDate(date)}</span>}
          <DocumentPreviewLink
            title={label}
            url={address}
            label={viewLabel ?? `Consulter ${label.toLocaleLowerCase('fr')}`}
          />
          <FileLink address={address} download>
            {downloadLabel ?? 'Télécharger'}
          </FileLink>
        </div>
      )}
    </div>
  );
}
export function EvidenceUpload({
  label,
  action,
  busy,
  onSubmit,
}: {
  label: string;
  action: string;
  busy: boolean;
  onSubmit: (file: File) => Promise<boolean>;
}) {
  const id = useId(),
    input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  async function submit() {
    if (file && (await onSubmit(file))) {
      setFile(null);
      if (input.current) input.current.value = '';
    }
  }
  return (
    <div className="space-y-2 border-t border-anac-border pt-3">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input
        ref={input}
        id={id}
        type="file"
        disabled={busy}
        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        className="block max-w-full text-sm"
      />
      <Button size="sm" disabled={busy || !file} onClick={() => void submit()}>
        {busy ? 'Enregistrement…' : action}
      </Button>
    </div>
  );
}
export function MemberList({ members }: { members: DossierTeamMember[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {members.map((member) => (
        <li key={member.id}>
          <span>{member.fullName}</span>{' '}
          <span className="text-anac-muted">({member.employeeCode})</span>
        </li>
      ))}
    </ul>
  );
}
const CIRCUIT_LABELS: Record<string, string> = {
  submitted: 'À mettre en circuit',
  in_signature_circuit: 'En attente du retour signé',
  pending_review: 'Retour enregistré',
  signed: 'Historique du circuit',
};
export function CircuitEvidence({
  title,
  circuit,
  canReadFile = true,
}: {
  title: string;
  circuit: WorkflowCircuit | null;
  canReadFile?: boolean;
}) {
  return (
    <section className="space-y-2 rounded border border-anac-border p-3">
      <h3 className="text-sm font-medium text-anac-navy">{title}</h3>
      <p className="text-sm text-anac-muted">
        {circuit
          ? (CIRCUIT_LABELS[circuit.status] ?? 'État à consulter dans le circuit')
          : 'Non démarré'}
      </p>
      {circuit?.pendingReviewAt && (
        <p className="text-xs text-anac-muted">
          Retour du {formatWorkflowDate(circuit.pendingReviewAt)}
        </p>
      )}
      {canReadFile && circuit?.fileUrl && circuit.currentDocumentAvailable !== false && (
        <FileLink address={circuit.fileUrl} className="text-xs text-anac-blue underline">
          Consulter le document du circuit
        </FileLink>
      )}
    </section>
  );
}
