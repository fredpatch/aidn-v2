import FileLink from '../../../../components/files/FileLink';
import type { FormalLetterCircuitView } from '../types';

/** Read-only context; Assistante DN completes the existing operational inbox task. */
export default function FormalDnCircuitCard({ circuit, dgReturned, verifiedReturn }: {
  circuit: FormalLetterCircuitView | null | undefined;
  dgReturned: boolean;
  verifiedReturn: boolean;
}) {
  const status = verifiedReturn ? 'Annotation du Directeur DN reçue'
    : !dgReturned ? 'En attente du retour DG'
      : circuit?.status === 'in_signature_circuit' ? 'En circuit Directeur DN'
        : circuit?.status === 'pending_review' ? 'Retour Directeur DN à vérifier'
          : 'À transmettre au Directeur DN';
  return (
    <section className="card space-y-2" aria-label="Circuit Directeur DN">
      <h2 className="text-sm font-semibold text-anac-navy">Circuit Directeur DN</h2>
      <p className="text-sm text-anac-navy">{status}</p>
      {!verifiedReturn && dgReturned && (
        <p className="text-xs text-anac-muted">L’Assistante DN traite le dossier dans Circuit Directeur DN. La réunion sera planifiable après le retour annoté vérifié.</p>
      )}
      {circuit?.fileUrl && (
        <div className="flex gap-3 text-xs text-anac-blue underline">
          <FileLink address={circuit.fileUrl}>Consulter le document du circuit DN</FileLink>
          <FileLink address={circuit.fileUrl} download>Télécharger le document du circuit DN</FileLink>
        </div>
      )}
    </section>
  );
}
