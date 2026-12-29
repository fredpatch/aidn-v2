/** SESSION1-UX-1 - the rows the applicant-actions policy reads. Exactly eleven
 *  queries in one round, whatever the number of dossiers (pinned by the DB test). */
import { and, asc, desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { ApplicantPacState } from '@aidn/shared';
import { db } from '../../shared/db/index.js';
import {
  certificates,
  dgCircuitDocuments,
  documentEvaluations,
  formalRequestDocuments,
  meetings,
  payments,
  phases,
  preliminaryEvaluationForms,
  requests,
  auditLogs,
  phaseClosureCircuits,
  inspectionResultPackages,
  inspectionFncs,
  inspectionFncPacSubmissions,
} from '../../shared/db/schema.js';
import { CLOSED_DOSSIER_STATUSES } from '../requests/dossier-open.js';
import { FORMAL_MEETING_AUTHORITY_ACTION, type FormalMeetingAuthorityDecision } from '../formal-request/formal-meeting-authority.js';
import { loadCurrentAuditPlans } from '../site-inspection/audit-plan/audit-plan.facts.js';
import { verifyAuditPlanDocuments } from '../site-inspection/audit-plan/audit-plan.evidence.js';
import { derivePacState } from '../site-inspection/pac/pac.policy.js';
import { isExternalM6, isOperationalPhase } from '../site-inspection/external-tracking.js';

export interface ApplicantActionRows {
  phases: Array<{ id: number; requestId: number; requestReference: string; requestStatus: string; phaseCode: string; status: string; externalM6?: boolean }>;
  meetings: Array<{
    id: number; phaseId: number; meetingType: string; status: string; confirmationStatus: string;
    scheduledAt: Date; crDocumentUrl: string | null; signedCrDocumentUrl: string | null;
    finalCrDocumentUrl?:string|null;
  }>;
  forms: Array<{ id: number; phaseId: number; madeAvailableAt: Date | null; submittedFileUrl: string | null; returnDeadline: Date | null }>;
  formalDocuments: Array<{ id: number; phaseId: number; status: string }>;
  /** Every dg_circuit_documents row in scope, all entity types (intake, DN annotation, M3 declaration, M4 letter). */
  circuits: Array<{ id: number; requestId: number; entityType: string; status: string }>;
  payments: Array<{ id: number; phaseId: number; status: string; invoiceFileUrl: string | null; rejectionReason: string | null }>;
  evaluations: Array<{ id: number; requestId: number; formalRequestDocumentId: number; verdict: string | null; correctionDeadline: Date | null }>;
  certificates: Array<{ id: number; requestId: number; status: string }>;
  closures?: Array<{ phaseId: number; status: string }>;
  formalMeetingAuthorities?: FormalMeetingAuthorityDecision[];
  /** ANO-14 - one row per FNC of a COMPLETED M6 result package, with the PAC
   *  state of its latest submission (derivePacState, as the PAC read model). */
  pacFncs?: Array<{ phaseId: number; fncId: number; pacState: ApplicantPacState }>;
  /** ANO-16 - every M6 result package in scope: whether its prepared
   *  closure-meeting CR awaits the applicant's signed return. */
  inspectionPackages?: Array<{ phaseId: number; packageId: number; preparedCr: boolean; signedCr: boolean; completed: boolean }>;
  inspectionPlans?: Array<{ planId: number; phaseId: number; documentVersionId: number; applicantStatus: string; applicantComment: string | null; evidenceValid: boolean }>;
}

export interface ApplicantActionScope {
  applicantId?: number;
  includeClosedDossiers?: boolean;
}

const open = notInArray(requests.status, CLOSED_DOSSIER_STATUSES as Array<(typeof requests.$inferSelect)['status']>);

function scoped({ applicantId, includeClosedDossiers = false }: ApplicantActionScope) {
  const conditions = [
    ...(includeClosedDossiers ? [] : [open]),
    ...(applicantId === undefined ? [] : [eq(requests.applicantId, applicantId)]),
  ];
  return conditions.length ? and(...conditions) : undefined;
}

/** Exactly 11 queries, whatever the number of dossiers. Open dossiers only,
 *  unless includeClosedDossiers (Demandes cockpit, which also lists terminal
 *  dossiers and reuses these rows instead of re-reading the tables).
 *  applicantId undefined = every applicant. buildApplicantActions skips closed
 *  dossiers itself. */
export async function loadApplicantActionRows(scope: ApplicantActionScope): Promise<ApplicantActionRows> {
  const where = scoped(scope);
  const [phaseRows, meetingRows, formRows, formalDocumentRows, circuitRows, paymentRows, evaluationRows, certificateRows, closureRows, authorityRows, pacRows] =
    await Promise.all([
      db
        .select({
          id: phases.id,
          requestId: phases.requestId,
          requestReference: requests.reference,
          requestStatus: requests.status,
          phaseCode: phases.phaseCode,
          status: phases.status,
          externalM6: isExternalM6(db).mapWith(Boolean),
        })
        .from(phases)
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(where),
      db
        .select({
          id: meetings.id,
          phaseId: meetings.phaseId,
          meetingType: meetings.meetingType,
          status: meetings.status,
          confirmationStatus: meetings.confirmationStatus,
          scheduledAt: meetings.scheduledAt,
          crDocumentUrl: meetings.crDocumentUrl,
          signedCrDocumentUrl: meetings.signedCrDocumentUrl,
          finalCrDocumentUrl: meetings.finalCrDocumentUrl,
        })
        .from(meetings)
        .innerJoin(phases, eq(phases.id, meetings.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(and(where, isOperationalPhase(db))),
      db
        .select({
          id: preliminaryEvaluationForms.id,
          phaseId: preliminaryEvaluationForms.phaseId,
          madeAvailableAt: preliminaryEvaluationForms.madeAvailableAt,
          submittedFileUrl: preliminaryEvaluationForms.submittedFileUrl,
          returnDeadline: preliminaryEvaluationForms.returnDeadline,
        })
        .from(preliminaryEvaluationForms)
        .innerJoin(phases, eq(phases.id, preliminaryEvaluationForms.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(where),
      db
        .select({
          id: formalRequestDocuments.id,
          phaseId: formalRequestDocuments.phaseId,
          status: formalRequestDocuments.status,
        })
        .from(formalRequestDocuments)
        .innerJoin(phases, eq(phases.id, formalRequestDocuments.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(where),
      db
        .select({
          id: dgCircuitDocuments.id,
          requestId: dgCircuitDocuments.requestId,
          entityType: dgCircuitDocuments.entityType,
          status: dgCircuitDocuments.status,
        })
        .from(dgCircuitDocuments)
        .innerJoin(requests, eq(requests.id, dgCircuitDocuments.requestId))
        .where(where),
      db
        .select({
          id: payments.id,
          phaseId: payments.phaseId,
          status: payments.status,
          invoiceFileUrl: payments.invoiceFileUrl,
          rejectionReason: payments.rejectionReason,
        })
        .from(payments)
        .innerJoin(phases, eq(phases.id, payments.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(and(where, isOperationalPhase(db))),
      db
        .select({
          id: documentEvaluations.id,
          requestId: requests.id,
          formalRequestDocumentId: documentEvaluations.formalRequestDocumentId,
          verdict: documentEvaluations.verdict,
          correctionDeadline: documentEvaluations.correctionDeadline,
        })
        .from(documentEvaluations)
        .innerJoin(formalRequestDocuments, eq(formalRequestDocuments.id, documentEvaluations.formalRequestDocumentId))
        .innerJoin(phases, eq(phases.id, formalRequestDocuments.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(where),
      db
        .select({ id: certificates.id, requestId: certificates.requestId, status: certificates.status })
        .from(certificates)
        .innerJoin(requests, eq(requests.id, certificates.requestId))
        .where(where),
      db.select({ phaseId: phaseClosureCircuits.phaseId, status: phaseClosureCircuits.status })
        .from(phaseClosureCircuits)
        .innerJoin(phases, eq(phases.id, phaseClosureCircuits.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(and(where, inArray(phaseClosureCircuits.status, ['submitted', 'in_signature_circuit']))),
      db.selectDistinctOn([phases.id], { details: auditLogs.details })
        .from(auditLogs)
        .innerJoin(phases, eq(phases.id, auditLogs.entityId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(and(where, eq(auditLogs.action, FORMAL_MEETING_AUTHORITY_ACTION), eq(auditLogs.module, 'M4'), eq(phases.phaseCode, 'M4')))
        .orderBy(phases.id, desc(auditLogs.id)),
      // ANO-14 / ANO-16 - every M6 result package with its closure-CR pointers,
      // its FNCs and all their PAC revisions, in one query. PAC states only
      // count for completed packages; the latest revision decides below.
      db.select({ phaseId: inspectionResultPackages.phaseId, packageId: inspectionResultPackages.id,
        completedAt: inspectionResultPackages.completedAt,
        closurePreparedDocumentVersionId: inspectionResultPackages.closurePreparedDocumentVersionId,
        closureSignedDocumentVersionId: inspectionResultPackages.closureSignedDocumentVersionId,
        fncId: inspectionFncs.id,
        revisionNumber: inspectionFncPacSubmissions.revisionNumber, reviewDecision: inspectionFncPacSubmissions.reviewDecision })
        .from(inspectionResultPackages)
        .innerJoin(phases, eq(phases.id, inspectionResultPackages.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .leftJoin(inspectionFncs, eq(inspectionFncs.resultPackageId, inspectionResultPackages.id))
        .leftJoin(inspectionFncPacSubmissions, eq(inspectionFncPacSubmissions.fncId, inspectionFncs.id))
        .where(and(where, eq(phases.phaseCode, 'M6'), isOperationalPhase(db)))
        .orderBy(asc(inspectionResultPackages.id), asc(inspectionFncs.id), asc(inspectionFncPacSubmissions.revisionNumber)),
    ]);
  const currentPlans = await loadCurrentAuditPlans(db, phaseRows.filter(p => p.phaseCode === 'M6' && !p.externalM6).map(p => p.id));
  const evidence = await verifyAuditPlanDocuments(db, [...currentPlans.values()]);
  return {
    phases: phaseRows,
    meetings: meetingRows,
    forms: formRows,
    formalDocuments: formalDocumentRows,
    circuits: circuitRows,
    payments: paymentRows,
    evaluations: evaluationRows,
    certificates: certificateRows,
    closures: closureRows,
    pacFncs: latestPacStates(pacRows.filter(row => row.completedAt !== null)),
    inspectionPackages: packageStates(pacRows),
    formalMeetingAuthorities: authorityRows.map(row => row.details as FormalMeetingAuthorityDecision),
    inspectionPlans: [...currentPlans.values()].map(plan => ({ planId: plan.id, phaseId: plan.phaseId, documentVersionId: plan.documentVersionId,
      applicantStatus: plan.applicantStatus, applicantComment: plan.applicantComment, evidenceValid: evidence.has(plan.id) })),
  };
}

/** Latest revision per FNC (rows ordered by FNC, then revision). */
function latestPacStates(rows: Array<{ phaseId: number; fncId: number | null; revisionNumber: number | null; reviewDecision: 'accepted' | 'revision_requested' | null }>) {
  const latest = new Map<number, (typeof rows)[number]>();
  for (const row of rows) if (row.fncId !== null) latest.set(row.fncId, row);
  return [...latest.values()].map(row => ({
    phaseId: row.phaseId,
    fncId: row.fncId!,
    pacState: derivePacState(row.revisionNumber === null ? null : { reviewDecision: row.reviewDecision }),
  }));
}

/** One entry per package (the joined rows repeat its columns per FNC/PAC). */
function packageStates(rows: Array<{ phaseId: number; packageId: number; completedAt: Date | null; closurePreparedDocumentVersionId: number | null; closureSignedDocumentVersionId: number | null }>) {
  const byPackage = new Map<number, (typeof rows)[number]>();
  for (const row of rows) byPackage.set(row.packageId, row);
  return [...byPackage.values()].map(row => ({
    phaseId: row.phaseId,
    packageId: row.packageId,
    preparedCr: row.closurePreparedDocumentVersionId !== null,
    signedCr: row.closureSignedDocumentVersionId !== null,
    completed: row.completedAt !== null,
  }));
}
