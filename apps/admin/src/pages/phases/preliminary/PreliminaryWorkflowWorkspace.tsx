import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { OPERATIONAL_OWNERS, type PhaseClosureState } from '@aidn/shared';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import { useCanAct } from '../../../lib/next-action-owner';
import { uploadFile } from '../../../lib/uploads';
import {
  startPreliminaryPhase,
  makeDeclarationAvailable,
  attachMeetingReport,
} from '../../../lib/api/preliminary.api';
import {
  finalizeOrientationReport,
  finalizePreliminaryReport,
  uploadProposalDocument,
  validateProposalCi,
  sendProposalToDg,
  ensureDirectorDnCircuit,
} from '../../../lib/api/preliminary-workflow.api';
import { startPhaseClosure } from '../../../lib/api/phase-closure.api';
import type { PreliminaryWorkflow } from '../../../lib/api/preliminary-workflow.types';
import { PhaseClosureCard } from '../../../components/phase-closure/PhaseClosureCard';
import WorkflowCockpit from '../components/WorkflowCockpit';
import { ProposalEditor } from './components/TeamProposalCard';
import { WorkflowMeetingSection } from './components/WorkflowMeetingSection';
import {
  BusinessSection,
  CircuitEvidence,
  DocumentEvidence,
  EvidenceUpload,
  formatWorkflowDate,
  MemberList,
} from './components/WorkflowEvidence';
import type { usePreliminaryWorkflow } from './hooks/usePreliminaryWorkflow';

/** Presentation labels only; ordering and availability remain server-owned. */
const STAGE_LABELS: Record<string, string> = {
  opening: 'Ouverture',
  orientation: 'Orientation',
  orientation_report: 'Compte rendu d’orientation',
  pre_evaluation: 'Pré-évaluation',
  first_dg: 'Premier circuit DG',
  director_dn: 'Annotation Directeur DN',
  proposal: 'Proposition d’équipe',
  ci_validation: 'Consultation CI',
  second_dg: 'Second circuit DG',
  legal_decision: 'Decision juridique',
  final_team: 'Équipe officielle',
  preliminary_meeting: 'Réunion préliminaire finale',
  preliminary_report: 'Compte rendu préliminaire',
  closure: 'Clôture',
  closed: 'Phase clôturée',
};
type WorkflowController = ReturnType<typeof usePreliminaryWorkflow>;
export default function PreliminaryWorkflowWorkspace({
  requestId,
  workflow,
  controller,
}: {
  requestId: string;
  workflow: PreliminaryWorkflow;
  controller: WorkflowController;
}) {
  const navigate = useNavigate();
  const supervisor = useCanAct(OPERATIONAL_OWNERS.dnSupervisor),
    dn = useCanAct(OPERATIONAL_OWNERS.dn),
    assistant = useCanAct(OPERATIONAL_OWNERS.assistantDn);
  const [editing, setEditing] = useState<'proposal' | 'final' | null>(null),
    [ciConfirm, setCiConfirm] = useState(false);
  const active = workflow.workflowStage !== 'closed' && workflow.phase?.status !== 'closed';
  const caps = workflow.capabilities,
    can = (available: boolean, authority: boolean) => active && available && authority;
  const { run, busy, refresh } = controller;
  const proposal = workflow.teamProposal,
    team = workflow.finalTeam,
    orientation = workflow.orientation,
    phase = workflow.phase,
    next = workflow.nextAction;
  async function withUpload(file: File, operation: (id: number) => Promise<unknown>) {
    const uploaded = await uploadFile(file, 'preliminary-workflow');
    await operation(uploaded.uploadAssetId);
  }
  const closureState: PhaseClosureState | null = phase
    ? {
        phaseId: phase.id,
        phaseStatus: phase.status === 'closed' ? 'closed' : 'open',
        closure: workflow.closure,
        readiness: workflow.readiness,
      }
    : null;
  return (
    <WorkflowCockpit
      requestId={requestId}
      currentCode="M3"
      title="Phase préliminaire"
      phaseStatus={phase?.status}
      phaseAccessCodes={dn ? undefined : ['M3']}
      onBack={() => navigate(dn ? `/demandes-id=${requestId}` : '/circuit-directeur-dn')}
      checklistTitle="Préparation à la clôture"
      checklist={[]}
      action={{
        title: next?.label ?? 'Consultation uniquement',
        description: next
          ? 'Le responsable indiqué intervient selon l’étape courante.'
          : 'Aucune action attendue sur cette phase.',
        owner: next?.owner ?? { kind: 'external', label: 'Aucun' },
        state: next ? (next.owner.kind === 'applicant' ? 'waiting' : 'action_required') : 'done',
      }}
      keyInfo={[
        { label: 'Ouverture', value: formatWorkflowDate(phase?.openedAt) },
        {
          label: 'Clôture',
          value: phase?.closedAt ? formatWorkflowDate(phase.closedAt) : 'Non clôturée',
        },
      ]}
      quickLinks={
        assistant
          ? [{ label: 'Circuit Directeur DN', onClick: () => navigate('/circuit-directeur-dn') }]
          : undefined
      }
    >
      <section aria-label="Résumé opérationnel" className="card space-y-3">
        {workflow.request.reference && (
          <p className="text-sm font-medium text-anac-navy">
            {workflow.request.reference}
            {workflow.request.organisationName ? ` · ${workflow.request.organisationName}` : ''}
          </p>
        )}
        <dl className="grid gap-4 text-sm">
          <div>
            <dt className="text-anac-muted">Étape actuelle</dt>
            <dd className="mt-1 text-lg font-semibold text-anac-navy">
              {STAGE_LABELS[workflow.workflowStage] ?? 'Traitement en cours'}
            </dd>
          </div>
          <div>
            <dt className="text-anac-muted">Prochaine action</dt>
            <dd className="mt-1 font-medium">{next?.label ?? 'Aucune action attendue'}</dd>
          </div>
          <div>
            <dt className="text-anac-muted">Responsable</dt>
            <dd className="mt-1">{next?.owner.label ?? 'Aucun'}</dd>
          </div>
        </dl>
        {!active && (
          <p className="rounded border border-anac-border bg-anac-gray px-3 py-2 text-sm text-anac-muted">
            Phase clôturée - consultation uniquement.
          </p>
        )}
      </section>
      {controller.commandError && (
        <p
          role="alert"
          className="rounded border border-anac-danger/30 bg-anac-danger/5 p-3 text-sm text-anac-danger"
        >
          {controller.commandError}
        </p>
      )}
      {!phase ? (
        <section className="card space-y-3">
          <p className="text-sm text-anac-muted">La phase préliminaire n’est pas encore ouverte.</p>
          {can(caps.openPhase, supervisor) && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(() => startPreliminaryPhase(requestId), 'Phase préliminaire ouverte.')
              }
            >
              Ouvrir la phase préliminaire
            </Button>
          )}
        </section>
      ) : (
        <>
          <BusinessSection title="Orientation" id="m3-orientation">
            <WorkflowMeetingSection
              title="Réunion d’orientation"
              type="orientation"
              meeting={orientation}
              history={workflow.meetingHistory?.orientation}
              phaseId={phase.id}
              canSchedule={can(caps.scheduleOrientation, supervisor)}
              canManage={can(caps.manageOrientation, supervisor)}
              busy={busy}
              run={run}
              refresh={() => refresh('meeting')}
            />
            <div className="grid gap-2">
              <DocumentEvidence
                label="CR préparé"
                address={orientation?.crDocumentUrl}
                date={orientation?.crUploadedAt}
                canRead={dn}
              />
              <DocumentEvidence
                label="Retour signé du postulant"
                address={orientation?.signedCrDocumentUrl}
                date={orientation?.signedCrUploadedAt}
                canRead={dn}
              />
              <DocumentEvidence
                label="CR final"
                address={orientation?.finalCrDocumentUrl}
                date={orientation?.finalCrUploadedAt}
                authoritative
                canRead={dn}
              />
            </div>
            {orientation && can(caps.uploadPreparedOrientationReport, dn) && (
              <EvidenceUpload
                label="CR préparé à transmettre au postulant"
                action="Déposer le CR préparé"
                busy={busy}
                onSubmit={(file) =>
                  run(
                    () => withUpload(file, (id) => attachMeetingReport(orientation.id, id)),
                    'CR préparé déposé.',
                    'meeting'
                  )
                }
              />
            )}
            {orientation && can(caps.finalizeOrientationReport, supervisor) && (
              <>
                <p className="text-xs text-anac-muted">
                  Signature sur place : le CR final peut être déposé directement, sans retour
                  préalable par le portail.
                </p>
                <EvidenceUpload
                  label="CR final signé par les deux parties"
                  action="Finaliser le compte rendu"
                  busy={busy}
                  onSubmit={(file) =>
                    run(
                      () => withUpload(file, (id) => finalizeOrientationReport(orientation.id, id)),
                      'Compte rendu final enregistré.',
                      'meeting'
                    )
                  }
                />
              </>
            )}
          </BusinessSection>
          <BusinessSection title="Pré-évaluation" id="m3-evaluation">
            <div className="space-y-2 text-sm">
              {workflow.preEvaluation?.madeAvailableAt ? (
                <>
                  <p>Formulaire disponible</p>
                  <p className="text-anac-muted">
                    Publié le {formatWorkflowDate(workflow.preEvaluation.madeAvailableAt)}
                  </p>
                </>
              ) : (
                <p>Formulaire non disponible</p>
              )}
              {workflow.preEvaluation?.returnDeadline && (
                <p className="text-anac-muted">
                  Retour attendu avant le{' '}
                  {formatWorkflowDate(workflow.preEvaluation.returnDeadline)}
                </p>
              )}
            </div>
            {workflow.preEvaluation?.templateFileUrl && (
              <DocumentEvidence
                label="Formulaire à compléter"
                address={workflow.preEvaluation.templateFileUrl}
                canRead={dn}
              />
            )}
            <DocumentEvidence
              label="Formulaire soumis"
              address={workflow.preEvaluation?.submittedFileUrl}
              date={workflow.preEvaluation?.submittedAt}
              canRead={dn}
            />
            {!workflow.preEvaluation?.madeAvailableAt && can(caps.makeFormAvailable, supervisor) && (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => makeDeclarationAvailable(phase.id),
                    'Formulaire mis à disposition du postulant.'
                  )
                }
              >
                Mettre le formulaire à disposition
              </Button>
            )}
          </BusinessSection>
          <BusinessSection title="Circuit DG / Directeur DN" id="m3-circuits">
            <h3 className="text-sm font-medium text-anac-navy">
              Circuit DG et annotation Directeur DN
            </h3>
            <div className="grid gap-3">
              <CircuitEvidence
                title="Retour DG de la pré-évaluation"
                circuit={workflow.firstDgCircuit}
                canReadFile={dn}
              />
              <CircuitEvidence
                title="Annotation / retour Directeur DN"
                circuit={workflow.directorDnCircuit}
              />
            </div>
            {can(caps.ensureDirectorDnCircuit, assistant) && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => ensureDirectorDnCircuit(requestId),
                    'Circuit Directeur DN repris.',
                    'circuit'
                  )
                }
              >
                Reprendre le circuit Directeur DN
              </Button>
            )}
            {assistant && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate('/circuit-directeur-dn')}
              >
                Consulter le circuit Directeur DN
              </Button>
            )}
          </BusinessSection>
          <BusinessSection title="Proposition & consultation CI" id="m3-proposition">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-anac-navy">Proposition d’équipe</h3>
              {can(caps.editProposal, supervisor) && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setEditing('proposal')}
                >
                  Modifier la proposition
                </Button>
              )}
            </div>
            {proposal ? (
              <>
                <p className="text-xs text-anac-muted">
                  Proposition initiale - l’affectation officielle figure dans la section Équipe
                  officielle.
                </p>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-anac-muted">Membres proposés</dt>
                    <dd>
                      <MemberList members={proposal.members} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-anac-muted">Numéro proposé</dt>
                    <dd className="font-medium">{proposal.proposedApprovalNumber}</dd>
                  </div>
                </dl>
                <DocumentEvidence
                  label="Formulaire interne"
                  address={proposal.proposalDocumentUrl}
                />
                {proposal.proposalDocumentInvalidated && (
                  <p className="text-sm text-anac-warning">
                    Le formulaire doit être redéposé après modification de la proposition.
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-anac-muted">Proposition à compléter.</p>
            )}
            {can(caps.uploadProposalDocument, supervisor) && (
              <EvidenceUpload
                label="Formulaire interne complété"
                action="Déposer le formulaire interne complété"
                busy={busy}
                onSubmit={(file) =>
                  run(
                    () => withUpload(file, (id) => uploadProposalDocument(requestId, id)),
                    'Formulaire interne enregistré.',
                    'proposal'
                  )
                }
              />
            )}
            {workflow.ciValidation?.validatedAt ? (
              <div className="rounded border border-anac-success/30 bg-anac-success/5 p-3 text-sm">
                <p className="font-medium text-anac-success">Consultation CI validée</p>
                <p className="mt-1 text-anac-muted">
                  {formatWorkflowDate(workflow.ciValidation.validatedAt)}
                  {workflow.ciValidation.validatedByName
                    ? ` · ${workflow.ciValidation.validatedByName}`
                    : ''}
                </p>
                <p className="mt-1 text-xs text-anac-muted">
                  La proposition et son formulaire sont figés.
                </p>
              </div>
            ) : (
              <p className="text-sm text-anac-muted">Validation CI non enregistrée.</p>
            )}
            {can(caps.validateCi, supervisor) && (
              <Button size="sm" disabled={busy} onClick={() => setCiConfirm(true)}>
                Valider après consultation CI
              </Button>
            )}
          </BusinessSection>
          <BusinessSection title="Second circuit DG & Decision juridique" id="m3-juridique">
            <CircuitEvidence title="Second circuit DG" circuit={workflow.secondDgCircuit} />
            {workflow.secondDgCircuit && (
              <p className="text-xs text-anac-muted">
                Document transmis : <span>Formulaire validé après consultation CI</span>
              </p>
            )}
            {can(caps.sendProposalToDg, assistant) && (
              <div className="space-y-2">
                <p className="text-sm text-anac-muted">
                  Le formulaire validé après consultation CI est transmis par le service.
                </p>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => sendProposalToDg(requestId),
                      'Proposition transmise au circuit DG.',
                      'circuit'
                    )
                  }
                >
                  Mettre la proposition en circuit DG
                </Button>
              </div>
            )}
            <section
              className="space-y-2 border-t border-anac-border pt-3"
              aria-label="Decision juridique"
            >
              <h3 className="text-sm font-medium text-anac-navy">Decision juridique</h3>
              <p className="text-sm text-anac-muted">
                {workflow.legalDecision
                  ? workflow.legalDecision.status === 'decision_uploaded'
                    ? 'Decision téléversée'
                    : 'Transmise à la Direction Juridique - en attente de Decision'
                  : 'Non démarrée'}
              </p>
              {workflow.legalDecision?.decisionDocumentUrl && (
                <DocumentEvidence
                  label="Decision officielle"
                  address={workflow.legalDecision.decisionDocumentUrl}
                  date={workflow.legalDecision.decisionUploadedAt}
                  viewLabel="Consulter la Decision"
                  downloadLabel="Télécharger la Decision"
                />
              )}
            </section>
          </BusinessSection>
          <BusinessSection title="Équipe officielle" id="m3-equipe">
            <h3 className="text-sm font-semibold text-anac-navy">Équipe affectée au dossier</h3>
            {team ? (
              <>
                <MemberList members={team.members} />
                <dl className="text-sm">
                  <dt className="text-anac-muted">Numéro d’agrément validé</dt>
                  <dd className="font-semibold">{team.approvalNumber}</dd>
                </dl>
                <p className="text-xs text-anac-muted">
                  Officialisée le {formatWorkflowDate(team.finalizedAt)}
                </p>
              </>
            ) : (
              <p className="text-sm text-anac-muted">Aucune équipe officielle enregistrée.</p>
            )}
            {can(caps.finalizeTeam, supervisor) && (
              <Button size="sm" disabled={busy} onClick={() => setEditing('final')}>
                Officialiser l’équipe
              </Button>
            )}
          </BusinessSection>
          <BusinessSection title="Réunion préliminaire & clôture" id="m3-cloture">
            <WorkflowMeetingSection
              title="Réunion préliminaire finale"
              type="preliminary"
              meeting={workflow.preliminaryMeeting}
              history={workflow.meetingHistory?.preliminary}
              phaseId={phase.id}
              canSchedule={can(caps.schedulePreliminary, supervisor)}
              canManage={can(caps.managePreliminary, supervisor)}
              busy={busy}
              run={run}
              refresh={() => refresh('meeting')}
            />
            {workflow.preliminaryMeeting?.finalCrDocumentUrl && (
              <DocumentEvidence
                label="CR final de la réunion préliminaire"
                address={workflow.preliminaryMeeting.finalCrDocumentUrl}
                date={workflow.preliminaryMeeting.finalCrUploadedAt}
                viewLabel="Consulter le CR final de la réunion préliminaire"
                authoritative
                canRead={dn}
              />
            )}
            <DocumentEvidence
              label="CR préparé de la réunion préliminaire"
              address={workflow.preliminaryMeeting?.crDocumentUrl}
              date={workflow.preliminaryMeeting?.crUploadedAt}
              viewLabel="Consulter le compte rendu de la réunion préliminaire"
              canRead={dn}
            />
            <DocumentEvidence
              label="Retour signé de la réunion préliminaire"
              address={workflow.preliminaryMeeting?.signedCrDocumentUrl}
              date={workflow.preliminaryMeeting?.signedCrUploadedAt}
              viewLabel="Consulter le retour signé de la réunion préliminaire"
              canRead={dn}
            />
            {workflow.preliminaryMeeting?.signedCrDocumentUrl && (
              <p className="text-sm text-anac-muted">
                Le compte rendu ne peut plus être remplacé car une version signée a été retournée par le postulant.
              </p>
            )}
            {workflow.preliminaryMeeting &&
              can(workflow.preliminaryMeeting.canUploadReport === true, dn) && (
                <EvidenceUpload
                  label="Compte rendu à transmettre au postulant"
                  action={
                    workflow.preliminaryMeeting.crDocumentUrl
                      ? 'Remplacer le compte rendu'
                      : 'Déposer le compte rendu'
                  }
                  busy={busy}
                  onSubmit={(file) =>
                    run(
                      () =>
                        withUpload(file, (id) =>
                          attachMeetingReport(workflow.preliminaryMeeting!.id, id)
                        ),
                      'Compte rendu de la réunion préliminaire enregistré.',
                      'meeting'
                    )
                  }
                />
              )}
            {workflow.preliminaryMeeting && can(caps.finalizePreliminaryReport, supervisor) && (
              <EvidenceUpload
                label="CR final de la réunion préliminaire signé par les deux parties"
                action="Finaliser le compte rendu préliminaire"
                busy={busy}
                onSubmit={(file) =>
                  run(
                    () => withUpload(file, (id) => finalizePreliminaryReport(workflow.preliminaryMeeting!.id, id)),
                    'Compte rendu préliminaire final enregistré.',
                    'meeting'
                  )
                }
              />
            )}
            <section
              aria-label="Préparation à la clôture"
              className="space-y-2 rounded border border-anac-border bg-anac-gray/40 p-3"
            >
              <h3 className="text-sm font-medium text-anac-navy">Préparation à la clôture</h3>
              <p
                className={`text-sm ${workflow.readiness.ready ? 'text-anac-success' : 'text-anac-muted'}`}
              >
                {workflow.readiness.ready
                  ? 'Conditions réunies'
                  : (workflow.readiness.blockerMessage ?? 'Conditions en attente')}
              </p>
            </section>
            <h3 className="text-sm font-medium text-anac-navy">Clôture de la phase</h3>
            <PhaseClosureCard
              state={closureState}
              dossierClosed={!active}
              depositing={busy}
              canReadDocuments={dn}
              showPreparedAfterClosure
              depositAvailable={can(caps.depositClosure, supervisor)}
              onDeposit={async (file) => {
                const ok = await run(
                  () => withUpload(file, (id) => startPhaseClosure(phase.id, id)),
                  'Courrier de clôture déposé.',
                  'circuit'
                );
                return ok ? null : 'Impossible de déposer le courrier de clôture.';
              }}
            />
          </BusinessSection>
        </>
      )}
      {editing &&
        ((editing === 'proposal' && can(caps.editProposal, supervisor)) ||
          (editing === 'final' && can(caps.finalizeTeam, supervisor))) && (
          <ProposalEditor
            requestId={requestId}
            proposal={proposal}
            finalizing={editing === 'final'}
            onClose={() => setEditing(null)}
            onSaved={() => refresh('proposal')}
          />
        )}
      {ciConfirm && can(caps.validateCi, supervisor) && (
        <Modal
          title="Valider après consultation CI"
          onClose={() => {
            if (!busy) setCiConfirm(false);
          }}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setCiConfirm(false)}>
                Annuler
              </Button>
              <Button
                disabled={busy}
                onClick={async () => {
                  if (
                    await run(
                      () => validateProposalCi(requestId),
                      'Consultation CI validée.',
                      'proposal'
                    )
                  )
                    setCiConfirm(false);
                }}
              >
                Confirmer la validation CI
              </Button>
            </>
          }
        >
          <div className="mt-4 space-y-4 text-sm">
            <p>La validation fige les membres, le numéro proposé et le formulaire courant.</p>
            <div>
              <p className="mb-1 font-medium">Membres proposés</p>
              <MemberList members={proposal?.members ?? []} />
            </div>
            <div>
              <p className="font-medium">Numéro proposé</p>
              <p>{proposal?.proposedApprovalNumber}</p>
            </div>
            <DocumentEvidence
              label="Formulaire interne courant"
              address={proposal?.proposalDocumentUrl}
            />
          </div>
        </Modal>
      )}
    </WorkflowCockpit>
  );
}
