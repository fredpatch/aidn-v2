import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { useAuth } from '../../../hooks/useAuth';
import { DN_OWNER } from '../owners';
import WorkflowCockpit from '../components/WorkflowCockpit';
import { PhaseDossierContext } from '../components/PhaseDossierContext';
import { ClosedDossierBanner, DossierStateValue, useDossierState } from '../components/DossierReadOnly';
import CertificateFieldsCard from './components/CertificateFieldsCard';
import LifecycleCard from './components/LifecycleCard';
import PaymentCard from './components/PaymentCard';
import DeliverablesCard from './components/DeliverablesCard';
import { HandoverCard, InvitationCard } from './components/CollectionCards';
import { PhaseClosureCard } from '../../../components/phase-closure/PhaseClosureCard';
import { usePhaseClosure } from '../../../components/phase-closure/usePhaseClosure';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import { useM7Deliverables } from './hooks/useM7Deliverables';
import ScopeDetailsCard from './components/ScopeDetailsCard';
import { buildChecklist, certificateWorkflowSummary, formatDate } from './helpers';
import { useCertificateBundle } from './hooks/useCertificateBundle';
import { CERTIFICATE_STATUS_LABELS, PAYMENT_STATUS_LABELS, m7BlockerLabel } from './constants';
import { PHASE_FOCUSED_VIEW } from '../components/phaseLayout';

const DN_ROLES = ['dn_agent', 'dn_supervisor', 'SU'];
const S5_ROLES = ['s5_agent', 'SU'];

function hasAnyRole(userRoles: string[] | undefined, allowedRoles: string[]): boolean {
  return allowedRoles.some((role) => userRoles?.includes(role));
}

export default function CertificatesPhasePage() {
  const { requestId } = useParams<{ requestId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [actionError, setActionError] = useState<string | null>(null);

  const { bundle, loading, error, startPhase, startingPhase } = useCertificateBundle(
    requestId,
    setActionError
  );
  // K7b - closed dossier: read-only (components/DossierReadOnly.tsx).
  const dossierState = useDossierState(requestId);
  const dossierClosed = !!dossierState?.closed;
  // INSPECTION-V2H-H2C - DN / SU delivery view (the API refuses everyone
  // else) and the M7 closure courrier. Finance has its own payment view.
  const isFinanceOnly = hasAnyRole(user?.roles, S5_ROLES) && !hasAnyRole(user?.roles, DN_ROLES);
  const phaseId = bundle?.phase?.id;
  const m7 = useM7Deliverables(requestId, !!phaseId && !isFinanceOnly);
  const closure = usePhaseClosure(
    isFinanceOnly ? undefined : phaseId,
    requestId ? queryKeys.certificates.bundle(requestId) : queryKeys.certificates.all
  );

  if (loading) return <p className="p-6 text-anac-muted">Chargement...</p>;
  if (error) return <p className="p-6 text-anac-danger">{error}</p>;

  const checklist = bundle ? buildChecklist(bundle, m7.view) : [];
  const summary = bundle ? certificateWorkflowSummary(bundle, m7.view) : null;
  const canManagePayment = hasAnyRole(user?.roles, S5_ROLES);
  const isS5OnlyView = isFinanceOnly;

  if (isS5OnlyView) {
    return (
      <DossierStateValue state={dossierState}>
        <div className={PHASE_FOCUSED_VIEW}>
          <button
            onClick={() => navigate('/paiements-s5')}
            className="text-xs text-anac-muted transition-colors hover:text-anac-navy"
          >
            {'<-'} Retour aux paiements Finance
          </button>

          <div>
            <h1 className="text-xl font-semibold text-anac-navy">Paiement - Délivrance</h1>
            <PhaseDossierContext requestId={requestId} />
          </div>

          <ClosedDossierBanner />

          {actionError && <p className="text-sm text-anac-danger">{actionError}</p>}

          {!bundle?.phase ? (
            <div className="card">
              <p className="text-sm text-anac-muted">
                Aucun paiement Finance n&apos;est disponible pour cette demande.
              </p>
            </div>
          ) : (
            <PaymentCard
              requestId={requestId}
              phaseId={bundle.phase.id}
              payment={bundle.payment}
              canManagePayment={canManagePayment}
              setActionError={setActionError}
            />
          )}
        </div>
      </DossierStateValue>
    );
  }

  const action = summary
    ? {
        title: summary.title,
        description: summary.description,
        owner: summary.owner,
        state: summary.state,
        blockReason: summary.blockReason,
      }
    : {
        title: 'Démarrer la phase',
        description: 'Ouvrir la délivrance après la clôture de la démonstration / inspection.',
        owner: DN_OWNER,
        state: 'action_required' as const,
        primaryAction: {
          label: startingPhase ? 'Démarrage...' : 'Démarrer la phase',
          onClick: startPhase,
          disabled: startingPhase,
        },
      };
  const keyInfo = [
    { label: 'Responsable', value: action.owner.label },
    { label: "Date d'ouverture", value: formatDate(bundle?.phase?.openedAt) },
    {
      label: 'Paiement',
      value: bundle?.payment ? PAYMENT_STATUS_LABELS[bundle.payment.status] ?? bundle.payment.status : 'Facture attendue',
    },
    { label: 'Certificat', value: bundle?.certificate?.reference ?? 'Non créé' },
    {
      label: 'Cycle',
      value: bundle?.certificate?.collectedAt
        ? 'Remis'
        : bundle?.certificate?.notifiedAt
          ? 'Postulant invité'
          : bundle?.certificate
            ? CERTIFICATE_STATUS_LABELS[bundle.certificate.status] ?? bundle.certificate.status
            : 'Non démarré',
      tone: bundle?.certificate?.collectedAt ? 'success' : 'muted',
    },
  ] as const;

  return (
    <WorkflowCockpit
      requestId={requestId}
      currentCode="M7"
      title="Phase - Délivrance"
      phaseStatus={bundle?.phase?.status}
      onBack={() => navigate(requestId ? `/demandes?id=${requestId}` : '/demandes')}
      checklistTitle="Checklist - phase en cours"
      checklist={checklist}
      action={action}
      keyInfo={keyInfo}
    >
      <div className="space-y-4">
        {actionError && (
          <p className="rounded border border-anac-danger/20 bg-anac-danger/5 px-3 py-2 text-sm text-anac-danger">
            {actionError}
          </p>
        )}

        {!bundle?.phase ? (
          <div className="card">
            <p className="mb-3 text-sm text-anac-muted">
              {dossierClosed
                ? 'Phase non démarrée - dossier clos.'
                : 'La phase de demonstration/inspection doit être clôturée avant de démarrer la délivrance.'}
            </p>
            {!dossierClosed && (
              <Button onClick={startPhase} disabled={startingPhase}>
                {startingPhase ? 'Démarrage...' : 'Démarrer la Phase - Délivrance'}
              </Button>
            )}
          </div>
        ) : (
          <>
            <PaymentCard
              requestId={requestId}
              phaseId={bundle.phase.id}
              payment={bundle.payment}
              canManagePayment={canManagePayment}
              setActionError={setActionError}
            />

            {bundle.certificate && (
              <>
                <CertificateFieldsCard
                  requestId={requestId}
                  certificate={bundle.certificate}
                  setActionError={setActionError}
                />
                <ScopeDetailsCard
                  requestId={requestId}
                  certificate={bundle.certificate}
                  setActionError={setActionError}
                />
                <LifecycleCard
                  requestId={requestId}
                  certificate={bundle.certificate}
                  paymentValidated={bundle.payment?.status === 'validated'}
                  setActionError={setActionError}
                />
              </>
            )}

            {(m7.view || m7.loading || m7.failed) && (
              <DeliverablesCard
                view={m7.view}
                phaseClosed={bundle.phase.status === 'closed'}
                loading={m7.loading}
                failed={m7.failed}
                busy={m7.busy}
                onSetApplicability={m7.setApplicability}
                onUpload={m7.uploadDocument}
                onFinalize={m7.finalizeDocument}
              />
            )}

            {/* ANO-09 - business order: invitation, handover, then the closure
                courrier, whose signed return ends M7. */}
            {bundle.certificate && (
              <>
                <InvitationCard
                  requestId={requestId}
                  certificate={bundle.certificate}
                  closure={m7.view?.closure ?? null}
                  blockers={(m7.view?.deliveryReadiness?.blockers ?? []).map((blocker) => m7BlockerLabel(blocker.code))}
                  setActionError={setActionError}
                />
                <HandoverCard
                  requestId={requestId}
                  certificate={bundle.certificate}
                  phaseClosed={bundle.phase.status === 'closed'}
                  setActionError={setActionError}
                />
              </>
            )}

            {m7.view && (
              <PhaseClosureCard
                state={closure.state}
                dossierClosed={dossierClosed}
                depositing={closure.depositing}
                onDeposit={closure.depositCourrier}
                depositAvailable={m7.view.closure.state === 'ready'}
                m7={{
                  state: m7.view.closure.state,
                  signedReturnedAt: m7.view.closure.signedReturnedAt,
                  blockers: m7.view.readiness.blockers.map((blocker) => m7BlockerLabel(blocker.code)),
                  // History only once M7 is closed: an open pre-H2 dossier
                  // follows the current rules (letters, then the courrier).
                  historical: m7.view.closure.invitationBasis === 'pre_h2' && bundle.phase.status === 'closed',
                }}
              />
            )}
          </>
        )}
      </div>
    </WorkflowCockpit>
  );
}
