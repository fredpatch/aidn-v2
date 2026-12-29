import type { ExternalTrackingView, SiteInspectionBundle, SiteVisitView } from './site-inspection.types.js';
import type { ApplicantAuditPlanView } from './audit-plan/audit-plan.types.js';
import { toApplicantAuditPlanView } from './audit-plan/audit-plan.view.js';
import type { InspectionFncPacView, ResultEvidenceFileView } from './result-evidence/result-evidence.types.js';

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
    pac: ApplicantPacView;
  }>;
  closureMeetingReport: ApplicantInspectionResultFile;
  /** E3 - safe aggregate only: no blockers, FNC ids or integrity details. */
  pacSummary: ApplicantPacSummary;
}

export interface ApplicantPacSummary {
  fncCount: number;
  acceptedCount: number;
  allRequiredPacsAccepted: boolean;
}

export interface ApplicantPacSubmissionView {
  id: number;
  revisionNumber: number;
  submittedAt: Date;
  reviewDecision: 'accepted' | 'revision_requested' | null;
  reviewReason: string | null;
  reviewedAt: Date | null;
  file: ApplicantInspectionResultFile | null;
}

export interface ApplicantPacView {
  fncId: number;
  pacState: InspectionFncPacView['pacState'];
  currentSubmission: ApplicantPacSubmissionView | null;
  submissionHistory: ApplicantPacSubmissionView[];
  submissionCount: number;
  canApplicantSubmitPac: boolean;
  integrityBlocker: string | null;
}

export interface ApplicantSiteInspectionBundle extends Omit<SiteInspectionBundle, 'siteVisit' | 'inspection' | 'currentAuditPlan' | 'auditPlanHistory' | 'capabilities' | 'planningBlocker' | 'managedInspection' | 'executionStage' | 'performedAt' | 'recordedAt' | 'performedBy' | 'resultPackageId' | 'executionPlanId' | 'executionDocumentVersionId' | 'executionBlocker' | 'resultEvidence' | 'externalTracking'> {
  externalTracking?: Pick<ExternalTrackingView, 'confirmedAt' | 'closureState' | 'officialClosureTrusted' | 'applicationUrl'>;
  currentAuditPlan?: ApplicantAuditPlanView | null;
  capabilities?: { canConfirmPlan: boolean; canRequestRevision: boolean };
  siteVisit: ApplicantSiteVisitView | null;
  /** The "avis R3" is DN-internal (modules-feasibility.md, doc visibility rules). */
  inspection: null;
  closureMeetingCrToSign: ApplicantInspectionResultFile | null;
  /** ANO-16 - the applicant's signed return of that CR, until the result is
   *  completed: the version to pin, whether it is already returned, and
   *  whether a return can be deposited now. */
  closureMeetingCrSignature?: ApplicantClosureCrSignatureView | null;
  resultDossier: ApplicantInspectionResultDossier | null;
  /** INSPECTION-V2F-F2 - FB-24 closure courrier, applicant-safe: no attempt,
   *  circuit, actor or version ids, and never the unsigned official courrier. */
  closureCourrier: ApplicantClosureCourrierView | null;
}

export interface ApplicantClosureCrSignatureView {
  preparedDocumentVersionId: number;
  signedReturned: boolean;
  canSubmitSignedReturn: boolean;
}

export type ApplicantClosureCourrierView =
  | { state: 'in_progress' }
  | { state: 'closed'; closedAt: Date; signedCourrier: ApplicantInspectionResultFile };

/** ANO-16 - same gates the signed-return command enforces that the bundle
 *  knows: open M6, valid prepared CR, no signed return, result not completed.
 *  The command re-checks everything (dossier, M7, package) under lock. */
function applicantClosureCrSignature(bundle: SiteInspectionBundle): ApplicantClosureCrSignatureView | null {
  const result = bundle.resultEvidence;
  const prepared = result?.closureMeetingReport.prepared;
  if (!result || result.completedAt || !prepared?.document || prepared.documentVersionId === null) return null;
  const signedReturned = result.closureMeetingReport.signed.present;
  return {
    preparedDocumentVersionId: prepared.documentVersionId,
    signedReturned,
    canSubmitSignedReturn: !signedReturned && bundle.phase?.status === 'open',
  };
}

function applicantFile(file: ResultEvidenceFileView | null): ApplicantInspectionResultFile | null {
  return file ? {
    fileUrl: file.fileUrl,
    originalName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
  } : null;
}

export function toApplicantPacView(pac: InspectionFncPacView): ApplicantPacView {
  const submission = (row: InspectionFncPacView['currentSubmission']): ApplicantPacSubmissionView | null => row ? {
    id: row.id, revisionNumber: row.revisionNumber, submittedAt: row.submittedAt,
    reviewDecision: row.reviewDecision, reviewReason: row.reviewReason, reviewedAt: row.reviewedAt,
    file: applicantFile(row.file),
  } : null;
  return {
    fncId: pac.fncId, pacState: pac.pacState, currentSubmission: submission(pac.currentSubmission),
    submissionHistory: pac.submissionHistory.map(row => submission(row)!), submissionCount: pac.submissionCount,
    canApplicantSubmitPac: pac.canApplicantSubmitPac, integrityBlocker: pac.integrityBlocker,
  };
}

/** Closed only on the trusted FB-24 completion with a valid signed return;
 *  a deposited attempt is only "in progress". Anything else: nothing. */
function applicantClosureCourrier(bundle: SiteInspectionBundle): ApplicantClosureCourrierView | null {
  const closure = bundle.resultEvidence?.m6Closure;
  const signed = closure?.activeAttempt?.signedDocument ?? null;
  if (closure?.state === 'closed' && signed && closure.activeAttempt?.completedAt) {
    return { state: 'closed', closedAt: closure.activeAttempt.completedAt, signedCourrier: applicantFile(signed)! };
  }
  return closure?.state === 'awaiting_dg_signature' ? { state: 'in_progress' } : null;
}

/** Applicant view of the M6 bundle. Site visit fields are whitelisted, so a
 *  field added to SiteVisitView later stays hidden until listed here. */
export function toApplicantSiteInspectionBundle(bundle: SiteInspectionBundle): ApplicantSiteInspectionBundle {
  if (bundle.managementMode === 'external') {
    const tracking = bundle.externalTracking;
    const signed = tracking?.officialClosureTrusted ? tracking.signedCourrier : null;
    const inProgress = tracking?.closureState === 'submitted' || tracking?.closureState === 'in_signature_circuit';
    return {
      managementMode: 'external', phase: bundle.phase, payment: null, siteVisit: null, inspection: null,
      ...(tracking ? { externalTracking: { confirmedAt: tracking.confirmedAt, closureState: tracking.closureState, officialClosureTrusted: tracking.officialClosureTrusted, applicationUrl: tracking.applicationUrl ?? null } } : {}),
      closureMeetingCrToSign: null, closureMeetingCrSignature: null, resultDossier: null,
      closureCourrier: signed && bundle.phase?.closedAt ? { state: 'closed', closedAt: bundle.phase.closedAt, signedCourrier: signed }
        : inProgress ? { state: 'in_progress' } : null,
    };
  }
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
          pac: toApplicantPacView(fnc.pac ?? { fncId: fnc.id, pacState: 'awaiting_submission', currentSubmission: null, submissionHistory: [], submissionCount: 0, canApplicantSubmitPac: true, canTeamReviewPac: false, integrityBlocker: null }),
        })),
        closureMeetingReport: applicantFile(result.closureMeetingReport.final)!,
        pacSummary: {
          fncCount: result.pacReadiness?.fncCount ?? result.fncs.length,
          acceptedCount: result.pacReadiness?.acceptedCount ?? 0,
          allRequiredPacsAccepted: result.pacReadiness?.allRequiredPacsAccepted ?? false,
        },
      }
    : null;
  return {
    ...(bundle.managementMode ? { managementMode: bundle.managementMode } : {}),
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
    closureMeetingCrSignature: applicantClosureCrSignature(bundle),
    resultDossier: completed,
    closureCourrier: applicantClosureCourrier(bundle),
  };
}
