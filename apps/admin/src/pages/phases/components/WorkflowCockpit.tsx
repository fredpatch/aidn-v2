import { ReactNode, useEffect, useRef } from 'react';
import type { NextActionOwner, OperationalState } from '@aidn/shared';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleDashed,
  FileArchive,
  HelpCircle,
  History,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { PHASE_ROADMAP } from '../preliminary/constants';
import { fetchPhasesSummary } from '../../../lib/api/phases.api';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import { cn } from '../../../lib/utils';
import { OperationalCallout } from '../../../components/common/OperationalCallout';
import { useCanAct } from '../../../lib/next-action-owner';
import type { DossierState } from '../../../lib/api/phases.types';
import { ClosedDossierBanner, DossierStateValue, useDossierState } from './DossierReadOnly';
import { PhaseDossierContext, useDossierIdentity } from './PhaseDossierContext';
import { COCKPIT_CONTENT, COCKPIT_GRID, COCKPIT_LEFT_RAIL, COCKPIT_MAIN, COCKPIT_RIGHT_RAIL } from './phaseLayout';

export interface WorkflowChecklistItem {
  label: string;
  done: boolean;
  optional?: boolean;
}

export interface WorkflowKeyInfoItem {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'muted';
  /** K7d - shown instead of value on a closed dossier (e.g. "Non rendu"
   *  rather than "Attendu": nothing is awaited any more). */
  closedValue?: ReactNode;
}

export interface WorkflowQuickLink {
  label: string;
  icon?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}

export interface WorkflowActionRailState {
  title: string;
  description: string;
  state: OperationalState;
  owner: NextActionOwner;
  canAct?: boolean;
  blockReason?: string | null;
  primaryAction?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
}

interface WorkflowCockpitProps {
  requestId?: string;
  currentCode: string;
  title: string;
  phaseStatus?: string | null;
  backLabel?: string;
  onBack: () => void;
  checklistTitle: string;
  checklist: WorkflowChecklistItem[];
  action: WorkflowActionRailState;
  keyInfo: readonly WorkflowKeyInfoItem[];
  quickLinks?: readonly WorkflowQuickLink[];
  children: ReactNode;
  phaseAccessCodes?: readonly string[];
}

function phaseStatusLabel(
  status: string | undefined,
  isCurrent: boolean,
  dossierClosed: boolean
): string {
  if (status === 'closed') return 'Terminée';
  // K7b - a closed dossier stops its open phase; the rest never starts.
  if (dossierClosed) return status === 'open' ? 'Interrompue' : 'Non démarrée';
  if (status === 'open') return 'En cours';
  if (isCurrent) return 'En cours';
  return 'À venir';
}

function phaseDot(
  status: string | undefined,
  isCurrent: boolean,
  index: number,
  dossierClosed: boolean
) {
  if (dossierClosed && status !== 'closed') {
    return status === 'open' || isCurrent ? (
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-[11px] font-semibold text-slate-600 ring-4 ring-white">
        {index + 1}
      </span>
    ) : (
      <CircleDashed size={16} className="text-anac-muted/60" aria-hidden="true" />
    );
  }
  if (isCurrent) {
    return (
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-anac-blue text-[11px] font-semibold text-white shadow-sm ring-4 ring-white">
        {index + 1}
      </span>
    );
  }
  if (status === 'closed') {
    return (
      <CheckCircle2
        size={20}
        className="rounded-full bg-white text-anac-success ring-4 ring-white"
        aria-hidden="true"
      />
    );
  }
  if (status === 'open') {
    return (
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-anac-blue text-[11px] font-semibold text-white shadow-sm ring-4 ring-white">
        {index + 1}
      </span>
    );
  }
  return <CircleDashed size={16} className="text-anac-muted/60" aria-hidden="true" />;
}

function infoToneClass(tone: WorkflowKeyInfoItem['tone']) {
  if (tone === 'success') return 'text-anac-success';
  if (tone === 'warning') return 'text-anac-warning';
  if (tone === 'danger') return 'text-anac-danger';
  if (tone === 'muted') return 'text-anac-muted';
  return 'text-anac-navy';
}

/** ANO-03 - bring the current step into view inside the horizontally
 *  scrolling progression strip. Only the strip's own scrollLeft moves (never
 *  scrollIntoView, which can also scroll the page vertically); nothing
 *  happens when the strip does not overflow or the step is already visible. */
export function revealCurrentStep(strip: HTMLElement | null, step: HTMLElement | null): void {
  if (!strip || !step || strip.scrollWidth <= strip.clientWidth) return;
  const stripBox = strip.getBoundingClientRect();
  const stepBox = step.getBoundingClientRect();
  if (stepBox.left >= stripBox.left && stepBox.right <= stripBox.right) return;
  strip.scrollLeft += stepBox.left + stepBox.width / 2 - (stripBox.left + stripBox.width / 2);
}

/** K7b - provides the dossier state to the cards: a closed dossier is read-only. */
export default function WorkflowCockpit(props: WorkflowCockpitProps) {
  const dossierState = useDossierState(props.requestId);
  return (
    <DossierStateValue state={dossierState}>
      <WorkflowCockpitView {...props} dossierState={dossierState} />
    </DossierStateValue>
  );
}

function WorkflowCockpitView({
  requestId,
  currentCode,
  title,
  phaseStatus,
  backLabel = 'Retour au dossier',
  onBack,
  checklistTitle,
  checklist,
  action,
  keyInfo,
  quickLinks,
  children,
  dossierState,
  phaseAccessCodes,
}: WorkflowCockpitProps & { dossierState: DossierState | null }) {
  const navigate = useNavigate();
  const stripRef = useRef<HTMLOListElement>(null);
  const currentStepRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    revealCurrentStep(stripRef.current, currentStepRef.current);
  }, [currentCode]);
  const visiblePhases = PHASE_ROADMAP.filter(
    (phase) => !phaseAccessCodes || phaseAccessCodes.includes(phase.code)
  );
  const { identity } = useDossierIdentity(requestId);
  const { data: phaseSummary } = useQuery({
    queryKey: requestId ? queryKeys.phases.summary(requestId) : queryKeys.phases.all,
    queryFn: () => fetchPhasesSummary(requestId!),
    enabled: !!requestId,
  });
  const dossierClosed = !!dossierState?.closed;
  // K7b - nothing left to do on a closed dossier: the rail says so, no button.
  const railAction: WorkflowActionRailState = dossierClosed
    ? {
        title: 'Dossier clos',
        description: 'Aucune action a mener sur ce dossier. Consultation uniquement.',
        state: 'information',
        owner: { kind: 'external', label: '-' },
      }
    : action;
  // "Responsable" is the owner of the next action: none on a closed dossier.
  // K7d - nothing is awaited either: closedValue replaces the value, and a
  // warning tone (something pending) turns neutral.
  const visibleKeyInfo: readonly WorkflowKeyInfoItem[] = dossierClosed
    ? keyInfo
        .filter((info) => info.label !== 'Responsable')
        .map((info) => ({
          ...info,
          value: info.closedValue ?? info.value,
          tone: info.tone === 'warning' ? 'muted' : info.tone,
        }))
    : keyInfo;
  const completedCount = checklist.filter((item) => item.done).length;
  const roleAllowed = useCanAct(railAction.owner);
  const allowed = (railAction.canAct ?? roleAllowed) && !dossierClosed;
  const callout = (compact: boolean) => (
    <OperationalCallout
      compact={compact}
      state={railAction.state}
      title={railAction.title}
      description={railAction.description}
      owner={dossierClosed ? null : railAction.owner}
      canAct={allowed}
      blockReason={railAction.blockReason}
      cta={
        railAction.primaryAction ? (
          <button
            type="button"
            onClick={railAction.primaryAction.onClick}
            disabled={railAction.primaryAction.disabled}
            className="h-9 rounded border border-anac-border bg-white px-3 text-xs font-semibold text-anac-navy transition-colors hover:bg-anac-gray disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky"
          >
            {railAction.primaryAction.label}
          </button>
        ) : null
      }
    />
  );

  return (
    <div className="workflow-cockpit min-h-full -m-6 bg-[#f8fafc] text-anac-text [&_.card]:rounded-lg [&_.card]:border-anac-border [&_.card]:p-4 [&_.card]:shadow-sm">
      <div className="border-b border-anac-border/80 bg-white/90 px-6 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            className="flex items-center gap-2 text-xs text-anac-muted"
            aria-label="Fil d'Ariane"
          >
            <span>Direction de la Navigabilité</span>
            <ChevronRight size={14} aria-hidden="true" />
            {/* DOSSIER-CONTEXT-UX-1 - the business reference, never the numeric id. */}
            <span>{identity?.reference ?? 'Dossier'}</span>
            <ChevronRight size={14} aria-hidden="true" />
            <span className="font-medium text-anac-navy">{title}</span>
          </nav>
          <div className="flex items-center gap-2 text-anac-muted">
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded border border-transparent hover:border-anac-border hover:bg-anac-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky"
              aria-label="Aide"
            >
              <HelpCircle size={16} />
            </button>
            <button
              type="button"
              className="relative grid h-8 w-8 place-items-center rounded border border-transparent hover:border-anac-border hover:bg-anac-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky"
              aria-label="Notifications"
            >
              <Bell size={16} />
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-anac-blue" />
            </button>
          </div>
        </div>
      </div>

      <main className={COCKPIT_MAIN}>
        <header className="space-y-4">
          <button
            type="button"
            onClick={onBack}
            className="text-xs font-medium text-anac-muted transition-colors hover:text-anac-navy focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky"
          >
            {'<-'} {backLabel}
          </button>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold leading-tight text-anac-navy">{title}</h1>
              <PhaseDossierContext requestId={requestId} />
            </div>
            {phaseStatus && (
              <span
                className={cn(
                  'rounded px-2.5 py-1 text-xs font-semibold',
                  phaseStatus === 'closed' || dossierClosed
                    ? 'bg-anac-muted/10 text-anac-muted'
                    : 'bg-anac-blue/10 text-anac-blue'
                )}
              >
                {phaseStatus === 'closed' ? 'Clôturée' : dossierClosed ? 'Interrompue' : 'En cours'}
              </span>
            )}
          </div>

          <ClosedDossierBanner />

          <section className="rounded-lg border border-anac-border bg-white px-5 py-4 shadow-sm">
            {/* ANO-03 - below md the steps stack vertically (full-width rows);
                from md they stay on one line inside this bounded strip: each
                step keeps at least its label's width and the strip scrolls
                horizontally instead of squeezing or overlapping labels. */}
            <ol
              ref={stripRef}
              className="flex flex-col gap-2 md:flex-row md:gap-0 md:overflow-x-auto md:p-1 md:pb-2 md:[scrollbar-width:thin]"
              aria-label="Progression du dossier"
            >
              {visiblePhases.map((phase, index) => {
                const status = phaseSummary?.find((item) => item.phaseCode === phase.code)?.status;
                const isCurrent = phase.code === currentCode;
                return (
                  <li
                    key={phase.code}
                    ref={isCurrent ? currentStepRef : undefined}
                    className="relative min-w-0 md:min-w-max md:flex-1 md:shrink-0 md:basis-0 md:px-1"
                  >
                    {index > 0 && (
                      <span className="absolute left-0 right-1/2 top-3.5 z-0 hidden h-px bg-anac-border md:block" aria-hidden="true" />
                    )}
                    {index < visiblePhases.length - 1 && (
                      <span className="absolute left-1/2 right-0 top-3.5 z-0 hidden h-px bg-anac-border md:block" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      onClick={() => requestId && navigate(`/demandes/${requestId}/${phase.path}`)}
                      disabled={isCurrent || !requestId}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={cn(
                        'relative z-10 flex w-full items-center gap-3 rounded px-2 py-1.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky md:min-h-[72px] md:flex-col md:items-center md:justify-start md:text-center',
                        isCurrent ? 'bg-anac-blue/5' : 'hover:bg-anac-gray'
                      )}
                    >
                      {phaseDot(status, isCurrent, index, dossierClosed)}
                      <span className="min-w-0">
                        <span
                          className={cn(
                            'block text-xs font-semibold md:whitespace-nowrap',
                            isCurrent
                              ? 'text-anac-blue'
                              : status === 'closed'
                                ? 'text-anac-navy'
                                : 'text-anac-muted'
                          )}
                        >
                          {phase.label}
                        </span>
                        <span
                          className={cn(
                            'mt-0.5 block text-[10px] md:whitespace-nowrap',
                            status === 'closed'
                              ? 'text-anac-success'
                              : dossierClosed
                                ? 'text-anac-muted'
                                : isCurrent || status === 'open'
                                  ? 'text-anac-blue'
                                  : 'text-anac-muted'
                          )}
                        >
                          {phaseStatusLabel(status, isCurrent, dossierClosed)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        </header>

        <div className={COCKPIT_GRID} data-layout="phase-cockpit">
          <aside className={COCKPIT_LEFT_RAIL}>
            <section className="rounded-lg border border-anac-border bg-white p-4 shadow-sm">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-anac-muted">
                Phases du dossier
              </p>
              <div className="space-y-1">
                {visiblePhases.map((phase) => {
                  const status = phaseSummary?.find(
                    (item) => item.phaseCode === phase.code
                  )?.status;
                  const isCurrent = phase.code === currentCode;
                  return (
                    <button
                      key={phase.code}
                      type="button"
                      onClick={() => requestId && navigate(`/demandes/${requestId}/${phase.path}`)}
                      disabled={isCurrent || !requestId}
                      className={cn(
                        'flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky',
                        isCurrent
                          ? 'bg-anac-blue/10 font-semibold text-anac-blue'
                          : 'text-anac-navy hover:bg-anac-gray'
                      )}
                    >
                      {status === 'closed' ? (
                        <CheckCircle2 size={14} className="text-anac-success" />
                      ) : dossierClosed ? (
                        <Circle size={14} className="text-anac-muted/60" />
                      ) : isCurrent || status === 'open' ? (
                        <Circle
                          size={14}
                          className={cn('text-anac-blue', isCurrent && 'fill-anac-blue')}
                        />
                      ) : (
                        <CircleDashed size={14} className="text-anac-muted/60" />
                      )}
                      <span className="min-w-0 flex-1">{phase.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {checklist.length > 0 && (
              <section className="rounded-lg border border-anac-border bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-anac-muted">
                    {checklistTitle}
                  </p>
                  <span className="rounded bg-anac-success/10 px-2 py-0.5 text-[10px] font-semibold text-anac-success">
                    {completedCount}/{checklist.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {checklist.map((item, index) => {
                    // K7b - no "next step" highlight on a closed dossier.
                    const currentItem =
                      !dossierClosed &&
                      !item.done &&
                      checklist.findIndex((entry) => !entry.done) === index;
                    return (
                      <div
                        key={`${item.label}-${index}`}
                        className={cn(
                          'flex items-start gap-2 rounded px-2 py-1.5',
                          currentItem && 'bg-anac-blue/5 text-anac-blue'
                        )}
                      >
                        {item.done ? (
                          <CheckCircle2
                            size={14}
                            className="mt-0.5 flex-shrink-0 text-anac-success"
                          />
                        ) : item.optional ? (
                          <CircleDashed
                            size={14}
                            className="mt-0.5 flex-shrink-0 text-anac-muted/60"
                          />
                        ) : (
                          <Circle size={14} className="mt-0.5 flex-shrink-0 text-anac-muted/50" />
                        )}
                        <span
                          className={cn(
                            'text-xs leading-snug',
                            item.done
                              ? 'text-anac-navy'
                              : item.optional
                                ? 'text-anac-muted'
                                : currentItem
                                  ? 'font-medium text-anac-blue'
                                  : 'text-anac-navy'
                          )}
                        >
                          {item.label}
                          {item.optional && (
                            <span className="ml-1 text-[9px] uppercase tracking-wide text-anac-muted/60">
                              facultatif
                            </span>
                          )}
                        </span>
                        {currentItem && (
                          <ChevronRight size={14} className="ml-auto mt-0.5 text-anac-blue" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </aside>

          <section className={COCKPIT_CONTENT}>
            <div className="xl:hidden">{callout(false)}</div>
            {children}
          </section>

          <aside className={COCKPIT_RIGHT_RAIL}>
            <section aria-label="Prochaine action" className="hidden space-y-2 xl:block">
              <h2 className="text-sm font-semibold text-anac-navy">
                {!dossierClosed && allowed && railAction.state === 'action_required'
                  ? 'Prochaine action requise'
                  : 'Prochaine action'}
              </h2>
              {callout(true)}
            </section>

            <section className="rounded-lg border border-anac-border bg-white p-4 shadow-sm">
              <div className="mb-4 flex items-center gap-2">
                <ShieldCheck size={16} className="text-anac-navy" />
                <h2 className="text-sm font-semibold text-anac-navy">Informations clés</h2>
              </div>
              <dl className="space-y-3">
                {visibleKeyInfo.map((info) => (
                  <div key={info.label}>
                    <dt className="text-[11px] text-anac-muted">{info.label}</dt>
                    <dd className={cn('mt-0.5 text-sm font-semibold', infoToneClass(info.tone))}>
                      {info.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="rounded-lg border border-anac-border bg-white p-4 shadow-sm">
              <div className="mb-4 flex items-center gap-2">
                <FileArchive size={16} className="text-anac-navy" />
                <h2 className="text-sm font-semibold text-anac-navy">Accès rapide</h2>
              </div>
              <div className="space-y-1">
                {(quickLinks ?? defaultQuickLinks).map((link) => (
                  <button
                    key={link.label}
                    type="button"
                    onClick={link.onClick}
                    disabled={link.disabled}
                    className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs text-anac-muted transition-colors hover:bg-anac-gray hover:text-anac-navy disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-anac-sky"
                  >
                    {link.icon ?? <Circle size={12} />}
                    <span className="flex-1">{link.label}</span>
                    <ChevronRight size={12} />
                  </button>
                ))}
              </div>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}

const defaultQuickLinks: WorkflowQuickLink[] = [
  { label: 'Historique du dossier', icon: <History size={14} /> },
  { label: 'Courriers officiels', icon: <Mail size={14} /> },
  { label: 'Documents liés', icon: <FileArchive size={14} /> },
  { label: "Journal d'audit", icon: <ShieldCheck size={14} /> },
];
