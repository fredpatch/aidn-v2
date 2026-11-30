import type { SiteInspectionBundle, SiteVisitView } from './site-inspection.types.js';
import type { ApplicantAuditPlanView } from './audit-plan/audit-plan.types.js';
import { toApplicantAuditPlanView } from './audit-plan/audit-plan.view.js';

/** What an applicant may see of the site visit: the assigned R3 agent is an
 *  internal user id, not applicant data. */
export type ApplicantSiteVisitView = Omit<SiteVisitView, 'r3AgentId'>;

export interface ApplicantSiteInspectionBundle extends Omit<SiteInspectionBundle, 'siteVisit' | 'inspection' | 'currentAuditPlan' | 'auditPlanHistory' | 'capabilities' | 'planningBlocker' | 'managedInspection' | 'executionStage' | 'performedAt' | 'recordedAt' | 'performedBy' | 'resultPackageId' | 'executionPlanId' | 'executionDocumentVersionId' | 'executionBlocker' | 'resultEvidence'> {
  currentAuditPlan?: ApplicantAuditPlanView | null;
  capabilities?: { canConfirmPlan: boolean; canRequestRevision: boolean };
  siteVisit: ApplicantSiteVisitView | null;
  /** The "avis R3" is DN-internal (modules-feasibility.md, doc visibility rules). */
  inspection: null;
}

/** Applicant view of the M6 bundle. Site visit fields are whitelisted, so a
 *  field added to SiteVisitView later stays hidden until listed here. */
export function toApplicantSiteInspectionBundle(bundle: SiteInspectionBundle): ApplicantSiteInspectionBundle {
  const visit = bundle.siteVisit;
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
  };
}
