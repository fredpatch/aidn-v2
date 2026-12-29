import { db } from '../../shared/db/index.js';
import { RECEPTION_CIRCUIT_ENTITY_TYPES } from '../dn-annotation/dn-annotation.stage.js';
import { eq, getTableColumns, inArray } from 'drizzle-orm';
import { isOperationalPhase } from '../site-inspection/external-tracking.js';
import { countLabel, formatCalendarDuration, omaRequestTypeLabel } from '@aidn/shared';
import {
  dgCircuitDocuments,
  meetings,
  organisations,
  payments,
  phases,
  requests,
  siteInspections,
  users,
} from '../../shared/db/schema.js';
import type {
  AnalyticsDelayedDossier,
  AnalyticsMeetingFollowUp,
  AnalyticsFilters,
  AnalyticsMetric,
  AnalyticsOverview,
  AnalyticsPhaseCode,
  AnalyticsPhaseStat,
  AnalyticsTrendPoint,
} from './analytics.types.js';
import { awaitsR3Opinion, lacksMeetingReport } from '../meetings/meeting-follow-up.js';
import { isDossierClosed } from '../requests/dossier-open.js';
import { loadThresholds, type ThresholdName } from '../operational/thresholds.js';
import { average, daysBetween, inPeriod, median, percent } from './metrics.js';

const PHASE_LABELS: Record<AnalyticsPhaseCode, string> = {
  M3: 'Préliminaire',
  M4: 'Demande formelle',
  M5: 'Évaluation approfondie',
  M6: 'Démonstration / Inspection',
  M7: 'Délivrance',
};

/** Phase SLA targets (calendar days): system parameters
 *  dashboard_sla_phase_m*_days, the same source as the DN dashboard. */
const PHASE_TARGET_THRESHOLDS = {
  M3: 'phaseM3Days',
  M4: 'phaseM4Days',
  M5: 'phaseM5Days',
  M6: 'phaseM6Days',
  M7: 'phaseM7Days',
} as const satisfies Record<AnalyticsPhaseCode, ThresholdName>;

async function loadPhaseTargets(): Promise<Record<AnalyticsPhaseCode, number>> {
  const thresholds = await loadThresholds(Object.values(PHASE_TARGET_THRESHOLDS));
  return {
    M3: thresholds.phaseM3Days,
    M4: thresholds.phaseM4Days,
    M5: thresholds.phaseM5Days,
    M6: thresholds.phaseM6Days,
    M7: thresholds.phaseM7Days,
  };
}

// Legacy assumptions, not parameters (kept as they were; ROLE-ANALYTICS-1B):
// the 45-day processing warning, the 15-day inactivity rule and the aging
// buckets below.

export const ANALYTICS_REPORTS = [
  {
    key: 'full_report',
    title: 'Rapport analytique complet',
    description: 'Synthèse complète des délais, SLA, blocages, inspections et paiements.',
    available: true,
  },
  {
    key: 'processing_delay',
    title: 'Rapport délais de traitement',
    description: 'Analyse détaillée des délais par phase et par dossier.',
    available: true,
  },
  {
    key: 'sla',
    title: 'Rapport SLA',
    description: 'Respect des SLA et dossiers hors délai.',
    available: true,
  },
  {
    key: 'bottlenecks',
    title: "Rapport goulots d'étranglement",
    description: 'Identification des retards et points de blocage.',
    available: true,
  },
  {
    key: 'inspections',
    title: 'Rapport inspections',
    description: 'Durées des inspections et délais associes.',
    available: true,
  },
  {
    key: 's5',
    title: 'Rapport Finance / délais paiement',
    description: 'Paiements en attente et impact sur les délais.',
    available: true,
  },
];

function formatDays(value: number | null): string {
  return value === null ? '-' : `${value} j`;
}

/** WORKSHOP-R1B - canonical dossier-type label (shared). */
function requestTypeLabel(type: string): string {
  return omaRequestTypeLabel(type) ?? type;
}

/** Global overview trend. Steps with the server-local `setDate`, so it stays
 *  here: role analytics trends need Libreville day buckets (period.ts). */
function buildTrend(
  completedDurations: Array<{ closedAt: Date; duration: number }>,
  start: Date,
  end: Date
): AnalyticsTrendPoint[] {
  const days = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 86_400_000));
  const step = Math.max(1, Math.ceil(days / 12));
  const points: AnalyticsTrendPoint[] = [];

  for (let offset = 0; offset <= days; offset += step) {
    const bucketStart = new Date(start);
    bucketStart.setDate(start.getDate() + offset);
    const bucketEnd = new Date(bucketStart);
    bucketEnd.setDate(bucketStart.getDate() + step);

    const values = completedDurations
      .filter((item) => item.closedAt >= bucketStart && item.closedAt < bucketEnd)
      .map((item) => item.duration);

    points.push({
      date: bucketStart.toISOString().slice(0, 10),
      averageDurationDays: average(values),
      medianDurationDays: median(values),
    });
  }

  return points;
}

/** ANALYTICS-POLISH-1 - a sample: its size and what it counts, agreed in
 *  number (French: 0 and 1 take the singular). */
export function sample(size: number, singular: string, plural: string): { size: number; label: string } {
  return { size, label: countLabel(size, { singular, plural }) };
}

function buildMetric(
  key: string,
  label: string,
  value: string,
  helper: string,
  tone: AnalyticsMetric['tone'],
  observed?: { size: number; label: string },
  warning?: string
): AnalyticsMetric {
  return { key, label, value, helper, tone, sampleSize: observed?.size, sampleLabel: observed?.label, warning };
}

/** ANALYTICS-GLOBAL-UX-1 - a duration metric also carries its raw calendar
 *  days, so screens and reports format them (`value` keeps the legacy text). */
function withDays(metric: AnalyticsMetric, days: number | null): AnalyticsMetric {
  return { ...metric, rawValue: days, unit: 'calendar_days' };
}

export async function getAnalyticsOverview(filters: AnalyticsFilters): Promise<AnalyticsOverview> {
  const requestRows = await db.select().from(requests);
  const phaseRows = await db.select().from(phases);
  const circuitRows = await db
    .select()
    .from(dgCircuitDocuments)
    .where(inArray(dgCircuitDocuments.entityType, [...RECEPTION_CIRCUIT_ENTITY_TYPES]));
  const paymentRows = await db.select({ ...getTableColumns(payments), operational: isOperationalPhase(db).mapWith(Boolean) })
    .from(payments).innerJoin(phases, eq(phases.id, payments.phaseId));
  const meetingRows = await db.select({ ...getTableColumns(meetings), operational: isOperationalPhase(db).mapWith(Boolean) })
    .from(meetings).innerJoin(phases, eq(phases.id, meetings.phaseId));
  const organisationRows = await db.select().from(organisations);
  const inspectionRows = await db.select({ phaseId: siteInspections.phaseId }).from(siteInspections);
  const agentRows = await db.select({ id: users.id, fullName: users.fullName }).from(users);
  const phaseTargets = await loadPhaseTargets();

  const organisationsById = new Map(organisationRows.map((organisation) => [organisation.id, organisation]));
  const phasesByRequest = new Map<number, typeof phaseRows>();
  phaseRows.forEach((phase) => {
    phasesByRequest.set(phase.requestId, [...(phasesByRequest.get(phase.requestId) ?? []), phase]);
  });

  const filteredRequests = requestRows.filter((request) => {
    if (filters.requestType && request.requestType !== filters.requestType) return false;
    if (filters.status && request.status !== filters.status) return false;
    if (!inPeriod(request.createdAt, filters.periodStart, filters.periodEnd)) {
      const requestPhases = phasesByRequest.get(request.id) ?? [];
      return requestPhases.some((phase) => inPeriod(phase.closedAt, filters.periodStart, filters.periodEnd));
    }
    return true;
  });
  const filteredRequestIds = new Set(filteredRequests.map((request) => request.id));

  const activeRequests = filteredRequests.filter((request) => !isDossierClosed(request.status));
  // B1 - a closed dossier (completed, cancelled, rejected) is never a current
  // blocker: open phases, DG waiting and payments below only count open
  // dossiers. Historical figures (phases closed in the period, durations)
  // keep every dossier.
  const openDossierIds = new Set(activeRequests.map((request) => request.id));
  const closedDeliveryPhases = phaseRows.filter(
    (phase) =>
      phase.phaseCode === 'M7' &&
      phase.closedAt &&
      inPeriod(phase.closedAt, filters.periodStart, filters.periodEnd) &&
      filteredRequestIds.has(phase.requestId)
  );

  const completedDurations = closedDeliveryPhases
    .map((phase) => {
      const request = requestRows.find((item) => item.id === phase.requestId);
      const duration = daysBetween(request?.createdAt ?? null, phase.closedAt);
      return duration === null ? null : { closedAt: phase.closedAt!, duration };
    })
    .filter((item): item is { closedAt: Date; duration: number } => item !== null);

  const averageGlobalDuration = average(completedDurations.map((item) => item.duration));
  const medianGlobalDuration = median(completedDurations.map((item) => item.duration));

  const relevantPhases = phaseRows.filter((phase) => {
    if (!filteredRequestIds.has(phase.requestId)) return false;
    if (filters.phaseCode && phase.phaseCode !== filters.phaseCode) return false;
    return true;
  });

  const currentOpenPhases = relevantPhases.filter(
    (phase) => phase.status === 'open' && openDossierIds.has(phase.requestId)
  );

  const phaseStats: AnalyticsPhaseStat[] = (Object.keys(PHASE_LABELS) as AnalyticsPhaseCode[]).map(
    (phaseCode) => {
      const rows = relevantPhases.filter((phase) => phase.phaseCode === phaseCode);
      const openRows = currentOpenPhases.filter((phase) => phase.phaseCode === phaseCode);
      const closedRows = rows.filter(
        (phase) => phase.status === 'closed' && inPeriod(phase.closedAt, filters.periodStart, filters.periodEnd)
      );
      const target = phaseTargets[phaseCode];
      const activeAges = openRows.map((phase) => daysBetween(phase.openedAt, new Date()));
      const closedDurations = closedRows.map((phase) => daysBetween(phase.openedAt, phase.closedAt));
      const slaBreachCount = openRows.filter((phase) => {
        const age = daysBetween(phase.openedAt, new Date());
        return age !== null && age > target;
      }).length;

      return {
        phaseCode,
        label: PHASE_LABELS[phaseCode],
        activeCount: openRows.length,
        closedCount: closedRows.length,
        averageClosedDurationDays: average(closedDurations),
        averageActiveAgeDays: average(activeAges),
        slaTargetDays: target,
        slaBreachCount,
      };
    }
  );

  const delayedDossiers: AnalyticsDelayedDossier[] = currentOpenPhases
    .map((phase) => {
      const age = daysBetween(phase.openedAt, new Date()) ?? 0;
      const target = phaseTargets[phase.phaseCode as AnalyticsPhaseCode] ?? 0;
      const request = requestRows.find((item) => item.id === phase.requestId);
      const organisation = request ? organisationsById.get(request.organisationId) : null;

      return {
        requestId: phase.requestId,
        reference: request?.reference ?? `Demande #${phase.requestId}`,
        organisationName: organisation?.name ?? '-',
        requestType: requestTypeLabel(request?.requestType ?? '-'),
        phaseCode: phase.phaseCode as AnalyticsPhaseCode,
        phaseLabel: PHASE_LABELS[phase.phaseCode as AnalyticsPhaseCode],
        delayDays: Math.max(0, Number((age - target).toFixed(1))),
        currentAgeDays: age,
        slaTargetDays: target,
        lastActionAt: request?.updatedAt?.toISOString() ?? phase.openedAt.toISOString(),
      };
    })
    .filter((item) => item.delayDays > 0)
    .sort((a, b) => b.delayDays - a.delayDays)
    .slice(0, 6);

  const openPhaseRows = currentOpenPhases;
  const outsideSla = openPhaseRows.filter((phase) => {
    const age = daysBetween(phase.openedAt, new Date());
    const target = phaseTargets[phase.phaseCode as AnalyticsPhaseCode] ?? 0;
    return age !== null && age > target;
  });

  const closedPhaseRows = relevantPhases.filter(
    (phase) => phase.status === 'closed' && inPeriod(phase.closedAt, filters.periodStart, filters.periodEnd)
  );
  const closedPhaseWithinSla = closedPhaseRows.filter((phase) => {
    const duration = daysBetween(phase.openedAt, phase.closedAt);
    const target = phaseTargets[phase.phaseCode as AnalyticsPhaseCode] ?? 0;
    return duration !== null && duration <= target;
  });

  const dgWaiting = circuitRows.filter(
    (row) =>
      openDossierIds.has(row.requestId) &&
      ['submitted', 'in_signature_circuit'].includes(row.status)
  );
  const dgWaitingDurations = dgWaiting.map((row) =>
    daysBetween(row.signatureSentAt ?? row.depositedAt, new Date())
  );

  const phaseIdsByFilteredRequest = new Set(relevantPhases.map((phase) => phase.id));
  const currentPhaseIds = new Set(
    relevantPhases.filter((phase) => openDossierIds.has(phase.requestId)).map((phase) => phase.id)
  );
  const blockingPayments = paymentRows.filter(
    (payment) => payment.operational && currentPhaseIds.has(payment.phaseId) && payment.status !== 'validated'
  );

  // K6 - same rule as the Réunions cockpit (meeting-follow-up.ts): site
  // visits have no compte-rendu, their follow-up is the R3 opinion; only
  // active dossiers count, so both lists can reach zero.
  const phasesById = new Map(phaseRows.map((phase) => [phase.id, phase]));
  const requestsById = new Map(requestRows.map((request) => [request.id, request]));
  const agentNames = new Map(agentRows.map((agent) => [agent.id, agent.fullName]));
  const phasesWithOpinion = new Set(inspectionRows.map((row) => row.phaseId));

  const followUpOf = (meeting: (typeof meetingRows)[number]): AnalyticsMeetingFollowUp | null => {
    const phase = phasesById.get(meeting.phaseId);
    const request = phase ? requestsById.get(phase.requestId) : undefined;
    if (!phase || !request) return null;
    return {
      meetingId: meeting.id,
      requestId: request.id,
      reference: request.reference,
      organisationName: organisationsById.get(request.organisationId)?.name ?? '-',
      meetingType: meeting.meetingType,
      phaseCode: phase.phaseCode as AnalyticsPhaseCode,
      scheduledAt: meeting.scheduledAt.toISOString(),
      agentName: agentNames.get(meeting.dnAgentId) ?? null,
    };
  };
  const meetingsInView = meetingRows
    .filter((meeting) => meeting.operational && phaseIdsByFilteredRequest.has(meeting.phaseId))
    .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  const requestStatusOf = (meeting: (typeof meetingRows)[number]) =>
    requestsById.get(phasesById.get(meeting.phaseId)?.requestId ?? -1)?.status ?? 'cancelled';

  const missingReports = meetingsInView
    .filter((meeting) => lacksMeetingReport(meeting, requestStatusOf(meeting)))
    .map(followUpOf)
    .filter((item): item is AnalyticsMeetingFollowUp => item !== null);
  const missingR3Opinions = meetingsInView
    .filter((meeting) =>
      awaitsR3Opinion(meeting, requestStatusOf(meeting), phasesWithOpinion.has(meeting.phaseId))
    )
    .map(followUpOf)
    .filter((item): item is AnalyticsMeetingFollowUp => item !== null);

  const inactiveRequests = activeRequests.filter((request) => {
    const age = daysBetween(request.updatedAt, new Date());
    return age !== null && age > 15;
  });

  const agingBuckets = [
    { label: '0 - 7 jours', min: 0, max: 7, color: '#16A34A' },
    { label: '8 - 15 jours', min: 8, max: 15, color: '#F59E0B' },
    { label: '16 - 30 jours', min: 16, max: 30, color: '#F97316' },
    { label: '30+ jours', min: 31, max: Number.POSITIVE_INFINITY, color: '#DC2626' },
  ].map((bucket) => ({
    label: bucket.label,
    color: bucket.color,
    value: activeRequests.filter((request) => {
      const age = daysBetween(request.createdAt, new Date()) ?? 0;
      return age >= bucket.min && age <= bucket.max;
    }).length,
  }));

  const dgWaitDays = average(dgWaitingDurations);
  const inactivityDays = average(inactiveRequests.map((request) => daysBetween(request.updatedAt, new Date())));
  const metrics: AnalyticsMetric[] = [
    withDays(
      buildMetric(
        'average_processing_duration',
        'Délai moyen de traitement',
        formatDays(averageGlobalDuration),
        'Dépôt initial -> clôture délivrance',
        averageGlobalDuration === null ? 'neutral' : averageGlobalDuration > 45 ? 'warning' : 'info',
        sample(completedDurations.length, 'dossier délivré', 'dossiers délivrés'),
        completedDurations.length < 5 ? 'Échantillon faible' : undefined
      ),
      averageGlobalDuration
    ),
    buildMetric(
      'outside_sla',
      'Phases hors délai',
      String(outsideSla.length),
      'Phases ouvertes au-delà de leur cible SLA',
      outsideSla.length > 0 ? 'danger' : 'success',
      sample(openPhaseRows.length, 'phase ouverte', 'phases ouvertes')
    ),
    buildMetric(
      'sla_compliance',
      'Taux de respect SLA',
      percent(closedPhaseWithinSla.length, closedPhaseRows.length),
      'Phases clôturées dans le délai cible',
      closedPhaseRows.length === 0 ? 'neutral' : 'success',
      sample(closedPhaseRows.length, 'phase clôturée', 'phases clôturées'),
      closedPhaseRows.length < 5 ? 'Échantillon faible' : undefined
    ),
    withDays(
      buildMetric(
        'dg_wait',
        'Temps moyen en attente DG',
        formatDays(dgWaitDays),
        'Courriers en dépôt ou en signature',
        dgWaiting.length > 0 ? 'warning' : 'success',
        sample(dgWaiting.length, 'courrier en attente DG', 'courriers en attente DG')
      ),
      dgWaitDays
    ),
    withDays(
      buildMetric(
        'inactivity',
        "Temps d'inactivité moyen",
        formatDays(inactivityDays),
        'Dossiers actifs sans action depuis plus de 15 jours',
        inactiveRequests.length > 0 ? 'warning' : 'success',
        sample(inactiveRequests.length, 'dossier inactif', 'dossiers inactifs')
      ),
      inactivityDays
    ),
    withDays(
      buildMetric(
        'median_processing_duration',
        'Médiane de traitement',
        formatDays(medianGlobalDuration),
        'Médiane des dossiers clôturés',
        'neutral',
        sample(completedDurations.length, 'dossier délivré', 'dossiers délivrés')
      ),
      medianGlobalDuration
    ),
  ];

  const warnings = metrics
    .filter((metric) => metric.warning)
    .map((metric) => `${metric.label}: ${metric.warning}`);

  return {
    filters: {
      periodStart: filters.periodStart.toISOString(),
      periodEnd: filters.periodEnd.toISOString(),
      phaseCode: filters.phaseCode ?? null,
      requestType: filters.requestType ?? null,
      status: filters.status ?? null,
    },
    generatedAt: new Date().toISOString(),
    warnings,
    metrics,
    durationTrend: buildTrend(completedDurations, filters.periodStart, filters.periodEnd),
    phaseStats,
    agingDistribution: agingBuckets,
    slaDistribution: [
      // ANALYTICS-SLA-CLARITY-1 - phases closed in the period, each against its own target.
      { label: 'Dans le délai cible', value: closedPhaseWithinSla.length, color: '#16A34A' },
      {
        label: 'Au-delà du délai cible',
        value: Math.max(0, closedPhaseRows.length - closedPhaseWithinSla.length),
        color: '#DC2626',
      },
    ],
    blockingPoints: [
      {
        key: 'delayed_phases',
        label: 'Phases en dépassement',
        value: String(outsideSla.length),
        helper: 'Phases ouvertes au-delà du SLA',
        tone: outsideSla.length > 0 ? 'danger' : 'info',
        href: '/demandes',
      },
      {
        key: 'dg_waiting',
        label: 'Dossiers en attente DG',
        value: String(dgWaiting.length),
        helper: `Délai moyen : ${formatCalendarDuration(dgWaitDays)}`,
        tone: dgWaiting.length > 0 ? 'warning' : 'info',
        href: '/courriers',
      },
      {
        key: 'inactive',
        label: 'Dossiers sans action depuis 15+ jours',
        value: String(inactiveRequests.length),
        helper: 'Basée sur la dernière mise à jour du dossier',
        tone: inactiveRequests.length > 0 ? 'warning' : 'info',
        href: '/demandes',
      },
      {
        key: 'missing_reports',
        label: 'Réunions sans compte-rendu',
        value: String(missingReports.length),
        // K6 - optional document: information, never an alert (Fred).
        helper: 'Facultatif - réunions préliminaires et formelles tenues sans CR',
        tone: 'info',
        href: '/reunions',
      },
      {
        key: 'missing_r3_opinions',
        label: 'Avis d’inspection manquant',
        value: String(missingR3Opinions.length),
        helper: "Visites sur site tenues sans avis d’inspection soumis",
        tone: 'info',
        href: '/reunions',
      },
      {
        key: 'payment_blockers',
        label: 'Paiements en attente',
        value: String(blockingPayments.length),
        helper: 'Facture, preuve ou validation bloquante',
        tone: blockingPayments.length > 0 ? 'danger' : 'info',
        href: '/paiements-s5',
      },
    ],
    delayedDossiers,
    meetingFollowUps: { missingReports, missingR3Opinions },
    reports: ANALYTICS_REPORTS,
  };
}

export function defaultAnalyticsFilters(): AnalyticsFilters {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  return { periodStart: start, periodEnd: end };
}

export function parseAnalyticsFilters(query: Record<string, unknown>): AnalyticsFilters {
  const fallback = defaultAnalyticsFilters();
  const rawStart = typeof query.periodStart === 'string' ? new Date(query.periodStart) : fallback.periodStart;
  const rawEnd = typeof query.periodEnd === 'string' ? new Date(query.periodEnd) : fallback.periodEnd;
  const periodStart = Number.isFinite(rawStart.getTime()) ? rawStart : fallback.periodStart;
  const periodEnd = Number.isFinite(rawEnd.getTime()) ? rawEnd : fallback.periodEnd;

  const phaseCode =
    typeof query.phaseCode === 'string' && query.phaseCode in PHASE_LABELS
      ? (query.phaseCode as AnalyticsPhaseCode)
      : undefined;

  return {
    periodStart,
    periodEnd,
    phaseCode,
    requestType: typeof query.requestType === 'string' && query.requestType ? query.requestType : undefined,
    status: typeof query.status === 'string' && query.status ? query.status : undefined,
  };
}
