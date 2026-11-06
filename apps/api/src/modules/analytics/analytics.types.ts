export type AnalyticsPhaseCode = 'M3' | 'M4' | 'M5' | 'M6' | 'M7';

export interface AnalyticsFilters {
  periodStart: Date;
  periodEnd: Date;
  phaseCode?: AnalyticsPhaseCode;
  requestType?: string;
  status?: string;
}

export interface AnalyticsMetric {
  key: string;
  label: string;
  value: string;
  helper: string;
  tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
  sampleSize?: number;
  /** ANALYTICS-POLISH-1 - what `sampleSize` counts, in words (« 12 phases ouvertes »). */
  sampleLabel?: string;
  warning?: string;
  /** ANALYTICS-GLOBAL-UX-1 - the number behind `value` for duration metrics
   *  (`value` stays the legacy text): calendar days, one decimal; null = no sample. */
  rawValue?: number | null;
  unit?: 'calendar_days';
}

export interface AnalyticsPhaseStat {
  phaseCode: AnalyticsPhaseCode;
  label: string;
  activeCount: number;
  closedCount: number;
  averageClosedDurationDays: number | null;
  averageActiveAgeDays: number | null;
  slaTargetDays: number;
  slaBreachCount: number;
}

export interface AnalyticsTrendPoint {
  date: string;
  averageDurationDays: number | null;
  medianDurationDays: number | null;
}

export interface AnalyticsDistributionItem {
  label: string;
  value: number;
  color: string;
}

export interface AnalyticsBlockingPoint {
  key: string;
  label: string;
  value: string;
  helper: string;
  tone: 'warning' | 'danger' | 'info';
  href?: string;
}

export interface AnalyticsDelayedDossier {
  requestId: number;
  reference: string;
  organisationName: string;
  requestType: string;
  phaseCode: AnalyticsPhaseCode;
  phaseLabel: string;
  delayDays: number;
  currentAgeDays: number;
  slaTargetDays: number;
  lastActionAt: string;
}

/** K6 - one held meeting that still calls for an action (see
 *  meetings/meeting-follow-up.ts), with what is needed to find and open it. */
export interface AnalyticsMeetingFollowUp {
  meetingId: number;
  requestId: number;
  reference: string;
  organisationName: string;
  meetingType: 'orientation' | 'preliminary' | 'formal' | 'site_visit';
  phaseCode: AnalyticsPhaseCode;
  scheduledAt: string;
  agentName: string | null;
}

export interface AnalyticsReportCard {
  key: string;
  title: string;
  description: string;
  available: boolean;
}

export interface AnalyticsOverview {
  filters: {
    periodStart: string;
    periodEnd: string;
    phaseCode: AnalyticsPhaseCode | null;
    requestType: string | null;
    status: string | null;
  };
  generatedAt: string;
  warnings: string[];
  metrics: AnalyticsMetric[];
  durationTrend: AnalyticsTrendPoint[];
  phaseStats: AnalyticsPhaseStat[];
  agingDistribution: AnalyticsDistributionItem[];
  slaDistribution: AnalyticsDistributionItem[];
  blockingPoints: AnalyticsBlockingPoint[];
  delayedDossiers: AnalyticsDelayedDossier[];
  /** K6 - oldest first; informational, never alerts. */
  meetingFollowUps: {
    missingReports: AnalyticsMeetingFollowUp[];
    missingR3Opinions: AnalyticsMeetingFollowUp[];
  };
  reports: AnalyticsReportCard[];
}
