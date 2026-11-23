import { FileText } from 'lucide-react';
import DocumentPreviewLink from '../../../../components/documents/DocumentPreviewLink';
import CollapsibleCard from '../../../../components/ui/collapsible-card';
import { CIRCUIT_STATUS_LABELS, CIRCUIT_STATUS_TONES } from '../constants';
import { formatDate } from '../helpers';
import type { FormalLetterCircuitView } from '../types';
import PhaseStatusBadge from '../../preliminary/components/PhaseStatusBadge';

interface FormalLetterCardProps {
  circuit: FormalLetterCircuitView | null;
  mandatoryForm?: boolean;
}

export default function FormalLetterCard({ circuit, mandatoryForm = false }: FormalLetterCardProps) {
  const label = mandatoryForm ? 'Formulaire DN-AIR-R2-3-F-E-010 - Obligatoire' : 'Lettre de demande officielle - Facultative';
  return (
    <CollapsibleCard
      title={label}
      icon={<FileText size={16} className="text-anac-navy" />}
      defaultOpen={circuit?.status !== 'pending_review'}
      resetKey={circuit?.status ?? 'missing'}
    >
      {!circuit ? (
        <div className="space-y-2">
          <p className="text-anac-muted text-sm">
            {mandatoryForm ? 'Le postulant doit déposer le formulaire de demande d’agrément OMA DN-AIR-R2-3-F-E-010 obligatoire.' : 'La lettre de demande officielle est facultative. Son absence ne bloque pas la phase.'}
          </p>
          <p className="text-anac-muted text-xs">
            {mandatoryForm ? 'Après dépôt, le formulaire suit le circuit DG existant depuis Courriers à traiter.' : 'Si elle est déposée, la lettre reste conservée dans le dossier.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <PhaseStatusBadge
            status={circuit.status}
            label={CIRCUIT_STATUS_LABELS[circuit.status] ?? circuit.status}
            toneMap={CIRCUIT_STATUS_TONES}
            fallbackTone="bg-anac-info/10 text-anac-info"
          />

          <p className="text-anac-muted text-xs">
            {circuit.fileUrl ? (
              <>
                Document courant le {formatDate(circuit.currentVersionUploadedAt)} -{' '}
                <DocumentPreviewLink
                  title={label}
                  url={circuit.fileUrl}
                  label="Consulter"
                />
                {circuit.hasPreviousVersions &&
                  ` - ${circuit.versionCount} versions conservées dans l'historique.`}
              </>
            ) : (
              'Document de circuit non disponible.'
            )}
          </p>

          {circuit.status === 'submitted' && (
            <p className="text-anac-muted text-xs">
              Courrier recu. Reception / assistant DG doit l&apos;imprimer et confirmer sa mise en
              signature.
            </p>
          )}

          {circuit.status === 'in_signature_circuit' && (
            <p className="text-anac-warning text-xs">
              Document en signature. DN attend le scan du retour signé.
            </p>
          )}

          {circuit.status === 'signed' && (
            <p className="text-anac-warning text-xs">
              Ancien statut intermédiaire. Finalisez le retour depuis Courriers à traiter.
            </p>
          )}

          {circuit.status === 'pending_review' && (
            <p className="text-anac-success text-xs">
              {mandatoryForm ? 'Retour du formulaire reçu dans le circuit DG.' : 'Retour de la lettre facultative conservé dans le dossier.'}
            </p>
          )}
        </div>
      )}
    </CollapsibleCard>
  );
}
