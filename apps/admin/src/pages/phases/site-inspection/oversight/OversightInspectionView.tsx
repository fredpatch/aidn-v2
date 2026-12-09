import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import FileLink from '../../../../components/files/FileLink';
import type { InspectionOversightBundle, OversightFile } from '../../../../lib/api/site-inspection.types';
import { cn } from '../../../../lib/utils';
import { PhaseDossierContext } from '../../components/PhaseDossierContext';
import { ClosedDossierBanner } from '../../components/DossierReadOnly';
import {
  ANOMALY_NOTICE,
  AUDIT_PLAN_STATE_LABELS,
  DOCUMENT_UNAVAILABLE,
  OVERSIGHT_SUBTITLE,
  PAC_STATE_LABELS,
  PAYMENT_MILESTONE_LABELS,
  PHASE_STATUS_LABELS,
  STAGE_DESCRIPTIONS,
  STAGE_LABELS,
  VISIT_STATUS_LABELS,
  closureLabel,
  formatDay,
  pacSummary,
} from '../../../inspections/oversight/oversightCopy';
import { PHASE_FOCUSED_VIEW } from '../../components/phaseLayout';

/** INSPECTION-V2G-G2 - FB-25 dossier drill-down for the server's `oversight`
 *  audience. A dedicated presenter: no mutation hook, form, upload input or
 *  action button is mounted, and nothing branches on the viewer's role. Every
 *  section renders only what the G1 whitelist returned. */
export default function OversightInspectionView({ bundle, requestId }: { bundle: InspectionOversightBundle; requestId: string | undefined }) {
  const navigate = useNavigate();
  const pac = pacSummary(bundle.pac, bundle.fncCount);
  const closure = bundle.closure;
  return (
    <div className={PHASE_FOCUSED_VIEW} data-audience="oversight">
      <button onClick={() => navigate('/mes-inspections')} className="text-xs text-anac-muted transition-colors hover:text-anac-navy">
        {'<-'} Retour au pilotage des inspections
      </button>
      <div>
        <h1 className="text-xl font-semibold text-anac-navy">Inspection sur site - suivi</h1>
        <p className="text-xs text-anac-muted">{OVERSIGHT_SUBTITLE}</p>
        <PhaseDossierContext requestId={requestId} />
      </div>
      <ClosedDossierBanner />

      <Card title="Résumé de la phase">
        <p className={cn('text-sm font-semibold', bundle.stage === 'anomaly' ? 'text-anac-danger' : 'text-anac-navy')}>{STAGE_LABELS[bundle.stage]}</p>
        <p className="text-sm text-anac-text">{STAGE_DESCRIPTIONS[bundle.stage]}</p>
        <Info label="État" value={PHASE_STATUS_LABELS[bundle.phase.status] ?? bundle.phase.status} />
        <Info label="Ouverte le" value={formatDay(bundle.phase.openedAt)} />
        {bundle.phase.closedAt ? <Info label="Clôturée le" value={formatDay(bundle.phase.closedAt)} /> : null}
        {bundle.m7.opened ? <Info label="M7" value={`M7 ouverte le ${formatDay(bundle.m7.openedAt)}`} /> : null}
      </Card>

      {bundle.auditPlan ? (
        <Card title="Plan d’audit">
          <Info label="État" value={AUDIT_PLAN_STATE_LABELS[bundle.auditPlan.state]} />
          <Info label="Version" value={String(bundle.auditPlan.versionNumber)} />
          <Info label="Transmis le" value={formatDay(bundle.auditPlan.sentAt)} />
          {bundle.auditPlan.state === 'confirmed' ? <Info label="Confirmé le" value={formatDay(bundle.auditPlan.respondedAt)} /> : null}
          {bundle.auditPlan.revisionReason ? <Info label="Motif de révision" value={bundle.auditPlan.revisionReason} /> : null}
          <Info label="Période prévue" value={`${formatDay(bundle.auditPlan.plannedStartAt)}${bundle.auditPlan.plannedEndAt ? ` - ${formatDay(bundle.auditPlan.plannedEndAt)}` : ''}`} />
          <Info label="Lieu" value={bundle.auditPlan.location} />
          <Document file={bundle.auditPlan.document} label="Télécharger le plan d’audit" />
        </Card>
      ) : null}

      {bundle.visit || bundle.performedAt ? (
        <Card title="Visite / inspection">
          {bundle.visit ? <Info label="Date prévue" value={formatDay(bundle.visit.scheduledAt)} /> : null}
          {bundle.visit?.location ? <Info label="Lieu" value={bundle.visit.location} /> : null}
          {bundle.visit ? <Info label="Statut" value={VISIT_STATUS_LABELS[bundle.visit.status] ?? bundle.visit.status} /> : null}
          {bundle.performedAt ? <Info label="Réalisée le" value={formatDay(bundle.performedAt)} /> : null}
          {bundle.legacyOpinionRecordedAt ? <Info label="Avis historique" value={`Enregistré le ${formatDay(bundle.legacyOpinionRecordedAt)}`} /> : null}
        </Card>
      ) : null}

      {bundle.payment ? (
        <Card title="Étape de paiement">
          <Info label="Paiement" value={PAYMENT_MILESTONE_LABELS[bundle.payment.milestone]} />
        </Card>
      ) : null}

      {bundle.result ? (
        <>
          <Card title="Résultat d’inspection">
            <Info label="Résultat complet le" value={formatDay(bundle.result.completedAt)} />
            <Info label="Non-conformités" value={String(bundle.result.fncs.length)} />
            {pac ? <Info label="PAC" value={[pac.headline, ...pac.details].join(' · ')} /> : null}
          </Card>
          <Card title="Rapport de supervision">
            <Document file={bundle.result.supervisionReport} label="Télécharger le rapport de supervision" />
          </Card>
          {bundle.result.fncs.length ? (
            <Card title="Non-conformités et PAC">
              <ol className="space-y-4">
                {bundle.result.fncs.map((fnc, index) => (
                  <li key={index} className="space-y-1.5 rounded-md border border-anac-border p-3" aria-label={`Non-conformité ${fnc.reference ?? index + 1}`}>
                    <p className="text-sm font-semibold text-anac-navy">{fnc.reference ?? `FNC ${index + 1}`}</p>
                    <p className="whitespace-pre-wrap text-sm text-anac-text">{fnc.description}</p>
                    <Document file={fnc.document} label="Télécharger la fiche de non-conformité" />
                    <Info label="PAC" value={PAC_STATE_LABELS[fnc.pac.state]} />
                    {fnc.pac.acceptedAt ? <Info label="Accepté le" value={formatDay(fnc.pac.acceptedAt)} /> : null}
                    {fnc.pac.submissions.length ? (
                      <ul className="space-y-1 border-t border-anac-border pt-2 text-xs text-anac-text">
                        {fnc.pac.submissions.map(submission => (
                          <li key={submission.revisionNumber} className="space-y-0.5">
                            <p className="font-semibold">Version {submission.revisionNumber} - soumise le {formatDay(submission.submittedAt)}</p>
                            {submission.decision === 'accepted' ? <p>Acceptée le {formatDay(submission.reviewedAt)}</p> : null}
                            {submission.decision === 'revision_requested' ? <p>Révision demandée le {formatDay(submission.reviewedAt)}</p> : null}
                            {submission.revisionReason ? <p>Motif : {submission.revisionReason}</p> : null}
                            <Document file={submission.document} label={`Télécharger le PAC (version ${submission.revisionNumber})`} />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ol>
            </Card>
          ) : null}
          {bundle.result.closureMeetingCr.finalized ? (
            <Card title="CR de réunion de clôture">
              <Document file={bundle.result.closureMeetingCr.document} label="Télécharger le CR signé" />
            </Card>
          ) : null}
        </>
      ) : null}

      {closure ? (
        <Card title="Courrier de clôture M6">
          <p className={cn('text-sm font-semibold', closure.state === 'anomaly' ? 'text-anac-danger' : 'text-anac-navy')}>
            {closureLabel(closure) ?? 'Clôture non engagée'}
          </p>
          {closure.state === 'closed' ? <p className="text-sm text-anac-success">Courrier signé reçu - Phase M6 clôturée</p> : null}
          {closure.depositedAt ? <Info label="Déposé le" value={formatDay(closure.depositedAt)} /> : null}
          {closure.sentToDgAt ? <Info label="Envoyé au DG le" value={formatDay(closure.sentToDgAt)} /> : null}
          {closure.signedAt ? <Info label="Signé le" value={formatDay(closure.signedAt)} /> : null}
          {closure.officialCourrier ? <Document file={closure.officialCourrier} label="Courrier de clôture déposé" /> : null}
          {closure.signedCourrier ? <Document file={closure.signedCourrier} label="Courrier de clôture signé par le DG" /> : null}
          {closure.cancelledAttempts.map((attempt, index) => (
            <p key={index} className="text-xs text-anac-muted">Tentative annulée le {formatDay(attempt.cancelledAt)} (déposée le {formatDay(attempt.depositedAt)})</p>
          ))}
        </Card>
      ) : bundle.stage === 'anomaly' ? (
        <Card title="Courrier de clôture M6"><p className="text-sm font-semibold text-anac-danger">{ANOMALY_NOTICE}</p></Card>
      ) : null}

      {bundle.teamMemberNames.length ? (
        <Card title="Équipe en charge du dossier">
          <ul className="text-sm text-anac-text">{bundle.teamMemberNames.map((name, index) => <li key={`${index}-${name}`}>{name}</li>)}</ul>
        </Card>
      ) : null}

      {bundle.activity.length ? (
        <Card title="Historique M6">
          <ol className="space-y-1 text-sm">
            {bundle.activity.map((event, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-2">
                <span className="text-anac-text">{event.label}{event.actorName ? <span className="text-anac-muted"> · {event.actorName}</span> : null}</span>
                <span className="text-xs text-anac-muted">{new Date(event.at).toLocaleString('fr-FR')}</span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card space-y-2" aria-label={title}>
      <h2 className="text-sm font-semibold text-anac-navy">{title}</h2>
      {children}
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex justify-between gap-3 text-sm">
      <span className="text-anac-muted">{label}</span>
      <span className="text-right font-medium text-anac-navy">{value}</span>
    </p>
  );
}

/** A protected document, read through the short-lived grant; a document the
 *  server did not return (invalid, unavailable) is named, never guessed. */
function Document({ file, label }: { file: OversightFile | null; label: string }) {
  if (!file) return <p className="text-sm text-anac-muted">{DOCUMENT_UNAVAILABLE}</p>;
  return <FileLink address={file.fileUrl} download>{label}</FileLink>;
}
