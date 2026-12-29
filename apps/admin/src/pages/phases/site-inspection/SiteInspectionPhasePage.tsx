import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { useAuth } from '../../../hooks/useAuth';
import { DN_OWNER } from '../owners';
import WorkflowCockpit from '../components/WorkflowCockpit';
import { PhaseDossierContext } from '../components/PhaseDossierContext';
import { ClosedDossierBanner, DossierStateValue, useDossierState } from '../components/DossierReadOnly';
import PaymentCard from './components/PaymentCard';
import AuditPlanCard from './components/AuditPlanCard';
import SiteVisitCard from './components/SiteVisitCard';
import InspectionExecutionCard from './components/InspectionExecutionCard';
import InspectionResultEvidenceCard from './components/InspectionResultEvidenceCard';
import VerdictCard from './components/VerdictCard';
import { buildChecklist, formatDate, siteInspectionWorkflowSummary } from './helpers';
import { useSiteInspectionBundle } from './hooks/useSiteInspectionBundle';
import { PAYMENT_STATUS_LABELS, SITE_VISIT_STATUS_LABELS } from './constants';
import { canViewInspectionOversight } from '@aidn/shared';
import { isInspectionOversightBundle } from '../../../lib/api/site-inspection.types';
import OversightInspectionView from './oversight/OversightInspectionView';
import { PHASE_FOCUSED_VIEW } from '../components/phaseLayout';
import ExternalInspectionWorkspace from './external/ExternalInspectionWorkspace';
import { isExternalBundle } from './external/externalM6';

const DN_ROLES = ['dn_agent', 'dn_supervisor', 'SU'];
const S5_ROLES = ['s5_agent', 'SU'];
const R3_ROLES = ['r3_agent', 'SU'];

function hasAnyRole(userRoles: string[] | undefined, allowedRoles: string[]): boolean {
  return allowedRoles.some((role) => userRoles?.includes(role));
}

export default function SiteInspectionPhasePage() {
  const { requestId } = useParams<{ requestId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [actionError, setActionError] = useState<string | null>(null);

  const { bundle, loading, error, startPhase, startingPhase } = useSiteInspectionBundle(
    requestId,
    setActionError
  );
  // K7b - closed dossier: read-only (components/DossierReadOnly.tsx).
  const dossierState = useDossierState(requestId);
  const dossierClosed = !!dossierState?.closed;

  if (loading) return <p className="p-6 text-anac-muted">Chargement...</p>;
  if (error) return <p className="p-6 text-anac-danger">{error}</p>;

  // M6-EXT-05 - management mode decided by the server (04D). External M6:
  // administrative monitoring only, for every reader, before any operational
  // or role-based branch below. Internal M6 (or no mode) keeps its view.
  if (isExternalBundle(bundle) && bundle.phase) {
    return (
      <ExternalInspectionWorkspace
        bundle={{ ...bundle, phase: bundle.phase }}
        requestId={requestId}
        dossierClosed={dossierClosed}
      />
    );
  }

  // INSPECTION-V2G-G2 - FB-25: the server chose the read-only oversight
  // audience. Decided by the bundle, before any role-based branch below.
  if (isInspectionOversightBundle(bundle)) {
    return (
      <DossierStateValue state={dossierState}>
        <OversightInspectionView bundle={bundle} requestId={requestId} />
      </DossierStateValue>
    );
  }

  const managed = !!(bundle?.managedInspection || bundle?.currentAuditPlan || bundle?.resultPackageId || bundle?.auditPlanHistory?.length);
  const execution = bundle && <InspectionExecutionCard key={bundle.phase?.id} execution={bundle} siteVisit={bundle.siteVisit} requestId={requestId} planId={bundle.currentAuditPlan?.planId} documentVersionId={bundle.currentAuditPlan?.documentVersionId} canMarkPerformed={bundle.capabilities?.canMarkInspectionPerformed === true} />;
  const checklist = bundle ? buildChecklist(bundle) : [];
  const summary = bundle ? siteInspectionWorkflowSummary(bundle) : null;
  const canManagePayment = hasAnyRole(user?.roles, S5_ROLES);
  const canOperateDnWorkflow = hasAnyRole(user?.roles, DN_ROLES);
  const canSubmitInspectionOpinion = hasAnyRole(user?.roles, R3_ROLES);
  const isS5OnlyView = canManagePayment && !canOperateDnWorkflow && !bundle?.capabilities?.canMarkInspectionPerformed;
  const isR3OnlyView =
    canSubmitInspectionOpinion && !canOperateDnWorkflow && !canManagePayment;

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
            <h1 className="text-xl font-semibold text-anac-navy">
              Paiement - Demonstration / Inspection
            </h1>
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
              canSendInvoice={bundle.capabilities?.canSendInvoice === true}
              setActionError={setActionError}
            />
          )}
        </div>
      </DossierStateValue>
    );
  }

  if (isR3OnlyView) {
    return (
      <DossierStateValue state={dossierState}>
        <div className={PHASE_FOCUSED_VIEW}>
          <button
            // INSPECTION-V2G-G2 - oversight readers reach this legacy view from
            // « Historique des inspections suivies », not from the pilotage list.
            onClick={() => navigate(canViewInspectionOversight(user?.roles ?? []) ? '/mes-inspections?vue=missions' : '/mes-inspections')}
            className="text-xs text-anac-muted transition-colors hover:text-anac-navy"
          >
            {'<-'} Retour aux inspections
          </button>

          <div>
            <h1 className="text-xl font-semibold text-anac-navy">{managed ? 'Inspection sur site' : 'Avis d’inspection - Inspection sur site'}</h1>
            <PhaseDossierContext requestId={requestId} />
          </div>

          <ClosedDossierBanner />

          {actionError && <p className="text-sm text-anac-danger">{actionError}</p>}

          {!bundle?.phase ? (
            <div className="card">
              <p className="text-sm text-anac-muted">
                Aucune inspection n&apos;est disponible pour cette demande.
              </p>
            </div>
          ) : (
            <>
              {managed ? execution : <SiteVisitCard
                phaseId={bundle.phase.id}
                siteVisit={bundle.siteVisit}
                requestId={requestId}
                invoiceSent={!!bundle.payment?.invoiceFileUrl}
                canScheduleVisit={false}
                // ANO-07 - server capability: the legacy operational actor only.
                canMarkHeld={bundle.capabilities?.canMarkInspectionPerformed === true}
                setActionError={setActionError}
              />}

              {!managed && <VerdictCard
                phaseId={bundle.phase.id}
                siteVisit={bundle.siteVisit}
                inspection={bundle.inspection}
                paymentValidated={bundle.payment?.status === 'validated'}
                requestId={requestId}
                canSubmit={bundle.capabilities?.canSubmitLegacyVerdict === true}
                setActionError={setActionError}
              />}
            </>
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
        canAct: managed && summary.owner.kind === 'staff' && summary.owner.label === 'Équipe dossier' ? bundle?.capabilities?.canMarkInspectionPerformed === true : undefined,
      }
    : {
        title: 'Démarrer la phase',
        description: 'Ouvrir la démonstration / inspection après l’évaluation approfondie.',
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
      label: 'Visite',
      value: bundle?.siteVisit ? SITE_VISIT_STATUS_LABELS[bundle.siteVisit.status] ?? bundle.siteVisit.status : 'Non planifiée',
      tone: bundle?.siteVisit?.status === 'held' ? 'success' : 'muted',
    },
    {
      label: managed ? 'Réalisation' : 'Avis d’inspection',
      value: managed ? (bundle?.performedAt ? 'Enregistrée' : 'Programmée') : bundle?.inspection ? 'Soumis' : 'Attendu',
      tone: bundle?.inspection ? 'success' : 'warning',
      closedValue: bundle?.inspection ? undefined : 'Non rendu',
    },
  ] as const;

  return (
    <WorkflowCockpit
      requestId={requestId}
      currentCode="M6"
      title="Phase - Démonstration / Inspection"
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
                ? "Phase non démarrée - dossier clos."
                : "La phase d'évaluation approfondie doit être clôturée avant de démarrer la demonstration/inspection."}
            </p>
            {!dossierClosed && (
              <Button onClick={startPhase} disabled={startingPhase}>
                {startingPhase ? 'Démarrage...' : 'Démarrer la Phase - Demonstration/Inspection'}
              </Button>
            )}
          </div>
        ) : (
          <>
            <AuditPlanCard bundle={bundle} requestId={requestId} canManagePlan={canOperateDnWorkflow} />
            <PaymentCard
              requestId={requestId}
              phaseId={bundle.phase.id}
              payment={bundle.payment}
              canManagePayment={canManagePayment}
              canSendInvoice={bundle.capabilities?.canSendInvoice === true}
              setActionError={setActionError}
            />

            {managed ? execution : <SiteVisitCard
              phaseId={bundle.phase.id}
              siteVisit={bundle.siteVisit}
              requestId={requestId}
              invoiceSent={!!bundle.payment?.invoiceFileUrl}
              canScheduleVisit={canOperateDnWorkflow && !bundle.currentAuditPlan}
              canMarkHeld={canSubmitInspectionOpinion && !canOperateDnWorkflow}
              setActionError={setActionError}
            />}

            {bundle.resultEvidence && <InspectionResultEvidenceCard key={`${requestId}:${bundle.resultEvidence.packageId}`} phaseId={bundle.phase.id} requestId={requestId} evidence={bundle.resultEvidence} />}

            {!managed && <VerdictCard
              phaseId={bundle.phase.id}
              siteVisit={bundle.siteVisit}
              inspection={bundle.inspection}
              paymentValidated={bundle.payment?.status === 'validated'}
              requestId={requestId}
              setActionError={setActionError}
            />}
          </>
        )}
      </div>
    </WorkflowCockpit>
  );
}
