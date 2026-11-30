import type { SiteInspectionBundle, SiteVisitView } from './site-inspection.types.js';
import type { ApplicantAuditPlanView } from './audit-plan/audit-plan.types.js';
import { toApplicantAuditPlanView } from './audit-plan/audit-plan.view.js';
import type { ResultEvidenceFileView } from './result-evidence/result-evidence.types.js';

/** What an applicant may see of the site visit: the assigned R3 agent is an
 *  internal user id, not applicant data. */
export type ApplicantSiteVisitView = Omit<SiteVisitView, 'r3AgentId'>;

export type ApplicantInspectionResultFile = Pick<
  ResultEvidenceFileView,
  'fileUrl' | 'originalName' | 'mimeType' | 'sizeBytes'
>;

export interface ApplicantInspectionResultDossier {
  completedAt: Date;
  supervisionReport: ApplicantInspectionResultFile;
  fncs: Array<{
    id: number;
    businessReference: string | null;
    description: string;
    file: ApplicantInspectionResultFile;
  }>;
  closureMeetingReport: ApplicantInspectionResultFile;
}

export interface ApplicantSiteInspectionBundle extends Omit<SiteInspectionBundle, 'siteVisit' | 'inspection' | 'currentAuditPlan' | 'auditPlanHistory' | 'capabilities' | 'planningBlocker' | 'managedInspection' | 'executionStage' | 'performedAt' | 'recordedAt' | 'performedBy' | 'resultPackageId' | 'executionPlanId' | 'executionDocumentVersionId' | 'executionBlocker' | 'resultEvidence'> {
  currentAuditPlan?: ApplicantAuditPlanView | null;
  capabilities?: { canConfirmPlan: boolean; canRequestRevision: boolean };
  siteVisit: ApplicantSiteVisitView | null;
  /** The "avis R3" is DN-internal (modules-feasibility.md, doc visibility rules). */
  inspection: null;
  closureMeetingCrToSign: ApplicantInspectionResultFile | null;
  resultDossier: ApplicantInspectionResultDossier | null;
}

function applicantFile(file: ResultEvidenceFileView | null): ApplicantInspectionResultFile | null {
  return file ? {
    fileUrl: file.fileUrl,
    originalName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
  } : null;
}

/** Applicant view of the M6 bundle. Site visit fields are whitelisted, so a
 *  field added to SiteVisitView later stays hidden until listed here. */
export function toApplicantSiteInspectionBundle(bundle: SiteInspectionBundle): ApplicantSiteInspectionBundle {
  const visit = bundle.siteVisit;
  const result = bundle.resultEvidence;
  const prepared = applicantFile(result?.closureMeetingReport.prepared.document ?? null);
  const completed = result?.completedAt && result.completeness.complete
    && result.supervisionReport.document && result.closureMeetingReport.final
    && result.fncs.every(fnc => fnc.document !== null)
    ? {
        completedAt: result.completedAt,
        supervisionReport: applicantFile(result.supervisionReport.document)!,
        fncs: result.fncs.map(fnc => ({
          id: fnc.id,
          businessReference: fnc.businessReference,
          description: fnc.description,
          file: applicantFile(fnc.document)!,
        })),
        closureMeetingReport: applicantFile(result.closureMeetingReport.final)!,
      }
    : null;
  return {
    ...(bundle.planningStage !== undefined ? {
      planningStage: bundle.planningStage,
      currentAuditPlan: bundle.currentAuditPlan ? toApplicantAuditPlanView(bundle.currentAuditPlan) : null,
      capabilities: { canConfirmPlan: bundle.capabilities?.canConfirmPlan ?? false, canRequestRevision: bundle.capabilities?.canRequestRevision ?? false },
    } : {}),
    phase: bundle.phase,
    payment: bundle.payment,
    siteVisit: visit
      ? { id: visit.id, scheduledAt: visit.scheduledAt, location: visit.location, status: visit.status }
      : null,
    inspection: null,
    closureMeetingCrToSign: result?.completedAt ? null : prepared,
    resultDossier: completed,
  };
}
