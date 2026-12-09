import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { INSPECTION_OVERSIGHT_STAGE_BUCKET, type InspectionOversightCounts, type InspectionOversightItem } from '@aidn/shared';
import { ClosedDossierBadge } from '../../../components/common/ClosedDossierBadge';
import { CockpitPage } from '../../../components/cockpit/CockpitPage';
import { QueueColumn } from '../../../components/cockpit/QueueColumn';
import { fetchInspectionOversight } from '../../../lib/api/site-inspection.api';
import { apiErrorMessage } from '../../../lib/axios';
import { formatRowDate, type DayGroup } from '../../../lib/dayGroups';
import { defaultOrderFor, filterQueue, sortQueue, type AgeOrder, type QueueMode } from '../../../lib/cockpit/queue';
import { useQueueTab } from '../../../lib/cockpit/useQueueTab';
import { useUrlSelection } from '../../../lib/cockpit/useUrlSelection';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import { cn } from '../../../lib/utils';
import { OversightPane } from './OversightPane';
import {
  ANOMALY_NOTICE,
  OVERSIGHT_SUBTITLE,
  OVERSIGHT_TAB_KEYS,
  OVERSIGHT_HISTORY_TITLE,
  OVERSIGHT_TITLE,
  STAGE_LABELS,
  closureLabel,
  oversightMetrics,
  oversightTabs,
  pacSummary,
  type OversightTab,
} from './oversightCopy';

const EMPTY_COUNTS: InspectionOversightCounts = {
  inProgress: 0, pacInProgress: 0, readyForClosure: 0, closureCircuit: 0, closed: 0, anomalies: 0, legacy: 0, all: 0,
};

/** Queue-shell row: the server item plus the shared stage → tab mapping (the
 *  same constant the server counts with). No local lifecycle derivation. */
export type OversightRow = InspectionOversightItem & { bucket: string; urgency: 'normal' };

const HISTORY_TABS: ReadonlySet<OversightTab> = new Set(['closed', 'all']);

/** A refused read (role removed, session gone) is final: no retry loop. */
export function oversightRetry(failures: number, error: unknown): boolean {
  if (axios.isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0)) return false;
  return failures < 1;
}

/** INSPECTION-V2G-G2 - FB-25 « Pilotage des inspections »: every M6 dossier
 *  from GET /site-inspection/oversight, read-only. The only action is
 *  « Ouvrir le dossier ». */
export default function InspectionOversightPage() {
  const query = useQuery({
    queryKey: queryKeys.siteInspection.oversight(),
    queryFn: fetchInspectionOversight,
    retry: oversightRetry,
  });
  const counts = query.data?.counts ?? EMPTY_COUNTS;
  const rows = useMemo<OversightRow[]>(
    () => (query.data?.items ?? []).map(item => ({ ...item, bucket: INSPECTION_OVERSIGHT_STAGE_BUCKET[item.stage], urgency: 'normal' })),
    [query.data]
  );
  const tabs = oversightTabs(counts);
  const [requestedTab, setTab] = useQueueTab<OversightTab>(OVERSIGHT_TAB_KEYS, 'inProgress');
  // « Anomalies » exists only while the server counts some.
  const tab: OversightTab = requestedTab === 'anomalies' && query.data && counts.anomalies === 0 ? 'inProgress' : requestedTab;
  const openRef = useRef<HTMLAnchorElement>(null);
  const mode: QueueMode = HISTORY_TABS.has(tab) ? 'history' : 'waiting';
  const [order, setOrder] = useState<AgeOrder | null>(null);
  const effectiveOrder = order ?? defaultOrderFor(mode);
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const filtered = filterQueue(rows, tab, search, row => [row.requestReference, row.organisationName, row.applicantName].join(' '));
    // « Tous » keeps the server order (active oldest first, then history
    // newest first) until the user picks an order.
    return tab === 'all' && order === null ? filtered : sortQueue(filtered, mode, effectiveOrder);
  }, [rows, tab, search, order, mode, effectiveOrder]);
  const groups = useMemo<DayGroup<OversightRow>[]>(
    () => (visible.length ? [{ key: tab, label: null, items: visible }] : []),
    [visible, tab]
  );
  const { selected, select } = useUrlSelection(visible, !query.isLoading);
  const forbidden = axios.isAxiosError(query.error) && query.error.response?.status === 403;
  const forbiddenMessage = 'Le pilotage des inspections n’est plus accessible avec votre compte. Reconnectez-vous ou contactez un administrateur.';

  return (
    <CockpitPage
      title={OVERSIGHT_TITLE}
      metrics={oversightMetrics(counts)}
      search={{
        value: search,
        onChange: setSearch,
        placeholder: 'Dossier, organisation, postulant...',
        label: 'Rechercher un dossier d’inspection',
      }}
      errors={[
        forbidden
          ? forbiddenMessage
          : query.error ? apiErrorMessage(query.error, 'Impossible de charger les dossiers d’inspection.') : null,
      ]}
      above={
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-anac-muted">
          <p>{OVERSIGHT_SUBTITLE}</p>
          <Link to="/mes-inspections?vue=missions" className="font-semibold text-anac-blue hover:underline">
            {OVERSIGHT_HISTORY_TITLE}
          </Link>
        </div>
      }
      list={
        <QueueColumn
          tabs={tabs}
          tab={tab}
          onTabChange={next => {
            setTab(next);
            setOrder(null);
          }}
          order={effectiveOrder}
          onOrderChange={setOrder}
          groups={groups}
          selectedId={selected?.id ?? null}
          status={query.isLoading ? 'loading' : query.error ? 'error' : 'ready'}
          texts={{
            loading: 'Chargement des dossiers d’inspection',
            error: forbidden ? forbiddenMessage : 'Impossible de charger les dossiers d’inspection.',
            empty: rows.length === 0 ? 'Aucun dossier d’inspection à afficher.' : 'Aucun dossier dans cette vue',
            listLabel: 'Dossiers en inspection',
            noun: ['dossier', 'dossiers'],
          }}
          onSelect={select}
          onActivate={() => openRef.current?.focus()}
          renderRow={row => <OversightRowView item={row} />}
        />
      }
      pane={<OversightPane item={selected} openRef={openRef} />}
    />
  );
}

export function OversightRowView({ item }: { item: InspectionOversightItem }) {
  const pac = pacSummary(item.pac, item.fncCount);
  const closure = item.stage === 'closure_in_signature' ? closureLabel(item.closure) : null;
  return (
    <>
      <span className="truncate text-sm font-medium text-anac-text">{item.organisationName}</span>
      <span className="whitespace-nowrap text-right text-[11px] text-anac-muted">{formatRowDate(item.stepSince)}</span>
      <span className="truncate text-xs text-anac-text/80">
        {item.requestReference} · {item.applicantName}
      </span>
      <span className="flex justify-end gap-1.5">
        {item.dossierClosed ? <ClosedDossierBadge status="closed" /> : null}
        {item.stage === 'legacy' ? <Badge tone="neutral">Historique</Badge> : null}
        {item.m7.opened ? <Badge tone="success">M7 ouverte</Badge> : null}
      </span>
      <span className="col-span-2 truncate text-xs">
        <span className={cn('font-semibold', item.stage === 'anomaly' ? 'text-anac-danger' : item.stage === 'closed' ? 'text-anac-success' : 'text-anac-navy')}>
          {item.stage === 'anomaly' ? ANOMALY_NOTICE : STAGE_LABELS[item.stage]}
        </span>
        {closure ? <span className="text-anac-muted"> · {closure}</span> : null}
        {pac ? <span className="text-anac-muted"> · {pac.headline}</span> : null}
      </span>
    </>
  );
}

function Badge({ tone, children }: { tone: 'neutral' | 'success'; children: string }) {
  return (
    <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-semibold',
      tone === 'success' ? 'border-anac-success/30 bg-anac-success/5 text-anac-success' : 'border-anac-border bg-anac-gray text-anac-muted')}>
      {children}
    </span>
  );
}
