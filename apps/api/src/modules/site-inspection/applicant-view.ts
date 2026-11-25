import type { SiteInspectionBundle, SiteVisitView } from './site-inspection.types.js';
import type { ApplicantAuditPlanView } from './audit-plan/audit-plan.types.js';

/** What an applicant may see of the site visit: the assigned R3 agent is an
 *  internal user id, not applicant data. */
export type ApplicantSiteVisitView = Omit<SiteVisitView, 'r3AgentId'>;

export interface ApplicantSiteInspectionBundle extends Omit<SiteInspectionBundle, 'siteVisit' | 'inspection' | 'currentAuditPlan' | 'auditPlanHistory' | 'capabilities' | 'planningBlocker'> {
  currentAuditPlan?: ApplicantAuditPlanView | null;
  capabilities?: Record<string, never>;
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
      currentAuditPlan: bundle.currentAuditPlan ? {
        planId: bundle.currentAuditPlan.planId, versionNumber: bundle.currentAuditPlan.versionNumber,
        documentVersionId: bundle.currentAuditPlan.documentVersionId, documentAddress: bundle.currentAuditPlan.documentAddress,
        plannedStartAt: bundle.currentAuditPlan.plannedStartAt, plannedEndAt: bundle.currentAuditPlan.plannedEndAt,
        location: bundle.currentAuditPlan.location, scope: bundle.currentAuditPlan.scope,
        uploadedAt: bundle.currentAuditPlan.uploadedAt, applicantStatus: bundle.currentAuditPlan.applicantStatus,
      } : null,
      capabilities: {},
    } : {}),
    phase: bundle.phase,
    payment: bundle.payment,
    siteVisit: visit
      ? { id: visit.id, scheduledAt: visit.scheduledAt, location: visit.location, status: visit.status }
      : null,
    inspection: null,
  };
}
