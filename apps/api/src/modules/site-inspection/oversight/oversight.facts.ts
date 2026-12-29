/** INSPECTION-V2G-G1 - FB-25 oversight facts, database only.
 *
 *  One base query over M6 phases, then a fixed set of batch queries whatever
 *  the number of dossiers, FNCs or PAC submissions (13 statements, empty
 *  lists included). Nothing here touches the disk or parses a PDF: pinned
 *  documents are checked with their database half only (pinnedPdfRecord).
 *  The physical/content check stays on the dossier drill-down and on every
 *  file read and grant. */
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../../shared/db/index.js';
import {
  applicants,
  documentVersions,
  dossierTeamMembers,
  dossierTeams,
  inspectionAuditPlans,
  inspectionFncPacSubmissions,
  inspectionFncs,
  inspectionM6Closures,
  inspectionResultPackages,
  meetings,
  organisations,
  payments,
  phaseClosureCircuits,
  phases,
  requests,
  siteInspections,
  uploadAssets,
  users,
} from '../../../shared/db/schema.js';
import type { ResultEvidenceFileView } from '../result-evidence/result-evidence.types.js';
import type { M6ClosureRecords } from '../m6-closure/m6-closure.facts.js';
import { M6_OFFICIAL_OWNER, M6_SIGNED_OWNER, pinnedPdfRecord } from '../m6-closure/m6-closure.trust.js';
import { derivePacState, type PacState } from '../pac/pac.policy.js';
import { isOperationalPhase } from '../external-tracking.js';

type PhaseRow = typeof phases.$inferSelect;

export interface OversightPacFacts {
  fncId: number;
  state: PacState;
  /** Database half of the latest submission's evidence check. */
  evidenceValid: boolean;
  hasLatest: boolean;
  lastEventAt: Date | null;
}

export interface OversightDossierFacts {
  phase: PhaseRow;
  request: { id: number; reference: string; requestType: string; status: string };
  organisationName: string;
  applicantName: string;
  payment: typeof payments.$inferSelect | null;
  visit: typeof meetings.$inferSelect | null;
  legacyInspection: typeof siteInspections.$inferSelect | null;
  currentPlan: typeof inspectionAuditPlans.$inferSelect | null;
  hasPlan: boolean;
  resultPackage: typeof inspectionResultPackages.$inferSelect | null;
  pacs: OversightPacFacts[];
  closureRecords: M6ClosureRecords;
  m7: PhaseRow | null;
  teamMemberNames: string[];
}

const none = sql`false`;
function within<T>(column: Parameters<typeof inArray>[0], values: T[]): SQL {
  return values.length ? inArray(column, values as never[]) : none;
}

/** Every dossier with an M6 phase (or only `requestIds`), database facts only. */
export async function loadOversightFacts(executor: DbExecutor, filter: { requestIds?: number[] } = {}): Promise<OversightDossierFacts[]> {
  // Sequential reads: pg forbids overlapping queries on one transaction client.
  const base = await executor.select({
    phase: phases,
    requestId: requests.id, reference: requests.reference, requestType: requests.requestType, requestStatus: requests.status,
    organisationName: organisations.name, applicantName: applicants.fullName,
  }).from(phases)
    .innerJoin(requests, eq(requests.id, phases.requestId))
    .innerJoin(organisations, eq(organisations.id, requests.organisationId))
    .innerJoin(applicants, eq(applicants.id, requests.applicantId))
    .where(and(eq(phases.phaseCode, 'M6'), isOperationalPhase(executor), filter.requestIds ? within(requests.id, filter.requestIds) : undefined));
  const phaseIds = base.map(row => row.phase.id);
  const requestIds = base.map(row => row.requestId);

  const paymentRows = await executor.select().from(payments).where(within(payments.phaseId, phaseIds));
  const visitRows = await executor.select().from(meetings)
    .where(and(within(meetings.phaseId, phaseIds), eq(meetings.meetingType, 'site_visit'), ne(meetings.status, 'rescheduled')))
    .orderBy(desc(meetings.scheduledAt), desc(meetings.id));
  const inspectionRows = await executor.select().from(siteInspections).where(within(siteInspections.phaseId, phaseIds)).orderBy(asc(siteInspections.id));
  const planRows = await executor.select().from(inspectionAuditPlans).where(within(inspectionAuditPlans.phaseId, phaseIds));
  const packageRows = await executor.select().from(inspectionResultPackages).where(within(inspectionResultPackages.phaseId, phaseIds));
  const fncRows = await executor.select().from(inspectionFncs)
    .where(within(inspectionFncs.resultPackageId, packageRows.map(row => row.id))).orderBy(asc(inspectionFncs.id));
  const pacRows = await executor.select({ submission: inspectionFncPacSubmissions, document: documentVersions, asset: uploadAssets })
    .from(inspectionFncPacSubmissions)
    .leftJoin(documentVersions, and(eq(documentVersions.id, inspectionFncPacSubmissions.documentVersionId),
      eq(documentVersions.ownerType, 'inspection_fnc_pac'), eq(documentVersions.ownerId, inspectionFncPacSubmissions.id)))
    .leftJoin(uploadAssets, and(eq(uploadAssets.fileUrl, documentVersions.fileUrl),
      eq(uploadAssets.linkedOwnerType, 'inspection_fnc_pac'), eq(uploadAssets.linkedOwnerId, inspectionFncPacSubmissions.id)))
    .where(within(inspectionFncPacSubmissions.fncId, fncRows.map(row => row.id)))
    .orderBy(asc(inspectionFncPacSubmissions.fncId), asc(inspectionFncPacSubmissions.revisionNumber), asc(inspectionFncPacSubmissions.id));
  const attempts = await executor.select().from(inspectionM6Closures).where(within(inspectionM6Closures.phaseId, phaseIds)).orderBy(asc(inspectionM6Closures.id));
  const circuits = await executor.select().from(phaseClosureCircuits).where(within(phaseClosureCircuits.phaseId, phaseIds)).orderBy(asc(phaseClosureCircuits.id));
  const courrierVersionIds = attempts.flatMap(row => row.signedDocumentVersionId ? [row.officialDocumentVersionId, row.signedDocumentVersionId] : [row.officialDocumentVersionId]);
  const courrierRows = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(and(within(documentVersions.id, courrierVersionIds), inArray(documentVersions.ownerType, [M6_OFFICIAL_OWNER, M6_SIGNED_OWNER])));
  const m7Rows = await executor.select().from(phases).where(and(within(phases.requestId, requestIds), eq(phases.phaseCode, 'M7')));
  const teamRows = await executor.select({ requestId: dossierTeams.requestId, name: users.fullName }).from(dossierTeams)
    .innerJoin(dossierTeamMembers, eq(dossierTeamMembers.teamId, dossierTeams.id))
    .innerJoin(users, eq(users.id, dossierTeamMembers.userId))
    .where(and(within(dossierTeams.requestId, requestIds), eq(users.active, true)))
    .orderBy(asc(users.fullName), asc(users.id));

  // Database half of the courrier check, by attempt (no disk access).
  const officialDocuments = new Map<number, ResultEvidenceFileView>();
  const signedDocuments = new Map<number, ResultEvidenceFileView>();
  for (const attempt of attempts) {
    for (const [target, versionId, ownerType] of [
      [officialDocuments, attempt.officialDocumentVersionId, M6_OFFICIAL_OWNER],
      [signedDocuments, attempt.signedDocumentVersionId, M6_SIGNED_OWNER],
    ] as const) {
      const row = versionId ? courrierRows.find(candidate => candidate.document.id === versionId) : undefined;
      const file = row ? pinnedPdfRecord(row.document, row.asset, ownerType, attempt.id) : null;
      if (file) target.set(attempt.id, file);
    }
  }

  return base.map(row => {
    const phaseId = row.phase.id;
    const resultPackage = packageRows.find(item => item.phaseId === phaseId) ?? null;
    const plans = planRows.filter(item => item.phaseId === phaseId);
    const fncs = resultPackage ? fncRows.filter(item => item.resultPackageId === resultPackage.id) : [];
    const pacs = fncs.map(fnc => {
      const history = pacRows.filter(item => item.submission.fncId === fnc.id);
      const latest = history.at(-1) ?? null;
      const evidenceValid = !!latest?.document && !!latest.asset
        && pinnedPdfRecord(latest.document, latest.asset, 'inspection_fnc_pac', latest.submission.id) !== null;
      const lastEventAt = history.reduce<Date | null>((at, item) => {
        const event = item.submission.reviewedAt ?? item.submission.submittedAt;
        return !at || event > at ? event : at;
      }, null);
      return {
        fncId: fnc.id,
        state: derivePacState(latest ? { reviewDecision: latest.submission.reviewDecision as 'accepted' | 'revision_requested' | null } : null),
        evidenceValid,
        hasLatest: !!latest,
        lastEventAt,
      };
    });
    return {
      phase: row.phase,
      request: { id: row.requestId, reference: row.reference, requestType: row.requestType, status: row.requestStatus },
      organisationName: row.organisationName,
      applicantName: row.applicantName,
      payment: paymentRows.find(item => item.phaseId === phaseId) ?? null,
      visit: visitRows.find(item => item.phaseId === phaseId) ?? null,
      legacyInspection: inspectionRows.find(item => item.phaseId === phaseId) ?? null,
      currentPlan: plans.find(item => item.supersededAt === null) ?? null,
      hasPlan: plans.length > 0,
      resultPackage,
      pacs,
      closureRecords: {
        attempts: attempts.filter(item => item.phaseId === phaseId),
        circuits: circuits.filter(item => item.phaseId === phaseId),
        officialDocuments,
        signedDocuments,
      },
      m7: m7Rows.find(item => item.requestId === row.requestId) ?? null,
      teamMemberNames: teamRows.filter(item => item.requestId === row.requestId).map(item => item.name),
    };
  });
}
