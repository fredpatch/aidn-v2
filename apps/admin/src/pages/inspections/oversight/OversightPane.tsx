import type { ReactNode, RefObject } from 'react';
import { Link } from 'react-router-dom';
import type { InspectionOversightItem } from '@aidn/shared';
import { buttonVariants } from '../../../components/ui/button';
import { QueueEmptyPane, QueueReadingPane } from '../../../components/cockpit/QueueReadingPane';
import { cn } from '../../../lib/utils';
import {
  AUDIT_PLAN_STATE_LABELS,
  PAYMENT_MILESTONE_LABELS,
  PHASE_STATUS_LABELS,
  REQUEST_TYPE_LABELS,
  STAGE_DESCRIPTIONS,
  STAGE_LABELS,
  STAGE_STATES,
  VISIT_STATUS_LABELS,
  closureLabel,
  formatDay,
  pacSummary,
} from './oversightCopy';

/** INSPECTION-V2G-G2 - read-only reading pane of one oversight item. No
 *  mutation hook, no form, no upload state: the only action is navigation. */
export function OversightPane({ item, openRef }: { item: InspectionOversightItem | null; openRef?: RefObject<HTMLAnchorElement> }) {
  if (!item) return <QueueEmptyPane title="Sélectionnez un dossier" description="Le suivi du dossier d’inspection apparaîtra ici." />;
  const pac = pacSummary(item.pac, item.fncCount);
  const closure = closureLabel(item.closure);
  return (
    <QueueReadingPane
      ariaLabel={`Suivi du dossier ${item.requestReference}`}
      header={
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
            <h2 className="text-lg font-semibold text-anac-navy">{item.requestReference}</h2>
            <span className="text-sm text-anac-text/80">{item.organisationName}</span>
            {item.m7.opened ? <span className="ml-auto text-xs font-semibold text-anac-success">M7 ouverte</span> : null}
          </div>
          <p className="mt-1 text-xs text-anac-muted">
            {item.applicantName} · {REQUEST_TYPE_LABELS[item.requestType] ?? item.requestType}
          </p>
        </>
      }
      callout={{
        state: STAGE_STATES[item.stage],
        title: STAGE_LABELS[item.stage],
        description: STAGE_DESCRIPTIONS[item.stage],
        owner: null,
        canAct: false,
        secondary: (
          <Link
            ref={openRef}
            to={`/demandes/${item.requestId}/demonstration-inspection`}
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'justify-center')}
          >
            Ouvrir le dossier
          </Link>
        ),
      }}
    >
      <Block title="Phase M6">
        <Info label="État" value={PHASE_STATUS_LABELS[item.phase.status] ?? item.phase.status} />
        <Info label="Ouverte le" value={formatDay(item.phase.openedAt)} />
        {item.phase.closedAt ? <Info label="Clôturée le" value={formatDay(item.phase.closedAt)} /> : null}
        {item.payment ? <Info label="Paiement" value={PAYMENT_MILESTONE_LABELS[item.payment.milestone]} /> : null}
      </Block>
      <Block title="Inspection">
        {item.auditPlan ? <Info label="Plan d’audit" value={AUDIT_PLAN_STATE_LABELS[item.auditPlan.state]} /> : null}
        {item.visit ? <Info label="Visite" value={`${formatDay(item.visit.scheduledAt)} · ${VISIT_STATUS_LABELS[item.visit.status] ?? item.visit.status}`} /> : null}
        {item.performedAt ? <Info label="Réalisée le" value={formatDay(item.performedAt)} /> : null}
        {item.managed ? <Info label="Non-conformités" value={String(item.fncCount)} /> : null}
        {pac ? <Info label="PAC" value={[pac.headline, ...pac.details].join(' · ')} /> : null}
        {item.legacyOpinionRecordedAt ? <Info label="Avis historique" value={`Enregistré le ${formatDay(item.legacyOpinionRecordedAt)}`} /> : null}
      </Block>
      {closure ? (
        <Block title="Clôture M6">
          <Info label="Courrier de clôture" value={closure} danger={item.closure?.state === 'anomaly'} />
          {item.closure?.depositedAt ? <Info label="Déposé le" value={formatDay(item.closure.depositedAt)} /> : null}
          {item.closure?.signedAt ? <Info label="Signé le" value={formatDay(item.closure.signedAt)} /> : null}
        </Block>
      ) : null}
      {item.m7.opened ? (
        <Block title="Suite">
          <Info label="M7" value={`Ouverte le ${formatDay(item.m7.openedAt)}`} />
        </Block>
      ) : null}
      {item.teamMemberNames.length ? (
        <Block title="Équipe en charge du dossier">
          <ul className="text-sm text-anac-text">{item.teamMemberNames.map((name, index) => <li key={`${index}-${name}`}>{name}</li>)}</ul>
        </Block>
      ) : null}
    </QueueReadingPane>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-anac-muted">{title}</h3>
      {children}
    </section>
  );
}

function Info({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <p className="flex justify-between gap-3 text-sm">
      <span className="text-anac-muted">{label}</span>
      <span className={cn('text-right font-medium', danger ? 'text-anac-danger' : 'text-anac-navy')}>{value}</span>
    </p>
  );
}
