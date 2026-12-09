import { useState } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { toDateInputValue } from '../helpers';
import { useCertificateFields } from '../hooks/useCertificateFields';
import type { CertificateView } from '../types';
import { ClosedDossierNote, useDossierReadOnly } from '../../components/DossierReadOnly';

interface CertificateFieldsCardProps {
  requestId: string | undefined;
  certificate: CertificateView;
  setActionError: (message: string | null) => void;
}

export default function CertificateFieldsCard({
  requestId,
  certificate,
  setActionError,
}: CertificateFieldsCardProps) {
  // K7b - closed dossier: the fields stay visible, no longer editable.
  const readOnly = useDossierReadOnly();
  const editable = certificate.status === 'in_preparation' && !readOnly;
  const { busy, saveFields, setType } = useCertificateFields(requestId, setActionError);

  const [approvalReferenceNumber, setApprovalReferenceNumber] = useState(
    certificate.approvalReferenceNumber ?? ''
  );
  const [expiresAt, setExpiresAt] = useState(toDateInputValue(certificate.expiresAt));
  const [initialIssueDate, setInitialIssueDate] = useState(
    toDateInputValue(certificate.initialIssueDate)
  );
  const [currentIssueDate, setCurrentIssueDate] = useState(
    toDateInputValue(certificate.currentIssueDate)
  );
  const [dgFullNameOverride, setDgFullNameOverride] = useState(
    certificate.dgFullNameOverride ?? ''
  );

  // ANO-05 - a dossier with a validated number: the server owns it, the form
  // never sends it. A legacy dossier sends its manual value unless both the
  // field and the stored value are blank (nothing to save or to clear).
  const authoritative = certificate.authoritativeApprovalNumber;
  const mismatch = certificate.approvalNumberMismatch;
  const sendManualNumber =
    authoritative === null && (!!approvalReferenceNumber.trim() || !!certificate.approvalReferenceNumber);

  async function handleSave() {
    await saveFields(certificate.id, {
      ...(sendManualNumber ? { approvalReferenceNumber } : {}),
      expiresAt: expiresAt || undefined,
      initialIssueDate: initialIssueDate || undefined,
      currentIssueDate: currentIssueDate || undefined,
      dgFullNameOverride: dgFullNameOverride || undefined,
    });
  }

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FileText size={16} className="text-anac-navy" />
          <span className="font-medium text-sm">
            Certificat {certificate.reference} - Informations
          </span>
        </div>
      </div>

      <div>
        <label className="label">Type de certificat</label>
        <select
          className="input"
          value={certificate.certificateType}
          disabled={!editable || busy}
          onChange={(e) => setType(certificate.id, e.target.value as 'agreement' | 'recognition')}
        >
          <option value="agreement">Agrément</option>
          <option value="recognition">Reconnaissance</option>
        </select>
        {certificate.typeOverriddenBy && (
          <p className="text-anac-muted text-xs mt-1">Type modifié manuellement par un agent DN.</p>
        )}
      </div>

      {authoritative !== null ? (
        <div>
          <label className="label" htmlFor="certificate-approval-number">N° de référence de l&apos;agrément</label>
          <input
            id="certificate-approval-number"
            className="input"
            value={authoritative}
            readOnly
            aria-readonly="true"
            aria-describedby="certificate-approval-number-source"
          />
          <p id="certificate-approval-number-source" className="text-anac-muted text-xs mt-1">
            Numéro validé lors de la constitution finale du dossier
          </p>
          {mismatch && (
            <div role="alert" className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-2">
              <p>Le numéro enregistré sur le certificat diffère du numéro d’agrément validé pour ce dossier.</p>
              <p>Numéro enregistré : {mismatch.storedApprovalReferenceNumber}</p>
              {editable && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => saveFields(certificate.id, { approvalReferenceNumber: authoritative })}
                >
                  Aligner le certificat sur le numéro validé
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div>
          <label className="label" htmlFor="certificate-approval-number">N° de référence de l&apos;agrément</label>
          <input
            id="certificate-approval-number"
            className="input"
            value={approvalReferenceNumber}
            disabled={!editable}
            maxLength={100}
            onChange={(e) => setApprovalReferenceNumber(e.target.value)}
            placeholder="ex. GA.5.3-.01-2023"
          />
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label">Date de délivrance initiale</label>
          <input
            type="date"
            className="input"
            value={initialIssueDate}
            disabled={!editable}
            onChange={(e) => setInitialIssueDate(e.target.value)}
          />
        </div>
        <div>
          <label className="label">Date de délivrance en vigueur</label>
          <input
            type="date"
            className="input"
            value={currentIssueDate}
            disabled={!editable}
            onChange={(e) => setCurrentIssueDate(e.target.value)}
          />
        </div>
        <div>
          <label className="label">Date d&apos;expiration</label>
          <input
            type="date"
            className="input"
            value={expiresAt}
            disabled={!editable}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </div>
      </div>

      <div>
        <label className="label">
          Directeur Général (laisser vide pour utiliser le nom par défaut)
        </label>
        <input
          className="input"
          value={dgFullNameOverride}
          disabled={!editable}
          onChange={(e) => setDgFullNameOverride(e.target.value)}
          placeholder="Général de Division ..."
        />
      </div>

      {editable ? (
        <Button size="sm" onClick={handleSave} disabled={busy}>
          Enregistrer
        </Button>
      ) : readOnly ? (
        <ClosedDossierNote>Ces champs ne sont plus modifiables - dossier clos.</ClosedDossierNote>
      ) : (
        <p className="text-anac-muted text-xs">
          Ces champs ne sont plus modifiables (certificat déjà {certificate.status}).
        </p>
      )}
    </div>
  );
}
