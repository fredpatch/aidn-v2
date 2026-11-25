import type { ApplicantAuditPlanView, AuditPlanView } from './audit-plan.types.js';

export function toApplicantAuditPlanView(plan: AuditPlanView): ApplicantAuditPlanView {
  return { planId: plan.planId, versionNumber: plan.versionNumber, documentVersionId: plan.documentVersionId,
    documentAddress: plan.documentAddress, plannedStartAt: plan.plannedStartAt, plannedEndAt: plan.plannedEndAt,
    location: plan.location, scope: plan.scope, uploadedAt: plan.uploadedAt, applicantStatus: plan.applicantStatus,
    applicantComment: plan.applicantComment, respondedAt: plan.respondedAt };
}
