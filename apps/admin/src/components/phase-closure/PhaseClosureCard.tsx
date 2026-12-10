import { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { OPERATIONAL_OWNERS, type PhaseClosureState } from '@aidn/shared';
import { Button } from '../ui/button';
import FileLink from '../files/FileLink';
import { useCanAct } from '../../lib/next-action-owner';

interface PhaseClosureCardProps {
  /** usePhaseClosure(...).state - null while loading. */
  state: PhaseClosureState | null;
  /** The page's own readiness wording, when it has one (never re-computed here). */
  blocker?: string | null;
  dossierClosed: boolean;
  depositing: boolean;
  onDeposit: (file: File) => Promise<string | null>;
  canReadDocuments?: boolean;
  depositAvailable?: boolean;
  showPreparedAfterClosure?: boolean;
  /** INSPECTION-V2H-H2C / ANO-09 - M7: the courrier state and readiness
   *  blockers of the server's delivery view. The courrier follows the
   *  physical handover and its signed return closes M7 and completes the
   *  dossier; the deposited PDF is the DN-signed courrier prepared outside
   *  AIDN. */
  m7?: M7ClosureCopy;
}

export interface M7ClosureCopy {
  state: 'not_ready' | 'ready' | 'submitted' | 'in_signature' | 'signed_returned' | 'anomaly';
  signedReturnedAt: string | null;
  /** Business wording of the server's blockers (never raw codes). */
  blockers: string[];
  /** M7 closed after a 'pre_h2' invitation (former circuit): no closure
   *  courrier was expected (history, not an error). */
  historical?: boolean;
}

const M7_HEADING = 'Courrier de clôture de la phase de délivrance';

function formatDay(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleDateString('fr-FR') : '-';
}

function Status({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium text-anac-navy">{title}</p>
      <p className="text-sm text-anac-muted">{detail}</p>
      {children}
    </div>
  );
}

/** WORKFLOW-FOUNDATION-1B - « Courrier de clôture »: the only way an M3/M4/M5
 *  phase closes. The Chef de service DN deposits it once the phase is
 *  business-ready; Réception / Assistant DG run the DG circuit from
 *  /courriers, and the signed return closes the phase. */
export function PhaseClosureCard({
  state,
  blocker,
  dossierClosed,
  depositing,
  onDeposit,
  canReadDocuments = true,
  depositAvailable = true,
  showPreparedAfterClosure = false,
  m7,
}: PhaseClosureCardProps) {
  const hasAuthority = useCanAct(OPERATIONAL_OWNERS.dnSupervisor);
  const canDeposit = hasAuthority && depositAvailable;
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!state) return null;
  const { closure, readiness } = state;

  async function deposit() {
    if (!file) return;
    setError(null);
    const failure = await onDeposit(file);
    if (failure) setError(failure);
    else setFile(null);
  }

  const depositForm = (title: string, detail: string, accept?: string) => (
    <div className="space-y-3">
      <Status title={title} detail={detail} />
      <label className="label" htmlFor="phase-closure-file">
        Courrier de clôture
      </label>
      <input
        id="phase-closure-file"
        type="file"
        accept={accept}
        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
      />
      {error && <p className="text-sm text-anac-danger">{error}</p>}
      <Button type="button" onClick={deposit} disabled={!file || depositing}>
        {depositing ? 'Dépôt...' : 'Déposer le courrier de clôture'}
      </Button>
    </div>
  );

  let body: React.ReactNode;
  if (m7) {
    const signedLink = canReadDocuments && closure?.signedDocumentUrl && (
      <FileLink address={closure.signedDocumentUrl} className="text-sm text-anac-sky underline">
        Voir le courrier signé
      </FileLink>
    );
    const draftLink = canReadDocuments && closure && (
      <FileLink address={closure.draftDocumentUrl} className="text-sm text-anac-sky underline">
        Voir le courrier déposé
      </FileLink>
    );
    if (m7.state === 'anomaly') {
      body = (
        <Status
          title="Anomalie de clôture"
          detail="Le courrier de clôture signé enregistré est indisponible ou n’est plus intègre. Signalez-le à l’administrateur."
        />
      );
    } else if (m7.state === 'signed_returned') {
      // The server's state decides the branch; the courrier view only gives the links.
      body = (
        <Status
          title="Courrier signé reçu"
          detail={`Reçu le ${formatDay(m7.signedReturnedAt ?? closure?.signedAt)}. ${
            state.phaseStatus === 'closed'
              ? 'Phase de délivrance clôturée, dossier terminé.'
              : 'La phase reste ouverte jusqu’à la remise physique du certificat.'
          }`}
        >
          {signedLink}
        </Status>
      );
    } else if (m7.state === 'in_signature') {
      body = (
        <Status title="En signature DG" detail="Le courrier est dans le circuit DG : retour signé attendu.">
          {draftLink}
        </Status>
      );
    } else if (m7.state === 'submitted') {
      body = (
        <Status title="Courrier déposé" detail="En attente d’envoi au circuit DG par la Réception.">
          {draftLink}
        </Status>
      );
    } else {
      const cancelled = (state.history ?? []).length > 0 && (
        <p className="text-xs text-anac-muted">Courrier annulé - un nouveau courrier peut être déposé.</p>
      );
      let current: React.ReactNode;
      if (m7.historical) {
        current = (
          <Status
            title="Circuit antérieur"
            detail="Invitation enregistrée selon le circuit antérieur : aucun courrier de clôture n’est attendu."
          />
        );
      } else if (state.phaseStatus === 'closed') {
        current = <Status title="Phase clôturée" detail="Clôturée avant le circuit du courrier de clôture." />;
      } else if (m7.state !== 'ready') {
        current = (
          <div className="space-y-1">
            <p className="text-sm font-medium text-anac-navy">Le courrier de clôture ne peut pas encore être engagé.</p>
            {m7.blockers.length > 0 && (
              <ul className="list-disc pl-5 text-sm text-anac-muted">
                {m7.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            )}
          </div>
        );
      } else if (dossierClosed) {
        current = <Status title="Dossier clos" detail="Consultation uniquement." />;
      } else if (!canDeposit) {
        current = (
          <Status
            title="Prêt pour le courrier de clôture"
            detail="Courrier de clôture disponible. Dépôt réservé au Chef de service DN."
          />
        );
      } else {
        current = depositForm(
          'Prêt pour le courrier de clôture',
          'Courrier de clôture disponible. Déposez le courrier de clôture officiel, signé par la DN et préparé hors AIDN (PDF) : AIDN ne le génère pas. Il partira ensuite en circuit DG.',
          'application/pdf,.pdf'
        );
      }
      body = (
        <div className="space-y-2">
          {cancelled}
          {current}
        </div>
      );
    }
  } else if (closure?.status === 'signed_returned') {
    body = (
      <Status title="Courrier signé retourné" detail="Phase clôturée">
        {canReadDocuments && (
          <div className="flex flex-wrap gap-3">
            {showPreparedAfterClosure && (
              <FileLink address={closure.draftDocumentUrl} className="text-sm text-anac-sky underline">
                Consulter le courrier préparé
              </FileLink>
            )}
            <FileLink address={closure.signedDocumentUrl} className="text-sm text-anac-sky underline">
              {showPreparedAfterClosure ? 'Consulter le retour signé' : 'Voir le courrier signé'}
            </FileLink>
          </div>
        )}
      </Status>
    );
  } else if (closure?.status === 'in_signature_circuit') {
    body = (
      <Status title="En circuit DG" detail="Retour signé attendu">
        {canReadDocuments && (
          <FileLink address={closure.draftDocumentUrl} className="text-sm text-anac-sky underline">
            Voir le courrier déposé
          </FileLink>
        )}
      </Status>
    );
  } else if (closure?.status === 'submitted') {
    body = (
      <Status title="Courrier déposé" detail="En attente de mise en circuit DG">
        {canReadDocuments && (
          <FileLink address={closure.draftDocumentUrl} className="text-sm text-anac-sky underline">
            Voir le courrier déposé
          </FileLink>
        )}
      </Status>
    );
  } else if (state.phaseStatus === 'closed') {
    // Closed before the closure courrier existed: history only.
    body = (
      <Status title="Phase clôturée" detail="Clôturée avant le circuit du courrier de clôture." />
    );
  } else if (!readiness?.ready) {
    body = (
      <Status
        title="Clôture non disponible"
        detail={
          blocker ||
          readiness?.blockerMessage ||
          'Les conditions de la phase ne sont pas encore réunies.'
        }
      />
    );
  } else if (dossierClosed) {
    body = <Status title="Dossier clos" detail="Consultation uniquement." />;
  } else if (!canDeposit) {
    body = (
      <Status
        title="Courrier de clôture à déposer"
        detail={
          hasAuthority
            ? 'Dépôt indisponible dans l’état courant du dossier.'
            : 'Les conditions de la phase sont réunies. Dépôt réservé au Chef de service DN.'
        }
      />
    );
  } else {
    body = depositForm(
      'Courrier de clôture à déposer',
      'Les conditions de la phase sont réunies. Déposez le courrier de clôture : il partira ensuite en circuit DG.'
    );
  }

  return (
    <section className="card space-y-3" aria-label={m7 ? M7_HEADING : 'Courrier de clôture'}>
      <div className="flex items-center gap-2 text-sm font-medium text-anac-navy">
        <MailCheck size={16} />
        <span>{m7 ? M7_HEADING : 'Courrier de clôture'}</span>
      </div>
      {body}
    </section>
  );
}
