import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { useAuth } from '../../../hooks/useAuth';
import { DN_OWNER } from '../owners';
import WorkflowCockpit from '../components/WorkflowCockpit';
import { PhaseDossierContext } from '../components/PhaseDossierContext';
import { ClosedDossierBanner, DossierStateValue, useDossierState } from '../components/DossierReadOnly';
import { PhaseClosureCard } from '../../../components/phase-closure/PhaseClosureCard';
import { usePhaseClosure } from '../../../components/phase-closure/usePhaseClosure';
import { closureNextAction } from '../../../components/phase-closure/closureNextAction';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import DocumentEvaluationsCard from './components/DocumentEvaluationsCard';
import PaymentCard from './components/PaymentCard';
import {
  buildChecklist,
  closureBlockReason,
  deepEvaluationWorkflowSummary,
  formatDate,
} from './helpers';
import { useDeepEvaluationBundle } from './hooks/useDeepEvaluationBundle';
import { PAYMENT_STATUS_LABELS } from './constants';
import { PHASE_FOCUSED_VIEW } from '../components/phaseLayout';

const DN_ROLES = ['dn_agent', 'dn_supervisor', 'SU'];
const S5_ROLES = ['s5_agent', 'SU'];

function hasAnyRole(userRoles: string[] | undefined, allowedRoles: string[]): boolean {
  return allowedRoles.some((role) => userRoles?.includes(role));
}

export default function DeepEvaluationPhasePage() {
  const { requestId } = useParams<{ requestId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [actionError, setActionError] = useState<string | null>(null);

  const { bundle, loading, error, startPhase, startingPhase } = useDeepEvaluationBundle(
    requestId,
    setActionError
  );
  // K7b - closed dossier: read-only (components/DossierReadOnly.tsx).
  const dossierState = useDossierState(requestId);
  const dossierClosed = !!dossierState?.closed;
  const closure = usePhaseClosure(bundle?.phase?.id, queryKeys.deepEvaluation.bundle(requestId ?? ''));

  if (loading) return <p className="p-6 text-anac-muted">Chargement...</p>;
  if (error) return <p className="p-6 text-anac-danger">{error}</p>;

  const blockReason = closureBlockReason(bundle);
  const checklist = bundle ? buildChecklist(bundle) : [];
  const summary = bundle ? deepEvaluationWorkflowSummary(bundle, blockReason) : null;
  const canManagePayment = hasAnyRole(user?.roles, S5_ROLES);
  const canEvaluateDocuments = hasAnyRole(user?.roles, DN_ROLES);
  const isS5OnlyView = canManagePayment && !canEvaluateDocuments;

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
            <h1 className="text-xl font-semibold text-anac-navy">Paiement - Évaluation approfondie</h1>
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

  const closureAction = closureNextAction(closure.state);
  const action = closureAction
    ? closureAction
    : summary
    ? {
        title: summary.title,
        description: summary.description,
        owner: summary.owner,
        state: summary.state,
        blockReason: summary.blockReason,
      }
    : {
        title: 'Démarrer la phase',
        description: 'Ouvrir l’évaluation approfondie après la clôture de la demande formelle.',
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
    {
      label: 'Documents validés',
      value: bundle ? `${bundle.completionRate.validated}/${bundle.completionRate.total}` : '-',
      tone:
        bundle && bundle.completionRate.total > 0 && bundle.completionRate.validated === bundle.completionRate.total
          ? 'success'
          : 'warning',
    },
    { label: 'À corriger', value: String(bundle?.completionRate.needsAction ?? 0) },
  ] as const;

  return (
    <WorkflowCockpit
      requestId={requestId}
      currentCode="M5"
      title="Phase - Évaluation Approfondie"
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
                : "La phase de demande formelle doit être clôturée avant de démarrer l'évaluation approfondie."}
            </p>
            {!dossierClosed && (
              <Button onClick={startPhase} disabled={startingPhase}>
                {startingPhase ? 'Démarrage...' : 'Démarrer la Phase - Évaluation Approfondie'}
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

            <DocumentEvaluationsCard
              requestId={requestId}
              evaluations={bundle.evaluations}
              completionRate={bundle.completionRate}
              canEvaluateDocuments={canEvaluateDocuments}
              setActionError={setActionError}
            />

            {/* WORKFLOW-FOUNDATION-1B - the only way this phase closes. */}
            <PhaseClosureCard
              state={closure.state}
              blocker={blockReason}
              dossierClosed={dossierClosed}
              depositing={closure.depositing}
              onDeposit={closure.depositCourrier}
            />
          </>
        )}
      </div>
    </WorkflowCockpit>
  );
}
